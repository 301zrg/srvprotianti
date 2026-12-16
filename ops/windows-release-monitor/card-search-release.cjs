'use strict';
// The sole exception to the generic private-data ban: exact, version-locked,
// immutable card-search resources. No arbitrary destination or executable.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const ROOT='plugins/card-search/data/';
const SOURCE='card-search-resources/';
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const version=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v)&&!v.includes('__')&&!v.endsWith('.');
const check=(ok)=>{if(!ok)throw Error('card_search_release_invalid');};
const langs=['zh','ja','en','ko'], locales=['zh-CN','ja-JP','en-US','ko-KR'];
function expectedPaths(modern,history){
  check(version(modern)&&version(history));
  return [
    ...langs.map(l=>'modern/'+modern+'/cards.'+l+'.cdb'),'modern/'+modern+'/manifest.json',
    ...locales.flatMap(l=>['history/'+history+'/'+l+'/cards.cdb','history/'+history+'/'+l+'/strings.conf']),
    ...['lflist.conf','manifest.json','card-search.json'].map(n=>'history/'+history+'/'+n),
    'indexes/'+modern+'__'+history+'/search-index.sqlite','active.json'
  ];
}
function validateResources(manifest){
  const r=manifest.cardSearchResources;
  if(r===undefined)return null;
  check(manifest.schemaVersion===2&&r&&r.format===1&&typeof r.sourceCommit==='string'&&/^[a-f0-9]{40}$/.test(r.sourceCommit||'')&&
    Object.keys(r).every(k=>['format','sourceCommit','modern','history','files'].includes(k))&&Array.isArray(r.files)&&
    manifest.files.some(f=>f.phase==='backend'));
  const expected=expectedPaths(r.modern,r.history);
  check(r.files.length===expected.length);
  let total=0;
  for(let i=0;i<expected.length;i++){
    const f=r.files[i];
    check(f&&Object.keys(f).every(k=>['path','bytes','sha256','beforeSha256'].includes(k))&&
      f.path===expected[i]&&Number.isSafeInteger(f.bytes)&&f.bytes>0&&f.bytes<=128*1024*1024&&
      hash(f.sha256)&&(f.beforeSha256===null||hash(f.beforeSha256)));
    // Immutable files may be absent or identical. Only active.json may change.
    check(f.path==='active.json'||f.beforeSha256===null||f.beforeSha256===f.sha256);
    total+=f.bytes;
  }
  check(total<=256*1024*1024&&r.files.at(-1).bytes<=16384);
  // Cannot bypass the generic private-path check with overlap or a second copy.
  check(!manifest.files.some(f=>f.path.toLowerCase().startsWith(ROOT)||f.source.toLowerCase().startsWith(SOURCE)));
  return r;
}
function releaseFiles(manifest){
  const r=validateResources(manifest);
  return [...manifest.files,...(r?r.files.map(f=>({
    path:ROOT+f.path,source:SOURCE+f.path,phase:'backend',sha256:f.sha256,beforeSha256:f.beforeSha256,
    resourceBytes:f.bytes,resourceImmutable:f.path!=='active.json'
  })):[])];
}
function digest(filename){
  const h=crypto.createHash('sha256'),b=Buffer.allocUnsafe(65536),fd=fs.openSync(filename,'r');
  try{for(let n;(n=fs.readSync(fd,b,0,b.length,null))>0;)h.update(b.subarray(0,n));}
  finally{fs.closeSync(fd);}
  return h.digest('hex');
}
function verifyPointer(manifest,batch,resolve){
  const r=validateResources(manifest);if(!r)return;
  const read=name=>JSON.parse(fs.readFileSync(resolve(batch,SOURCE+name),'utf8'));
  const f=r.files.at(-2),a=read('active.json');
  check(a.format===1&&a.modern?.current===r.modern&&a.history?.current===r.history&&
    a.index?.modern===r.modern&&a.index?.history===r.history&&a.index?.path===f.path&&a.index?.bytes===f.bytes&&a.index?.sha256===f.sha256&&
    [a.modern.previous,a.history.previous].every(v=>v===null||version(v)));
  const mod=read('modern/'+r.modern+'/manifest.json'),hist=read('history/'+r.history+'/manifest.json'),marker=read('history/'+r.history+'/card-search.json');
  const byPath=new Map(r.files.map(f=>[f.path,f]));
  const histPrefix='history/'+r.history+'/',modPrefix='modern/'+r.modern+'/';
  check(mod.kind==='modern'&&mod.version===r.modern&&hist.revision===r.history&&marker.kind==='history'&&marker.revision===r.history&&
    marker.manifestSha256===byPath.get(histPrefix+'manifest.json').sha256&&hist.banlistSha256===byPath.get(histPrefix+'lflist.conf').sha256);
  for(let i=0;i<langs.length;i++){
    const l=langs[i],loc=locales[i],m=mod.files?.[l],h=hist.locales?.[loc],mf=byPath.get(modPrefix+'cards.'+l+'.cdb'),hf=byPath.get(histPrefix+loc+'/cards.cdb');
    check(m?.file==='cards.'+l+'.cdb'&&m.sha256===mf.sha256&&m.bytes===mf.bytes&&h?.cardsSha256===hf.sha256&&h.cardsBytes===hf.bytes&&
      h.stringsSha256===byPath.get(histPrefix+loc+'/strings.conf').sha256);
  }
  // Validate actual SQLite metadata without building or materializing the index.
  const {DatabaseSync}=require('node:sqlite');
  const db=new DatabaseSync(resolve(batch,SOURCE+f.path),{readOnly:true});
  try{
    db.exec('PRAGMA cache_size=-1000; PRAGMA temp_store=FILE;');
    const rows=Object.fromEntries(db.prepare('SELECT key,value FROM meta').all().map(x=>[x.key,x.value]));
    check(rows.indexFormat==='1'&&rows.modernVersion===r.modern&&rows.historyRevision===r.history&&rows.banlist===hist.banlist&&rows.banlistSha256===hist.banlistSha256);
    for(let i=0;i<langs.length;i++){
      const l=langs[i],loc=locales[i],mf=byPath.get(modPrefix+'cards.'+l+'.cdb'),hf=byPath.get(histPrefix+loc+'/cards.cdb');
      check(rows['modern.'+l+'.sha256']===mf.sha256&&rows['modern.'+l+'.bytes']===String(mf.bytes)&&rows['history.'+l+'.sha256']===hf.sha256&&rows['history.'+l+'.bytes']===String(hf.bytes));
    }
    check(db.prepare('SELECT id FROM cards LIMIT 1').get()?.id>0);
  }finally{db.close();}
}
function verifyLock(manifest, versions) {
  const r = validateResources(manifest);
  if (!r) return;
  const lock = versions.cardSearch;
  check(lock?.format === 2 && versions.cardSearchSource?.commit === r.sourceCommit &&
    versions.cardSearchSource.directory === 'card-search' && lock.modern.version === r.modern &&
    lock.history.version === r.history && lock.index.modern === r.modern && lock.index.history === r.history);
  const entries = [...lock.modern.files, ...lock.history.files, lock.index];
  const byPath = new Map(entries.map(row => [row.path, row]));
  check(entries.length === r.files.length - 1 && byPath.get('modern/'+r.modern+'/manifest.json')?.sha256 === lock.modern.manifestSha256 &&
    byPath.get('history/'+r.history+'/card-search.json')?.sha256 === lock.history.markerSha256);
  for (const file of r.files.slice(0, -1)) {
    const row = byPath.get(file.path);
    check(row?.bytes === file.bytes && row.sha256 === file.sha256);
  }
}

async function probe(request, resources) {
  for (const url of ['/api/cards/search?q=89631139&poolOnly=1', '/api/cards/89631139?lang=zh']) {
    const {status, value} = await request(url);
    const card = url.includes('/search') ? value?.results?.[0] : value;
    if (status !== 200 || value?.catalogVersion !== resources.modern || value?.poolVersion !== resources.history ||
        card?.cardId !== 89631139 || (card === value && (card.textSource !== 'history' || !card.desc))) {
      throw Error('card_search_health_failed');
    }
  }
}
module.exports={ROOT,SOURCE,verifyLock,probe,expectedPaths,validateResources,releaseFiles,digest,verifyPointer};
