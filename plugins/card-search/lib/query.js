'use strict';

const {LANGUAGES, normalizeName, validQueryText} = require('./normalize');
const SUBTYPES = {normal:0x10,effect:0x20,fusion:0x40,ritual:0x80,spirit:0x200,union:0x400,gemini:0x800,tuner:0x1000,synchro:0x2000,token:0x4000,quickplay:0x10000,continuous:0x20000,equip:0x40000,field:0x80000,counter:0x100000,flip:0x200000,toon:0x400000,xyz:0x800000,pendulum:0x1000000,specialSummon:0x2000000,link:0x4000000,normalSpellTrap:0};
const CATEGORIES = {monster:1,spell:2,trap:4};
const STATUSES = ['forbidden','limited','semi','unlimited','outside','token'];
const SORTS = ['relevance','id','name','atk','def','level','status'];
function status(card) {
  return !card.inPool ? 'outside' : !card.deckEligible ? 'token' : STATUSES[card.limit];
}
// Accept HTTP strings and typed service options through the same validator.
function parseOptions(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RangeError('invalid_query');
  const params=Object.create(null);
  for (const [key,value] of Object.entries(input)) {
    if (key==='terms' || key==='effectTerms') continue; // never trust caller-derived terms
    if (value===undefined) continue;
    if (typeof value==='boolean') params[key]=value?'1':'0';
    else if (typeof value==='number' && Number.isSafeInteger(value)) params[key]=String(value);
    else if (typeof value==='string') params[key]=value;
    else throw new RangeError('invalid_query');
  }
  if (params.q===undefined) params.q=params.query;
  if (params.lang===undefined) params.lang=params.language;
  const bad = () => {throw new RangeError('invalid_query');};
  const enumValue = (key, choices, fallback) => {
    if (params[key] == null || params[key] === '') return fallback;
    if (!choices.includes(params[key])) bad();
    return params[key];
  };
  const int = (key, min, max) => {
    const value = params[key];
    if (value == null || value === '') return undefined;
    if (!/^\d{1,10}$/.test(value) || Number(value)<min || Number(value)>max) bad();
    return Number(value);
  };
  const result = {
    language:LANGUAGES.includes(params.lang)?params.lang:'zh',
    poolOnly:params.poolOnly==='1',
    limit:/^\d{1,3}$/.test(params.limit??'')&&Number(params.limit)>=1&&Number(params.limit)<=20?Number(params.limit):10,
    browse:params.browse==='1',
    scope:enumValue('scope',['name','effect','all'],'name'),
    category:enumValue('category',Object.keys(CATEGORIES),undefined),
    subtype:enumValue('subtype',Object.keys(SUBTYPES),undefined),
    status:enumValue('status',STATUSES,undefined),
    sort:enumValue('sort',SORTS,'relevance'),
    order:enumValue('order',['asc','desc'],'asc'),
    attribute:int('attribute',1,64), race:int('race',1,33554432),
    atkMin:int('atkMin',0,999999), atkMax:int('atkMax',0,999999),
    defMin:int('defMin',0,999999), defMax:int('defMax',0,999999),
    levelMin:int('levelMin',0,255), levelMax:int('levelMax',0,255),
    page:int('page',1,15000) ?? 1,
    atkUnknown:enumValue('atkUnknown',['0','1'],'0')==='1',
    defUnknown:enumValue('defUnknown',['0','1'],'0')==='1'
  };
  for(const key of ['attribute','race']) if(result[key]!==undefined && (result[key]&(result[key]-1))) bad();
  for(const key of ['atk','def','level']) if(result[key+'Min']!==undefined && result[key+'Max']!==undefined && result[key+'Min']>result[key+'Max']) bad();
  for(const key of ['atk','def']) if(result[key+'Unknown'] && (result[key+'Min']!==undefined || result[key+'Max']!==undefined)) bad();
  const raw = params.q ?? '';
  if(typeof raw!=='string') bad();
  const query = raw.trim() === '' ? '' : validQueryText(raw);
  if(query===null || (query && !normalizeName(query))) bad();
  const effectTerms = query.split(/\s+/u).filter(term=>normalizeName(term));
  const terms = effectTerms.map(normalizeName);
  if(terms.length>8) bad();
  const filters = ['category','subtype','status','attribute','race','atkMin','atkMax','defMin','defMax','levelMin','levelMax'].some(k=>result[k]!==undefined) || result.atkUnknown || result.defUnknown;
  if (!query && !filters && params.browse !== '1') bad();
  return {...result, query, terms, effectTerms};
}
function matchesFilters(card,o) {
  if(o.category && !(card.type & CATEGORIES[o.category])) return false;
  if(o.subtype==='normalSpellTrap'){if(card.type!==2 && card.type!==4)return false;} else if(o.subtype && !(card.type & SUBTYPES[o.subtype])) return false;
  if(o.status && status(card)!==o.status) return false;
  if(o.race!==undefined && card.stats.race!==o.race) return false;
  if(o.attribute!==undefined && card.stats.attribute!==o.attribute) return false;
  for(const k of ['atk','def','level']){
    const v=card.stats[k];
    if(o[k+'Unknown'] && v!==-2) return false;
    if(o[k+'Min']!==undefined || o[k+'Max']!==undefined) {
      if(v==null || v<0 || (o[k+'Min']!==undefined && v<o[k+'Min']) || (o[k+'Max']!==undefined && v>o[k+'Max'])) return false;
    }
  }
  return true;
}
const collators = new Map();
function compareMatches(o, language, nameOf) {
  if(o.sort==='name'&&!collators.has(language)) collators.set(language,new Intl.Collator(language,{numeric:true,sensitivity:'base'}));
  const collator=o.sort==='name'?collators.get(language):null;
  const tie = (a,b) => a.rank-b.rank || Number(b.card.inPool)-Number(a.card.inPool) || a.card.id-b.card.id;
  const dir=o.order==='desc'?-1:1;
  return (a,b)=>{
    const x=a.card,y=b.card; let d=0;
    switch(o.sort){
      case 'id':d=x.id-y.id;break;
      case 'name':d=collator.compare(nameOf(x),nameOf(y));break;
      case 'status':d=STATUSES.indexOf(status(x))-STATUSES.indexOf(status(y));break;
      case 'atk':case 'def':case 'level':{
        const v=x.stats[o.sort],w=y.stats[o.sort],missingV=v==null||v<0,missingW=w==null||w<0;
        if(missingV!==missingW) return missingV?1:-1;
        if(!missingV) d=v-w;
        break;
      }
    }
    return d*dir || tie(a,b);
  };
}
module.exports={parseOptions,matchesFilters,compareMatches,status,SUBTYPES,CATEGORIES};
