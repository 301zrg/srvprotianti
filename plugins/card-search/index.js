'use strict';

const path = require('path');
const {createReader} = require('./lib/reader');
const {createManager} = require('./lib/manager');
const {createHandler} = require('./lib/http');
const {createDetailCache, searchCards, getCardDetail} = require('./lib/search');

const integer = (value, fallback, min, max) => Number.isInteger(value) && value >= min && value <= max ? value : fallback;

function normalizeConfig(config = {}) {
  return {
    enabled: config.enabled !== false,
    dataDirectory: typeof config.dataDirectory === 'string' && config.dataDirectory ? config.dataDirectory : 'data',
    reloadIntervalSeconds: integer(config.reloadIntervalSeconds, 30, 5, 3600),
    maxConcurrentReads: integer(config.maxConcurrentReads, 3, 1, 8),
    maxQueuedReads: integer(config.maxQueuedReads, 30, 0, 200),
    readTimeoutMs: integer(config.readTimeoutMs, 4000, 500, 30000),
    indexTimeoutMs: integer(config.indexTimeoutMs, 60000, 5000, 300000),
    detailCacheEntries: integer(config.detailCacheEntries, 100, 1, 1000)
  };
}

// Local-only card lookup. Never touches the engine, card-catalog or the network; the
// active modern + 1103 history snapshot comes from <dataDirectory>/active.json.
module.exports.init = async api => {
  const config = normalizeConfig(api.config);
  if (!config.enabled) {
    api.log.info('Card search is disabled by configuration');
    return;
  }
  const dataDir = path.resolve(api.rootDir, config.dataDirectory);
  const reader = createReader({
    maxConcurrent: config.maxConcurrentReads, maxQueued: config.maxQueuedReads,
    detailTimeoutMs: config.readTimeoutMs, indexTimeoutMs: config.indexTimeoutMs
  });
  const manager = createManager({dataDir, reader, log: api.log, intervalMs: config.reloadIntervalSeconds * 1000});
  const cache = createDetailCache(config.detailCacheEntries);
  api.hook('http_request', createHandler({manager, reader, cache, log: api.log}));
  api.provide('cardSearch', {
    status: () => manager.status(),
    refresh: () => manager.refresh(),
    search: options => {
      const snapshot = manager.snapshot();
      if (!snapshot) throw Object.assign(new Error('card_pool_unavailable'), {code: 'card_pool_unavailable'});
      return searchCards(snapshot, options);
    },
    detail: async (id, language) => {
      const snapshot = manager.snapshot();
      if (!snapshot) throw Object.assign(new Error('card_pool_unavailable'), {code: 'card_pool_unavailable'});
      return getCardDetail(snapshot, {reader, cache}, id, language);
    }
  });
  // A missing or broken resource set must not stop the game server: the API answers 503.
  await Promise.race([manager.refresh(), new Promise(resolve => setTimeout(resolve, 15000).unref())]);
  manager.start();
};

module.exports._test = {normalizeConfig, createManager, createReader};
