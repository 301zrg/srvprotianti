'use strict';

const path=require('node:path');
const {Worker}=require('node:worker_threads');
const {parseOptions}=require('./query');
const {LANGUAGES,parseCardId}=require('./normalize');

const unavailable=(reason='worker_unavailable')=>Object.assign(new Error('card_pool_unavailable'),{code:'card_pool_unavailable',reason});
const busy=()=>Object.assign(new Error('busy'),{code:'busy'});
const emptyStatus=reason=>({available:false,error:reason?{code:reason,at:new Date().toISOString()}:null,catalogVersion:null,poolVersion:null,loadedAt:null,stats:null});

function createWorkerService({dataDir,config,log,workerPath=path.join(__dirname,'..','lookup-worker.js')}) {
  let worker=null,closed=false,restart=null,nextId=0,refreshing=null,status=emptyStatus(null);
  const pending=new Map(),counts={search:0,detail:0,refresh:0};
  const limits={search:32,detail:128,refresh:1};
  const release=(id,entry)=>{
    pending.delete(id);counts[entry.op]--;clearTimeout(entry.timer);
    if(!pending.size)worker?.unref();
  };
  const failWorker=(instance,reason)=>{
    if(worker!==instance)return;
    worker=null;status=emptyStatus(reason);
    for(const [id,entry] of pending){release(id,entry);entry.reject(unavailable(reason));}
    instance.terminate().catch(()=>{});
    if(!closed&&!restart){
      restart=setTimeout(()=>{restart=null;if(!closed)refresh({force:true}).catch(()=>{});},30000);
      restart.unref();
    }
  };
  function ensure(){
    if(closed)throw unavailable('worker_closed');
    if(worker)return worker;
    if(restart){clearTimeout(restart);restart=null;}
    const instance=new Worker(workerPath,{workerData:{dataDir,config},
      resourceLimits:{maxOldGenerationSizeMb:384,maxYoungGenerationSizeMb:32}});
    worker=instance;
    instance.on('message',msg=>{
      if(worker!==instance)return;
      if(msg.type==='status'){status=msg.status;return;}
      if(msg.type==='log'){log[msg.level==='warn'?'warn':'info'](msg.fields,msg.message);return;}
      if(msg.type!=='result')return;
      const entry=pending.get(msg.id);if(!entry)return;
      release(msg.id,entry);
      if(msg.error){
        const e=msg.error.range?new RangeError(msg.error.message):new Error(msg.error.message);
        Object.assign(e,{code:msg.error.code,reason:msg.error.reason});entry.reject(e);
      }else{if(entry.op==='refresh')status=msg.value;entry.resolve(msg.value);}
    });
    instance.on('error',err=>{log.warn({err},'Card lookup worker failed');failWorker(instance,'worker_failed');});
    instance.on('exit',code=>{if(worker===instance){log.warn({code},'Card lookup worker exited');failWorker(instance,'worker_exited');}});
    instance.unref();
    return instance;
  }
  function call(op,args){
    if(counts[op]>=limits[op])return Promise.reject(busy());
    let instance;
    try{instance=ensure();}catch(e){return Promise.reject(e);}
    const id=++nextId;
    // Search is bounded even if a reload is in progress. Retain the queue slot
    // until the worker acknowledges; the long watchdog recovers a hung worker.
    const wait=op==='refresh'?config.indexTimeoutMs+5000:op==='detail'?2*config.readTimeoutMs+1000:5000;
    return new Promise((resolve,reject)=>{
      const entry={op,resolve,reject,timer:null};
      counts[op]++;pending.set(id,entry);instance.ref();
      entry.timer=setTimeout(()=>{
        reject(op==='refresh'?unavailable('worker_timeout'):busy());
        entry.timer=setTimeout(()=>failWorker(instance,'worker_timeout'),config.indexTimeoutMs+5000);
        entry.timer.unref();
        if(op==='refresh')failWorker(instance,'worker_timeout');
      },wait);
      try{instance.postMessage({id,op,args,deadline:Date.now()+wait});}
      catch(e){release(id,entry);reject(e);}
    });
  }
  function refresh({force=true}={}){
    if(refreshing)return refreshing;
    refreshing=call('refresh',{force}).finally(()=>{refreshing=null;});
    return refreshing;
  }
  return {
    status:()=>status,
    refresh,
    async search(options){
      const validated=parseOptions(options);
      if(!worker||!status.available)throw unavailable(status.error?.code??null);
      return call('search',validated);
    },
    async detail(id,language='zh'){
      const cardId=parseCardId(String(id));if(cardId===null)throw new RangeError('invalid_card_id');
      if(!worker||!status.available)throw unavailable(status.error?.code??null);
      return call('detail',{id:cardId,language:LANGUAGES.includes(language)?language:'zh'});
    },
    close(){
      closed=true;if(restart)clearTimeout(restart);restart=null;
      if(worker)failWorker(worker,'worker_closed');
    }
  };
}
module.exports={createWorkerService};
