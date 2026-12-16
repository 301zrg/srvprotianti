import {chartPng} from './chart.mjs';
import {shanghaiDay} from './api.mjs';
import {isSingleWaitingTt} from './monitor.mjs';
import {formatHelp, formatMonthly, formatPlay, formatPlayer, formatRooms, formatStatus, formatWaiting, message} from './i18n.mjs';
import {CARD_COPY, findSingleMatch, formatAutocompleteChoices, formatCardCandidatesPlainText, formatCardPlainText, normalizeCardQuery, sanitizeExternal, toApiLang, validCardId} from './cards.mjs';
import {CARD_METRICS, formatMonthlyReport, formatReportQuery, languageKey, localizedUsageModel, reportLabel} from './monthly-report-text.mjs';
import {reportImages} from './monthly-report.mjs';

export function splitLines(value, limit) {
  const chunks = [], lines = String(value).split('\n');
  let current = '';
  for (const line of lines) {
    if (line.length > limit) throw new Error('One output line exceeds the platform message limit');
    if (current && current.length + line.length + 1 > limit) {
      chunks.push(current);
      current = '';
    }
    current += (current ? '\n' : '') + line;
  }
  if (current) chunks.push(current);
  return chunks;
}

export function roomStatus(rooms, checkedAt = Date.now()) {
  return {
    rooms: rooms.length,
    playing: rooms.filter(room => room.istart !== 'wait').length,
    players: rooms.reduce((count, room) => count + (Array.isArray(room.users) ? room.users.length : 0), 0),
    waiting: rooms.filter(isSingleWaitingTt).length,
    checkedAt
  };
}

export class CommunityService {
  constructor({api, adapter = null, logger, guide, monitor = null, monthlyReports = null}) {
    Object.assign(this, {api, adapter, logger, guide, monitor, monthlyReports});
  }

  async notifyWaiting() {
    if (this.adapter) await this.adapter.notifyWaiting(formatWaiting);
  }

  async notifyMonthly() {
    const month = shanghaiDay().month;
    const ranking = await this.api.getMonthlyTop10(month);
    await this.logger.write('monthly_rank_fetched', {month, rankingBasis: ranking.rankingBasis || 'unknown'});
    if (this.adapter) await this.adapter.notifyMonthly(languages => formatMonthly(ranking, month, languages));
  }

  async rooms(languages) {
    try { return {messages: [formatRooms(await this.api.getRooms(), languages)]}; }
    catch (error) {
      await this.logger.write('room_query_failed', {status: error.status || null, code: error.code || 'unknown'});
      return {messages: [message('unavailable', languages)]};
    }
  }

  async player(id, languages) {
    const normalized = String(id || '').trim();
    if (!normalized || normalized.length > 64 || normalized.includes('$') || /[\r\n]/.test(normalized)) {
      return {messages: [message('noPlayer', languages)]};
    }
    try {
      const profile = await this.api.getPublicPlayer(normalized, shanghaiDay().month);
      if (!profile.found) return {messages: [message('noPlayer', languages)]};
      const image = await chartPng(profile.chart, languages);
      return {messages: [formatPlayer(profile, languages), ...(!image ? [message('noChart', languages)] : [])], image};
    } catch (error) {
      await this.logger.write('player_query_failed', {status: error.status || null, code: error.code || 'unknown'});
      return {messages: [message('unavailable', languages)]};
    }
  }

  async top(languages) {
    const month = shanghaiDay().month;
    try {
      const ranking = await this.api.getMonthlyTop10(month);
      await this.logger.write('monthly_rank_fetched', {month, rankingBasis: ranking.rankingBasis || 'unknown', source: 'command'});
      return {messages: [formatMonthly(ranking, month, languages)]};
    } catch (error) {
      await this.logger.write('top_query_failed', {status: error.status || null, code: error.code || 'unknown'});
      return {messages: [message('unavailable', languages)]};
    }
  }

  async meta({month, view = 'report', language = 'en-us'}) {
    try {
      if (!this.monthlyReports || !['report', 'decks', 'export', 'preview', ...CARD_METRICS].includes(view)) throw new Error('Unavailable report');
      if (CARD_METRICS.includes(view)) {
        const model = await this.monthlyReports.cardQuery(month, view, languageKey(language));
        if (!model.cards[view].length) return {messages: [`${reportLabel('empty', language)}\n${model.usageUrl}`]};
        const file = await this.monthlyReports.renderQueue.run(async () => (await import('./monthly-report-render.mjs')).renderCardQuery(model, view, language));
        return {messages: [formatReportQuery(model, language, view)], files: [file]};
      }
      const report = view === 'export' ? await this.monthlyReports.export(month) : await this.monthlyReports.get(month);
      if (!report.files.length) return {messages: [`${reportLabel('empty', language)}\n${report.model.usageUrl}`]};
      if (view === 'export') return {messages: [`${report.model.month} · ${reportLabel(report.published ? 'published' : 'query', language)}\n${reportLabel('snapshot', language)}: ${report.model.generatedAt}\n${report.model.usageUrl}`], files: [report.archive], fallbackFiles: report.files};
      return {messages: [view === 'preview' ? formatMonthlyReport(report.model) : formatReportQuery(report.model, language, view)],
        files: view === 'decks' ? reportImages(report).slice(0, 1) : reportImages(report).map((file, i) => view === 'preview' && i === 0 ? {...file, description: `${file.description} Edition ${report.batch}.`} : file)};
    } catch (error) {
      await this.logger.write('monthly_report_query_failed', {code: error.code || 'unknown', view});
      return {messages: [reportLabel(error.code === 'invalid' ? 'invalid' : 'unavailable', language)]};
    }
  }

  async metaForLanguages({month, view = 'report', languages}) {
    try {
      if (!this.monthlyReports || !['report', 'decks', ...CARD_METRICS].includes(view)) throw new Error('Unavailable report');
      const single = CARD_METRICS.includes(view);
      const report = single ? null : await this.monthlyReports.get(month, languages);
      const model = single ? await this.monthlyReports.cardQuery(month, view, languages) : report.model;
      if (single ? !model.cards[view].length : !report.files.length) return {messages: languages.map(lang => reportLabel('empty', lang) + '\n' + localizedUsageModel(model, lang).usageUrl)};
      const files = single ? [await this.monthlyReports.renderQueue.run(async () => {
        const {localizedCardsFigure} = await import('./localized-report-render.mjs');
        return {name: `cards-${view}-${model.month}.png`, data: await localizedCardsFigure(model, [view], languages).png()};
      })] : view === 'decks' ? reportImages(report).slice(0, 1) : reportImages(report);
      return {messages: languages.map(language => formatReportQuery(localizedUsageModel(model, language), language, view)), files};
    } catch (error) {
      await this.logger.write('monthly_report_query_failed', {code: error.code || 'unknown', view, platform: 'qq'});
      return {messages: [languages.map(lang => reportLabel(error.code === 'invalid' ? 'invalid' : 'unavailable', lang)).join('\n')]};
    }
  }

  async getStatus({cached = false} = {}) {
    if (cached) {
      const snapshot = this.monitor?.getSnapshot();
      if (!snapshot?.available) return {available: false, checkedAt: snapshot?.checkedAt || null};
      return {available: true, ...roomStatus(snapshot.rooms, snapshot.checkedAt)};
    }
    try {
      return {available: true, ...roomStatus(await this.api.getRooms())};
    } catch (error) {
      await this.logger.write('status_query_failed', {status: error.status || null, code: error.code || 'unknown'});
      return {available: false, checkedAt: this.monitor?.getSnapshot()?.checkedAt || null};
    }
  }

  async status(languages) {
    return {messages: [formatStatus(await this.getStatus({cached: true}), languages)]};
  }

  async card(query, languages, {allowFallback = true, platform = 'qq', maxCandidates} = {}) {
    const langList = Array.isArray(languages) && languages.length ? languages : ['zh-cn'];
    const normalized = normalizeCardQuery(query);
    if (!normalized) {
      return {
        kind: 'error',
        reason: 'invalid',
        messages: [langList.map(code => CARD_COPY[toApiLang(code)].invalidQuery).join('\n')]
      };
    }
    const primaryLang = toApiLang(langList[0]);
    try {
      let search = await this.api.searchCards({q: normalized, lang: primaryLang, poolOnly: false, fallback: false, limit: 8});
      if (!search.results.length && allowFallback && search.fallbackStatus === 'skipped') {
        try {
          search = await this.api.searchCards({q: normalized, lang: primaryLang, poolOnly: false, fallback: true, limit: 8});
        } catch (fallbackError) {
          await this.logger.write('card_fallback_failed', {status: fallbackError.status || null, code: fallbackError.code || 'unknown'});
          search = {...search, fallbackStatus: 'unavailable'};
        }
      }
      if (!search.results.length) {
        const safeQuery = sanitizeExternal(normalized);
        const key = search.fallbackStatus === 'unavailable' ? 'notFoundOnlineUnavailable' : 'notFound';
        return {
          kind: 'empty',
          query: normalized,
          emptyReason: search.emptyReason || null,
          fallbackStatus: search.fallbackStatus || null,
          source: search.source || 'local',
          messages: [langList.map(code => CARD_COPY[toApiLang(code)][key](safeQuery)).join('\n')]
        };
      }
      const matched = findSingleMatch(search.results, normalized);
      if (matched) {
        const targetId = validCardId(matched.queriedId) ? matched.queriedId : matched.cardId;
        const detailsByLang = {};
        const previewOnly = matched.source === 'online' && !matched.inPool && matched.previewDesc != null;
        for (const code of langList) {
          const apiLang = toApiLang(code);
          if (detailsByLang[apiLang]) continue;
          if (previewOnly) {
            detailsByLang[apiLang] = {
              ...matched,
              lang: apiLang,
              textLanguage: matched.previewLanguage || apiLang,
              textFallback: Boolean(matched.previewLanguage && matched.previewLanguage !== apiLang),
              desc: String(matched.previewDesc || ''),
              activeText: String(matched.previewDesc || ''),
              onlineOnly: true
            };
          } else {
            try {
              detailsByLang[apiLang] = await this.api.getCardDetail(targetId, apiLang);
            } catch (detailError) {
              if (detailError.status === 404 && matched.previewDesc != null) {
                detailsByLang[apiLang] = {
                  ...matched,
                  lang: apiLang,
                  textLanguage: matched.previewLanguage || apiLang,
                  textFallback: Boolean(matched.previewLanguage && matched.previewLanguage !== apiLang),
                  desc: String(matched.previewDesc || ''),
                  activeText: String(matched.previewDesc || ''),
                  onlineOnly: true
                };
              } else {
                throw detailError;
              }
            }
          }
        }
        const maxDescChars = langList.length > 1 ? Math.max(450, Math.floor(1100 / langList.length)) : 1100;
        const messages = langList.map(code => formatCardPlainText(detailsByLang[toApiLang(code)], code, {maxDescChars}));
        return {
          kind: 'detail',
          query: normalized,
          card: detailsByLang[primaryLang],
          detailsByLang,
          source: search.source || 'local',
          messages
        };
      }
      const limit = Number.isInteger(maxCandidates) && maxCandidates > 0 ? maxCandidates : (platform === 'discord' ? 8 : 6);
      const total = Number.isInteger(search.total) ? search.total : search.results.length;
      return {
        kind: 'candidates',
        query: normalized,
        total,
        candidates: search.results.slice(0, limit),
        source: search.source || 'local',
        messages: langList.map(code => formatCardCandidatesPlainText(normalized, search.results, total, code, limit))
      };
    } catch (error) {
      await this.logger.write('card_query_failed', {status: error.status || null, code: error.code || 'unknown', platform});
      const reason = error.status === 404 ? 'unsupported' : error.status === 400 ? 'invalid' : 'unavailable';
      const copyKey = reason === 'unsupported' ? 'unsupported' : reason === 'invalid' ? 'invalidQuery' : 'unavailable';
      return {
        kind: 'error',
        reason,
        messages: [langList.map(code => CARD_COPY[toApiLang(code)][copyKey]).join('\n')]
      };
    }
  }

  async cardAutocomplete(query, language = 'en-us', {timeoutMs = 1000} = {}) {
    const normalized = normalizeCardQuery(query);
    if (!normalized) return [];
    const apiLang = toApiLang(language);
    try {
      const search = await this.api.searchCards(
        {q: normalized, lang: apiLang, poolOnly: false, fallback: false, limit: 20},
        {timeoutMs, retries: 0}
      );
      return formatAutocompleteChoices(search.results, language, 25);
    } catch (error) {
      await this.logger.write('card_autocomplete_failed', {status: error.status || null, code: error.code || 'unknown'});
      return [];
    }
  }

  play(languages) {
    return {messages: [formatPlay(this.guide, languages)]};
  }

  help(languages, platform) {
    return {messages: [formatHelp(languages, platform)]};
  }
}
