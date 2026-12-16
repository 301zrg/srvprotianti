'use strict';

const LANGUAGES = ['zh', 'ja', 'en', 'ko'];
const UINT32_MAX = 4294967295;
const MAX_QUERY_CODE_POINTS = 64;

// NFKC folds full-width forms; after that every punctuation, symbol and space is
// dropped so "・", "－", quotes or spacing differences never decide a match.
function normalizeName(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\p{Z}\p{C}]+/gu, '');
}

// Card ids are positive uint32 values written as 1..10 ASCII digits (leading zeros allowed).
function parseCardId(text) {
  if (typeof text !== 'string' || !/^\d{1,10}$/.test(text)) return null;
  const value = Number(text);
  return value >= 1 && value <= UINT32_MAX ? value : null;
}

function validQueryText(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || [...trimmed].length > MAX_QUERY_CODE_POINTS || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  return trimmed;
}

// Name used for display: requested language first, then zh/en/ja/ko; reports the language used.
function pickName(names, language, fallbackId) {
  for (const candidate of [language, 'zh', 'en', 'ja', 'ko']) {
    if (names[candidate]) return {name: names[candidate], nameLanguage: candidate};
  }
  return {name: String(fallbackId), nameLanguage: null};
}

// Effect text keeps word boundaries. Name search retains its existing loose matching.
function normalizeEffect(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
}
function effectMatches(text, term, language) {
  const normalized=normalizeEffect(term);
  if (!normalized) return false;
  if (/^\d+$/u.test(normalized)) {
    let at=text.indexOf(normalized);
    while(at>=0){if(!/\d/.test(text[at-1]||'')&&!/\d/.test(text[at+normalized.length]||''))return true;at=text.indexOf(normalized,at+1);}
    return false;
  }
  if (language==='en' || /^[a-z0-9 ]+$/u.test(normalized)) {
    return (' '+text+' ').includes(' '+normalized+' ');
  }
  return text.includes(normalized);
}
module.exports = {normalizeEffect, effectMatches, LANGUAGES, UINT32_MAX, MAX_QUERY_CODE_POINTS, normalizeName, parseCardId, validQueryText, pickName};
