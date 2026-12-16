'use strict';

const fs = require('fs');
const {LANGUAGES, normalizeName, parseCardId, pickName} = require('./normalize');
const {matchesFilters,compareMatches,status} = require('./query');
const {splitText} = require('./text');

const TYPE_PENDULUM = 0x1000000;
const TYPE_LINK = 0x4000000;
const FALLBACK_ORDER = ['zh', 'en', 'ja', 'ko'];

function toResult(card, language, queriedId) {
  const {name, nameLanguage} = pickName(card.names, language, card.id);
  const result = {
    cardId: card.id, name, nameLanguage, names: {...card.names}, zone: card.zone, type: card.type,
    inPool: card.inPool, limit: card.limit, hasErrataNotice: card.hasErrataNotice, deckEligible: card.deckEligible,
    relatedPoolCardId: card.relatedPoolCardId, status: status(card), ...card.stats,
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
function searchCards(snapshot, options) {
  const {query, language, poolOnly, limit, page=1, scope='name', terms=[]}=options;
  const idQuery = scope !== 'effect' ? parseCardId(query) : null;
  const matches = [];
  const eligible = card => card && (!poolOnly || card.inPool) && matchesFilters(card,options);
  if (idQuery !== null) {
    const card = snapshot.cards.get(snapshot.byRaw.get(idQuery));
    if (eligible(card)) matches.push({card, rank: 0, queriedId: idQuery});
  } else {
    const text=normalizeName(query);
    for (const card of snapshot.cards.values()) {
      if (card.numericOnly || !eligible(card)) continue;
      if (!query) {matches.push({card,rank:0});continue;}
      const whole=scope==='effect'?-1:rankCard(card,text,language,false);
      if (whole>=0) {matches.push({card,rank:whole});continue;}
      const textLanguage=[language,...FALLBACK_ORDER].find(l=>card.names[l] && card.effects[l]!=null);
      const effect=card.effects[textLanguage]||'';
      let rank=0;
      let ok=true;
      for(const term of terms) {
        const nameRank=scope==='effect'?-1:rankCard(card,term,language,false);
        if(nameRank>=0) rank=Math.max(rank,nameRank);
        else if(scope!=='name' && effect.includes(term)) rank=Math.max(rank,4);
        else {ok=false;break;}
      }
      if(ok) matches.push({card,rank:Math.max(3,rank)});
    }
  }
  matches.sort(compareMatches(options,language,card=>pickName(card.names,language,card.id).name));
  const total=matches.length, offset=(page-1)*limit;
  const results=matches.slice(offset,offset+limit).map(match=>toResult(match.card,language,match.queriedId));
  const emptyReason=total?null:poolOnly?'no_pool_match':'not_in_local_catalog';
  return {query,lang:language,poolOnly:Boolean(poolOnly),scope,sort:options.sort,order:options.order,source:'local',
    total,page,pageSize:limit,totalPages:Math.ceil(total/limit),results,emptyReason,
    catalogVersion:snapshot.catalogVersion,poolVersion:snapshot.poolVersion};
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
    Object.assign(detail, splitText(card.inPool ? detail.desc : '' ));
    if (!card.inPool) detail.activeText = detail.desc;
    cache.set(key, detail);
  }
  return {
    ...toResult(card, language, rawId), ...detail, lang: language, textFallback: detail.textLanguage !== language,
    catalogVersion: snapshot.catalogVersion, poolVersion: snapshot.poolVersion
  };
}

module.exports = {searchCards, getCardDetail, createDetailCache, toResult, decodeRow};
