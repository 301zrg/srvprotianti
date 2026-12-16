'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {isDeepStrictEqual} = require('node:util');
const {validateManifest, verifyPayload, readJson} = require('./monitor-core.cjs');
const {SOURCE, expectedPaths, digest, verifyLock} = require('./card-search-release.cjs');

function stage(jobDir, data, before) {
  if (!before) throw Error('Specify absent or the previous active.json');
  const filename = path.join(jobDir, 'manifest.json'), original = fs.readFileSync(filename);
  const manifest = validateManifest(JSON.parse(original), path.basename(jobDir));
  if (manifest.enabled || manifest.schemaVersion !== 2) throw Error('Expected a disabled schema 2 draft');
  const versions = readJson(path.join(__dirname, '../versions.json')), lock = versions.cardSearch;
  const modern = lock.modern.version, history = lock.history.version;
  const old = before === 'absent' ? null : fs.readFileSync(before);
  const previous = old && JSON.parse(old);
  const entry = (kind, current) => {
    const prev = previous?.[kind];
    if (old && (previous?.format !== 1 || !prev?.current)) throw Error('Invalid previous pointer');
    return prev?.current === current ? prev : {current, previous: prev?.current ?? null};
  };
  const pointer = {format: 1, modern: entry('modern', modern), history: entry('history', history), index: lock.index};
  const bytes = isDeepStrictEqual(previous?.index, lock.index) && previous.modern.current === modern &&
    previous.history.current === history ? old : Buffer.from(JSON.stringify(pointer, null, 2) + '\n');
  const sha = value => require('node:crypto').createHash('sha256').update(value).digest('hex');
  const files = expectedPaths(modern, history).map(name => {
    if (name === 'active.json') return {path: name, bytes: bytes.length, sha256: sha(bytes), beforeSha256: old && sha(old)};
    const source = path.join(data, name);
    return {path: name, bytes: fs.statSync(source).size, sha256: digest(source), beforeSha256: null};
  });
  const resources = {format: 1, sourceCommit: versions.cardSearchSource.commit, modern, history, files};
  if (manifest.cardSearchResources && !isDeepStrictEqual(resources, manifest.cardSearchResources)) {
    throw Error('Different resources already staged. Use a new draft.');
  }
  manifest.cardSearchResources = resources;
  verifyLock(manifest, versions);
  const dest = path.join(jobDir, SOURCE);
  if (!fs.existsSync(dest)) {
    const tmp = fs.mkdtempSync(path.join(jobDir, '.cards-'));
    try {
      for (const file of files) {
        const target = path.join(tmp, file.path);
        fs.mkdirSync(path.dirname(target), {recursive: true});
        if (file.path === 'active.json') fs.writeFileSync(target, bytes);
        else fs.copyFileSync(path.join(data, file.path), target);
      }
      fs.renameSync(tmp, dest);
    } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
  }
  verifyPayload({manifest, jobDir});
  if (!original.equals(fs.readFileSync(filename))) throw Error('Draft changed during staging');
  const next = filename + '.cards.tmp';
  fs.writeFileSync(next, JSON.stringify(manifest, null, 2) + '\n', {flag: 'wx'});
  fs.renameSync(next, filename);
  return {id: manifest.id, enabled: false, files: manifest.files.length, resources: files.length, sha256: digest(filename)};
}

if (require.main === module) console.log(stage(...process.argv.slice(2)));
module.exports = {stage};
