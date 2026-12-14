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
