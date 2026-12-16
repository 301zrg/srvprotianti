'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const plugin = require('../index');

test('rule reference uses fixed read-only static routes and does not affect existing pages', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rulings-routes-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const assets = path.join(root, 'web', 'assets');
  fs.mkdirSync(assets, {recursive: true});
  const routes = require('../routes.json');
  fs.writeFileSync(path.join(root, 'routes.json'), JSON.stringify(routes));
  for (const file of new Set(Object.values(routes))) fs.copyFileSync(path.join(__dirname, '..', file), path.join(root, file));
  fs.writeFileSync(path.join(assets, 'site-shell.js'), 'existing JS');
  fs.writeFileSync(path.join(assets, 'web-client-config.js'), 'existing config');
  fs.writeFileSync(path.join(assets, 'private.json'), '{"private":true}');
  let handler;
  plugin.init({
    rootDir: root, config: {routesFile: 'routes.json'},
    get: () => ({}), log: {warn() {}},
    hook: (name, fn) => { if (name === 'http_request') handler = fn; }
  });
  async function call(pathname, method = 'GET') {
    const response = {
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      end(body) { this.body = String(body); }
    };
    response.handled = await handler({method}, response, {pathname, query: {}});
    return response;
  }
  for (const pathname of Object.keys(routes)) {
    const result = await call(pathname);
    assert.equal(result.status, 200, pathname);
    assert.equal(result.headers['Content-Type'], 'text/html; charset=utf-8');
  }
  const page = await call('/rulings.html');
  assert.equal(page.headers['Cache-Control'], 'no-cache');
  for (const language of ['zh','en','ja','ko']) assert.match(page.body, new RegExp('lang="' + language + '"'));
  for (const file of ['rulings-manifest.json', ...['zh','en','ja','ko'].map(lang => 'rulings-' + lang + '.json')]) {
    const url = '/assets/' + file;
    assert.equal((await call(url)).status, 404);
    const target = path.join(assets, file);
    fs.writeFileSync(target, '{"revision":1}');
    const initial = await call(url);
    assert.equal(initial.status, 200);
    assert.equal(initial.headers['Content-Type'], 'application/json; charset=utf-8');
    assert.equal(initial.headers['Cache-Control'], 'no-cache');
    assert.deepEqual(JSON.parse(initial.body), {revision: 1});
    fs.writeFileSync(target + '.tmp', '{"revision":2}');
    fs.renameSync(target + '.tmp', target);
    assert.deepEqual(JSON.parse((await call(url)).body), {revision: 2});
    assert.equal((await call(url, 'POST')).handled, false);
    fs.writeFileSync(target, '{');
    assert.equal((await call(url)).status, 503);
    assert.equal((await call(url)).headers['Cache-Control'], 'no-store');
  }
  fs.writeFileSync(path.join(assets, 'rulings-zh.json'), Buffer.alloc(5*1024*1024+1));
  assert.equal((await call('/assets/rulings-zh.json')).status, 503);
  for (const pathname of ['/assets/private.json','/assets/rulings-xx.json','/assets/..%2frulings-zh.json','/assets/sub%5crulings-zh.json','/assets/%ZZ']) {
    assert.equal((await call(pathname)).status, 400, pathname);
  }
  assert.equal((await call('/assets/site-shell.js')).body, 'existing JS');
  assert.equal((await call('/assets/web-client-config.js')).headers['Cache-Control'], 'no-store');
  assert.equal((await call('/not-a-page')).handled, false);
  assert.equal((await call('/rulings.html','POST')).handled, false);
  fs.unlinkSync(path.join(root, 'web', 'rulings.html'));
  assert.equal((await call('/rulings.html')).status, 404);
});
