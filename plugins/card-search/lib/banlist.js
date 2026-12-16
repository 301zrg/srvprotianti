'use strict';

// Reads the named "!section" of a YGOPro lflist.conf: {cardId: limit}. The section is
// chosen explicitly (never "the first non-comment line") because future environments
// may carry several lists.
function parseBanlist(text, section) {
  let entries = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('!')) {
      if (entries) break;
      if (line.slice(1).trim() === section) entries = new Map();
      continue;
    }
    if (!entries) continue;
    const parts = line.split(/\s+/);
    if (parts.length >= 2 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1])) {
      const limit = Number(parts[1]);
      if (limit > 3) throw new Error(`Banlist limit out of range for ${parts[0]}`);
      entries.set(Number(parts[0]), limit);
    }
  }
  if (!entries || !entries.size) throw new Error(`Banlist section !${section} is missing or empty`);
  return entries;
}

module.exports = {parseBanlist};
