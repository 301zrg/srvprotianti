'use strict';

const path = require('path');
const {createReader} = require('./lib/reader');
const {createManager} = require('./lib/manager');
const {createHandler} = require('./lib/http');
const {createWorkerService} = require('./lib/worker-service');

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
  const service=createWorkerService({dataDir,config,log:api.log});
  api.hook('http_request',createHandler({service,log:api.log}));
  api.provide('cardSearch',service);
  // Startup can proceed even if lookup resources are missing or slow.
  let timer;
  try{
    await Promise.race([service.refresh({force:false}),new Promise(resolve=>{timer=setTimeout(resolve,15000);timer.unref();})]);
  }catch(error){api.log.warn({err:error},'Card search startup unavailable');}
  finally{clearTimeout(timer);}

};

module.exports._test = {normalizeConfig, createManager, createReader};
