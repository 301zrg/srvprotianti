'use strict';

const fs = require('fs');
const path = require('path');
const {loadSnapshot} = require('./snapshot');

// Holds the one active, immutable snapshot. A new pointer is loaded in the background
// and swapped in as a whole only after it fully verified; any failure keeps the old one.
function createManager({dataDir, reader, log, intervalMs = 30000, retryMs = 300000, load = loadSnapshot, onStatus = () => {}}) {
  let snapshot = null;
  let lastError = null;
  let loading = null;
  let failed = null;
  let timer = null;

  const peekSignature = async () => {
    const pointer = JSON.parse(await fs.promises.readFile(path.join(dataDir, 'active.json'), 'utf8'));
    return `${pointer?.modern?.current}|${pointer?.history?.current}`;
  };

  const refresh = ({force=false}={}) => {
    if (loading) return loading;
    loading = (async () => {
      let signature = null;
      try {
        signature = await peekSignature();
        if (snapshot && snapshot.pointerSignature === signature) { lastError = null; return; }
        if (!force && failed && failed.signature === signature && Date.now() - failed.at < retryMs) return;
        const next = await load(dataDir, reader);
        snapshot = next;
        lastError = null;
        failed = null;
        log.info({catalogVersion: next.catalogVersion, poolVersion: next.poolVersion, ...next.stats}, 'Card search snapshot loaded');
      } catch (error) {
        const code = error.code === 'ENOENT' || error instanceof SyntaxError ? 'no_active_pointer' : (error.code || 'load_failed');
        lastError = {code, at: new Date().toISOString()};
        if (signature) failed = {signature, at: Date.now()};
        log.warn({err: error, kept: snapshot ? snapshot.id : null}, 'Card search snapshot could not be loaded');
      } finally {
        loading = null;
        onStatus(status());
      }
    })();
    return loading;
  };

  const status=()=>({available:Boolean(snapshot),error:lastError,catalogVersion:snapshot?.catalogVersion??null,poolVersion:snapshot?.poolVersion??null,loadedAt:snapshot?.loadedAt??null,stats:snapshot?.stats??null});
  return {
    refresh,
    start() {
      if (timer) return;
      timer = setInterval(() => { refresh(); }, intervalMs);
      timer.unref?.();
    },
    stop() { if (timer) clearInterval(timer); timer = null; },
    snapshot: () => snapshot,
    status
  };
}

module.exports = {createManager};
