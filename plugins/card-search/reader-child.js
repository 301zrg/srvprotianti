'use strict';

// Short-lived read-only SQLite helper (node:sqlite) run as a child process so the
// game server's event loop never waits on disk or holds a database handle.
//   index <json spec>        verify bytes/SHA-256 of each file, print per-file id rows
//   card  <file> <id>        print one datas+texts row (or null)
// Exit code 2 = node:sqlite unavailable, 3 = verification failure, 1 = other error.

const crypto = require('crypto');
const fs = require('fs');

const SEPARATOR = '-'.repeat(30);

function open(filename) {
  let DatabaseSync;
  try {
    ({DatabaseSync} = require('node:sqlite'));
  } catch (error) {
    console.error('node:sqlite is unavailable in this Node.js runtime');
    process.exit(2);
  }
  return new DatabaseSync(filename, {readOnly: true});
}

function fail(code, message) {
  console.error(message);
  process.exit(code);
}

function indexMode(specText) {
  const spec = JSON.parse(specText);
  const files = {};
  for (const file of spec.files) {
    const stat = fs.statSync(file.path);
    if (stat.size !== file.bytes) fail(3, `Size mismatch: ${file.key}`);
    const hash = crypto.createHash('sha256').update(fs.readFileSync(file.path)).digest('hex');
    if (hash !== file.sha256) fail(3, `SHA-256 mismatch: ${file.key}`);
    const db = open(file.path);
    try {
      const rows = db.prepare(
        'SELECT d.id AS id, d.alias AS alias, d.type AS type, t.name AS name, d.atk,d.def,d.level,d.race,d.attribute,t.desc, ' +
        "CASE WHEN (t.desc LIKE '【1103%' OR t.desc LIKE '[1103%') AND INSTR(t.desc, ?) > 0 THEN 1 ELSE 0 END AS errata " +
        'FROM datas d LEFT JOIN texts t ON t.id = d.id').all(SEPARATOR);
      files[file.key] = rows.map(row => [row.id, row.alias, row.type, row.name, row.errata, row.atk, row.def, row.level, row.race, row.attribute, row.desc]);
    } finally {
      db.close();
    }
  }
  process.stdout.write(JSON.stringify({files}));
}

function cardMode(filename, idText) {
  const id = Number(idText);
  if (!Number.isInteger(id) || id < 1) fail(1, 'Invalid card id');
  const db = open(filename);
  try {
    const row = db.prepare(
      'SELECT d.id AS id, d.type AS type, d.atk AS atk, d.def AS def, d.level AS level, d.race AS race, ' +
      'd.attribute AS attribute, t.name AS name, t.desc AS desc FROM datas d LEFT JOIN texts t ON d.id = t.id WHERE d.id = ?').get(id);
    process.stdout.write(JSON.stringify(row ? {...row} : null));
  } finally {
    db.close();
  }
}

try {
  const [mode, first, second] = process.argv.slice(2);
  if (mode === 'index') indexMode(first);
  else if (mode === 'card') cardMode(first, second);
  else fail(1, 'Usage: reader-child.js index <spec> | card <file> <id>');
} catch (error) {
  fail(1, String(error && error.message || error));
}
