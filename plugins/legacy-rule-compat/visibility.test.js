'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {PluginHost} = require('../../plugin-system');
const {RemovedZones} = require('./facedown-banish');
const plugin = require('./index');
const manifest = require('./plugin.json');
const defaults = require('./config.default.json');

function setup(options = {}) {
  const host = new PluginHost('.', {warn() {}});
  const record = {manifest, config: {...defaults, ...options}};
  host.plugins.push(record);
  try {
    plugin.register(host.makeApi(record, {}));
  } catch (error) {
    host.failPlugin(record, error, 'registration');
  }
  return host;
}

const context = {duelRule: 2, audience: 'player'};

test('absent, disabled and other environments do not install a stream filter', () => {
  assert.equal(new PluginHost('.', {}).createGameMessageFilter(context), null);
  assert.equal(setup().createGameMessageFilter(context), null);
  assert.equal(setup({enabled: true, hideFacedownBanishedCards: false}).createGameMessageFilter(context), null);
  assert.equal(setup({enabled: true}).createGameMessageFilter({duelRule: 5}), null);
});

test('policy is frozen and an enabled lifecycle failure closes only its scope', () => {
  const host = setup({enabled: true});
  const first = host.createGameMessageFilter(context);
  host.plugins[0].config.enabled = false;
  assert.equal(typeof first, 'function');
  assert.throws(() => host.createGameMessageFilter({...context, publicHand: true}));
  const failed = setup({enabled: true, environment: 'invalid'});
  assert.throws(() => failed.createGameMessageFilter(context));
  assert.equal(failed.createGameMessageFilter({duelRule: 5}), null);
  host.plugins[0].config.enabled = true;
  host.failPlugin(host.plugins[0], new Error(), 'init');
  assert.throws(() => host.createGameMessageFilter(context));
});

test('strict hook composes by priority, isolates inputs, and never swallows failures', () => {
  const host = new PluginHost('.', {});
  host.registerHook('later', 'game_msg_filter', () => data => Buffer.concat([data, Buffer.of(8)]));
  host.registerHook('first', 'game_msg_filter', ctx => {
    assert.equal(ctx.audience, 'spectator');
    return data => { data[1] = 7; };
  }, 1);
  const input = Buffer.of(1, 2);
  const stream = () => host.createGameMessageFilter({audience: 'spectator'});
  assert.deepEqual(stream()(input), Buffer.of(1, 7, 8));
  assert.deepEqual(input, Buffer.of(1, 2));
  host.registerHook('broken', 'game_msg_filter', () => () => false);
  assert.throws(() => stream()(input));
  host.removeRegistrations('broken');
  host.registerHook('broken', 'game_msg_filter', () => () => { throw new Error('closed'); });
  assert.throws(() => stream()(input), /closed/);
});

test('independent zones compact on removal and only explicit face-up is public', () => {
  const a = new RemovedZones();
  const b = new RemovedZones();
  a.set(0, 0, 10);
  a.set(0, 1, 1);
  a.set(1, 0, 0);
  assert.equal(a.visible(0, 0), false);
  assert.equal(a.visible(0, 1), true);
  assert.equal(b.visible(0, 1), false);
  a.remove(0, 0);
  assert.equal(a.visible(0, 0), true);
  assert.equal(a.visible(1, 0), false);
  assert.equal(a.visible(0, 1), false);
  assert.throws(() => a.zone(2));
});

// Native 0x1362 capture: Gold Sarcophagus -> D.D.R. -> Esper Girl -> Heavy Storm.
const hex = s => Buffer.from(s, 'hex');
const start = hex('040002401f0000401f00002800000028000000');
const enter = hex('32aef4cc02000120080020000a40000000');
const leave = hex('32aef4cc020020000a0002020a40000000');
const query = hex('0700200050000000ff1ff800aef4cc020020000aaef4cc021100000007000000000000002000000002000000c409000034080000c409000034080000400000000000000000000000000000000000000000000000');
const hidden = hex('070020001000000003000000000000000020000a');
const stream = (audience = 'player') => setup({enabled: true}).createGameMessageFilter({...context, audience});
const select = hex('0f0000010101aef4cc0200200005');

test('native move, query, return to hand and re-entry retain only permitted identity', () => {
  const f = stream();
  f(start);
  const original = Buffer.from(query);
  assert.deepEqual(f(enter), hex('3200000000000120080020000a40000000'));
  assert.deepEqual(f(query), hidden);
  assert.deepEqual(query, original);
  assert.equal(enter.readUInt32LE(1), 46986414);
  assert.deepEqual(f(leave), leave);
  assert.deepEqual(f(enter).readUInt32LE(1), 0);
  const opponent = stream();
  const observer = stream('spectator');
  for (const other of [opponent, observer]) {
    other(enter);
    assert.deepEqual(other(hidden), hidden);
    const redacted = hex('32000000000020000a0002020a40000000');
    assert.deepEqual(other(redacted), redacted);
  }
});

test('mixed snapshot strips aliases and stats, keeps zero records, and rebuilds coordinates', () => {
  const f = stream();
  const face = Buffer.from(query.subarray(4));
  face[14] = 1;
  face[15] = 5;
  const blank = Buffer.alloc(80);
  blank.writeUInt32LE(80);
  const header = hex('060020');
  const result = f(Buffer.concat([header, query.subarray(4), face, blank]));
  assert.deepEqual(result, Buffer.concat([header, hidden.subarray(4), face, blank]));
  assert.equal(f(select).readUInt32LE(6), 0);
  f(leave);
  assert.deepEqual(f(select), select);
  f(hex('32aef4cc02002000050020010540000000'));
  assert.equal(f(select).readUInt32LE(6), 0);
  f(hex('060020'));
  assert.equal(f(select).readUInt32LE(6), 0);
});

test('public 0x05 and POS_CHANGE, both select groups, unknown sequence, new duel and stream', () => {
  const f = stream();
  const up = hex('32e7b3e705000121080020000540000000');
  assert.deepEqual(f(up), up);
  assert.deepEqual(f(select), select);
  assert.equal(stream()(select).readUInt32LE(6), 0);
  const down = hex('35aef4cc02002000050a');
  assert.equal(f(down).readUInt32LE(1), 0);
  const groups = hex('1a000101010201aef4cc020020000a02aef4cc0200200505e7b3e70500040001');
  const expected = Buffer.from(groups);
  expected.fill(0, 7, 11).fill(0, 16, 20);
  assert.deepEqual(f(groups), expected);
  const reveal = hex('35aef4cc020020000a05');
  assert.deepEqual(f(reveal), reveal);
  assert.deepEqual(f(select), select);
  f(start);
  assert.equal(f(select).readUInt32LE(6), 0);
});

test('confirmation and hint do not expose unknown banished cards or alter public zones', () => {
  const f = stream();
  const confirm = hex('1f000002aef4cc02002000e7b3e705000200');
  assert.deepEqual(f(confirm), hex('1f00000200000000002000e7b3e705000200'));
  assert.equal(f(hex('a00020000a02aef4cc02')).readUInt32LE(6), 0);
  const other = Buffer.from(query);
  other[2] = 4;
  assert.deepEqual(f(other), other);
});

test('malformed protected payloads fail closed, unknown position never authorizes disclosure', () => {
  for (const bad of [Buffer.alloc(0), enter.subarray(0, 16), query.subarray(0, 14),
    select.subarray(0, 12), hex('1a000101010200'), hex('06002000000000'),
    hex('0600201000000000000000aef4cc020020000a'),
    hex('0600201000000001000000aef4cc020020000a'),
    hex('0600201000000003000000aef4cc0200200105'),
    hex('0600201000000007000000aef4cc0200200005'),
    hex('0600201400000003800000aef4cc0200200005ffffffff'), hex('060220'), hex('3501')]) {
    assert.throws(() => stream()(bad), undefined, bad.toString('hex'));
  }
  const unknown = Buffer.from(query);
  unknown[19] = 0;
  assert.equal(stream()(unknown).readUInt32LE(12), 0);
});

test('selection formats preserve every non-code byte including counts and response indices', () => {
  const f = stream();
  f(enter);
  for (const [prefix, suffix] of [
    ['0f0000010101', '0a'], ['140000010101', '01'], ['16000100010001', '0100'],
    ['1700000100000001010001', '01000000'], ['190001', '']
  ]) {
    const raw = hex(prefix + 'aef4cc02002000' + suffix);
    assert.deepEqual(f(raw), hex(prefix + '00000000002000' + suffix));
  }
});

test('real discovery fails closed on invalid configuration or missing module; removal restores baseline', async t => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const root = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'srvpro-visibility-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const dir = path.join(root, 'fixture');
  const discover = async () => {
    const host = new PluginHost(root, {warn() {}, info() {}});
    await host.register({});
    await host.init({});
    return host;
  };
  assert.equal((await discover()).createGameMessageFilter(context), null);
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, 'plugin.json'), JSON.stringify({...manifest, main: require.resolve('./index')}));
  await fs.writeFile(path.join(dir, 'config.default.json'), JSON.stringify(defaults));
  const config = path.join(dir, 'config.json');
  await fs.writeFile(config, '{"enabled":true}');
  const active = (await discover()).createGameMessageFilter(context);
  assert.equal(active(enter).readUInt32LE(1), 0);
  await fs.writeFile(config, '{"enabled":');
  const broken = await discover();
  assert.throws(() => broken.createGameMessageFilter(context));
  await fs.writeFile(config, '{"enabled":true}');
  await fs.writeFile(path.join(dir, 'plugin.json'), JSON.stringify(manifest));
  const missing = await discover();
  assert.throws(() => missing.createGameMessageFilter(context));
  assert.equal(missing.createGameMessageFilter({duelRule: 5}), null);
  await fs.unlink(path.join(dir, 'plugin.json'));
  assert.equal((await discover()).createGameMessageFilter(context), null);
});
