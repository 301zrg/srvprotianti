'use strict';

const {parentPort, workerData} = require('node:worker_threads');
const {createDetailCache} = require('./lib/search');
const {openSqliteReadOnly, searchIndex, getDetailFromIndex} = require('./lib/sqlite-index');

const {config} = workerData;
const cache = createDetailCache(config.detailCacheEntries);
let indexInfo = workerData.indexInfo;
let db = openSqliteReadOnly(indexInfo.indexPath);

function switchIndex(nextInfo) {
  let nextDb;
  try {
    nextDb = openSqliteReadOnly(nextInfo.indexPath);
    nextDb.prepare('SELECT 1 FROM meta LIMIT 1').get();
  } catch (error) {
    try { nextDb?.close(); } catch (_) {}
    throw error;
  }
  const oldDb = db;
  db = nextDb;
  indexInfo = nextInfo;
  try { oldDb?.close(); } catch (_) {}
}

parentPort.on('message', async msg => {
  const {id, op, args, deadline} = msg;
  try {
    if (Date.now() > deadline) throw Object.assign(new Error('busy'), {code: 'busy'});
    let value;
    if (op === 'reload') {
      if (args && args.indexPath && args.pointerSignature !== indexInfo.pointerSignature) {
        switchIndex(args);
      }
      value = {ok: true};
    } else if (op === 'search') {
      value = searchIndex(db, indexInfo, args);
    } else if (op === 'detail') {
      value = await getDetailFromIndex(db, indexInfo, cache, args.id, args.language);
    } else {
      throw new Error('unknown worker operation');
    }
    parentPort.postMessage({type: 'result', id, value});
  } catch (error) {
    parentPort.postMessage({
      type: 'result',
      id,
      error: {
        code: error.code || 'request_failed',
        message: error.message,
        range: error instanceof RangeError,
        reason: error.reason ?? null
      }
    });
  }
});
