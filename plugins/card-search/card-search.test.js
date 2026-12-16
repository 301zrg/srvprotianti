'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const {spawnSync} = require('child_process');
const plugin = require('./index');
const {normalizeName, parseCardId, validQueryText} = require('./lib/normalize');
const {parseBanlist} = require('./lib/banlist');

const BACKEND = path.resolve(__dirname, '..', '..');
const TOOL = path.join(BACKEND, 'ops', 'scripts', 'card_search_resources.py');
const FIXTURE = path.join(__dirname, 'tests', 'build_fixture.py');
const PYTHON = ['python3', 'python'].find(command => spawnSync(command, ['--version']).status === 0);
const skip = PYTHON ? false : 'python is required to build the fixtures with the real resource tool';
const silent = {info() {}, warn() {}};
const startedServices=[];
test.after(()=>{for(const service of startedServices)service.close();});

function run(args) {
  return spawnSync(PYTHON, args, {encoding: 'utf8'});
}
function tool(root, ...args) {
  const result = run([TOOL, '--data', path.join(root, 'data'), ...args]);
  return {status: result.status, out: result.stdout, err: result.stderr};
}
function fixtureRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'card-search-test-'));
  const modern = run([FIXTURE, root, 'modern', '20260101', '1']);
  assert.strictEqual(modern.status, 0, modern.stderr);
  const modernVersion = modern.stdout.trim();
  assert.strictEqual(run([FIXTURE, root, 'history', '1103-fixture-v1', '1']).status, 0);
  assert.strictEqual(tool(root, 'activate', '--kind', 'modern', '--version', modernVersion).status, 0);
  assert.strictEqual(tool(root, 'activate', '--kind', 'history', '--version', '1103-fixture-v1').status, 0);
  return {root, modernVersion};
}
async function cleanup(root) {
  while (startedServices.length) await startedServices.pop().close?.();
  fs.rmSync(root, {recursive: true, force: true});
}

async function start(dataDirectory, config = {}) {
  const hooks = {};
  const services = {};
  const api = {rootDir: __dirname, config: {dataDirectory, ...config}, log: silent,
    hook: (name, handler) => { hooks[name] = handler; }, provide: (name, value) => { services[name] = value; }};
  await plugin.init(api);
  if(services.cardSearch)startedServices.push(services.cardSearch);
  const call = async (target, method = 'GET') => {
    const url = new URL(target, 'http://localhost');
    const request = {method, url: target};
    const result = {};
    const response = {writeHead(status, headers) { result.status = status; result.headers = headers; },
      end(body) { result.body = body ? JSON.parse(body) : null; }};
    result.handled = hooks.http_request ? await hooks.http_request(request, response, {pathname: url.pathname, query: Object.fromEntries(url.searchParams)}) : false;
    return result;
  };
  return {call, hooks, service: services.cardSearch};
}

test('normalization folds width, case, punctuation and rejects empty text', () => {
  assert.strictEqual(normalizeName('ＡＬＰＨＡ Beast'), 'alphabeast');
  assert.strictEqual(normalizeName('黑·魔导-士'), normalizeName('黑魔导士'));
  assert.strictEqual(normalizeName('ブラック・マジシャン'), normalizeName('ブラックマジシャン'));
  assert.strictEqual(normalizeName('・－—_"\'「」,，.。、 '), '');
  assert.strictEqual(parseCardId('0012'), 12);
  assert.strictEqual(parseCardId('4294967295'), 4294967295);
  for (const bad of ['0', '4294967296', '12345678901', '１２', '12a', '', '-1', ' 1']) assert.strictEqual(parseCardId(bad), null, bad);
  assert.strictEqual(validQueryText('  x  '), 'x');
  for (const bad of ['', '   ', 'a'.repeat(65), 'a\u0001b', ['a'], undefined]) assert.strictEqual(validQueryText(bad), null);
  assert.strictEqual(validQueryText('字'.repeat(64)), '字'.repeat(64));
});

test('banlist uses the named section only', () => {
  const text = '!2010.9.1\r\n1 3\r\n!2011.3.1\r\n2 0\r\n3 1\r\n!2011.9.1\r\n4 2\r\n';
  assert.deepStrictEqual([...parseBanlist(text, '2011.3.1')], [[2, 0], [3, 1]]);
  assert.throws(() => parseBanlist(text, '2012.1.1'));
});

test('search: four languages, ids, aliases, five limit tiers, tokens and local miss', {skip}, async t => {
  const {root} = fixtureRoot();
  t.after(() => cleanup(root));
  const {call} = await start(path.join(root, 'data'));
  const get = async target => { const result = await call(target); assert.strictEqual(result.status, 200, target); return result.body; };

  for (const q of ['阿尔法', 'アルファ', 'alpha', '알파', 'ＡＬＰＨＡ', 'alphabeast']) {
    const body = await get(`/api/cards/search?q=${encodeURIComponent(q)}`);
    assert.strictEqual(body.total, 1, `${q}: alternate art must not duplicate the card`);
    assert.strictEqual(body.results[0].cardId, 1001);
    assert.strictEqual(body.results[0].limit, 1);
    assert.strictEqual(body.results[0].hasErrataNotice, true);
    assert.strictEqual(body.source, 'local');
    assert.strictEqual(body.emptyReason, null);
    assert.ok(body.catalogVersion.startsWith('modern-') && body.poolVersion === '1103-fixture-v1');
  }
  const ja = await get('/api/cards/search?q=alpha&lang=ja');
  assert.strictEqual(ja.results[0].name, 'アルファ');
  assert.deepStrictEqual(ja.results[0].names, {zh: '阿尔法', ja: 'アルファ', en: 'Alpha Beast', ko: '알파'});

  // limit tiers: forbidden 0, limited 1, semi-limited 2, unlimited 3 (banlist section chosen explicitly)
  const tiers = {1002: 0, 1001: 1, 1004: 2, 1005: 3};
  for (const [id, limit] of Object.entries(tiers)) {
    const card = (await get(`/api/cards/search?q=${id}`)).results[0];
    assert.strictEqual(card.limit, limit, `card ${id}`);
    assert.strictEqual(card.inPool, true);
  }
  const token = (await get('/api/cards/search?q=1006')).results[0];
  assert.deepStrictEqual([token.inPool, token.limit, token.deckEligible], [true, null, false]);
  assert.strictEqual((await get('/api/cards/search?q=1007')).results[0].zone, 'extra');

  // alias ids resolve to the logical card and keep the queried id
  const alias = (await get('/api/cards/search?q=0001003')).results[0];
  assert.deepStrictEqual([alias.cardId, alias.queriedId], [1001, 1003]);
  const modernAlt = (await get('/api/cards/search?q=2002')).results[0];
  assert.deepStrictEqual([modernAlt.cardId, modernAlt.queriedId, modernAlt.inPool, modernAlt.limit], [2002, undefined, false, null]);

  assert.strictEqual(modernAlt.relatedPoolCardId, 1005);
  assert.strictEqual((await get('/api/cards/search?q=2002&poolOnly=1')).total, 0);
  const ruleName = (await get('/api/cards/search?q=1010')).results[0];
  assert.deepStrictEqual([ruleName.cardId, ruleName.inPool, ruleName.limit], [1010, true, 1]);
  assert.strictEqual((await get('/api/cards/search?q=alpha')).total, 1);
  // modern-only cards are outside the pool and never get a limit
  const modernOnly = (await get('/api/cards/search?q=2001')).results[0];
  assert.deepStrictEqual([modernOnly.inPool, modernOnly.limit, modernOnly.hasErrataNotice, modernOnly.deckEligible], [false, null, false, true]);
  const filtered = await get('/api/cards/search?q=2001&poolOnly=1');
  assert.deepStrictEqual([filtered.total, filtered.results.length, filtered.emptyReason], [0, 0, 'no_pool_match']);
  const both = await get('/api/cards/search?q=%E6%96%B0&poolOnly=0&limit=3');
  assert.ok(both.total >= 2 && both.results.length <= 3);
  assert.strictEqual(both.results[0].inPool, true, 'pool cards rank before equal-rank modern cards');

  // old and new names both find the pool card, which displays its historical name
  for (const q of ['旧名称卡', '新名称卡']) {
    const hit = (await get(`/api/cards/search?q=${encodeURIComponent(q)}`)).results[0];
    assert.deepStrictEqual([hit.cardId, hit.name], [1008, '旧名称卡'], q);
  }
  // an unknown name is a normal empty result that does not claim "outside the pool"
  const miss = await get('/api/cards/search?q=zzzznotacard');
  assert.deepStrictEqual([miss.total, miss.results, miss.emptyReason], [0, [], 'not_in_local_catalog']);
  // only a modern-only language row: names stay null, display falls back
  const japaneseOnly = (await get('/api/cards/search?q=2003')).results[0];
  assert.deepStrictEqual([japaneseOnly.names.zh, japaneseOnly.name, japaneseOnly.nameLanguage], [null, 'ジャパンのみ', 'ja']);
  // ranking: exact beats prefix beats substring, then pool first, then id
  const ranked = (await get('/api/cards/search?q=card&lang=en')).results.map(card => card.cardId);
  assert.deepStrictEqual(ranked.slice(0, 3), [1006, 1008, 1009]);
});

test('search validation, methods and routing', {skip}, async t => {
  const {root} = fixtureRoot();
  t.after(() => cleanup(root));
  const {call} = await start(path.join(root, 'data'));
  for (const target of ['/api/cards/search', '/api/cards/search?q=', '/api/cards/search?q=%20', '/api/cards/search?q=a&q=b', '/api/cards/search?q=a&lang=zh&lang=en',
    `/api/cards/search?q=${'a'.repeat(65)}`, '/api/cards/search?q=a%01b', '/api/cards/search?q=%E3%83%BB%EF%BC%8D%E2%80%94']) {
    const result = await call(target);
    assert.strictEqual(result.status, 400, target);
    assert.strictEqual(result.body.error, 'invalid_query');
  }
  assert.strictEqual((await call('/api/cards/search?q=alpha&lang=xx')).body.lang, 'zh');
  assert.strictEqual((await call('/api/cards/search?q=alpha&poolOnly=2')).body.poolOnly, false);
  const many = (await call('/api/cards/search?q=%E5%8D%A1&limit=0')).body;
  assert.ok(many.results.length <= 10);
  assert.strictEqual((await call('/api/cards/search?q=a&limit=2')).body.results.length <= 2, true);
  assert.strictEqual((await call('/api/cards/search?q=1', 'POST')).status, 405);
  assert.strictEqual((await call('/api/cards/1001', 'DELETE')).status, 405);
  for (const bad of ['abc', '0', '99999999999', '1.5', '%31']) {
    const result = await call(`/api/cards/${bad}`);
    assert.strictEqual(result.status, bad === '%31' ? 400 : 400, bad);
    assert.strictEqual(result.body.error, 'invalid_card_id');
  }
  assert.strictEqual((await call('/api/cards/1001/extra')).handled, false);
  assert.strictEqual((await call('/api/other')).handled, false);
});

test('detail: history text wins for pool cards, modern text for others, language fallback and misses', {skip}, async t => {
  const {root} = fixtureRoot();
  t.after(() => cleanup(root));
  const {call} = await start(path.join(root, 'data'));
  const sangan = (await call('/api/cards/1001?lang=en')).body;
  assert.strictEqual(sangan.textSource, 'history');
  assert.strictEqual(sangan.textLanguage, 'en');
  assert.strictEqual(sangan.textFallback, false);
  assert.match(sangan.desc, /^【1103 X】\nold-en\n-{30}\n【2016 Y】\nnew-en$/);
  assert.deepStrictEqual([sangan.atk, sangan.def, sangan.level], [1000, 0, 4].map((value, index) => index === 2 ? 3 : value));
  assert.strictEqual((await call('/api/cards/1003')).body.cardId, 1001, 'alias resolves to the canonical card');
  const plain = (await call('/api/cards/1009?lang=zh')).body;
  assert.strictEqual(plain.desc, 'history text 1009 zh', 'history text beats the different modern text');
  assert.strictEqual(plain.hasErrataNotice, false);
  const altArt = (await call('/api/cards/2002')).body;
  assert.deepStrictEqual([altArt.cardId, altArt.queriedId, altArt.textSource], [2002, undefined, 'modern']);
  const ruleName = (await call('/api/cards/1010?lang=en')).body;
  assert.deepStrictEqual([ruleName.cardId, ruleName.name, ruleName.atk, ruleName.desc, ruleName.limit], [1010, 'Rule-name Card', 1800, 'history text 1010 en', 1]);
  const modern = (await call('/api/cards/2001?lang=ko')).body;
  assert.deepStrictEqual([modern.textSource, modern.desc, modern.inPool], ['modern', 'modern only ko', false]);
  const fallback = (await call('/api/cards/2003?lang=zh')).body;
  assert.deepStrictEqual([fallback.textLanguage, fallback.textFallback, fallback.desc], ['ja', true, 'ja only']);
  const pendulum = (await call('/api/cards/2004')).body;
  assert.deepStrictEqual([pendulum.level, pendulum.lscale, pendulum.rscale], [4, 3, 5]);
  const link = (await call('/api/cards/2005')).body;
  assert.deepStrictEqual([link.def, link.linkMarker, link.level], [null, 0x2f, 2]);
  const spell = (await call('/api/cards/1002')).body;
  assert.deepStrictEqual([spell.atk, spell.def, spell.level, spell.race], [null, null, null, null]);
  assert.strictEqual((await call('/api/cards/1007')).body.atk, -2, 'unknown ATK stays -2 for clients to render');
  const missing = await call('/api/cards/3999999999');
  assert.deepStrictEqual([missing.status, missing.body], [404, {error: 'card_not_found', localOnly: true}]);
});

test('missing, corrupted or disabled resources answer 503/404 and never an empty search', {skip}, async t => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'card-search-empty-'));
  t.after(() => cleanup(empty));
  const absent = await start(path.join(empty, 'nothing'));
  for (const target of ['/api/cards/search?q=alpha', '/api/cards/search?q=alpha&poolOnly=1', '/api/cards/1001']) {
    const result = await absent.call(target);
    assert.strictEqual(result.status, 503, target);
    assert.strictEqual(result.body.error, 'card_pool_unavailable');
    assert.strictEqual(result.body.reason, 'no_active_pointer');
  }
  const {root, modernVersion} = fixtureRoot();
  t.after(() => cleanup(root));
  const file = path.join(root, 'data', 'modern', modernVersion, 'cards.en.cdb');
  fs.appendFileSync(file, 'x');
  const corrupt = await start(path.join(root, 'data'));
  const result = await corrupt.call('/api/cards/search?q=alpha');
  assert.strictEqual(result.status, 503);
  assert.strictEqual(result.body.reason, 'resource_verification_failed');
  assert.strictEqual(corrupt.service.status().available, false);

  const disabled = await start(path.join(root, 'data'), {enabled: false});
  assert.strictEqual(disabled.hooks.http_request, undefined);
});

test('hot switch, failed switch and rollback never mix versions or reuse old cache entries', {skip}, async t => {
  const {root, modernVersion} = fixtureRoot();
  t.after(() => cleanup(root));
  const {call, service} = await start(path.join(root, 'data'));
  assert.strictEqual((await call('/api/cards/2001?lang=zh')).body.desc, 'modern only zh');
  assert.strictEqual((await call('/api/cards/search?q=2006')).body.total, 0);
  const before = (await call('/api/cards/1009')).body.desc;

  const next = run([FIXTURE, root, 'modern', '20260102', '2']).stdout.trim();
  assert.strictEqual(tool(root, 'activate', '--kind', 'modern', '--version', next).status, 0);
  assert.strictEqual((await call('/api/cards/2001?lang=zh')).body.desc, 'modern only zh', 'old snapshot serves until the new one is loaded');
  await service.refresh();
  assert.strictEqual((await call('/api/cards/2001?lang=zh')).body.desc, 'modern only v2 zh');
  assert.strictEqual((await call('/api/cards/search?q=2006')).body.total, 1);
  assert.strictEqual((await call('/api/cards/1009')).body.desc, before, '1103 effective text is unchanged by a modern update');
  assert.strictEqual(service.status().catalogVersion, next);

  // a pointer to a damaged version (bypassing the tool) keeps the working snapshot
  const broken = run([FIXTURE, root, 'modern', '20260103', '1']).stdout.trim();
  fs.appendFileSync(path.join(root, 'data', 'modern', broken, 'cards.ja.cdb'), 'x');
  const pointerPath = path.join(root, 'data', 'active.json');
  const pointer = JSON.parse(fs.readFileSync(pointerPath, 'utf8'));
  fs.writeFileSync(pointerPath, JSON.stringify({...pointer, modern: {current: broken, previous: next}}));
  await service.refresh();
  assert.strictEqual(service.status().catalogVersion, next);
  assert.strictEqual(service.status().error.code, 'resource_verification_failed');
  assert.strictEqual((await call('/api/cards/2001?lang=zh')).body.desc, 'modern only v2 zh');
  // the tool itself refuses the damaged version and leaves the pointer alone
  fs.writeFileSync(pointerPath, JSON.stringify(pointer));
  const refused = tool(root, 'activate', '--kind', 'modern', '--version', broken);
  assert.strictEqual(refused.status, 1);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(pointerPath, 'utf8')), pointer);

  assert.strictEqual(tool(root, 'rollback', '--kind', 'modern').status, 0);
  await service.refresh();
  assert.strictEqual(service.status().catalogVersion, modernVersion);
  assert.strictEqual((await call('/api/cards/2001?lang=zh')).body.desc, 'modern only zh', 'the cache is keyed by snapshot version');
  assert.strictEqual((await call('/api/cards/search?q=2006')).body.total, 0);

  // history switches independently
  assert.strictEqual(run([FIXTURE, root, 'history', '1103-fixture-v2', '2']).status, 0);
  assert.strictEqual(tool(root, 'activate', '--kind', 'history', '--version', '1103-fixture-v2').status, 0);
  await service.refresh();
  assert.strictEqual(service.status().poolVersion, '1103-fixture-v2');
  assert.strictEqual(service.status().catalogVersion, modernVersion);
  assert.strictEqual((await call('/api/cards/1009')).body.name, '普通卡·改');
});

test('concurrent detail reads are bounded and never block the event loop', {skip}, async t => {
  const {root} = fixtureRoot();
  t.after(() => cleanup(root));
  const {call} = await start(path.join(root, 'data'), {maxConcurrentReads: 1, maxQueuedReads: 2});
  let worstGap = 0;
  let last = Date.now();
  const timer = setInterval(() => { const now = Date.now(); worstGap = Math.max(worstGap, now - last); last = now; }, 10);
  const targets = [];
  for (const id of [1001, 1002, 1004, 1005, 1007, 1008, 1009, 2001, 2004, 2005]) {
    for (const lang of ['zh', 'ja', 'en', 'ko']) targets.push(`/api/cards/${id}?lang=${lang}`);
  }
  const results = await Promise.all(targets.map(target => call(target)));
  clearInterval(timer);
  const statuses = new Set(results.map(result => result.status));
  assert.ok([...statuses].every(status => status === 200 || status === 503), [...statuses].join());
  assert.ok(results.some(result => result.status === 200));
  const busy = results.filter(result => result.status === 503);
  assert.ok(busy.length > 0, 'the queue limit must reject overflow instead of spawning unbounded children');
  assert.ok(busy.every(result => result.body.error === 'card_search_busy'));
  assert.ok(worstGap < 400, `event loop gap ${worstGap}ms`);
  // a cached card no longer needs a reader at all
  const again = await Promise.all(Array.from({length: 20}, () => call('/api/cards/1001?lang=zh')));
  assert.ok(again.every(result => result.status === 200));
});

test('init does not touch the network or the card-catalog service', {skip}, async t => {
  const {root} = fixtureRoot();
  t.after(() => cleanup(root));
  const originalFetch = globalThis.fetch;
  let outbound = 0;
  globalThis.fetch = () => { outbound++; throw new Error('network is forbidden'); };
  t.after(() => { globalThis.fetch = originalFetch; });
  const {call} = await start(path.join(root, 'data'));
  await call('/api/cards/search?q=zzzznotacard');
  await call('/api/cards/search?q=alpha');
  assert.strictEqual(outbound, 0);
});

test('advanced search: AND keywords, effective text, filters, sorting and pagination', {skip}, async t=>{
  const {root}=fixtureRoot();t.after(()=>cleanup(root));
  const {call}=await start(path.join(root,'data'));
  const search=async params=>{
    const r=await call('/api/cards/search?'+new URLSearchParams(params));assert.equal(r.status,200,JSON.stringify(params));return r.body;
  };
  const ids=r=>r.results.map(c=>c.cardId);
  assert.deepEqual(ids(await search({q:'beast alpha',lang:'en'})),[1001]);
  assert.deepEqual(ids(await search({q:'old en',scope:'effect',lang:'en',poolOnly:'1'})),[1001]);
  assert.equal((await search({q:'new-en',scope:'effect',lang:'en',poolOnly:'1'})).total,0);
  assert.deepEqual(ids(await search({q:'alpha old-en',scope:'all',lang:'en'})),[1001]);
  const detail=(await call('/api/cards/1001?lang=en')).body;
  assert.equal(detail.activeText,'old-en');assert.equal(detail.comparisonText,'new-en');
  assert.deepEqual(ids(await search({category:'monster',race:'1',attribute:'1',levelMin:'3',levelMax:'3',atkMax:'1000',poolOnly:'1'})),[1001]);
  assert.deepEqual(ids(await search({category:'monster',atkUnknown:'1',poolOnly:'1'})),[1007]);
  assert.deepEqual(ids(await search({category:'spell',subtype:'normalSpellTrap',poolOnly:'1'})),[1002,1008,1011]);
  assert.equal((await search({q:'1001',atkMin:'2000'})).total,0);
  for(const [key,id] of [['forbidden',1002],['limited',1001],['semi',1004],['unlimited',1005],['token',1006],['outside',2001]]){
    const r=await search({status:key,browse:'1'});assert.ok(ids(r).includes(id));assert.ok(r.results.every(c=>c.status===key));
  }
  const a=await search({browse:'1',sort:'id',order:'asc',limit:'20'});
  const first=await search({browse:'1',sort:'id',order:'asc',limit:'2',page:'1'});
  const second=await search({browse:'1',sort:'id',order:'asc',limit:'2',page:'2'});
  assert.equal(first.totalPages,Math.ceil(a.total/2));assert.deepEqual([...ids(first),...ids(second)],ids(a).slice(0,4));
  const beyond=await search({browse:'1',limit:'2',page:'100'});assert.equal(beyond.total,a.total);assert.deepEqual(beyond.results,[]);
  for(const order of ['asc','desc']){
    const r=await search({browse:'1',sort:'atk',order,limit:'20'});const numbers=r.results.filter(c=>c.atk!=null&&c.atk>=0).map(c=>c.atk);
    assert.deepEqual(numbers,[...numbers].sort((a,b)=>order==='asc'?a-b:b-a));
    assert.ok(r.results.slice(numbers.length).every(c=>c.atk==null||c.atk<0));
  }
  for(const query of ['q=a&page=0','q=a&sort=garbage','q=a&attribute=3','q=a&race=3','q=a&atkMin=200&atkMax=100','q=a&defUnknown=1&defMin=0','q=a&scope=x','q=a&status=invalid','q=a&subtype=invalid']){
    assert.equal((await call('/api/cards/search?'+query)).status,400,query);
  }
});


test('audited service entry, numeric fallback and English word boundaries', {skip}, async t=>{
  const {root}=fixtureRoot();t.after(()=>cleanup(root));
  const {call,service}=await start(path.join(root,'data'));
  const ids=r=>r.results.map(c=>c.cardId);
  assert.deepEqual(ids(await service.search({query:'alpha',language:'en',limit:10})),[1001]);
  assert.equal((await service.search({query:'neverexists',language:'zh',limit:10,terms:[]})).total,0);
  await assert.rejects(service.search({query:'',language:'zh',terms:['alpha']}),RangeError);
  await assert.rejects(service.search({query:'a',page:0}),RangeError);
  assert.deepEqual(ids((await call('/api/cards/search?q=7&lang=en&poolOnly=1')).body),[1011]);
  assert.deepEqual(ids(await service.search({query:'500',scope:'all',language:'en',poolOnly:true})),[1011]);
  assert.deepEqual(ids(await service.search({query:'end phase',scope:'effect',language:'en',poolOnly:true})),[1011]);
  assert.equal((await service.search({query:'end',scope:'effect',language:'en',poolOnly:true})).results.some(c=>c.cardId===1004),false);
  assert.equal((await service.search({query:'1001',scope:'name',language:'en'})).results[0].cardId,1001);
  assert.equal((await service.search({query:'1001',scope:'all',language:'en'})).results[0].cardId,1001);
});

test('manual refresh bypasses retry backoff after the same pointer is repaired', {skip}, async t=>{
  const {root,modernVersion}=fixtureRoot();t.after(()=>cleanup(root));
  const file=path.join(root,'data','modern',modernVersion,'cards.en.cdb');
  const original=fs.readFileSync(file);fs.appendFileSync(file,'bad');
  const {service}=await start(path.join(root,'data'));
  assert.equal(service.status().available,false);
  fs.writeFileSync(file,original);
  await service.refresh({force:false});assert.equal(service.status().available,false);
  await service.refresh();assert.equal(service.status().available,true);
  assert.equal((await service.search({query:'alpha'})).total,1);
});

test('detail singleflight coalesces aliases and fallback languages and releases failures', async t=>{
  const {createDetailCache,getCardDetail}=require('./lib/search');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lookup-flight-'));t.after(()=>cleanup(dir));
  const file=path.join(dir,'cards.cdb');fs.writeFileSync(file,'x');
  const card={id:1,names:{en:'Name'},type:33,zone:'monster',inPool:true,limit:3,deckEligible:true,stats:{}};
  const snapshot={id:'v1',poolVersion:'v1',catalogVersion:'modern',byRaw:new Map([[1,1],[2,1]]),cards:new Map([[1,card]]),paths:{history:{en:file}},sizes:{[file]:1}};
  const cache=createDetailCache(2);
  let reads=0,fail=true;
  const reader={async readCard(){reads++;await new Promise(r=>setTimeout(r,20));if(fail)throw new Error('transient');return {type:33,atk:1000,def:1000,level:4,desc:'effect'};}};
  const requests=()=>Array.from({length:24},(_,i)=>getCardDetail(snapshot,{reader,cache},i%2?2:1,i%2?'zh':'en'));
  const errors=await Promise.allSettled(requests());assert.equal(reads,1);assert.ok(errors.every(x=>x.status==='rejected'));
  fail=false;const results=await Promise.all(requests());assert.equal(reads,2);assert.equal(results[1].queriedId,2);assert.equal(results[1].textFallback,true);
  await Promise.all(requests());assert.equal(reads,2);
});

test('worker search queue is bounded and concurrent search/detail remain usable', {skip}, async t=>{
  const {root}=fixtureRoot();t.after(()=>cleanup(root));
  const {service}=await start(path.join(root,'data'));
  const requests=Array.from({length:64},()=>service.search({browse:true,sort:'name',language:'en'}));
  const results=await Promise.allSettled(requests);
  assert.ok(results.some(r=>r.status==='fulfilled'));
  assert.ok(results.some(r=>r.status==='rejected'&&r.reason.code==='busy'));
  assert.ok(results.every(r=>r.status==='fulfilled'||r.reason.code==='busy'));
  assert.equal((await service.detail(1001,'en')).cardId,1001);
  assert.equal((await service.search({query:'alpha'})).total,1);
});

test('worker starts lazily, terminates when idle and respawns transparently', {skip}, async t=>{
  const {root}=fixtureRoot();t.after(()=>cleanup(root));
  const {service}=await start(path.join(root,'data'),{idleTimeoutMs:120});
  assert.equal(service.status().available,true);
  assert.equal(service.status().workerActive,false);
  assert.equal((await service.search({query:'alpha'})).total,1);
  assert.equal(service.status().workerActive,true);
  await new Promise(resolve=>setTimeout(resolve,350));
  assert.equal(service.status().workerActive,false);
  assert.equal(service.status().available,true);
  assert.equal((await service.detail(1001,'en')).cardId,1001);
  assert.equal(service.status().workerActive,true);
});

test('integrity verification rejects same-size CDB tampering and banlist edits', {skip}, async t=>{
  const {root,modernVersion}=fixtureRoot();t.after(()=>cleanup(root));
  const cdbPath=path.join(root,'data','modern',modernVersion,'cards.en.cdb');
  const origCdb=fs.readFileSync(cdbPath);
  const tampered=Buffer.from(origCdb);
  tampered[tampered.length-1]^=0xff;
  fs.writeFileSync(cdbPath,tampered);
  const s1=await start(path.join(root,'data'));
  assert.equal(s1.service.status().available,false);
  assert.equal(s1.service.status().error.code,'resource_verification_failed');
  fs.writeFileSync(cdbPath,origCdb);
  await s1.service.refresh();
  assert.equal(s1.service.status().available,true);

  const lfPath=path.join(root,'data','history','1103-fixture-v1','lflist.conf');
  const origLf=fs.readFileSync(lfPath);
  fs.writeFileSync(lfPath,origLf.toString('utf8')+'\n# edited\n');
  await s1.service.refresh();
  assert.equal(s1.service.status().error.code,'resource_verification_failed');
  assert.equal(s1.service.status().catalogVersion,modernVersion,'keeps previous working version when verification fails');
  fs.writeFileSync(lfPath,origLf);
});

test('worker reload failure keeps previous version and cache intact', {skip}, async t=>{
  const {root,modernVersion}=fixtureRoot();t.after(()=>cleanup(root));
  const {createWorkerService}=require('./lib/worker-service');
  const stubWorker=path.join(root,'fail-reload-worker.js');
  fs.writeFileSync(stubWorker,`
    const {parentPort, workerData} = require('node:worker_threads');
    const {openSqliteReadOnly, searchIndex} = require(${JSON.stringify(path.join(__dirname,'lib','sqlite-index.js'))});
    let indexInfo = workerData.indexInfo;
    let db = openSqliteReadOnly(indexInfo.indexPath);
    parentPort.on('message', msg => {
      try {
        if (msg.op === 'reload') throw Object.assign(new Error('simulated_reload_failure'), {code: 'reload_failed'});
        if (msg.op === 'search') parentPort.postMessage({type: 'result', id: msg.id, value: searchIndex(db, indexInfo, msg.args)});
      } catch (err) {
        parentPort.postMessage({type: 'result', id: msg.id, error: {code: err.code || 'err', message: err.message, range: false, reason: null}});
      }
    });
  `);
  const service=createWorkerService({
    dataDir:path.join(root,'data'),
    config:{reloadIntervalSeconds:30,maxConcurrentReads:3,maxQueuedReads:30,readTimeoutMs:4000,detailCacheEntries:50,idleTimeoutMs:300000},
    log:silent,
    workerPath:stubWorker
  });
  startedServices.push(service);
  await service.refresh();
  assert.equal(service.status().catalogVersion,modernVersion);
  assert.equal((await service.search({query:'alpha'})).total,1);
  assert.equal(service.status().workerActive,true);

  const next=run([FIXTURE,root,'modern','20260102','2']).stdout.trim();
  assert.equal(tool(root,'activate','--kind','modern','--version',next).status,0);
  await service.refresh();
  assert.equal(service.status().catalogVersion,modernVersion,'main thread must stay on old version when worker reload fails');
  assert.equal(service.status().error.code,'reload_failed');
  assert.equal((await service.search({query:'alpha'})).total,1);
});
