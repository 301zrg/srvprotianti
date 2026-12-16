'use strict';

const fs = require('fs');
const {LANGUAGES, normalizeName, parseCardId, pickName, effectMatches} = require('./normalize');
const {parseOptions,matchesFilters,compareMatches,status} = require('./query');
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
// language, 3 substring; -1 no match.
function rankCard(card, text, language) {
  let best = -1;
  const consider = rank => { if (best === -1 || rank < best) best = rank; };
  for (const current of LANGUAGES) {
    for (const name of card.norm[current]) {
      if (name === text) return 0;
      if (name.startsWith(text)) consider(current === language ? 1 : 2);
      else if (name.includes(text)) consider(3);
    }
  }
  return best;
}

// Every entry (including direct service calls) uses the same validation.
function searchCards(snapshot, input) {
  const options=parseOptions(input);
  const {query, language, poolOnly, limit, page, scope, terms, effectTerms}=options;
  const idQuery = scope !== 'effect' ? parseCardId(query) : null;
  const matches = [];
  const eligible = card => card && (!poolOnly || card.inPool) && matchesFilters(card,options);
  const exact = idQuery===null?null:snapshot.cards.get(snapshot.byRaw.get(idQuery));
  if (eligible(exact)) matches.push({card:exact,rank:-1,queriedId:idQuery});
  // A known raw ID in name-only mode is unambiguous, including an excluded pool ID.
  // Unknown numeric strings fall back to name search; all mode searches effects too.
  if (!exact || scope==='all') {
    const text=normalizeName(query);
    for (const card of snapshot.cards.values()) {
      if (card===exact || card.numericOnly || !eligible(card)) continue;
      if (!query) {matches.push({card,rank:0});continue;}
      const whole=scope==='effect'?-1:rankCard(card,text,language);
      if (whole>=0) {matches.push({card,rank:whole});continue;}
      const textLanguage=[language,...FALLBACK_ORDER].find(l=>card.names[l] && card.effects[l]!=null);
      const effect=card.effects[textLanguage]||'';
      let rank=0;
      // terms is derived from validated query, never from caller data.
      const ok=terms.length>0 && terms.every((term,i)=>{
        const nameRank=scope==='effect'?-1:rankCard(card,term,language);
        if(nameRank>=0) {rank=Math.max(rank,nameRank);return true;}
        if(scope!=='name' && effectMatches(effect,effectTerms[i],textLanguage)) {rank=Math.max(rank,4);return true;}
        return false;
      });
      if(ok) matches.push({card,rank:Math.max(3,rank)});
    }
  }
  matches.sort(compareMatches(options,language,card=>card.displayNames?.[language]??pickName(card.names,language,card.id).name));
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
  const inFlight = new Map();
  return {
    async load(key, loader) {
      const cached=this.get(key);
      if(cached!==undefined) return cached;
      if(inFlight.has(key)) return inFlight.get(key);
      const pending=Promise.resolve().then(loader).then(value=>{if(value!==null)this.set(key,value);return value;}).finally(()=>inFlight.delete(key));
      inFlight.set(key,pending);return pending;
    },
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
  const detail = await cache.load(key, async () => {
    const filename = (card.inPool ? snapshot.paths.history : snapshot.paths.modern)[textLanguage];
    // A replaced file is never read: the size must still match the verified manifest.
    const stat = await fs.promises.stat(filename);
    if (stat.size !== snapshot.sizes[filename]) throw Object.assign(new Error('resource_changed'), {code: 'resource_changed'});
    const row = await reader.readCard(filename, canonical);
    if (!row) return null;
    const detail = {...decodeRow(row), textLanguage, desc: String(row.desc ?? '').replace(/\r\n?/g, '\n'),
      textSource: card.inPool ? 'history' : 'modern', textVersion: card.inPool ? snapshot.poolVersion : snapshot.catalogVersion};
    Object.assign(detail, splitText(card.inPool ? detail.desc : '' ));
    if (!card.inPool) detail.activeText = detail.desc;
    return detail;
  });
  if(!detail)return null;
  return {
    ...toResult(card, language, rawId), ...detail, lang: language, textFallback: detail.textLanguage !== language,
    catalogVersion: snapshot.catalogVersion, poolVersion: snapshot.poolVersion
  };
}

module.exports = {searchCards, getCardDetail, createDetailCache, toResult, decodeRow};
