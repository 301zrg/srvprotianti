import assert from 'node:assert/strict';
import test from 'node:test';
import {GameApi} from '../src/api.mjs';
import {buildDiscordCardEmbedData, cardImageUrl, formatAutocompleteChoices, formatCardPlainText, truncateSafe} from '../src/cards.mjs';
import {CommunityService, splitLines} from '../src/service.mjs';

const logger = {write: async () => {}};

const sanganSearch = {
  cardId: 26202165, name: '三眼怪', nameLanguage: 'zh',
  names: {zh: '三眼怪', ja: 'クリッター', en: 'Sangan', ko: '크리터'},
  zone: 'monster', type: 33, inPool: true, limit: 1, hasErrataNotice: true, deckEligible: true,
  status: 'limited', atk: 1000, def: 600, level: 3, race: 8, attribute: 32,
  ygocdbUrl: 'https://ygocdb.com/card/26202165'
};

const sanganDetail = {
  ...sanganSearch,
  lang: 'zh', textLanguage: 'zh', textFallback: false,
  textSource: 'history', textVersion: '1103-201103-v7',
  activeHeader: '【1103旧效果】',
  activeText: '这张卡从场上送去墓地时，从卡组把1只攻击力1500以下的怪兽加入手卡。',
  comparisonHeader: '【现代效果】',
  comparisonText: '这个卡名的效果1回合只能使用1次。①：这张卡从场上送去墓地的场合发动。',
  desc: '【1103旧效果】\n这张卡从场上送去墓地时，从卡组把1只攻击力1500以下的怪兽加入手卡。\n------------------------------\n【现代效果】\n这个卡名的效果1回合只能使用1次。①：这张卡从场上送去墓地的场合发动。'
};

test('GameApi card search and detail validate inputs and honor per-request retries and timeout', async () => {
  const calls = [];
  const api = new GameApi({baseUrl: 'https://api.example.test', timeoutMs: 5000}, async (url, options) => {
    calls.push({url: String(url), options});
    if (String(url).includes('q=fail')) return new Response('{}', {status: 503});
    if (String(url).includes('/api/cards/search')) return new Response(JSON.stringify({results: [sanganSearch], total: 1, source: 'local'}));
    return new Response(JSON.stringify(sanganDetail));
  });
  const search = await api.searchCards({q: '三眼怪', lang: 'zh', limit: 8});
  assert.equal(search.results[0].cardId, 26202165);
  assert.match(calls[0].url, /\/api\/cards\/search\?q=%E4%B8%89%E7%9C%BC%E6%80%AA&lang=zh&poolOnly=0&limit=8$/);

  const detail = await api.getCardDetail(26202165, 'ja');
  assert.equal(detail.cardId, 26202165);
  assert.match(calls[1].url, /\/api\/cards\/26202165\?lang=ja$/);

  const beforeFail = calls.length;
  await assert.rejects(api.searchCards({q: 'fail', lang: 'zh'}, {timeoutMs: 1000, retries: 0}), /503/);
  assert.equal(calls.length - beforeFail, 1, 'autocomplete retries=0 must not retry 503');

  await assert.rejects(api.getCardDetail('0', 'zh'), {code: 'invalid_card_id'});
  await assert.rejects(api.getCardDetail('abc', 'zh'), {code: 'invalid_card_id'});
});

test('service.card handles single hit, token status, multi-candidates, old server 404 and online fallback', async () => {
  const requests = [];
  const tokenCard = {
    cardId: 73915052, name: '绵羊衍生物', names: {zh: '绵羊衍生物', en: 'Sheep Token'},
    zone: 'monster', type: 16401, inPool: true, limit: null, hasErrataNotice: false, deckEligible: false,
    status: 'token', atk: 0, def: 0, level: 1, race: 16384, attribute: 1,
    desc: '衍生物', activeText: '衍生物', textSource: 'history', textLanguage: 'zh', textFallback: false
  };
  const service = new CommunityService({
    logger,
    api: {
      searchCards: async params => {
        requests.push(['search', params]);
        if (params.q === '三眼怪') return {results: [sanganSearch], total: 1, source: 'local'};
        if (params.q === '绵羊衍生物') return {results: [tokenCard], total: 1, source: 'local'};
        if (params.q === '龙') {
          return {
            results: Array.from({length: 8}, (_, i) => ({
              cardId: 1000 + i, name: `龙${i + 1}`, names: {zh: `龙${i + 1}`},
              inPool: i < 4, limit: i === 0 ? 0 : 3, deckEligible: true, hasErrataNotice: false
            })),
            total: 20, source: 'local'
          };
        }
        if (params.q === '新卡') {
          if (!params.fallback) return {results: [], total: 0, source: 'local', fallbackStatus: 'skipped'};
          return {
            results: [{cardId: 99999999, name: '新卡', inPool: false, limit: null, deckEligible: true, source: 'online', previewDesc: '在线预览效果', previewLanguage: 'zh'}],
            total: 1, source: 'online', fallbackStatus: 'hit'
          };
        }
        if (params.q === 'old-server') throw Object.assign(new Error('HTTP 404'), {status: 404});
        return {results: [], total: 0, source: 'local'};
      },
      getCardDetail: async (id, lang) => {
        requests.push(['detail', id, lang]);
        if (id === 26202165) return sanganDetail;
        if (id === 73915052) return tokenCard;
        throw Object.assign(new Error('HTTP 404'), {status: 404});
      }
    }
  });

  const hit = await service.card('三眼怪', ['zh-cn'], {platform: 'qq'});
  assert.equal(hit.kind, 'detail');
  assert.match(hit.messages[0], /限制\(1\)/);
  assert.match(hit.messages[0], /含1103勘误前效果/);
  assert.match(hit.messages[0], /https:\/\/ygocdb\.com\/card\/26202165/);

  const token = await service.card('绵羊衍生物', ['zh-cn'], {platform: 'qq'});
  assert.equal(token.kind, 'detail');
  assert.match(token.messages[0], /衍生物，不可投入卡组/);
  assert.doesNotMatch(token.messages[0], /无限制/);

  const qqList = await service.card('龙', ['zh-cn'], {platform: 'qq', maxCandidates: 6});
  assert.equal(qqList.kind, 'candidates');
  assert.equal(qqList.candidates.length, 6);
  const discordList = await service.card('龙', ['en-us'], {platform: 'discord', maxCandidates: 8});
  assert.equal(discordList.candidates.length, 8);

  const online = await service.card('新卡', ['zh-cn'], {platform: 'qq'});
  assert.equal(online.kind, 'detail');
  assert.equal(online.card.onlineOnly, true);
  assert.match(online.messages[0], /在线预览效果/);
  assert.ok(!requests.some(([kind, id]) => kind === 'detail' && id === 99999999), 'online-only preview skips detail 404');

  const oldServer = await service.card('old-server', ['zh-cn'], {platform: 'qq'});
  assert.equal(oldServer.kind, 'error');
  assert.equal(oldServer.reason, 'unsupported');

  const mention = await service.card('@everyone', ['zh-cn'], {platform: 'qq'});
  assert.equal(mention.kind, 'empty');
  assert.ok(!mention.messages[0].includes('@everyone'));

  const invalid = await service.card('・・・', ['zh-cn'], {platform: 'qq'});
  assert.equal(invalid.kind, 'error');
  assert.equal(invalid.reason, 'invalid');
});

test('cardAutocomplete uses short deadline, no retries, no fallback and returns [] on failure', async () => {
  const calls = [];
  const service = new CommunityService({
    logger,
    api: {
      searchCards: async (params, options) => {
        calls.push({params, options});
        if (params.q === 'boom') throw new Error('timeout');
        return {results: [sanganSearch], total: 1};
      }
    }
  });
  const choices = await service.cardAutocomplete('三眼', 'ja-jp', {timeoutMs: 1000});
  assert.equal(calls[0].params.fallback, false);
  assert.equal(calls[0].params.lang, 'ja');
  assert.deepEqual(calls[0].options, {timeoutMs: 1000, retries: 0});
  assert.equal(choices.length, 1);
  assert.equal(choices[0].value, '26202165');
  assert.ok(choices[0].name.length <= 100);

  assert.deepEqual(await service.cardAutocomplete('boom', 'en-us'), []);
  assert.deepEqual(await service.cardAutocomplete('   ', 'en-us'), []);
});

test('long 1103 dual-section text prioritizes active section, preserves surrogate pairs and fits QQ/Discord limits', () => {
  const emojiChunk = '😀'.repeat(2100);
  const longDetail = {
    ...sanganDetail,
    activeText: '1103核心生效文本。' + '旧'.repeat(700),
    comparisonText: '现代对照文本。' + emojiChunk
  };
  const qqText = formatCardPlainText(longDetail, 'zh-cn', {maxDescChars: 900});
  assert.ok(qqText.includes('1103核心生效文本。'));
  assert.doesNotThrow(() => splitLines(qqText, 1600));

  const embed = buildDiscordCardEmbedData({...sanganDetail, activeText: emojiChunk, comparisonText: null}, 'ja-jp');
  assert.equal(embed.url, 'https://ygocdb.com/card/26202165');
  assert.equal(embed.thumbnail, 'https://cdn.233.momobako.com/ygoimg/jp/26202165.webp!half');
  assert.ok(embed.description.length <= 3900);
  assert.ok(embed.description.includes('https://ygocdb.com/card/26202165'));
  // Ensure no unpaired high surrogate at any truncation boundary.
  const truncated = truncateSafe('A😀B', 3, '');
  assert.equal(truncated, 'A😀');
  assert.equal(cardImageUrl(26202165, 'zh'), 'https://cdn.233.momobako.com/ygoimg/sc/26202165.webp!half');
  assert.equal(cardImageUrl(26202165, 'en'), 'https://cdn.233.momobako.com/ygoimg/en/26202165.webp!half');
  assert.equal(cardImageUrl(26202165, 'ko'), 'https://cdn.233.momobako.com/ygoimg/jp/26202165.webp!half');
  const choices = formatAutocompleteChoices([{...sanganSearch, name: '😀'.repeat(60)}], 'en-us');
  assert.ok(choices[0].name.length <= 100);
});
