'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const assetContentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8'
};

// Only these public ruling snapshots may be served as JSON. Other assets
// retain their existing CSS/JS allowlist.
const rulingAssets = new Set([
  'rulings-manifest.json', 'rulings-zh.json', 'rulings-en.json',
  'rulings-ja.json', 'rulings-ko.json'
]);
const rulingAssetLimit = 5 * 1024 * 1024;

const json = (response, value) => {
  response.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
  response.end(JSON.stringify(value));
};
const safelySendJson = async (api, response, operation) => {
  try {
    json(response, await operation());
  } catch (error) {
    api.log.warn({err: error}, 'Ladder web request failed');
    response.writeHead(500, {'Content-Type': 'application/json; charset=utf-8'});
    response.end(JSON.stringify({error: 'Request failed.'}));
  }
};
// Lazy statistics expose only coarse retryable codes, never database details.
const sendStatistics = async (api, response, operation, label) => {
  response.setHeader?.('Cache-Control', 'no-store');
  try {
    json(response, await operation());
  } catch (error) {
    const status = [400, 429, 503].includes(error.statusCode) ? error.statusCode : 500;
    if (status === 500) api.log.warn({err: error}, label);
    const code = status === 400 ? 'invalid_request' : status === 429 ? 'statistics_busy' : status === 503 ? 'statistics_unavailable' : 'request_failed';
    response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
    response.end(JSON.stringify({error: code}));
  }
};
const readJsonBody = (request, limit = 4096) => new Promise((resolve, reject) => {
  let size = 0;
  const chunks = [];
  request.on('data', chunk => {
    size += chunk.length;
    if (size > limit) {
      reject(Object.assign(new Error('Request body is too large.'), {statusCode: 413}));
      request.destroy();
    } else chunks.push(chunk);
  });
  request.on('end', () => {
    try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
    catch (error) { reject(Object.assign(new Error('Invalid JSON body.'), {statusCode: 400})); }
  });
  request.on('error', reject);
});
const loadExampleDecks = filename => {
  const source = JSON.parse(fs.readFileSync(filename, 'utf8'));
  const groups = (source.groups || []).map(group => ({
    id: String(group.id || ''),
    name: group.name || {},
    decks: (group.decks || []).map(deck => {
      const configured = String(deck.file || '');
      const safe = path.basename(configured);
      if (!safe || safe !== configured || !safe.toLowerCase().endsWith('.ydk')) {
        throw new Error(`Invalid example deck filename: ${configured}`);
      }
      return {file: safe, name: deck.name || {}};
    })
  }));
  return {version: source.version || null, lastUpdated: source.lastUpdated || null, groups};
};

module.exports.init = api => {
  const analytics = api.get('ladderAnalytics');
  const usage = api.get('ladderUsageAnalytics');
  const classifier = api.get('deckClassifier');
  const unavailable = Object.entries({ladderAnalytics: analytics, ladderUsageAnalytics: usage, deckClassifier: classifier})
    .filter(([, service]) => !service).map(([name]) => name);
  // Loaded modules may intentionally provide no services when the database is off.
  if (unavailable.length) {
    api.log.warn({services: unavailable}, 'Ladder web inactive: required services are unavailable');
    return;
  }
  const routes = JSON.parse(fs.readFileSync(path.resolve(api.rootDir, api.config.routesFile), 'utf8'));
  const webRoot = path.join(api.rootDir, 'web');
  const assetRoot = path.join(webRoot, 'assets');
  // Metadata-only validation cache (ino/size/mtime/ctime + ETag, <1 KiB total for 5 files).
  const rulingAssetCache = new Map();
  api.hook('http_request', async (request, response, url) => {
    if (request.method === 'POST' && ['/api/ladder/player', '/api/ladder/player/deck', '/api/ladder/player/stats'].includes(url.pathname)) {
      response.setHeader?.('Cache-Control', 'no-store');
      try {
        const body = await readJsonBody(request);
        const query = {player: body.player, month: body.month, page: body.page, matchId: body.matchId, side: body.side, scope: body.scope};
        if (url.pathname.endsWith('/stats')) {
          const result = await analytics.profileStats(query, body.password);
          response.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
          response.end(JSON.stringify(result));
        } else if (url.pathname.endsWith('/deck')) {
          const deck = await analytics.profileDeck(query, body.password);
          if (!deck) {
            response.writeHead(404, {'Content-Type': 'application/json; charset=utf-8'});
            response.end(JSON.stringify({error: 'Deck is unavailable.'}));
          } else {
            response.writeHead(200, {
              'Content-Type': 'application/octet-stream',
              'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(deck.filename)}`,
              'Cache-Control': 'no-store'
            });
            response.end(deck.contents);
          }
        } else {
          const result = await analytics.profile(query, body.password);
          response.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
          response.end(JSON.stringify(result));
        }
      } catch (error) {
        api.log.warn({err: error}, 'Player statistics request failed');
        response.writeHead(error.statusCode || 500, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
        response.end(JSON.stringify({error: error.statusCode ? error.message : 'Request failed.', code: error.code || undefined}));
      }
      return true;
    }
    if (url.pathname === '/api/ladder/rating-preview' && request.method === 'POST') {
      // Calculator what-if: the server runs the settlement formula so the page
      // never keeps its own copy. Only 400 codes are passed through.
      response.setHeader?.('Cache-Control', 'no-store');
      try {
        if (typeof analytics?.ratingPreview !== 'function') throw Object.assign(new Error('Unavailable.'), {statusCode: 503});
        const body = await readJsonBody(request, 1024);
        json(response, await analytics.ratingPreview([body.playerA, body.playerB]));
      } catch (error) {
        const status = [400, 413, 503].includes(error.statusCode) ? error.statusCode : 500;
        if (status === 500) api.log.warn({err: error}, 'Rating preview request failed');
        const code = status === 400 ? (['invalid_player', 'same_player'].includes(error.code) ? error.code : 'invalid_request')
          : status === 413 ? 'invalid_request' : status === 503 ? 'unavailable' : 'request_failed';
        response.writeHead(status === 413 ? 400 : status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
        response.end(JSON.stringify({error: code}));
      }
      return true;
    }
    if (request.method !== 'GET') return false;
    if (url.pathname === '/api/ladder/streaks') {
      response.setHeader('Cache-Control', 'no-store');
      await safelySendJson(api, response, () => analytics.recentWinStreaks());
      return true;
    }
    if (url.pathname.startsWith('/assets/')) {
      let requested;
      try { requested = decodeURIComponent(url.pathname.slice('/assets/'.length)); }
      catch (error) { requested = ''; }
      const filename = path.basename(requested);
      const rulingAsset = rulingAssets.has(filename);
      const contentType = rulingAsset ? 'application/json; charset=utf-8' : assetContentTypes[path.extname(filename).toLowerCase()];
      if (!filename || filename !== requested || !contentType) {
        response.writeHead(400, {'Content-Type': 'text/plain; charset=utf-8'});
        response.end('Bad asset filename.');
        return true;
      }
      try {
        const assetPath = path.join(assetRoot, filename);
        let contents;
        let etag = null;
        if (rulingAsset) {
          // Read one bounded snapshot from a single handle, even during replacement.
          const handle = await fs.promises.open(assetPath, 'r');
          try {
            const stat = await handle.stat();
            const size = stat.size;
            if (size > rulingAssetLimit) throw new Error('Oversized ruling asset');
            const cached = rulingAssetCache.get(filename);
            const cacheHit = cached &&
              cached.ino === stat.ino &&
              cached.size === size &&
              cached.mtimeMs === stat.mtimeMs &&
              cached.ctimeMs === stat.ctimeMs;
            if (cacheHit) {
              etag = cached.etag;
              const ifNoneMatch = request.headers?.['if-none-match'];
              if (ifNoneMatch && String(ifNoneMatch).split(',').some(tag => tag.trim() === etag || tag.trim() === '*')) {
                response.writeHead(304, {'Cache-Control': 'no-cache', 'ETag': etag});
                response.end();
                return true;
              }
            }
            const buffer = Buffer.alloc(size + 1);
            let read = 0;
            while (read < buffer.length) {
              const result = await handle.read(buffer, read, buffer.length - read, read);
              if (!result.bytesRead) break;
              read += result.bytesRead;
            }
            if (read !== size) throw new Error('Ruling asset changed while reading');
            contents = buffer.subarray(0, read);
            if (!cacheHit) {
              JSON.parse(contents.toString('utf8'));
              etag = '"' + crypto.createHash('sha256').update(contents).digest('hex').slice(0, 16) + '"';
              rulingAssetCache.set(filename, {ino: stat.ino, size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, etag});
            }
          } finally {
            await handle.close();
          }
        } else {
          contents = await fs.promises.readFile(assetPath);
        }
        const headers = {'Content-Type': contentType};
        if (rulingAsset) {
          headers['Cache-Control'] = 'no-cache';
          if (etag) headers['ETag'] = etag;
        }
        if (filename === 'web-client-config.js') headers['Cache-Control'] = 'no-store';
        response.writeHead(200, headers);
        response.end(contents);
      } catch (error) {
        if (rulingAsset) {
          rulingAssetCache.delete(filename);
          const missing = error.code === 'ENOENT';
          response.writeHead(missing ? 404 : 503, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
          response.end(JSON.stringify({error: missing ? 'rulings_not_found' : 'rulings_unavailable'}));
        } else {
          response.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'});
          response.end('Asset not found.');
        }
      }
      return true;
    }
    if (url.pathname === '/api/ladder') {
      await safelySendJson(api, response, () => analytics.ranking(url.query));
      return true;
    }
    if (url.pathname === '/api/ladder-config') {
      response.setHeader?.('Cache-Control', 'no-store');
      json(response, {rankingBasis: analytics ? analytics.rankingBasis() : 'points', rating: analytics?.ratingRules?.() || null});
      return true;
    }
    if (url.pathname === '/api/example-decks') {
      await safelySendJson(api, response, () => loadExampleDecks(path.resolve(api.rootDir, api.config.exampleDecksFile)));
      return true;
    }
    if (url.pathname === '/api/ladder-deck-stats') {
      await safelySendJson(api, response, () => analytics.deckStats(url.query));
      return true;
    }
    // Like deck card usage below, this stays on an already permitted desktop GET path.
    if (url.pathname === '/api/ladder/usage/cards' && url.query.view === 'deck-distribution') {
      await sendStatistics(api, response, () => usage.cardDeckUsage(url.query), 'Card deck distribution request failed');
      return true;
    }
    if (url.pathname === '/api/ladder/usage/cards') {
      await safelySendJson(api, response, () => usage.cardUsage(url.query));
      return true;
    }
    if (url.pathname === '/api/ladder/usage/decks') {
      await safelySendJson(api, response, () => usage.deckUsage(url.query));
      return true;
    }
    if (url.pathname === '/api/ladder/deck-search') {
      json(response, {decks: usage.searchDecks(url.query)});
      return true;
    }
    if (url.pathname === '/api/ladder/deck-detail' && url.query.view !== 'card-usage') {
      await safelySendJson(api, response, () => usage.deckDetail(url.query));
      return true;
    }
    // Keep the read-only, lazy query inside the bridge's existing exact GET
    // permission so signed page updates also work with the released v0.2.0 app.
    if (url.pathname === '/api/ladder/deck-detail' && url.query.view === 'card-usage') {
      await sendStatistics(api, response, () => usage.deckCardUsage(url.query), 'Deck card statistics request failed');
      return true;
    }
    if (url.pathname === '/api/ladder/deck-template') {
      const template = classifier?.getTemplate?.(url.query.deckTypeId, url.query.filename);
      if (!template) {
        response.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'});
        response.end('Deck template not found.');
      } else {
        response.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': `attachment; filename="${template.filename}"`,
          'Cache-Control': 'public, max-age=300'
        });
        response.end(template.contents);
      }
      return true;
    }
    const page = routes[url.pathname];
    if (page) {
      const filename = path.resolve(api.rootDir, page);
      try {
        // Read first so a missing/misconfigured file can still return a clean
        // 404 instead of attempting to replace headers already sent as 200.
        const contents = await fs.promises.readFile(filename);
        const headers = {'Content-Type': 'text/html; charset=utf-8'};
        if (url.pathname === '/rulings.html') headers['Cache-Control'] = 'no-cache';
        response.writeHead(200, headers);
        response.end(contents);
      } catch (error) {
        response.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'});
        response.end(`Web page not found: ${path.basename(filename)}`);
      }
      return true;
    }
    if (url.pathname.startsWith('/example_decks/')) {
      const filename = path.basename(decodeURIComponent(url.pathname.slice('/example_decks/'.length)));
      if (!filename.toLowerCase().endsWith('.ydk')) return false;
      try {
        response.writeHead(200, {'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment'});
        response.end(await fs.promises.readFile(path.join(webRoot, 'example_decks', filename)));
      } catch (error) {
        response.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'});
        response.end('Deck not found.');
      }
      return true;
    }
    return false;
  });
};

module.exports._test = {loadExampleDecks, readJsonBody};
