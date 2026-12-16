'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const root=path.join(__dirname,'..');
const assets=path.join(root,'web','assets');
const langs=['zh','ja','en','ko'];
const source=JSON.parse(fs.readFileSync(path.join(root,'rulings','entries.json'),'utf8'));
test('generated rulings are complete across languages and bound to the manifest',()=>{
 const manifest=JSON.parse(fs.readFileSync(path.join(assets,'rulings-manifest.json'),'utf8'));
 assert.equal(manifest.schemaVersion,1);
 assert.equal(manifest.contentRevision,source.contentRevision);
 assert.equal(manifest.referenceVersion,source.referenceVersion);
 const expected=source.entries.map(e=>e.id);
 assert.equal(new Set(expected).size,expected.length);
 for(const language of langs){
  const raw=fs.readFileSync(path.join(assets,'rulings-'+language+'.json'));
  assert.equal(raw.length,manifest.languages[language].bytes);
  assert.equal(crypto.createHash('sha256').update(raw).digest('hex'),manifest.languages[language].sha256);
  assert.ok(raw.length<=5*1024*1024);
  const data=JSON.parse(raw);
  assert.equal(data.contentRevision,manifest.contentRevision);
  assert.equal(data.referenceVersion,manifest.referenceVersion);
  assert.equal(data.language,language);
  assert.deepEqual(data.entries.map(e=>e.id),expected);
  for(const [i,e] of data.entries.entries()){
   const original=source.entries[i];
   assert.deepEqual([e.title,e.body],original.text[language]);
   assert.deepEqual(e.cards.map(c=>c.id),original.cardIds);
   assert.deepEqual(e.sources,original.sources);
   assert.equal(e.sourceVersion,original.sourceVersion);
   assert.ok(e.cards.every(c=>c.rawIds.includes(c.id)&&langs.every(l=>c.names[l])&&c.name===c.names[language]));
   assert.ok(e.sources.every(s=>new URL(s.url).protocol==='https:'));
  }
 }
});
