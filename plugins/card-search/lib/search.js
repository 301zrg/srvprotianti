'use strict';

const fs = require('fs');
const {LANGUAGES, normalizeName, parseCardId, pickName} = require('./normalize');

const TYPE_PENDULUM = 0x1000000;
const TYPE_LINK = 0x4000000;
const FALLBACK_ORDER = ['zh', 'en', 'ja', 'ko'];

function toResult(card, language, queriedId) {
  const {name, nameLanguage} = pickName(card.names, language, card.id);
  const result = {
    cardId: card.id, name, nameLanguage, names: {...card.names}, zone: card.zone, type: card.type,
    inPool: card.inPool, limit: card.limit, hasErrataNotice: card.hasErrataNotice, deckEligible: card.deckEligible,
    relatedPoolCardId: card.relatedPoolCardId,
    ygocdbUrl: `https://ygocdb.com/card/${card.id}`
  };
  if (queriedId !== undefined && queriedId !== card.id) result.queriedId = queriedId;
  return result;
}

// 0 exact full name in any language, 1 prefix of the requested language, 2 prefix of another
// language, 3 substring; -1 no match. Numeric queries only ever use the exact rule.
function rankCard(card, text, language, exactOnly) {
  let best = -1;
  const consider = rank => { if (best === -1 || rank < best) best = rank; };
  for (const current of LANGUAGES) {
    for (const name of card.norm[current]) {
      if (name === text) return 0;
      if (exactOnly) continue;
      if (name.startsWith(text)) consider(current === language ? 1 : 2);
      else if (name.includes(text)) consider(3);
    }
  }
  return best;
}

// `query` is already validated and trimmed. Throws RangeError('empty_query') when the
// normalized text is empty (punctuation only) so the caller can answer 400.
function searchCards(snapshot, {query, language, poolOnly, limit}) {
  const idQuery = parseCardId(query);
  const matches = [];
  const seen = new Set();
  if (idQuery !== null) {
    const canonical = snapshot.byRaw.get(idQuery);
    const card = canonical === undefined ? null : snapshot.cards.get(canonical);
    if (card && (!poolOnly || card.inPool)) {
      matches.push({card, rank: 0, queriedId: idQuery});
      seen.add(card.id);
    }
  }
  const text = normalizeName(query);
  if (!text) throw new RangeError('empty_query');
  for (const card of snapshot.cards.values()) {
    if (idQuery !== null || card.numericOnly || seen.has(card.id) || (poolOnly && !card.inPool)) continue;
    const rank = rankCard(card, text, language, idQuery !== null);
    if (rank >= 0) matches.push({card, rank});
  }
  matches.sort((a, b) => a.rank - b.rank || Number(b.card.inPool) - Number(a.card.inPool) || a.card.id - b.card.id);
  const results = matches.slice(0, limit).map(match => toResult(match.card, language, match.queriedId));
  let emptyReason = null;
  if (!matches.length) emptyReason = poolOnly ? 'no_pool_match' : 'not_in_local_catalog';
  return {
    query, lang: language, poolOnly: Boolean(poolOnly), source: 'local', total: matches.length, results, emptyReason,
    catalogVersion: snapshot.catalogVersion, poolVersion: snapshot.poolVersion
  };
}

function decodeRow(row) {
  const type = Number(row.type) || 0;
  const monster = (type & 0x1) !== 0;
  const link = (type & TYPE_LINK) !== 0;
  const pendulum = (type & TYPE_PENDULUM) !== 0;
  const level = Number(row.level) || 0;
  return {
    atk: monster ? row.atk : null,
    def: monster && !link ? row.def : null,
    linkMarker: monster && link ? row.def : null,
    level: monster ? level & 0xff : null,
    lscale: monster && pendulum ? (level >>> 24) & 0xff : null,
    rscale: monster && pendulum ? (level >>> 16) & 0xff : null,
    race: monster ? row.race : null,
    attribute: monster ? row.attribute : null
  };
}

function createDetailCache(capacity) {
  const entries = new Map();
  return {
    get(key) {
      if (!entries.has(key)) return undefined;
      const value = entries.get(key);
      entries.delete(key);
      entries.set(key, value);
      return value;
    },
    set(key, value) {
      entries.delete(key);
      entries.set(key, value);
      while (entries.size > capacity) entries.delete(entries.keys().next().value);
    },
    get size() { return entries.size; }
  };
}

// Pool cards read the 1103 history database, everything else the modern one. The
// language is chosen from the in-memory index so a missing row never costs a second read.
async function getCardDetail(snapshot, {reader, cache}, rawId, language) {
  const canonical = snapshot.byRaw.get(rawId);
  if (canonical === undefined) return null;
  const card = snapshot.cards.get(canonical);
  const order = [language, ...FALLBACK_ORDER.filter(item => item !== language)];
  const textLanguage = order.find(item => card.names[item]) || order[0];
  const key = `${snapshot.id}|${canonical}|${textLanguage}`;
  let detail = cache.get(key);
  if (!detail) {
    const filename = (card.inPool ? snapshot.paths.history : snapshot.paths.modern)[textLanguage];
    // A replaced file is never read: the size must still match the verified manifest.
    const stat = await fs.promises.stat(filename);
    if (stat.size !== snapshot.sizes[filename]) throw Object.assign(new Error('resource_changed'), {code: 'resource_changed'});
    const row = await reader.readCard(filename, canonical);
    if (!row) return null;
    detail = {...decodeRow(row), textLanguage, desc: String(row.desc ?? '').replace(/\r\n?/g, '\n'),
      textSource: card.inPool ? 'history' : 'modern', textVersion: card.inPool ? snapshot.poolVersion : snapshot.catalogVersion};
    cache.set(key, detail);
  }
  return {
    ...toResult(card, language, rawId), ...detail, lang: language, textFallback: detail.textLanguage !== language,
    catalogVersion: snapshot.catalogVersion, poolVersion: snapshot.poolVersion
  };
}

module.exports = {searchCards, getCardDetail, createDetailCache, toResult, decodeRow};
