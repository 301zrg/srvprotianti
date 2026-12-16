'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {LANGUAGES, normalizeName, normalizeEffect, pickName} = require('./normalize');
const {parseBanlist} = require('./banlist');
const {splitText} = require('./text');
const {decodeRow} = require('./search');

const LOCALES = {zh: 'zh-CN', ja: 'ja-JP', en: 'en-US', ko: 'ko-KR'};
const VERSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const TYPE_MONSTER = 0x1;
const TYPE_SPELL = 0x2;
const TYPE_TRAP = 0x4;
const TYPE_TOKEN = 0x4000;
const EXTRA_MASK = 0x40 | 0x2000 | 0x800000 | 0x4000000;
const MAX_ALIAS_DEPTH = 8;

class SnapshotError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
  }
}

function classifyZone(type) {
  const value = Number(type) || 0;
  if ((value & TYPE_MONSTER) && (value & EXTRA_MASK)) return 'extra';
  if (value & TYPE_MONSTER) return 'monster';
  if (value & TYPE_SPELL) return 'spell';
  if (value & TYPE_TRAP) return 'trap';
  return null;
}

async function readJson(filename, code) {
  let text;
  try {
    text = await fs.promises.readFile(filename, 'utf8');
  } catch (error) {
    throw new SnapshotError(code, error.code || error.message);
  }
  try {
    return {text, value: JSON.parse(text.replace(/^\uFEFF/, ''))};
  } catch (error) {
    throw new SnapshotError(code, 'invalid JSON');
  }
}

function versionId(value, code) {
  if (typeof value !== 'string' || !VERSION_ID.test(value)) throw new SnapshotError(code, 'invalid version id');
  return value;
}

// Pointer + manifests -> the exact files (with expected bytes/hashes) one snapshot consists of.
async function resolveSources(dataDir) {
  const {value: pointer} = await readJson(path.join(dataDir, 'active.json'), 'no_active_pointer');
  const modernId = versionId(pointer?.modern?.current, 'modern_not_active');
  const historyId = versionId(pointer?.history?.current, 'history_not_active');
  const modernDir = path.join(dataDir, 'modern', modernId);
  const historyDir = path.join(dataDir, 'history', historyId);
  const {value: modern} = await readJson(path.join(modernDir, 'manifest.json'), 'modern_manifest_invalid');
  if (modern.kind !== 'modern' || modern.version !== modernId) throw new SnapshotError('modern_manifest_invalid', 'version mismatch');
  const {value: history} = await readJson(path.join(historyDir, 'manifest.json'), 'history_manifest_invalid');
  const {value: marker} = await readJson(path.join(historyDir, 'card-search.json'), 'history_manifest_invalid');
  if (history.revision !== historyId || marker.kind !== 'history' || marker.revision !== historyId) {
    throw new SnapshotError('history_manifest_invalid', 'revision mismatch');
  }
  const manifestHash = crypto.createHash('sha256').update(await fs.promises.readFile(path.join(historyDir, 'manifest.json'))).digest('hex');
  if (manifestHash !== marker.manifestSha256) throw new SnapshotError('history_manifest_invalid', 'manifest changed after import');
  let lflist;
  try {
    const bytes = await fs.promises.readFile(path.join(historyDir, 'lflist.conf'));
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== history.banlistSha256) {
      throw new SnapshotError('history_manifest_invalid', 'lflist.conf differs from manifest');
    }
    lflist = bytes.toString('utf8');
  } catch (error) {
    if (error instanceof SnapshotError) throw error;
    throw new SnapshotError('history_manifest_invalid', 'lflist.conf unreadable');
  }
  const files = [];
  const paths = {modern: {}, history: {}};
  const sizes = {};
  for (const language of LANGUAGES) {
    const modernFile = modern.files?.[language];
    if (!modernFile || typeof modernFile.file !== 'string' || modernFile.file !== `cards.${language}.cdb`) {
      throw new SnapshotError('modern_manifest_invalid', `file entry for ${language}`);
    }
    paths.modern[language] = path.join(modernDir, modernFile.file);
    files.push({key: `modern.${language}`, path: paths.modern[language], bytes: modernFile.bytes, sha256: modernFile.sha256});
    const historyFile = history.locales?.[LOCALES[language]];
    if (!historyFile) throw new SnapshotError('history_manifest_invalid', `locale ${LOCALES[language]}`);
    paths.history[language] = path.join(historyDir, LOCALES[language], 'cards.cdb');
    files.push({key: `history.${language}`, path: paths.history[language], bytes: historyFile.cardsBytes, sha256: historyFile.cardsSha256});
  }
  for (const file of files) sizes[file.path] = file.bytes;
  return {modernId, historyId, modern, history, lflist, files, paths, sizes};
}

function rowMap(rows) {
  const map = new Map();
  for (const [id, alias, type, name, errata, atk, def, level, race, attribute, desc] of rows) {
    map.set(id, {alias, type, name: typeof name === 'string' && name.trim() ? name : null, errata: errata === 1, stats: decodeRow({type,atk,def,level,race,attribute}), desc});
  }
  return map;
}

// Pure builder: rows come from the child reader (or a test), nothing here touches disk.
function buildSnapshot({modernId, historyId, modernRows, historyRows, banlist, expectedPoolCards}) {
  const modern = {};
  const history = {};
  for (const language of LANGUAGES) {
    modern[language] = rowMap(modernRows[language] || []);
    history[language] = rowMap(historyRows[language] || []);
  }
  const poolIds = new Set(history.zh.keys());
  if (!poolIds.size) throw new SnapshotError('history_empty');
  if (expectedPoolCards !== undefined && poolIds.size !== expectedPoolCards) throw new SnapshotError('history_count_mismatch');
  for (const language of LANGUAGES) {
    if (history[language].size !== poolIds.size || [...poolIds].some(id => !history[language].has(id))) {
      throw new SnapshotError('history_language_mismatch', language);
    }
  }
  if (!modern.zh.size) throw new SnapshotError('modern_empty');

  // CDB alias encodes both artwork identity and rule-name identity.
  // Only identical names and types in the preferred shared language imply artwork.
  // Ambiguous or missing data stays separate rather than showing the wrong effect.
  const sameArtwork = (rows, from, to) => {
    for (const lang of LANGUAGES) {
      const a = rows[lang].get(from), b = rows[lang].get(to);
      if (a?.name && b?.name) return a.name === b.name && a.type === b.type;
    }
    return false;
  };
  const poolCanonical = new Map();
  const poolGroups = new Map();
  for (const raw of poolIds) {
    let id = raw;
    for (let depth = 0; ; depth++) {
      if (depth > MAX_ALIAS_DEPTH) throw new SnapshotError('alias_cycle', String(raw));
      const alias = history.zh.get(id).alias;
      if (!alias || alias === id || !history.zh.has(alias) || !sameArtwork(history, id, alias)) break;
      id = alias;
    }
    poolCanonical.set(raw, id);
    if (!poolGroups.has(id)) poolGroups.set(id, []);
    poolGroups.get(id).push(raw);
  }

  const modernMeta = new Map();
  for (const language of LANGUAGES) {
    for (const [id, row] of modern[language]) if (!modernMeta.has(id)) modernMeta.set(id, {alias: row.alias, type: row.type});
  }

  // Banlist entries can name alternate artworks; limits belong to the logical card.
  const ruleId = raw => {
    let id = raw;
    for (let depth = 0; depth <= MAX_ALIAS_DEPTH; depth++) {
      const alias = history.zh.get(id)?.alias;
      if (!alias || alias === id || !poolIds.has(alias)) return id;
      id = alias;
    }
    throw new SnapshotError('alias_cycle', String(raw));
  };
  const limits = new Map();
  let ignoredBanlistEntries = 0;
  for (const [code, limit] of banlist) {
    const canonical = poolIds.has(code) ? ruleId(code) : undefined;
    if (canonical === undefined) { ignoredBanlistEntries++; continue; }
    limits.set(canonical, limits.has(canonical) ? Math.min(limits.get(canonical), limit) : limit);
  }

  const cards = new Map();
  const byRaw = new Map();
  const makeCard = (id, fields, nameSources) => {
    const names = {};
    const norm = {};
    const effects = {};
    for (const language of LANGUAGES) {
      const row = fields.displayRows[language]?.get(id);
      names[language] = row?.name ?? null;
      effects[language] = row ? normalizeEffect(fields.inPool && row.errata ? splitText(row.desc).activeText : row.desc) : null;
      const variants = new Set();
      for (const source of nameSources) {
        for (const raw of fields.rawIds) {
          const name = source[language]?.get(raw)?.name;
          if (name) variants.add(normalizeName(name));
        }
      }
      variants.delete('');
      norm[language] = [...variants];
    }
    const stats = LANGUAGES.map(language => fields.displayRows[language]?.get(id)?.stats).find(Boolean);
    const displayNames=Object.fromEntries(LANGUAGES.map(l=>[l,pickName(names,l,id).name]));
    return {id, displayNames, inPool: fields.inPool, type: fields.type, zone: classifyZone(fields.type), names, norm, effects, stats,
      hasErrataNotice: fields.hasErrataNotice, relatedPoolCardId: fields.relatedPoolCardId ?? null, numericOnly: Boolean(fields.numericOnly), deckEligible: (fields.type & TYPE_TOKEN) === 0, limit: fields.limit, rawIds: fields.rawIds};
  };

  for (const [canonical, rawIds] of poolGroups) {
    for (const raw of rawIds) byRaw.set(raw, canonical);
    const type = history.zh.get(canonical).type;
    const token = (type & TYPE_TOKEN) !== 0;
    cards.set(canonical, makeCard(canonical, {
      inPool: true, type, displayRows: history, rawIds,
      hasErrataNotice: rawIds.some(raw => LANGUAGES.some(language => history[language].get(raw)?.errata)),
      limit: token ? null : (limits.get(ruleId(canonical)) ?? 3)
    }, [history, modern]));
  }

  // Modern ids outside the fixed pool: alternate artworks of pool cards resolve to the
  // pool card; everything else is a modern-only logical card. Existence in the modern
  // database never makes a card a 1103 member.
  const modernGroups = new Map();
  for (const start of modernMeta.keys()) {
    if (byRaw.has(start)) continue;
    let id = start;
    let target = null;
    for (let depth = 0; ; depth++) {
      if (depth > MAX_ALIAS_DEPTH) throw new SnapshotError('alias_cycle', String(start));
      if (poolCanonical.has(id)) { target = poolCanonical.get(id); break; }
      const alias = modernMeta.get(id).alias;
      if (!alias || alias === id || !modernMeta.has(alias) || !sameArtwork(modern, id, alias)) break;
      id = alias;
    }
    if (target !== null) {
      // A modern-only print is not a legal 1103 raw ID. Keep exact-ID lookup,
      // but don't duplicate the historical logical card in a name search.
      byRaw.set(start, start);
      cards.set(start, makeCard(start, {
        inPool: false, type: modernMeta.get(start).type, displayRows: modern,
        rawIds: [start], hasErrataNotice: false, limit: null,
        numericOnly: true, relatedPoolCardId: target
      }, [modern]));
      continue;
    }
    byRaw.set(start, id);
    if (!modernGroups.has(id)) modernGroups.set(id, []);
    modernGroups.get(id).push(start);
  }
  let nameless = 0;
  for (const [canonical, rawIds] of modernGroups) {
    const card = makeCard(canonical, {
      inPool: false, type: modernMeta.get(canonical).type, displayRows: modern, rawIds, hasErrataNotice: false, limit: null
    }, [modern]);
    if (!LANGUAGES.some(language => card.names[language])) nameless++;
    cards.set(canonical, card);
  }

  return {
    id: `${modernId}+${historyId}`, catalogVersion: modernId, poolVersion: historyId, loadedAt: new Date().toISOString(),
    cards, byRaw,
    stats: {cards: cards.size, poolCards: poolGroups.size, poolRawIds: poolIds.size, modernRawIds: modernMeta.size,
      banlistEntries: banlist.size, ignoredBanlistEntries, namelessCards: nameless}
  };
}

async function loadSnapshot(dataDir, reader) {
  const sources = await resolveSources(dataDir);
  let loaded;
  try {
    loaded = await reader.loadIndex({files: sources.files});
  } catch (error) {
    throw new SnapshotError(error.code === 'verification_failed' ? 'resource_verification_failed' : 'resource_unreadable', error.message);
  }
  const rows = prefix => Object.fromEntries(LANGUAGES.map(language => [language, loaded.files[`${prefix}.${language}`]]));
  let banlist;
  try {
    banlist = parseBanlist(sources.lflist, sources.history.banlist);
  } catch (error) {
    throw new SnapshotError('banlist_invalid', error.message);
  }
  const snapshot = buildSnapshot({
    modernId: sources.modernId, historyId: sources.historyId, modernRows: rows('modern'), historyRows: rows('history'),
    banlist, expectedPoolCards: sources.history.cardCount
  });
  snapshot.paths = sources.paths;
  snapshot.sizes = sources.sizes;
  snapshot.pointerSignature = `${sources.modernId}|${sources.historyId}`;
  return snapshot;
}

module.exports = {SnapshotError, buildSnapshot, loadSnapshot, resolveSources, classifyZone, LOCALES, TYPE_TOKEN};
