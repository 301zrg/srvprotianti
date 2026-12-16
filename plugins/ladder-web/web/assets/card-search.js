(function (global) {
  'use strict';
  const labels = {
    zh:['查卡','输入卡名或卡号','查询','仅1103卡池','关闭','查询中…','本地卡库未收录','查询暂不可用，请重试','卡池外','禁止','限制','准限制','无限制','不可投入卡组','旧裁定卡文','现代卡文','百鸽详情','选择卡片查看效果','符合条件：','其他语言卡文','历史卡池内同卡','等级/阶级/连接值','返回结果','输入卡名或卡号开始查询'],
    ja:['カード検索','カード名またはカードID','検索','1103カードプールのみ','閉じる','検索中…','ローカルDBに該当なし','検索できません。再試行してください','プール外','禁止','制限','準制限','無制限','デッキ投入不可','旧環境テキスト','現行テキスト','カード詳細（外部）','カードを選んで効果を表示','該当件数：','他言語のテキスト','旧環境の同一カード','レベル／ランク／リンク','検索結果へ','カード名またはIDを入力してください'],
    en:['Card lookup','Card name or ID','Search','1103 pool only','Close','Searching…','Not found in local catalog','Search unavailable. Please retry.','Outside pool','Forbidden','Limited','Semi-limited','Unlimited','Not deck eligible','Historical text','Modern text','External card details','Select a card for its effect','Matches: ','Text in another language','Historical print','Level / Rank / Link','Back to results','Enter a card name or ID'],
    ko:['카드 검색','카드명 또는 카드 ID','검색','1103 카드 풀만','닫기','검색 중…','로컬 DB에 없음','검색할 수 없습니다. 다시 시도하세요','카드 풀 외','금지','제한','준제한','무제한','덱에 넣을 수 없음','구 환경 텍스트','현행 텍스트','외부 카드 상세','카드를 선택하여 효과 확인','검색 결과: ','다른 언어 텍스트','구 환경의 동일 카드','레벨 / 랭크 / 링크','검색 결과로','카드명 또는 ID를 입력하세요']
  };
  let dialog = null;
  const lang = () => global.SrvproWeb?.getLanguage() || 'zh';
  const words = () => labels[lang()] || labels.zh;
  const el = (tag, text, cls) => { const n = document.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; return n; };
  const button = (text, cls) => { const n = el('button', text, cls); n.type = 'button'; return n; };
  function status(card) {
    const l = words();
    return !card.inPool ? l[8] : !card.deckEligible ? l[13] : l[9 + card.limit] || l[13];
  }
  function validId(id) { return Number.isInteger(id) && id > 0 && id <= 4294967295; }
  function open() {
    if (dialog?.open) return;
    const previous = document.activeElement;
    const d = el('dialog', null, 'card-search-dialog');
    dialog = d;
    const heading = el('h2', words()[0]); heading.id = 'card-search-title'; d.setAttribute('aria-labelledby', heading.id);
    const close = button(words()[4], 'card-search-close');
    const header = el('header'); header.append(heading, close);
    const form = el('form', null, 'card-search-form');
    const input = el('input'); input.type = 'search'; input.maxLength = 128; input.autocomplete = 'off';
    const submit = el('button', words()[2]); submit.type = 'submit';
    const filter = el('label', null, 'card-search-filter'), only = el('input'); only.type = 'checkbox';
    const filterText = el('span', words()[3]); filter.append(only, filterText);
    form.append(input, submit, filter);
    const message = el('p', words()[23], 'card-search-message'); message.setAttribute('role', 'status');
    const panes = el('div', null, 'card-search-panes');
    const results = el('div', null, 'card-search-results'); results.setAttribute('aria-label', words()[18]);
    const detail = el('section', words()[17], 'card-search-detail'); detail.setAttribute('aria-live', 'polite');
    panes.append(results, detail);
    d.append(header, form, message, panes); document.body.append(d);
    let controller = null, detailController = null, timer = null, epoch = 0, detailEpoch = 0, dispose = null, chosen = null;
    function clearDetail() { ++detailEpoch; detailController?.abort(); dispose?.(); dispose = null; chosen = null; detail.textContent = words()[17]; d.classList.remove('has-card'); }
    function clearSearch() { ++epoch; controller?.abort(); clearTimeout(timer); results.replaceChildren(); clearDetail(); }
    async function request(url, signal) {
      const response = await fetch(url, {signal, credentials:'omit', cache:'no-store'});
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    }
    async function showCard(id) {
      if (!validId(id)) return;
      clearDetail(); chosen = id;
      const token = detailEpoch, language = lang(); detailController = new AbortController();
      detail.textContent = words()[5]; d.classList.add('has-card');
      try {
        const card = await request('/api/cards/' + id + '?lang=' + language, detailController.signal);
        if (!d.open || token !== detailEpoch) return;
        const l = words(); detail.replaceChildren();
        const back = button(l[22], 'card-search-back');
        back.addEventListener('click', () => { clearDetail(); results.querySelector('button')?.focus(); });
        const title = el('h3', card.name);
        const meta = el('p', card.cardId + ' · ' + status(card), 'card-search-meta');
        const body = el('div', null, 'card-search-info');
        const image = el('a', null, 'card-search-image');
        image.href = 'https://ygocdb.com/card/' + card.cardId; image.target = '_blank'; image.rel = 'noopener noreferrer';
        const fallback = el('span', card.name, 'card-image-fallback'); image.append(fallback);
        const facts = el('div', null, 'card-search-facts');
        if (card.atk != null) facts.append(el('p', 'ATK ' + (card.atk === -2 ? '?' : card.atk) + (card.def != null ? ' / DEF ' + (card.def === -2 ? '?' : card.def) : '')));
        if (card.level != null) facts.append(el('p', l[21] + ': ' + card.level));
        facts.append(el('p', (card.textSource === 'history' ? l[14] : l[15]) + ' · ' + card.textVersion));
        if (card.textFallback) facts.append(el('p', l[19] + ': ' + card.textLanguage));
        const link = el('a', l[16]); link.href = image.href; link.target = '_blank'; link.rel = 'noopener noreferrer'; facts.append(link);
        if (validId(card.relatedPoolCardId)) {
          const related = button(l[20] + ' #' + card.relatedPoolCardId);
          related.addEventListener('click', () => showCard(card.relatedPoolCardId)); facts.append(related);
        }
        body.append(image, facts); detail.append(back, title, meta, body, el('div', card.desc || '', 'card-search-desc'));
        if (global.SrvproCardImages) dispose = global.SrvproCardImages.mount(image, {cardId:card.cardId, language});
      } catch (error) {
        if (error.name !== 'AbortError' && token === detailEpoch && d.open) {
          detail.replaceChildren(el('p', words()[7]));
          const back = button(words()[22]); back.addEventListener('click', clearDetail); detail.append(back);
        }
      }
    }
    async function search() {
      clearSearch();
      const q = input.value.trim(), language = lang(), token = epoch;
      if (!q) { message.textContent = words()[23]; return; }
      if ([...q].length > 64) { message.textContent = words()[7]; return; }
      message.textContent = words()[5]; controller = new AbortController();
      try {
        const params = new URLSearchParams({q, lang:language, poolOnly:only.checked ? '1' : '0', limit:'20'});
        const data = await request('/api/cards/search?' + params, controller.signal);
        if (!d.open || token !== epoch) return;
        message.textContent = data.total ? words()[18] + data.total + (data.total > data.results.length ? ' (' + data.results.length + ')' : '') : words()[6];
        for (const card of data.results) {
          const item = button('', 'card-search-result');
          item.append(el('strong', card.name), el('small', card.cardId + ' · ' + status(card)));
          item.addEventListener('click', () => showCard(card.queriedId || card.cardId)); results.append(item);
        }
        if (data.results.length === 1) showCard(data.results[0].queriedId || data.results[0].cardId);
      } catch (error) {
        if (error.name !== 'AbortError' && token === epoch && d.open) message.textContent = words()[7];
      }
    }
    function translate() {
      const l = words(); heading.textContent = l[0]; input.placeholder = l[1]; input.setAttribute('aria-label', l[1]);
      submit.textContent = l[2]; filterText.textContent = l[3]; close.textContent = l[4]; results.setAttribute('aria-label', l[18]); search();
    }
    input.addEventListener('input', () => { clearSearch(); timer = setTimeout(search, 250); });
    only.addEventListener('change', search);
    form.addEventListener('submit', event => { event.preventDefault(); search(); });
    close.addEventListener('click', () => d.close());
    document.addEventListener('srvpro-language-change', translate);
    d.addEventListener('close', () => {
      clearSearch(); document.removeEventListener('srvpro-language-change', translate); d.remove(); dialog = null;
      if (previous?.isConnected) previous.focus();
    });
    d.showModal(); translate(); input.focus();
  }
  function trigger() { const n = button(words()[0], 'site-settings-button'); n.dataset.cardSearchTrigger = ''; n.addEventListener('click', open); return n; }
  global.SrvproCardSearch = Object.freeze({open, trigger});
})(window);
