'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const {EventEmitter} = require('node:events');
const coffee = require('coffeescript');
const {PluginHost} = require('./plugin-system');
const {YGOProMessagesHelper} = require('./YGOProMessages');
const {SpectatorPacketForwarder, filterSpectatorPacket} = require('./spectator-packets');
const plugin = require('./plugins/legacy-rule-compat');
const manifest = require('./plugins/legacy-rule-compat/plugin.json');
const defaults = require('./plugins/legacy-rule-compat/config.default.json');

const source = fs.readFileSync(__dirname + '/ygopro-server.coffee', 'utf8').replace(/\r\n/g, '\n');
function section(from, to) {
  const begin = source.indexOf(from);
  const end = source.indexOf(to, begin + from.length);
  assert.ok(begin !== -1 && end > begin);
  return source.slice(begin, end);
}

// Exercise the actual host queue callback and GAME_MSG caches without opening
// a listener or loading the operator's credentials.
const code = coffee.compile([
  section("ygopro.stoc_follow 'GAME_MSG'", '#房间管理'),
  section("ygopro.stoc_follow 'FIELD_FINISH'", "ygopro.stoc_follow 'DUEL_END'"),
  'attach = (server) ->',
  section('  game_filter = undefined', '  queuedServerDataHandler ='),
  '  return serverDataHandler',
  'return attach'
].join('\n'), {bare: true});

function createHost(enabled, duelRule = 2) {
  const pluginHost = new PluginHost('.', {});
  const record = {manifest, config: {...defaults, enabled}};
  pluginHost.plugins.push(record);
  plugin.register(pluginHost.makeApi(record, {}));
  const helper = new YGOProMessagesHelper();
  const sent = [], resent = [], warnings = [];
  helper.send = async (_, packet) => sent.push(packet);
  const ygopro = {
    helper, constants: helper.constants,
    stoc_follow: (name, sync, fn) => helper.addHandler('STOC_' + name,
      (buf, info, datas, params) => fn(buf, info, params.client, params.server, datas), sync, 1),
    stoc_send: (_, type, payload) => resent.push(payload)
  };
  const room = {hostinfo: {duel_rule: duelRule, mode: 0}, recover_buffers: [[], []], refreshLastActiveTime() {}};
  const server = {client: {rid: 0, pos: 0, actual_version: 0x1362}, destroy() { this.closed = true; }};
  const globals = {pluginHost, ygopro, ROOM_all: [room], YGOProMsg: require('ygopro-msg-encode'),
    msg_polyfill: require('./msg-polyfill'), log: {warn: (...args) => warnings.push(args)},
    settings: {modules: {retry_handle: {}, heartbeat_detection: {}, dialogues: {}, reconnect: {enabled: true}}}};
  const attach = new Function(...Object.keys(globals), code)(...Object.values(globals));
  return {push: attach(server), pluginHost, room, server, sent, resent, warnings};
}

function frame(data, type = 1) {
  const packet = Buffer.concat([Buffer.of(0, 0, type), Buffer.from(data, 'hex')]);
  packet.writeUInt16LE(packet.length - 2);
  return packet;
}
const move = frame('32aef4cc02000120080020000a40000000');
const query = frame('070020001400000007000000aef4cc020020000aaef4cc02');
const masked = frame('070020001000000003000000000000000020000a');
const select = frame('0f0000010101aef4cc020020000a');
const replay = frame('aef4cc020020000a', 23);
const input = Buffer.concat([move, query, select, replay]);
const secret = Buffer.from('aef4cc02', 'hex');

test('disabled and out of scope remain byte identical even across split frames', async () => {
  for (const host of [createHost(false), createHost(true, 5)]) {
    await host.push(input.subarray(0, 2));
    await host.push(input.subarray(2));
    assert.deepEqual(Buffer.concat(host.sent), input);
  }
});

test('0x1361 and 0x1362 filter before selection cache and reconnect resend', async () => {
  for (const version of [0x1361, 0x1362]) {
    const {push, server, sent, resent} = createHost(true);
    server.client.actual_version = version;
    const original = Buffer.from(input);
    await push(input.subarray(0, 24));
    await push(input.subarray(24));
    assert.deepEqual(sent[1], masked);
    assert.deepEqual(sent[3], replay);
    assert.ok(!Buffer.concat(sent.slice(0, 3)).includes(secret));
    assert.deepEqual(input, original);
    const cached = server.client.last_game_msg;
    assert.deepEqual(cached, sent[2].subarray(3));
    server.client = {...server.client, reconnecting: true};
    await push(Buffer.concat([frame('040002401f0000401f00000000000000000000'),
      frame('060120'), frame('0600201400000007000000aef4cc020020000aaef4cc02'), frame('', 48)]));
    assert.equal(server.client.reconnecting, false);
    assert.deepEqual(resent, [cached]);
    assert.ok(!Buffer.concat(sent.slice(4)).includes(secret));
    assert.equal(server.closed, undefined);
    await push(frame('32aef4cc020020000a0002020a40000000'));
    assert.ok(sent.at(-1).includes(secret));
  }
});

test('recovery saves filtered frames, malformed frames stop queued traffic and suppress raw diagnostics', async () => {
  const {push, room, server, sent, warnings} = createHost(true);
  room.recovering = true;
  await push(Buffer.concat([move, query]));
  assert.equal(sent.length, 0);
  assert.equal(room.recover_buffers[0].length, 2);
  assert.ok(!Buffer.concat(room.recover_buffers[0]).includes(secret));
  room.recovering = false;
  await push(frame('070020001400000007000000aef4cc02'));
  await push(replay);
  assert.ok(server.closed);
  assert.equal(sent.length, 0);
  assert.equal(warnings.length, 1);
  assert.ok(!JSON.stringify(warnings).includes('aef4cc02'));
});

test('incomplete reconnect snapshot cannot reach FIELD_FINISH resend', async () => {
  const {push, server, resent} = createHost(true);
  server.client.reconnecting = true;
  server.client.last_game_msg = Buffer.of(3);
  await push(Buffer.concat([frame('040002401f0000401f00000000000000000000'), frame('060120'), frame('', 48)]));
  assert.ok(server.closed);
  assert.deepEqual(resent, []);
});

test('spectator history receives independent reframed packets and leaves replay alone', async () => {
  const {pluginHost} = createHost(true);
  const filter = pluginHost.createGameMessageFilter({audience: 'spectator', duelRule: 2});
  const history = [];
  const forwarder = new SpectatorPacketForwarder({duelEndType: 22,
    onPacket: packet => history.push(filterSpectatorPacket(packet, 1, filter))});
  await forwarder.push(input.subarray(0, 6));
  await forwarder.push(input.subarray(6));
  assert.deepEqual(history[1], masked);
  assert.ok(!Buffer.concat(history.slice(0, 3)).includes(secret));
  assert.deepEqual(history[3], replay);
  assert.ok(query.includes(secret));
});

test('watch_public_hand cannot expose the recorder to live or late spectators', async () => {
  const watcherCode = coffee.compile([
    'attach = (room) ->',
    section('  if settings.modules.cloud_replay.enable_halfway_watch and !room.watcher', '\n  await return\n\n# 登场台词'),
    'class TestRoom',
    section('  join_post_watch: (client) ->', '  join_player: (client) ->'),
    'return {attach, TestRoom}'
  ].join('\n'), {bare: true});
  for (const enabled of [true, false]) {
    const {pluginHost} = createHost(enabled);
    const helper = new YGOProMessagesHelper();
    helper.send = async (client, packet) => client.received.push(packet);
    const globals = {pluginHost, SpectatorPacketForwarder, filterSpectatorPacket, ROOM_all: [],
      net: {connect: () => new EventEmitter()}, _: require('underscore'),
      ygopro: {helper, constants: {DUEL_STAGE: {BEGIN: 0}, COLORS: {}},
        stoc_send_chat_to_room() {}, stoc_send_chat() {}},
      settings: {modules: {cloud_replay: {enable_halfway_watch: true}, test_mode: {watch_public_hand: true}}}};
    const {attach, TestRoom} = new Function(...Object.keys(globals), watcherCode)(...Object.values(globals));
    const live = {received: []}, late = {received: [], setTimeout() {}};
    const room = Object.assign(new TestRoom(), {hostinfo: {duel_rule: 2}, duel_stage: 1,
      watchers: [live], watcher_buffers: [], recorder: new EventEmitter()});
    globals.ROOM_all.push(room);
    attach(room);
    assert.equal(room.watcher === room.recorder, !enabled);
    room.watcher.emit('data', Buffer.concat([move, query]));
    await room.watcher_forwarder.idle();
    assert.ok(await room.join_post_watch(late));
    assert.deepEqual(late.received, live.received);
    assert.equal(late.received.length, 2);
    assert.equal(Buffer.concat(late.received).includes(secret), !enabled);
  }
});

test('0x1361 converts confirmation only after masking and caches the converted payload', async () => {
  const host = createHost(true);
  host.server.client.actual_version = 0x1361;
  await host.push(frame('1f000001aef4cc02002000'));
  assert.deepEqual(host.sent[0], frame('1f000100000000002000'));
  assert.deepEqual(host.server.client.last_game_msg, host.sent[0].subarray(3));
});
