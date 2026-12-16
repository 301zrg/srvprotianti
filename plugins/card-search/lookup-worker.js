'use strict';

const {parentPort,workerData}=require('node:worker_threads');
const {createReader}=require('./lib/reader');
const {createManager}=require('./lib/manager');
const {createDetailCache,searchCards,getCardDetail}=require('./lib/search');
const {readIndex}=require('./reader-child');

const {config,dataDir}=workerData;
const log={
  info:(fields,message)=>parentPort.postMessage({type:'log',level:'info',fields,message}),
  warn:(fields,message)=>parentPort.postMessage({type:'log',level:'warn',fields:{...fields,err:fields?.err?{message:fields.err.message,code:fields.err.code}:undefined},message})
};
const reader=createReader({maxConcurrent:config.maxConcurrentReads,maxQueued:config.maxQueuedReads,
  detailTimeoutMs:config.readTimeoutMs,indexTimeoutMs:config.indexTimeoutMs});
// The Worker owns the entire index, including parsing, hashing and SQLite reads.
// No full database rows or snapshot cross the main-thread message boundary.
reader.loadIndex=async spec=>readIndex(spec);
const cache=createDetailCache(config.detailCacheEntries);
const manager=createManager({dataDir,reader,log,intervalMs:config.reloadIntervalSeconds*1000,
  onStatus:status=>parentPort.postMessage({type:'status',status})});
manager.start();
parentPort.on('message',async msg=>{
  const {id,op,args,deadline}=msg;
  try {
    if(Date.now()>deadline) throw Object.assign(new Error('busy'),{code:'busy'});
    let value;
    if(op==='refresh'){
      await manager.refresh(args);
      value=manager.status();
    }else{
      const snapshot=manager.snapshot();
      if(!snapshot) throw Object.assign(new Error('card_pool_unavailable'),{code:'card_pool_unavailable',reason:manager.status().error?.code??null});
      if(op==='search') value=searchCards(snapshot,args);
      else if(op==='detail') value=await getCardDetail(snapshot,{reader,cache},args.id,args.language);
      else throw new Error('unknown worker operation');
    }
    parentPort.postMessage({type:'result',id,value});
  }catch(error){
    parentPort.postMessage({type:'result',id,error:{code:error.code||'request_failed',message:error.message,range:error instanceof RangeError,reason:error.reason??null}});
  }
});
