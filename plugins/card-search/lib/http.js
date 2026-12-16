'use strict';

const {LANGUAGES, parseCardId} = require('./normalize');
const {searchCards, getCardDetail} = require('./search');
const {parseOptions} = require('./query');

const JSON_HEADERS = {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'};

function send(response, status, body, extraHeaders) {
  response.writeHead(status, {...JSON_HEADERS, ...extraHeaders});
  response.end(JSON.stringify(body));
}

// Query string from the raw request when available so repeated parameters can be refused;
// the host's own url.query keeps only the last value of a repeated key.
function readParams(request, url) {
  if (typeof request.url === 'string') {
    const parsed = new URL(request.url, 'http://localhost');
    const params = Object.create(null);
    for (const key of new Set(parsed.searchParams.keys())) {
      const values = parsed.searchParams.getAll(key);
      params[key] = values.length === 1 ? values[0] : values;
    }
    return params;
  }
  return {...(url.query || {})};
}

function createHandler({manager, reader, cache, log}) {
  const unavailable = response => send(response, 503, {error: 'card_pool_unavailable', reason: manager.status().error?.code ?? null});

  return async function handle(request, response, url) {
    const detailMatch = /^\/api\/cards\/([^/]+)$/.exec(url.pathname || '');
    const isSearch = url.pathname === '/api/cards/search';
    if (!isSearch && !detailMatch) return false;
    if (request.method !== 'GET') {
      send(response, 405, {error: 'method_not_allowed'}, {Allow: 'GET'});
      return true;
    }
    try {
      const params = readParams(request, url);
      if (Object.values(params).some(value => typeof value !== 'string')) {
        send(response, 400, {error: 'invalid_query'});
        return true;
      }
      const language = LANGUAGES.includes(params.lang) ? params.lang : 'zh';
      if (isSearch) {
        let options;
        try {options = parseOptions(params);} catch(error) {if(error instanceof RangeError) {send(response,400,{error:'invalid_query'});return true;} throw error;}
        const poolOnly = params.poolOnly === '1';
        const limit = /^\d{1,3}$/.test(params.limit ?? '') && Number(params.limit) >= 1 && Number(params.limit) <= 20 ? Number(params.limit) : 10;
        const snapshot = manager.snapshot();
        if (!snapshot) { unavailable(response); return true; }
        try {
          send(response, 200, searchCards(snapshot, {...options, language, poolOnly, limit}));
        } catch (error) {
          if (error instanceof RangeError) send(response, 400, {error: 'invalid_query'});
          else throw error;
        }
        return true;
      }
      const id = parseCardId(detailMatch[1]);
      if (id === null) { send(response, 400, {error: 'invalid_card_id'}); return true; }
      const snapshot = manager.snapshot();
      if (!snapshot) { unavailable(response); return true; }
      const detail = await getCardDetail(snapshot, {reader, cache}, id, language);
      if (!detail) send(response, 404, {error: 'card_not_found', localOnly: true});
      else send(response, 200, detail);
    } catch (error) {
      if (error.code === 'busy') send(response, 503, {error: 'card_search_busy'}, {'Retry-After': '1'});
      else if (['timeout', 'sqlite_unavailable', 'verification_failed', 'reader_failed', 'spawn_failed', 'output_too_large',
        'resource_changed', 'ENOENT'].includes(error.code)) {
        log.warn({err: error}, 'Card search resource read failed');
        send(response, 503, {error: 'card_pool_unavailable', reason: error.code});
      } else {
        log.warn({err: error}, 'Card search request failed');
        send(response, 500, {error: 'request_failed'});
      }
    }
    return true;
  };
}

module.exports = {createHandler, readParams};
