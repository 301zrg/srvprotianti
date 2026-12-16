import {LANGUAGE_KEYS} from './languages.mjs';

const VALID_STATUSES = ['forbidden', 'limited', 'semi', 'unlimited', 'outside', 'token'];
const TYPE_XYZ = 0x800000;
const TYPE_PENDULUM = 0x1000000;
const TYPE_LINK = 0x4000000;
const TYPE_BITS = [0x10, 0x20, 0x40, 0x80, 0x200, 0x400, 0x800, 0x1000, 0x2000, 0x4000, 0x10000, 0x20000, 0x40000, 0x80000, 0x100000, 0x200000, 0x400000, 0x800000, 0x1000000, 0x2000000, 0x4000000];
const LINK_ARROWS = [[1, '↙'], [2, '↓'], [4, '↘'], [8, '←'], [32, '→'], [64, '↖'], [128, '↑'], [256, '↗']];
const STATUS_COLORS = {forbidden: 0xdc2626, limited: 0xea580c, semi: 0xd97706, unlimited: 0x16a34a, token: 0x64748b, outside: 0x6b7280};
const IMAGE_LOCALE = {zh: 'sc', ja: 'jp', en: 'en', ko: 'jp'};
const LANGUAGE_NAMES = {zh: '中文', ja: '日本語', en: 'English', ko: '한국어'};
const STRIP_PUNCTUATION = /[\s・·•\-－—–_＿'"“”‘’「」『』【】\[\]()（）,，.。、:：;；!！?？/／\\~～+＋*＊&＆#＃]+/gu;

const TYPE_NAMES = {
  zh: '通常|效果|融合|仪式|灵魂|同盟|二重|调整|同调|衍生物|速攻|永续|装备|场地|反击|反转|卡通|超量|灵摆|特殊召唤|连接'.split('|'),
  ja: '通常|効果|融合|儀式|スピリット|ユニオン|デュアル|チューナー|シンクロ|トークン|速攻|永続|装備|フィールド|カウンター|リバース|トゥーン|エクシーズ|ペンデュラム|特殊召喚|リンク'.split('|'),
  en: 'Normal|Effect|Fusion|Ritual|Spirit|Union|Gemini|Tuner|Synchro|Token|Quick-Play|Continuous|Equip|Field|Counter|Flip|Toon|Xyz|Pendulum|Special Summon|Link'.split('|'),
  ko: '일반|효과|융합|의식|스피릿|유니온|듀얼|튜너|싱크로|토큰|속공|지속|장착|필드|카운터|리버스|툰|엑시즈|펜듈럼|특수 소환|링크'.split('|')
};
const RACE_NAMES = {
  zh: '战士族|魔法师族|天使族|恶魔族|不死族|机械族|水族|炎族|岩石族|鸟兽族|植物族|昆虫族|雷族|龙族|兽族|兽战士族|恐龙族|鱼族|海龙族|爬虫类族|念动力族|幻神兽族|创造神族|幻龙族|电子界族|幻想魔族'.split('|'),
  ja: '戦士族|魔法使い族|天使族|悪魔族|アンデット族|機械族|水族|炎族|岩石族|鳥獣族|植物族|昆虫族|雷族|ドラゴン族|獣族|獣戦士族|恐竜族|魚族|海竜族|爬虫類族|サイキック族|幻神獣族|創造神族|幻竜族|サイバース族|幻想魔族'.split('|'),
  en: 'Warrior|Spellcaster|Fairy|Fiend|Zombie|Machine|Aqua|Pyro|Rock|Winged Beast|Plant|Insect|Thunder|Dragon|Beast|Beast-Warrior|Dinosaur|Fish|Sea Serpent|Reptile|Psychic|Divine-Beast|Creator God|Wyrm|Cyberse|Illusion'.split('|'),
  ko: '전사족|마법사족|천사족|악마족|언데드족|기계족|물족|화염족|암석족|비행야수족|식물족|곤충족|번개족|드래곤족|야수족|야수전사족|공룡족|어류족|해룡족|파충류족|사이킥족|환신야수족|창조신족|환룡족|사이버스족|환상마족'.split('|')
};
const ATTR_NAMES = {
  zh: '地|水|炎|风|光|暗|神'.split('|'),
  ja: '地|水|炎|風|光|闇|神'.split('|'),
  en: 'EARTH|WATER|FIRE|WIND|LIGHT|DARK|DIVINE'.split('|'),
  ko: '땅|물|화염|바람|빛|어둠|신'.split('|')
};

export const CARD_COPY = {
  zh: {
    status: {outside: '不在1103卡池', forbidden: '禁止(0)', limited: '限制(1)', semi: '准限制(2)', unlimited: '无限制(3)', token: '衍生物，不可投入卡组'},
    errata: '含1103勘误前效果',
    category: {monster: '怪兽', spell: '魔法', trap: '陷阱', normal: '通常'},
    level: '等级', rank: '阶级', link: '连接', scale: '灵摆刻度', arrows: '连接箭头',
    historyText: '1103生效卡文', modernText: '现代卡文', onlinePreview: '在线预览（当前本地卡库未收录）',
    comparisonLabel: '勘误后对照（不适用1103）', fallbackLang: '回退语言',
    relatedPool: '1103卡池内对应卡号', queriedAlias: '查询卡号',
    candidatesHeader: (q, total, shown) => `「${q}」共匹配 ${total} 张卡（显示前 ${shown} 条），请用完整卡名或卡号查询：`,
    notFound: q => `未找到「${q}」。`,
    notFoundOnlineUnavailable: q => `本地卡库未找到「${q}」，且在线兜底暂不可用。`,
    invalidQuery: '请输入 1–64 个字符的有效卡名或卡号。',
    unavailable: '查卡服务暂时不可用，请稍后再试。',
    unsupported: '当前服务器尚未启用查卡接口。',
    truncated: '（文本较长已截断，完整卡文见链接）',
    statusField: '1103 状态', typeField: '类型与数值', namesField: '多语言卡名', moreLink: '详情链接'
  },
  ja: {
    status: {outside: '1103 対象外', forbidden: '禁止(0)', limited: '制限(1)', semi: '準制限(2)', unlimited: '無制限(3)', token: 'トークン（デッキ投入不可）'},
    errata: '1103 エラッタ前効果あり',
    category: {monster: 'モンスター', spell: '魔法', trap: '罠', normal: '通常'},
    level: 'レベル', rank: 'ランク', link: 'リンク', scale: 'Pスケール', arrows: 'リンクマーカー',
    historyText: '1103適用テキスト', modernText: '現行テキスト', onlinePreview: 'オンラインプレビュー（ローカル未収録）',
    comparisonLabel: 'エラッタ後の比較（1103非適用）', fallbackLang: '代替言語',
    relatedPool: '1103プール内の同一カードID', queriedAlias: '検索ID',
    candidatesHeader: (q, total, shown) => `「${q}」に一致するカードが ${total} 件あります（上位 ${shown} 件）。正式名またはIDで再検索してください：`,
    notFound: q => `「${q}」に一致するカードは見つかりませんでした。`,
    notFoundOnlineUnavailable: q => `ローカルDBで「${q}」が見つからず、オンライン補完も現在利用できません。`,
    invalidQuery: '1〜64文字の有効なカード名またはカードIDを入力してください。',
    unavailable: 'カード検索は現在利用できません。しばらくしてから再試行してください。',
    unsupported: '現在のサーバーではカード検索APIが有効になっていません。',
    truncated: '（長文のため省略しました。全文はリンクを参照）',
    statusField: '1103 状態', typeField: '種別・ステータス', namesField: '多言語名', moreLink: '詳細リンク'
  },
  en: {
    status: {outside: 'Not in 1103 pool', forbidden: 'Forbidden (0)', limited: 'Limited (1)', semi: 'Semi-Limited (2)', unlimited: 'Unlimited (3)', token: 'Token (not deck-eligible)'},
    errata: 'Uses pre-errata text in 1103',
    category: {monster: 'Monster', spell: 'Spell', trap: 'Trap', normal: 'Normal'},
    level: 'Level', rank: 'Rank', link: 'Link', scale: 'Pendulum Scale', arrows: 'Link Arrows',
    historyText: '1103 active text', modernText: 'Modern text', onlinePreview: 'Online preview (not in local catalog)',
    comparisonLabel: 'Post-errata comparison (not active in 1103)', fallbackLang: 'Fallback language',
    relatedPool: '1103 pool card ID', queriedAlias: 'Queried ID',
    candidatesHeader: (q, total, shown) => `Found ${total} matches for "${q}" (showing top ${shown}). Query an exact name or card ID:`,
    notFound: q => `No cards found for "${q}".`,
    notFoundOnlineUnavailable: q => `No local match for "${q}", and online fallback is currently unavailable.`,
    invalidQuery: 'Please enter a valid card name or ID (1–64 characters).',
    unavailable: 'Card search is temporarily unavailable. Please try again later.',
    unsupported: 'Card search is not enabled on the current server.',
    truncated: '(Truncated — see link for full text)',
    statusField: '1103 Status', typeField: 'Type & Stats', namesField: 'Other Names', moreLink: 'Details'
  },
  ko: {
    status: {outside: '1103 카드풀 외', forbidden: '금지 (0)', limited: '제한 (1)', semi: '준제한 (2)', unlimited: '무제한 (3)', token: '토큰 (덱 투입 불가)'},
    errata: '1103 에라타 전 효과 적용',
    category: {monster: '몬스터', spell: '마법', trap: '함정', normal: '일반'},
    level: '레벨', rank: '랭크', link: '링크', scale: '펜듈럼 스케일', arrows: '링크 마커',
    historyText: '1103 적용 텍스트', modernText: '현행 텍스트', onlinePreview: '온라인 미리보기 (로컬 DB 미수록)',
    comparisonLabel: '에라타 이후 비교 (1103 미적용)', fallbackLang: '대체 언어',
    relatedPool: '1103 카드풀 대응 ID', queriedAlias: '조회 ID',
    candidatesHeader: (q, total, shown) => `"${q}" 검색 결과 ${total}건 (상위 ${shown}건). 정확한 카드명 또는 ID로 다시 조회하세요:`,
    notFound: q => `"${q}"에 일치하는 카드를 찾을 수 없습니다.`,
    notFoundOnlineUnavailable: q => `로컬 DB에서 "${q}"을(를) 찾을 수 없으며 온라인 보완도 이용할 수 없습니다.`,
    invalidQuery: '1~64자의 유효한 카드명 또는 카드 ID를 입력해 주세요.',
    unavailable: '카드 검색을 일시적으로 이용할 수 없습니다. 잠시 후 다시 시도해 주세요.',
    unsupported: '현재 서버에서 카드 검색 API가 활성화되어 있지 않습니다.',
    truncated: '(길어서 생략됨 — 전문은 링크 참고)',
    statusField: '1103 상태', typeField: '종류 및 능력치', namesField: '다국어 이름', moreLink: '상세 링크'
  }
};

export function toApiLang(code) {
  return LANGUAGE_KEYS[code] || (Object.hasOwn(CARD_COPY, code) ? code : 'zh');
}

export function validCardId(value) {
  return Number.isInteger(value) && value >= 1 && value <= 4294967295;
}

export function parseCardId(value) {
  const raw = String(value ?? '').trim();
  if (!/^\d{1,10}$/.test(raw)) return null;
  const id = Number(raw);
  return validCardId(id) ? id : null;
}

export function normalizeName(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(STRIP_PUNCTUATION, '');
}

export function normalizeCardQuery(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return null;
  if ([...trimmed].length > 64) return null;
  if (!normalizeName(trimmed)) return null;
  return trimmed;
}

export function sanitizeExternal(value) {
  return String(value ?? '').replace(/[\r\n\t\0]/g, ' ').replace(/@/g, '＠').trim();
}

// Truncate without splitting a UTF-16 surrogate pair.
export function truncateSafe(value, maxLength, suffix = '…') {
  const text = String(value ?? '');
  if (text.length <= maxLength) return text;
  const budget = Math.max(0, maxLength - suffix.length);
  let end = budget;
  if (end > 0 && end < text.length) {
    const code = text.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end--;
  }
  return text.slice(0, end) + suffix;
}

export function ygocdbUrl(cardId) {
  return validCardId(cardId) ? `https://ygocdb.com/card/${cardId}` : null;
}

export function cardImageUrl(cardId, apiLang = 'zh') {
  if (!validCardId(cardId)) return null;
  const locale = IMAGE_LOCALE[apiLang] || 'sc';
  return `https://cdn.233.momobako.com/ygoimg/${locale}/${cardId}.webp!half`;
}

export function cardStatusKey(card) {
  if (VALID_STATUSES.includes(card?.status)) return card.status;
  if (!card?.inPool) return 'outside';
  if (card.deckEligible === false) return 'token';
  return VALID_STATUSES[card.limit] || 'outside';
}

function bitName(value, dict, apiLang) {
  const numeric = Number(value);
  if (!Number.isInteger(numeric) || numeric <= 0 || (numeric & (numeric - 1)) !== 0) return null;
  const index = Math.log2(numeric);
  return dict[apiLang]?.[index] || null;
}

function statText(value) {
  return value === -2 ? '?' : value == null || value < 0 ? null : String(value);
}

export function describeCardType(type, apiLang = 'zh') {
  const t = Number(type) || 0;
  const copy = CARD_COPY[apiLang] || CARD_COPY.zh;
  const names = TYPE_NAMES[apiLang] || TYPE_NAMES.zh;
  const parts = [];
  if (t & 1) parts.push(copy.category.monster);
  else if (t & 2) parts.push(copy.category.spell);
  else if (t & 4) parts.push(copy.category.trap);
  TYPE_BITS.forEach((bit, index) => { if (t & bit) parts.push(names[index]); });
  if (t === 2 || t === 4) parts.push(copy.category.normal);
  return parts.join(' / ');
}

export function formatCardStats(card, apiLang = 'zh') {
  const copy = CARD_COPY[apiLang] || CARD_COPY.zh;
  const typeText = describeCardType(card.type, apiLang);
  const t = Number(card.type) || 0;
  const parts = [];
  if (typeText) parts.push(typeText);
  if (t & 1) {
    const attr = bitName(card.attribute, ATTR_NAMES, apiLang);
    const race = bitName(card.race, RACE_NAMES, apiLang);
    if (attr) parts.push(attr);
    if (race) parts.push(race);
    const levelValue = card.level != null ? Number(card.level) & 0xff : null;
    if (levelValue != null && Number.isInteger(levelValue) && levelValue >= 0) {
      const label = (t & TYPE_LINK) ? copy.link : (t & TYPE_XYZ) ? copy.rank : copy.level;
      parts.push(`${label} ${levelValue}`);
    }
    const atk = statText(card.atk);
    const def = (t & TYPE_LINK) ? null : statText(card.def);
    if (atk !== null) parts.push(def !== null ? `ATK ${atk} / DEF ${def}` : `ATK ${atk}`);
    if ((t & TYPE_PENDULUM) && card.lscale != null && card.rscale != null) {
      parts.push(`${copy.scale} ${card.lscale}/${card.rscale}`);
    }
    if ((t & TYPE_LINK) && Number.isInteger(card.linkMarker) && card.linkMarker > 0) {
      const arrows = LINK_ARROWS.filter(([bit]) => card.linkMarker & bit).map(([, arrow]) => arrow).join('');
      if (arrows) parts.push(`${copy.arrows} ${arrows}`);
    }
  }
  return parts.join(' | ');
}

export function findSingleMatch(results, query) {
  if (!Array.isArray(results) || !results.length) return null;
  if (results.length === 1) return results[0];
  const id = parseCardId(query);
  if (id !== null) {
    const exactId = results.find(card => card.cardId === id || card.queriedId === id);
    if (exactId) return exactId;
  }
  const normalized = normalizeName(query);
  if (!normalized) return null;
  const exactNames = results.filter(card => {
    const pool = [card.name, ...Object.values(card.names || {})].filter(Boolean);
    return pool.some(name => normalizeName(name) === normalized);
  });
  return exactNames.length === 1 ? exactNames[0] : null;
}

function wrapLongLines(text, maxLine = 1400) {
  const out = [];
  for (const line of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (line.length <= maxLine) { out.push(line); continue; }
    let start = 0;
    while (start < line.length) {
      let end = Math.min(start + maxLine, line.length);
      if (end < line.length) {
        const code = line.charCodeAt(end - 1);
        if (code >= 0xd800 && code <= 0xdbff) end--;
      }
      out.push(line.slice(start, end));
      start = end;
    }
  }
  return out.join('\n');
}

function composeEffectBody(detail, copy, maxChars, url) {
  const rawActive = String(detail.activeText ?? detail.desc ?? detail.previewDesc ?? '').replace(/\r\n?/g, '\n').trim();
  const rawComparison = detail.comparisonText != null ? String(detail.comparisonText).replace(/\r\n?/g, '\n').trim() : null;
  const activeHeader = detail.activeHeader ? String(detail.activeHeader).trim() : null;
  const comparisonHeader = detail.comparisonHeader ? String(detail.comparisonHeader).trim() : copy.comparisonLabel;

  const activeBlock = activeHeader ? `${activeHeader}\n${rawActive}` : rawActive;
  const truncSuffix = `\n${copy.truncated}` + (url ? `\n${url}` : '');

  if (!rawComparison) {
    if (activeBlock.length <= maxChars) return {text: activeBlock, truncated: false};
    return {text: truncateSafe(activeBlock, maxChars, truncSuffix), truncated: true};
  }

  const fullBlock = `${activeBlock}\n------------------------------\n${comparisonHeader}\n${rawComparison}`;
  if (fullBlock.length <= maxChars) return {text: fullBlock, truncated: false};

  // Prioritize preserving the 1103 active section before including any modern comparison text.
  if (activeBlock.length + truncSuffix.length >= maxChars) {
    return {text: truncateSafe(activeBlock, maxChars, truncSuffix), truncated: true};
  }
  const divider = `\n------------------------------\n${comparisonHeader}\n`;
  const remaining = maxChars - activeBlock.length - divider.length;
  if (remaining > truncSuffix.length + 40) {
    return {text: activeBlock + divider + truncateSafe(rawComparison, remaining, truncSuffix), truncated: true};
  }
  return {text: activeBlock + truncSuffix, truncated: true};
}

export function formatCardPlainText(detail, langCode, {maxDescChars = 1100} = {}) {
  const apiLang = toApiLang(langCode);
  const copy = CARD_COPY[apiLang] || CARD_COPY.zh;
  const statusKey = cardStatusKey(detail);
  const statusText = copy.status[statusKey] || copy.status.outside;
  const targetId = validCardId(detail.queriedId) ? detail.queriedId : detail.cardId;
  const url = ygocdbUrl(targetId);

  const lines = [];
  const aliasNote = validCardId(detail.queriedId) && detail.queriedId !== detail.cardId ? ` (${copy.queriedAlias}: ${detail.queriedId})` : '';
  lines.push(`${sanitizeExternal(detail.name || String(detail.cardId))} (#${detail.cardId})${aliasNote}`);
  lines.push(`${copy.statusField}: ${statusText}` + (detail.hasErrataNotice ? ` | ${copy.errata}` : ''));

  const stats = formatCardStats(detail, apiLang);
  if (stats) lines.push(stats);
  if (validCardId(detail.relatedPoolCardId)) lines.push(`${copy.relatedPool}: #${detail.relatedPoolCardId}`);

  const metaNotes = [];
  if (detail.onlineOnly) metaNotes.push(copy.onlinePreview);
  else if (detail.textSource === 'history') metaNotes.push(copy.historyText);
  else if (detail.textSource === 'modern') metaNotes.push(copy.modernText);
  if (detail.textFallback && detail.textLanguage) {
    metaNotes.push(`${copy.fallbackLang}: ${LANGUAGE_NAMES[detail.textLanguage] || detail.textLanguage}`);
  }
  if (metaNotes.length) lines.push(metaNotes.join(' · '));

  const {text: body, truncated} = composeEffectBody(detail, copy, maxDescChars, null);
  if (body) lines.push(body);
  if (url && !truncated) lines.push(url);
  else if (url && truncated) lines.push(url);

  return wrapLongLines(lines.join('\n'), 1400);
}

export function formatCardCandidatesPlainText(query, candidates, total, langCode, maxCandidates = 6) {
  const apiLang = toApiLang(langCode);
  const copy = CARD_COPY[apiLang] || CARD_COPY.zh;
  const shown = candidates.slice(0, maxCandidates);
  const lines = [copy.candidatesHeader(sanitizeExternal(query), total || candidates.length, shown.length)];
  for (const [index, card] of shown.entries()) {
    const statusText = copy.status[cardStatusKey(card)] || copy.status.outside;
    const errata = card.hasErrataNotice ? ` · ${copy.errata}` : '';
    lines.push(`${index + 1}. ${sanitizeExternal(card.name || String(card.cardId))} (#${card.cardId}) — ${statusText}${errata}`);
  }
  return wrapLongLines(lines.join('\n'), 1400);
}

export function formatAutocompleteChoices(results, langCode, maxChoices = 25) {
  const apiLang = toApiLang(langCode);
  const copy = CARD_COPY[apiLang] || CARD_COPY.zh;
  const seen = new Set();
  const choices = [];
  for (const card of Array.isArray(results) ? results : []) {
    const targetId = validCardId(card?.queriedId) ? card.queriedId : card?.cardId;
    if (!validCardId(targetId)) continue;
    const value = String(targetId);
    if (seen.has(value)) continue;
    seen.add(value);
    const statusText = copy.status[cardStatusKey(card)] || copy.status.outside;
    const rawName = sanitizeExternal(card.name || value);
    const suffix = ` (${card.cardId}) · ${statusText}`;
    const name = rawName.length + suffix.length <= 100
      ? rawName + suffix
      : truncateSafe(rawName, Math.max(10, 100 - suffix.length)) + suffix;
    choices.push({name: truncateSafe(name, 100), value});
    if (choices.length >= maxChoices) break;
  }
  return choices;
}

export function buildDiscordCardEmbedData(detail, langCode) {
  const apiLang = toApiLang(langCode);
  const copy = CARD_COPY[apiLang] || CARD_COPY.zh;
  const statusKey = cardStatusKey(detail);
  const statusText = copy.status[statusKey] || copy.status.outside;
  const targetId = validCardId(detail.queriedId) ? detail.queriedId : detail.cardId;
  const url = ygocdbUrl(targetId);
  const thumbnail = cardImageUrl(targetId, apiLang);

  const title = truncateSafe(`${sanitizeExternal(detail.name || String(detail.cardId))} (${detail.cardId})`, 256);
  const fields = [];
  const statusLines = [statusText];
  if (detail.hasErrataNotice) statusLines.push(copy.errata);
  if (validCardId(detail.queriedId) && detail.queriedId !== detail.cardId) {
    statusLines.push(`${copy.queriedAlias}: ${detail.queriedId}`);
  }
  if (validCardId(detail.relatedPoolCardId)) {
    statusLines.push(`${copy.relatedPool}: ${detail.relatedPoolCardId}`);
  }
  fields.push({name: copy.statusField, value: truncateSafe(statusLines.join('\n'), 1024), inline: true});

  const stats = formatCardStats(detail, apiLang);
  if (stats) fields.push({name: copy.typeField, value: truncateSafe(stats, 1024), inline: true});

  const otherNames = Object.entries(detail.names || {})
    .filter(([code, name]) => code !== apiLang && name)
    .map(([code, name]) => `${LANGUAGE_NAMES[code] || code}: ${sanitizeExternal(name)}`);
  if (otherNames.length) {
    fields.push({name: copy.namesField, value: truncateSafe(otherNames.join(' / '), 1024), inline: false});
  }

  const footerParts = [];
  if (detail.onlineOnly) footerParts.push(copy.onlinePreview);
  else if (detail.textSource === 'history') footerParts.push(`${copy.historyText}${detail.textVersion ? ` · ${detail.textVersion}` : ''}`);
  else if (detail.textSource === 'modern') footerParts.push(`${copy.modernText}${detail.textVersion ? ` · ${detail.textVersion}` : ''}`);
  if (detail.textFallback && detail.textLanguage) {
    footerParts.push(`${copy.fallbackLang}: ${LANGUAGE_NAMES[detail.textLanguage] || detail.textLanguage}`);
  }
  const footerText = truncateSafe(footerParts.join(' | '), 2048);

  // Reserve budget so total embed size stays strictly below Discord's 6000-char cap.
  const nonDescLength = title.length + footerText.length +
    fields.reduce((sum, field) => sum + field.name.length + field.value.length, 0);
  const maxDesc = Math.max(200, Math.min(3900, 5800 - nonDescLength));
  const {text: description} = composeEffectBody(detail, copy, maxDesc, url);

  return {
    title,
    url,
    color: STATUS_COLORS[statusKey] ?? STATUS_COLORS.outside,
    thumbnail,
    fields,
    description: description || undefined,
    footer: footerText || undefined
  };
}
