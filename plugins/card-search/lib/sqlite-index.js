'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {LANGUAGES, normalizeName, normalizeEffect, parseCardId, effectMatches} = require('./normalize');
const {parseOptions, SUBTYPES, CATEGORIES} = require('./query');
const {splitText} = require('./text');
const {decodeRow} = require('./search');

const FALLBACK_ORDER = ['zh', 'en', 'ja', 'ko'];
const LOCALES = {zh: 'zh-CN', ja: 'ja-JP', en: 'en-US', ko: 'ko-KR'};
const STATUS_ORDER = {forbidden: 0, limited: 1, semi: 2, unlimited: 3, outside: 4, token: 5};
const VERSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const INDEX_FORMAT = '1';

const RESULT_COLS = [
  'c.id', 'c.in_pool', 'c.numeric_only', 'c.deck_eligible', 'c.limit_count', 'c.status',
  'c.type', 'c.zone', 'c.atk', 'c.def', 'c.level', 'c.lscale', 'c.rscale', 'c.link_marker',
  'c.race', 'c.attribute', 'c.has_errata_notice', 'c.related_pool_card_id',
  'c.name_zh', 'c.name_ja', 'c.name_en', 'c.name_ko',
  'c.disp_zh', 'c.disp_ja', 'c.disp_en', 'c.disp_ko',
  'c.disp_lang_zh', 'c.disp_lang_ja', 'c.disp_lang_en', 'c.disp_lang_ko'
].join(', ');

const collators = new Map();
function getCollator(language) {
  let collator = collators.get(language);
  if (!collator) {
    collator = new Intl.Collator(language, {numeric: true, sensitivity: 'base'});
    collators.set(language, collator);
  }
  return collator;
}

class IndexError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
  }
}

function openSqliteReadOnly(filename) {
  let DatabaseSync;
  try {
    ({DatabaseSync} = require('node:sqlite'));
  } catch (error) {
    throw new IndexError('sqlite_unavailable', 'node:sqlite is unavailable in this Node.js runtime');
  }
  const db = new DatabaseSync(filename, {readOnly: true});
  try {
    db.exec('PRAGMA cache_size = -1000; PRAGMA temp_store = FILE;');
  } catch (_) {}
  return db;
}

async function readJson(filename, code) {
  let text;
  try {
    text = await fs.promises.readFile(filename, 'utf8');
  } catch (error) {
    throw new IndexError(code, error.code || error.message);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new IndexError(code, 'invalid json');
  }
}

async function sha256File(filename) {
  const hash = crypto.createHash('sha256');
  const buf = Buffer.allocUnsafe(65536);
  let fh;
  try {
    fh = await fs.promises.open(filename, 'r');
    while (true) {
      const {bytesRead} = await fh.read(buf, 0, buf.length, null);
      if (bytesRead === 0) break;
      hash.update(buf.subarray(0, bytesRead));
    }
    return hash.digest('hex');
  } catch (err) {
    throw new IndexError('resource_verification_failed', err.code || err.message);
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

function versionId(value, code) {
  if (typeof value !== 'string' || !VERSION_ID.test(value)) throw new IndexError(code);
  return value;
}

function safeIndexPath(dataDir, relPath) {
  if (typeof relPath !== 'string' || !relPath || path.isAbsolute(relPath)) {
    throw new IndexError('resource_verification_failed', 'invalid index path');
  }
  const resolved = path.resolve(dataDir, relPath);
  const root = path.resolve(dataDir);
  if (!resolved.startsWith(root + path.sep)) {
    throw new IndexError('resource_verification_failed', 'index path escapes dataDir');
  }
  return resolved;
}

// Lightweight streaming verification run on the main thread (never loads CDBs into V8 heap).
// Verifies active.json, manifest/card-search/lflist/strings/CDB full SHA-256 checksums,
// prebuilt index SHA-256, and index meta table.
async function verifyActiveIndex(dataDir) {
  const pointer = await readJson(path.join(dataDir, 'active.json'), 'no_active_pointer');
  const modernId = versionId(pointer?.modern?.current, 'modern_not_active');
  const historyId = versionId(pointer?.history?.current, 'history_not_active');
  const indexMeta = pointer?.index;
  if (!indexMeta || indexMeta.modern !== modernId || indexMeta.history !== historyId || !Number.isSafeInteger(indexMeta.bytes)) {
    throw new IndexError('resource_verification_failed', 'active.json lacks matching prebuilt index entry');
  }
  const indexPath = safeIndexPath(dataDir, indexMeta.path);
  let indexStat;
  try {
    indexStat = await fs.promises.stat(indexPath);
  } catch (error) {
    throw new IndexError('resource_verification_failed', error.code || error.message);
  }
  if (indexStat.size !== indexMeta.bytes) {
    throw new IndexError('resource_verification_failed', 'index byte size mismatch');
  }
  const indexSha = await sha256File(indexPath);
  if (indexSha !== indexMeta.sha256) {
    throw new IndexError('resource_verification_failed', 'index SHA-256 mismatch');
  }

  const modernDir = path.join(dataDir, 'modern', modernId);
  const historyDir = path.join(dataDir, 'history', historyId);
  const modern = await readJson(path.join(modernDir, 'manifest.json'), 'modern_manifest_invalid');
  if (modern.kind !== 'modern' || modern.version !== modernId) throw new IndexError('modern_manifest_invalid', 'version mismatch');
  const history = await readJson(path.join(historyDir, 'manifest.json'), 'history_manifest_invalid');
  const marker = await readJson(path.join(historyDir, 'card-search.json'), 'history_manifest_invalid');
  if (history.revision !== historyId || marker.kind !== 'history' || marker.revision !== historyId) {
    throw new IndexError('history_manifest_invalid', 'revision mismatch');
  }
  const manifestSha = await sha256File(path.join(historyDir, 'manifest.json'));
  if (manifestSha !== marker.manifestSha256) throw new IndexError('history_manifest_invalid', 'manifest changed after import');

  const paths = {modern: {}, history: {}};
  const sizes = {};
  const fileChecks = [];

  // Verify history banlist (lflist.conf) SHA-256.
  if (typeof history.banlistSha256 !== 'string' || !history.banlistSha256) {
    throw new IndexError('history_manifest_invalid', 'missing banlistSha256');
  }
  fileChecks.push({filePath: path.join(historyDir, 'lflist.conf'), expectedSha: history.banlistSha256});

  for (const language of LANGUAGES) {
    const mf = modern.files?.[language];
    if (!mf || mf.file !== `cards.${language}.cdb`) throw new IndexError('modern_manifest_invalid', language);
    const mp = path.join(modernDir, mf.file);
    paths.modern[language] = mp;
    sizes[mp] = mf.bytes;
    fileChecks.push({filePath: mp, expectedBytes: mf.bytes, expectedSha: mf.sha256});

    const hf = history.locales?.[LOCALES[language]];
    if (!hf) throw new IndexError('history_manifest_invalid', LOCALES[language]);
    const hp = path.join(historyDir, LOCALES[language], 'cards.cdb');
    paths.history[language] = hp;
    sizes[hp] = hf.cardsBytes;
    fileChecks.push({filePath: hp, expectedBytes: hf.cardsBytes, expectedSha: hf.cardsSha256});

    if (hf.stringsSha256) {
      fileChecks.push({
        filePath: path.join(historyDir, LOCALES[language], 'strings.conf'),
        expectedSha: hf.stringsSha256
      });
    }
  }

  for (const check of fileChecks) {
    let st;
    try {
      st = await fs.promises.stat(check.filePath);
    } catch (error) {
      throw new IndexError('resource_verification_failed', `missing ${path.basename(check.filePath)}`);
    }
    if (check.expectedBytes !== undefined && st.size !== check.expectedBytes) {
      throw new IndexError('resource_verification_failed', `size mismatch for ${path.basename(check.filePath)}`);
    }
    const actualSha = await sha256File(check.filePath);
    if (actualSha !== check.expectedSha) {
      throw new IndexError('resource_verification_failed', `SHA-256 mismatch for ${path.basename(check.filePath)}`);
    }
  }

  let db;
  let metaMap;
  try {
    db = openSqliteReadOnly(indexPath);
    const rows = db.prepare('SELECT key, value FROM meta').all();
    metaMap = Object.fromEntries(rows.map(r => [r.key, r.value]));
  } catch (error) {
    if (error instanceof IndexError) throw error;
    throw new IndexError('resource_verification_failed', error.message);
  } finally {
    db?.close();
  }

  if (metaMap.indexFormat !== INDEX_FORMAT || metaMap.modernVersion !== modernId || metaMap.historyRevision !== historyId ||
      metaMap.banlistSha256 !== history.banlistSha256) {
    throw new IndexError('resource_verification_failed', 'index metadata mismatch');
  }
  for (const language of LANGUAGES) {
    if (metaMap[`modern.${language}.sha256`] !== modern.files[language].sha256 ||
        metaMap[`history.${language}.sha256`] !== history.locales[LOCALES[language]].cardsSha256) {
      throw new IndexError('resource_verification_failed', `index checksum mismatch for ${language}`);
    }
  }
  const stats = JSON.parse(metaMap.statsJson || '{}');
  return {
    id: `${modernId}+${historyId}`,
    catalogVersion: modernId,
    poolVersion: historyId,
    pointerSignature: `${modernId}|${historyId}|${indexSha}`,
    loadedAt: new Date().toISOString(),
    stats,
    indexPath,
    indexBytes: indexStat.size,
    indexSha256: indexSha,
    paths,
    sizes
  };
}

function rowToCard(row) {
  return {
    id: row.id,
    inPool: row.in_pool === 1,
    numericOnly: row.numeric_only === 1,
    deckEligible: row.deck_eligible === 1,
    limit: row.limit_count,
    status: row.status,
    type: row.type,
    zone: row.zone,
    hasErrataNotice: row.has_errata_notice === 1,
    relatedPoolCardId: row.related_pool_card_id,
    names: {zh: row.name_zh, ja: row.name_ja, en: row.name_en, ko: row.name_ko},
    displayNames: {zh: row.disp_zh, ja: row.disp_ja, en: row.disp_en, ko: row.disp_ko},
    dispLangs: {zh: row.disp_lang_zh, ja: row.disp_lang_ja, en: row.disp_lang_en, ko: row.disp_lang_ko},
    stats: {
      atk: row.atk,
      def: row.def,
      level: row.level,
      lscale: row.lscale,
      rscale: row.rscale,
      linkMarker: row.link_marker,
      race: row.race,
      attribute: row.attribute
    }
  };
}

function toResultFromRow(row, language, queriedId) {
  const card = rowToCard(row);
  const result = {
    cardId: card.id,
    name: card.displayNames[language],
    nameLanguage: card.dispLangs[language],
    names: card.names,
    zone: card.zone,
    type: card.type,
    inPool: card.inPool,
    limit: card.limit,
    hasErrataNotice: card.hasErrataNotice,
    deckEligible: card.deckEligible,
    relatedPoolCardId: card.relatedPoolCardId,
    status: card.status,
    ...card.stats,
    ygocdbUrl: `https://ygocdb.com/card/${card.id}`
  };
  if (queriedId !== undefined && queriedId !== card.id) result.queriedId = queriedId;
  return result;
}

function buildWhereClause(options) {
  const clauses = [];
  const params = [];
  if (options.poolOnly) clauses.push('c.in_pool = 1');
  if (options.category) {
    clauses.push('(c.type & ?) != 0');
    params.push(CATEGORIES[options.category]);
  }
  if (options.subtype === 'normalSpellTrap') {
    clauses.push('c.type IN (2, 4)');
  } else if (options.subtype) {
    clauses.push('(c.type & ?) != 0');
    params.push(SUBTYPES[options.subtype]);
  }
  if (options.status) {
    clauses.push('c.status = ?');
    params.push(options.status);
  }
  if (options.race !== undefined) {
    clauses.push('c.race = ?');
    params.push(options.race);
  }
  if (options.attribute !== undefined) {
    clauses.push('c.attribute = ?');
    params.push(options.attribute);
  }
  for (const k of ['atk', 'def', 'level']) {
    if (options[`${k}Unknown`]) {
      clauses.push(`c.${k} = -2`);
    }
    const min = options[`${k}Min`];
    const max = options[`${k}Max`];
    if (min !== undefined) {
      clauses.push(`c.${k} IS NOT NULL AND c.${k} >= ?`);
      params.push(min);
    }
    if (max !== undefined) {
      clauses.push(`c.${k} IS NOT NULL AND c.${k} >= 0 AND c.${k} <= ?`);
      params.push(max);
    }
  }
  return {clauses, params};
}

function buildSqlOrderBy(sort, order) {
  const dir = order === 'desc' ? 'DESC' : 'ASC';
  switch (sort) {
    case 'id':
      return `c.id ${dir}`;
    case 'status':
      return `CASE c.status WHEN 'forbidden' THEN 0 WHEN 'limited' THEN 1 WHEN 'semi' THEN 2 WHEN 'unlimited' THEN 3 WHEN 'outside' THEN 4 WHEN 'token' THEN 5 ELSE 6 END ${dir}, c.in_pool DESC, c.id ASC`;
    case 'atk':
    case 'def':
    case 'level':
      return `CASE WHEN c.${sort} IS NULL OR c.${sort} < 0 THEN 1 ELSE 0 END ASC, c.${sort} ${dir}, c.in_pool DESC, c.id ASC`;
    case 'relevance':
    default:
      return 'c.in_pool DESC, c.id ASC';
  }
}

function makeEntryComparator(options, language) {
  const collator = options.sort === 'name' ? getCollator(language) : null;
  const dir = options.order === 'desc' ? -1 : 1;
  const tie = (a, b) => (a.rank - b.rank) || (b.inPool - a.inPool) || (a.id - b.id);
  return (a, b) => {
    let d = 0;
    switch (options.sort) {
      case 'id':
        d = a.id - b.id;
        break;
      case 'name':
        d = collator.compare(a.sortVal, b.sortVal);
        break;
      case 'status':
        d = (STATUS_ORDER[a.sortVal] ?? 6) - (STATUS_ORDER[b.sortVal] ?? 6);
        break;
      case 'atk':
      case 'def':
      case 'level': {
        const v = a.sortVal;
        const w = b.sortVal;
        const missingV = v == null || v < 0;
        const missingW = w == null || w < 0;
        if (missingV !== missingW) return missingV ? 1 : -1;
        if (!missingV) d = v - w;
        break;
      }
      default:
        break;
    }
    return d * dir || tie(a, b);
  };
}

// Bounded max-heap keeping at most `capacity` best entries (root is the worst among kept).
function createTopK(capacity, compare) {
  const heap = [];
  const siftUp = i => {
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (compare(heap[i], heap[parent]) > 0) {
        const tmp = heap[i]; heap[i] = heap[parent]; heap[parent] = tmp;
        i = parent;
      } else {
        break;
      }
    }
  };
  const siftDown = i => {
    const n = heap.length;
    while (true) {
      let worst = i;
      const left = (i << 1) + 1;
      const right = left + 1;
      if (left < n && compare(heap[left], heap[worst]) > 0) worst = left;
      if (right < n && compare(heap[right], heap[worst]) > 0) worst = right;
      if (worst === i) break;
      const tmp = heap[i]; heap[i] = heap[worst]; heap[worst] = tmp;
      i = worst;
    }
  };
  return {
    push(item) {
      if (capacity <= 0) return;
      if (heap.length < capacity) {
        heap.push(item);
        siftUp(heap.length - 1);
      } else if (compare(item, heap[0]) < 0) {
        heap[0] = item;
        siftDown(0);
      }
    },
    sortedSlice(offset, limit) {
      heap.sort(compare);
      return heap.slice(offset, offset + limit);
    }
  };
}

function hydrateRowsById(db, entries, language) {
  if (!entries.length) return [];
  const placeholders = entries.map(() => '?').join(', ');
  const rows = db.prepare(`SELECT ${RESULT_COLS} FROM cards c WHERE c.id IN (${placeholders})`).all(...entries.map(e => e.id));
  const byId = new Map(rows.map(r => [r.id, r]));
  const results = [];
  for (const entry of entries) {
    const row = byId.get(entry.id);
    if (row) results.push(toResultFromRow(row, language, entry.queriedId));
  }
  return results;
}

function scanSelectCols(options, language) {
  const cols = ['c.id', 'c.in_pool'];
  if (options.sort === 'name') cols.push(`c.disp_${language} AS sort_val`);
  else if (options.sort === 'status') cols.push('c.status AS sort_val');
  else if (options.sort === 'atk' || options.sort === 'def' || options.sort === 'level') cols.push(`c.${options.sort} AS sort_val`);
  if (options.query && options.scope !== 'name') {
    cols.push(`c.effect_${language} AS active_effect`, `c.effect_lang_${language} AS active_effect_lang`);
  }
  return cols.join(', ');
}

function searchIndex(db, indexInfo, input) {
  const options = parseOptions(input);
  const {query, language, poolOnly, limit, page, scope, terms, effectTerms} = options;
  const offset = (page - 1) * limit;
  const {clauses: filterClauses, params: filterParams} = buildWhereClause(options);

  // Fast SQL-native path for browse mode when sorting does not require Intl.Collator.
  if (!query && options.sort !== 'name') {
    const clauses = ['c.numeric_only = 0', ...filterClauses];
    const whereSql = `WHERE ${clauses.join(' AND ')}`;
    const total = db.prepare(`SELECT COUNT(*) AS cnt FROM cards c ${whereSql}`).get(...filterParams).cnt;
    let results = [];
    if (total > 0 && offset < total) {
      const orderBy = buildSqlOrderBy(options.sort, options.order);
      const rows = db.prepare(`SELECT ${RESULT_COLS} FROM cards c ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`).all(...filterParams, limit, offset);
      results = rows.map(row => toResultFromRow(row, language));
    }
    const emptyReason = total ? null : poolOnly ? 'no_pool_match' : 'not_in_local_catalog';
    return {
      query, lang: language, poolOnly: Boolean(poolOnly), scope, sort: options.sort, order: options.order,
      source: 'local', total, page, pageSize: limit, totalPages: Math.ceil(total / limit), results, emptyReason,
      catalogVersion: indexInfo.catalogVersion, poolVersion: indexInfo.poolVersion
    };
  }

  const compare = makeEntryComparator(options, language);
  const topK = createTopK(offset + limit, compare);
  let total = 0;

  const scanCols = scanSelectCols(options, language);
  const idQuery = scope !== 'effect' ? parseCardId(query) : null;
  let exactId = null;
  if (idQuery !== null) {
    const where = ['r.raw_id = ?', ...filterClauses].join(' AND ');
    const exactRow = db.prepare(`SELECT ${scanCols} FROM raw_ids r JOIN cards c ON c.id = r.card_id WHERE ${where}`).get(idQuery, ...filterParams) || null;
    if (exactRow) {
      exactId = exactRow.id;
      total++;
      topK.push({id: exactRow.id, inPool: exactRow.in_pool, rank: -1, sortVal: exactRow.sort_val, queriedId: idQuery});
    }
  }

  if (exactId === null || scope === 'all') {
    const clauses = ['c.numeric_only = 0', ...filterClauses];
    const params = [...filterParams];
    if (exactId !== null) {
      clauses.push('c.id != ?');
      params.push(exactId);
    }

    // Push lossless pre-filters into SQLite so V8 never materializes non-matching rows/effects.
    if (query && terms.length > 0) {
      const normEffTerms = effectTerms.map(normalizeEffect);
      if (scope === 'name') {
        for (const term of terms) {
          clauses.push('EXISTS (SELECT 1 FROM card_names n WHERE n.card_id = c.id AND INSTR(n.norm, ?) > 0)');
          params.push(term);
        }
      } else if (scope === 'effect') {
        for (const effTerm of normEffTerms) {
          if (effTerm) {
            clauses.push(`INSTR(c.effect_${language}, ?) > 0`);
            params.push(effTerm);
          }
        }
      } else {
        // scope === 'all': every term must match either a card name or the active effect text.
        for (let i = 0; i < terms.length; i++) {
          const effTerm = normEffTerms[i];
          if (effTerm) {
            clauses.push(`(EXISTS (SELECT 1 FROM card_names n WHERE n.card_id = c.id AND INSTR(n.norm, ?) > 0) OR INSTR(c.effect_${language}, ?) > 0)`);
            params.push(terms[i], effTerm);
          } else {
            clauses.push('EXISTS (SELECT 1 FROM card_names n WHERE n.card_id = c.id AND INSTR(n.norm, ?) > 0)');
            params.push(terms[i]);
          }
        }
      }
    }

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const stmt = db.prepare(`SELECT ${scanCols} FROM cards c ${whereSql}`);
    const nameStmt = query && scope !== 'effect' ? db.prepare('SELECT lang, norm FROM card_names WHERE card_id = ?') : null;
    const text = query ? normalizeName(query) : '';

    for (const row of stmt.iterate(...params)) {
      if (!query) {
        total++;
        topK.push({id: row.id, inPool: row.in_pool, rank: 0, sortVal: row.sort_val});
        continue;
      }
      const nameRows = nameStmt ? nameStmt.all(row.id) : [];
      const rankTerm = term => {
        let best = -1;
        for (const nr of nameRows) {
          if (nr.norm === term) return 0;
          if (nr.norm.startsWith(term)) {
            const r = nr.lang === language ? 1 : 2;
            if (best === -1 || r < best) best = r;
          } else if (nr.norm.includes(term)) {
            if (best === -1 || 3 < best) best = 3;
          }
        }
        return best;
      };

      const whole = scope === 'effect' ? -1 : rankTerm(text);
      if (whole >= 0) {
        total++;
        topK.push({id: row.id, inPool: row.in_pool, rank: whole, sortVal: row.sort_val});
        continue;
      }
      const effect = row.active_effect || '';
      const textLanguage = row.active_effect_lang;
      let rank = 0;
      const ok = terms.length > 0 && terms.every((term, i) => {
        const nameRank = scope === 'effect' ? -1 : rankTerm(term);
        if (nameRank >= 0) { rank = Math.max(rank, nameRank); return true; }
        if (scope !== 'name' && effectMatches(effect, effectTerms[i], textLanguage)) { rank = Math.max(rank, 4); return true; }
        return false;
      });
      if (ok) {
        total++;
        topK.push({id: row.id, inPool: row.in_pool, rank: Math.max(3, rank), sortVal: row.sort_val});
      }
    }
  }

  const pageEntries = offset < total ? topK.sortedSlice(offset, limit) : [];
  const results = hydrateRowsById(db, pageEntries, language);
  const emptyReason = total ? null : poolOnly ? 'no_pool_match' : 'not_in_local_catalog';
  return {
    query,
    lang: language,
    poolOnly: Boolean(poolOnly),
    scope,
    sort: options.sort,
    order: options.order,
    source: 'local',
    total,
    page,
    pageSize: limit,
    totalPages: Math.ceil(total / limit),
    results,
    emptyReason,
    catalogVersion: indexInfo.catalogVersion,
    poolVersion: indexInfo.poolVersion
  };
}

async function getDetailFromIndex(db, indexInfo, cache, rawId, language) {
  const row = db.prepare(`SELECT ${RESULT_COLS} FROM raw_ids r JOIN cards c ON c.id = r.card_id WHERE r.raw_id = ?`).get(rawId);
  if (!row) return null;
  const card = rowToCard(row);
  const order = [language, ...FALLBACK_ORDER.filter(item => item !== language)];
  const textLanguage = order.find(item => card.names[item]) || order[0];
  const key = `${indexInfo.id}|${card.id}|${textLanguage}`;
  const detail = await cache.load(key, async () => {
    const filename = (card.inPool ? indexInfo.paths.history : indexInfo.paths.modern)[textLanguage];
    const stat = await fs.promises.stat(filename);
    if (stat.size !== indexInfo.sizes[filename]) {
      throw new IndexError('resource_changed', path.basename(filename));
    }
    const cdb = openSqliteReadOnly(filename);
    let cdbRow;
    try {
      cdbRow = cdb.prepare(
        'SELECT d.id AS id, d.type AS type, d.atk AS atk, d.def AS def, d.level AS level, d.race AS race, ' +
        'd.attribute AS attribute, t.name AS name, t.desc AS desc FROM datas d LEFT JOIN texts t ON d.id = t.id WHERE d.id = ?'
      ).get(card.id);
    } finally {
      cdb.close();
    }
    if (!cdbRow) return null;
    const built = {
      ...decodeRow(cdbRow),
      textLanguage,
      desc: String(cdbRow.desc ?? '').replace(/\r\n?/g, '\n'),
      textSource: card.inPool ? 'history' : 'modern',
      textVersion: card.inPool ? indexInfo.poolVersion : indexInfo.catalogVersion
    };
    Object.assign(built, splitText(card.inPool ? built.desc : ''));
    if (!card.inPool) built.activeText = built.desc;
    return built;
  });
  if (!detail) return null;
  return {
    ...toResultFromRow(row, language, rawId),
    ...detail,
    lang: language,
    textFallback: detail.textLanguage !== language,
    catalogVersion: indexInfo.catalogVersion,
    poolVersion: indexInfo.poolVersion
  };
}

module.exports = {IndexError, verifyActiveIndex, openSqliteReadOnly, searchIndex, getDetailFromIndex};
