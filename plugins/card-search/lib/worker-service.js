'use strict';

const path = require('node:path');
const {Worker} = require('node:worker_threads');
const {parseOptions} = require('./query');
const {LANGUAGES, parseCardId} = require('./normalize');
const {createDetailCache} = require('./search');
const {verifyActiveIndex} = require('./sqlite-index');

const unavailable = (reason = 'worker_unavailable') =>
  Object.assign(new Error('card_pool_unavailable'), {code: 'card_pool_unavailable', reason});
const busy = () => Object.assign(new Error('busy'), {code: 'busy'});

function createWorkerService({
  dataDir,
  config,
  log,
  retryMs = 300000,
  workerPath = path.join(__dirname, '..', 'lookup-worker.js')
}) {
  let worker = null;
  let closed = false;
  let nextId = 0;
  let currentInfo = null;
  let lastError = null;
  let failedAt = 0;
  let refreshing = null;
  let pollTimer = null;
  let idleTimer = null;
  const pending = new Map();
  const counts = {search: 0, detail: 0, reload: 0};
  const limits = {
    search: 32,
    detail: Math.max(1, (config.maxConcurrentReads ?? 3) + (config.maxQueuedReads ?? 30)),
    reload: 4
  };
  const detailCacheSize = config.detailCacheEntries ?? 100;
  let detailCache = createDetailCache(detailCacheSize);

  const clearIdle = () => {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  };

  const scheduleIdle = () => {
    clearIdle();
    const idleMs = config.idleTimeoutMs ?? 300000;
    if (!worker || closed || pending.size > 0 || idleMs <= 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (worker && !pending.size && !closed) {
        const instance = worker;
        worker = null;
        instance.terminate().catch(() => {});
      }
    }, idleMs);
    idleTimer.unref();
  };

  const release = (id, entry) => {
    pending.delete(id);
    counts[entry.op]--;
    clearTimeout(entry.timer);
    if (!pending.size) {
      worker?.unref();
      scheduleIdle();
    }
  };

  const failWorker = (instance, reason, {markUnavailable = false} = {}) => {
    if (worker !== instance) return Promise.resolve();
    worker = null;
    clearIdle();
    if (markUnavailable) {
      lastError = {code: reason, at: new Date().toISOString()};
    }
    for (const [id, entry] of pending) {
      release(id, entry);
      entry.reject(unavailable(reason));
    }
    return instance.terminate().catch(() => {});
  };

  function ensure() {
    if (closed) throw unavailable('worker_closed');
    if (!currentInfo) throw unavailable(lastError?.code ?? null);
    if (worker) return worker;
    const instance = new Worker(workerPath, {
      workerData: {dataDir, config, indexInfo: currentInfo},
      resourceLimits: {maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 16}
    });
    worker = instance;
    instance.on('message', msg => {
      if (worker !== instance || msg.type !== 'result') return;
      const entry = pending.get(msg.id);
      if (!entry) return;
      release(msg.id, entry);
      if (msg.error) {
        const e = msg.error.range ? new RangeError(msg.error.message) : new Error(msg.error.message);
        Object.assign(e, {code: msg.error.code, reason: msg.error.reason});
        entry.reject(e);
      } else {
        entry.resolve(msg.value);
      }
    });
    instance.on('error', err => {
      log.warn({err}, 'Card lookup worker failed');
      failWorker(instance, 'worker_failed');
    });
    instance.on('exit', code => {
      if (worker === instance) {
        log.warn({code}, 'Card lookup worker exited');
        failWorker(instance, 'worker_exited');
      }
    });
    instance.unref();
    return instance;
  }

  function call(op, args) {
    if (counts[op] >= limits[op]) return Promise.reject(busy());
    let instance;
    try {
      instance = ensure();
    } catch (e) {
      return Promise.reject(e);
    }
    clearIdle();
    const id = ++nextId;
    const wait = op === 'detail' ? 2 * config.readTimeoutMs + 1000 : 5000;
    return new Promise((resolve, reject) => {
      const entry = {op, resolve, reject, timer: null};
      counts[op]++;
      pending.set(id, entry);
      instance.ref();
      entry.timer = setTimeout(() => {
        reject(busy());
        entry.timer = setTimeout(() => failWorker(instance, 'worker_timeout'), config.readTimeoutMs + 5000);
        entry.timer.unref();
      }, wait);
      try {
        instance.postMessage({id, op, args, deadline: Date.now() + wait});
      } catch (e) {
        release(id, entry);
        reject(e);
      }
    });
  }

  const status = () => ({
    available: Boolean(currentInfo),
    error: lastError,
    catalogVersion: currentInfo?.catalogVersion ?? null,
    poolVersion: currentInfo?.poolVersion ?? null,
    loadedAt: currentInfo?.loadedAt ?? null,
    stats: currentInfo?.stats ?? null,
    workerActive: Boolean(worker)
  });

  function refresh({force = true} = {}) {
    if (refreshing) return refreshing;
    if (!force && lastError && Date.now() - failedAt < retryMs) {
      return Promise.resolve(status());
    }
    refreshing = (async () => {
      try {
        const next = await verifyActiveIndex(dataDir);
        const changed = !currentInfo || currentInfo.pointerSignature !== next.pointerSignature;
        if (changed && worker) {
          await call('reload', next);
        }
        currentInfo = next;
        lastError = null;
        failedAt = 0;
        if (changed) {
          detailCache = createDetailCache(detailCacheSize);
          log.info({catalogVersion: next.catalogVersion, poolVersion: next.poolVersion, ...next.stats}, 'Card search index verified');
        }
      } catch (error) {
        const code = error.code || 'load_failed';
        lastError = {code, at: new Date().toISOString()};
        failedAt = Date.now();
        log.warn({err: error, kept: currentInfo ? currentInfo.id : null}, 'Card search index verification failed');
      } finally {
        refreshing = null;
      }
      return status();
    })();
    return refreshing;
  }

  function start() {
    if (pollTimer || closed) return;
    pollTimer = setInterval(() => { refresh({force: false}); }, (config.reloadIntervalSeconds || 30) * 1000);
    pollTimer.unref?.();
  }

  return {
    status,
    refresh,
    start,
    async search(options) {
      const validated = parseOptions(options);
      if (!currentInfo) throw unavailable(lastError?.code ?? null);
      return call('search', validated);
    },
    async detail(id, language = 'zh') {
      const cardId = parseCardId(String(id));
      if (cardId === null) throw new RangeError('invalid_card_id');
      if (!currentInfo) throw unavailable(lastError?.code ?? null);
      const lang = LANGUAGES.includes(language) ? language : 'zh';
      const cacheKey = `${currentInfo.id}:${cardId}:${lang}`;
      const cached = detailCache.get(cacheKey);
      if (cached) return cached;
      const result = await call('detail', {id: cardId, language: lang});
      if (result && currentInfo && `${result.catalogVersion}+${result.poolVersion}` === currentInfo.id) {
        detailCache.set(cacheKey, result);
      }
      return result;
    },
    close() {
      closed = true;
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      clearIdle();
      detailCache = createDetailCache(detailCacheSize);
      if (worker) return failWorker(worker, 'worker_closed');
      return Promise.resolve();
    }
  };
}

module.exports = {createWorkerService};
