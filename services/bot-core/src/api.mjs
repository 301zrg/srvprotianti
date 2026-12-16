export function shanghaiDay(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(date).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
  return {date: `${parts.year}-${parts.month}-${parts.day}`, month: `${parts.year}${parts.month}`,
    hour: Number(parts.hour), minute: Number(parts.minute)};
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export class GameApi {
  constructor(config, fetchImpl = fetch) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '') + '/';
    this.timeoutMs = config.timeoutMs;
    this.fetch = fetchImpl;
  }

  async request(route, options = {}) {
    const {timeoutMs = this.timeoutMs, retries = 1, ...fetchOptions} = options;
    const url = new URL(route.replace(/^\/+/, ''), this.baseUrl);
    const maxAttempts = Math.max(1, 1 + (Number.isInteger(retries) && retries >= 0 ? retries : 0));
    let lastError;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const signal = AbortSignal.timeout(timeoutMs);
      try {
        const response = await this.fetch(url, {cache: 'no-store', signal, ...fetchOptions});
        if (!response.ok) {
          const error = new Error(`Game API HTTP ${response.status}`);
          error.status = response.status;
          if (attempt + 1 < maxAttempts && (response.status === 429 || response.status >= 500)) {
            await delay(300);
            continue;
          }
          throw error;
        }
        return await response.json();
      } catch (error) {
        lastError = error;
        if (attempt + 1 >= maxAttempts || error.status && error.status < 500 && error.status !== 429) break;
        await delay(300);
      }
    }
    throw lastError;
  }

  async getRooms() {
    const result = await this.request('api/public/rooms');
    if (!Array.isArray(result?.rooms)) throw new Error('Game API returned invalid rooms data');
    return result.rooms;
  }

  async getMonthlyTop10(month) {
    const result = await this.request(`api/ladder?type=month&month=${encodeURIComponent(month)}&page=1&pageSize=10`);
    if (!Array.isArray(result?.ladder)) throw new Error('Game API returned invalid ranking data');
    return result;
  }

  getDeckUsage(month) {
    return this.request(`api/ladder/usage/decks?${new URLSearchParams({period: 'month', month})}`);
  }

  getDeckDetail(month, deckTypeId) {
    return this.request(`api/ladder/deck-detail?${new URLSearchParams({period: 'month', month, deckTypeId: String(deckTypeId)})}`);
  }

  getCardUsage(month, metric, lang) {
    return this.request(`api/ladder/usage/cards?${new URLSearchParams({period: 'month', month, metric, lang, page: '1'})}`);
  }

  async getWinStreaks() {
    const result = await this.request('api/ladder/streaks');
    if (!Array.isArray(result?.streaks) || result.streaks.length > 100 ||
        !Number.isFinite(Date.parse(result.serverTime)) || result.windowSeconds !== 60 ||
        result.streaks.some(row => !Number.isSafeInteger(row.matchId) || row.matchId < 1 ||
          row.eventId !== `match:${row.matchId}` || typeof row.player !== 'string' || row.player.length > 64 ||
          !Number.isSafeInteger(row.streak) || row.streak < 5 || !Number.isFinite(Date.parse(row.settledAt)) ||
          !Number.isFinite(Date.parse(row.expiresAt)) ||
          ![row.points, row.wins, row.losses, row.diff, row.winRate].every(Number.isFinite))) {
      throw new Error('Game API returned invalid win streak data');
    }
    return result;
  }

  async getPublicPlayer(player, month) {
    const result = await this.request('api/ladder/player', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({player, month, page: 1, password: ''})
    });
    if (typeof result?.found !== 'boolean' || result.authenticated === true) {
      throw new Error('Game API returned invalid public player data');
    }
    return result;
  }

  async searchCards({q, lang = 'zh', poolOnly = false, fallback = false, limit = 8} = {}, requestOptions = {}) {
    const params = new URLSearchParams({
      q: String(q ?? ''),
      lang: ['zh', 'ja', 'en', 'ko'].includes(lang) ? lang : 'zh',
      poolOnly: poolOnly ? '1' : '0',
      limit: String(Number.isInteger(limit) && limit >= 1 && limit <= 20 ? limit : 8)
    });
    if (fallback) params.set('fallback', '1');
    const result = await this.request(`api/cards/search?${params}`, requestOptions);
    if (!Array.isArray(result?.results)) throw new Error('Game API returned invalid card search data');
    return result;
  }

  async getCardDetail(id, lang = 'zh', requestOptions = {}) {
    const raw = typeof id === 'number' ? String(id) : String(id ?? '').trim();
    if (!/^\d{1,10}$/.test(raw)) throw Object.assign(new Error('Invalid card ID'), {code: 'invalid_card_id'});
    const numericId = Number(raw);
    if (!Number.isInteger(numericId) || numericId < 1 || numericId > 4294967295) {
      throw Object.assign(new Error('Invalid card ID'), {code: 'invalid_card_id'});
    }
    const safeLang = ['zh', 'ja', 'en', 'ko'].includes(lang) ? lang : 'zh';
    const result = await this.request(`api/cards/${numericId}?${new URLSearchParams({lang: safeLang})}`, requestOptions);
    if (!Number.isInteger(result?.cardId) || result.cardId < 1 || result.cardId > 4294967295) {
      throw new Error('Game API returned invalid card detail data');
    }
    return result;
  }
}
