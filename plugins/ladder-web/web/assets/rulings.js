(function(){
'use strict';
const languages=['zh','ja','en','ko'];
const I18N={
  zh:{
    title:'1103 旧裁定查询',
    intro:'首批已核查的旧裁定，并非完整规则手册。条目以标注版本及历史出处为准。',
    placeholder:'搜索关键词 / 卡名（四语）/ 卡号…',
    reset:'重置筛选',
    all:'全部',
    hidden:'非公开信息',
    activation:'发动与效果分类',
    battle:'战斗与伤害步骤',
    control:'控制权',
    resolution:'效果处理',
    loading:'正在读取裁定…',
    error:'裁定数据暂不可用，请刷新重试。',
    empty:'没有匹配的已收录裁定。',
    matches:'条目',
    choose:'从左侧选择一条裁定查看详情。',
    cards:'关联卡片',
    cardHint:'点击卡片按卡号筛选',
    sources:'出处与证据',
    reference:'参考资料',
    record:'版本记录',
    version:'记录版本',
    prev:'上一页',
    next:'下一页',
    link:'条目链接',
    copyLink:'复制链接',
    copied:'已复制',
    backList:'← 返回列表',
    source:'历史存档',
    category:'分类',
    results:'查询结果'
  },
  ja:{
    title:'1103 旧裁定検索',
    intro:'確認済みの旧裁定の一部です。完全なルール集ではありません。記載のバージョンと出典をご確認ください。',
    placeholder:'キーワード / カード名（4言語）/ ID…',
    reset:'リセット',
    all:'すべて',
    hidden:'非公開情報',
    activation:'発動・効果分類',
    battle:'戦闘・ダメージステップ',
    control:'コントロール',
    resolution:'効果処理',
    loading:'裁定を読み込み中…',
    error:'裁定データを取得できません。再読み込みしてください。',
    empty:'一致する収録裁定がありません。',
    matches:'件',
    choose:'左の一覧から項目を選択してください。',
    cards:'関連カード',
    cardHint:'クリックでカードID絞り込み',
    sources:'出典と根拠',
    reference:'参考資料',
    record:'バージョン記録',
    version:'記録バージョン',
    prev:'前へ',
    next:'次へ',
    link:'項目リンク',
    copyLink:'リンクをコピー',
    copied:'コピー済み',
    backList:'← 一覧に戻る',
    source:'過去の保存版',
    category:'分類',
    results:'検索結果'
  },
  en:{
    title:'1103 Historical Rulings',
    intro:'An initial collection of reviewed historical rulings, not a complete rulebook. See each entry’s recorded version and source.',
    placeholder:'Keyword / card name (4 langs) / ID…',
    reset:'Reset',
    all:'All',
    hidden:'Hidden info',
    activation:'Activation & types',
    battle:'Battle & Damage Step',
    control:'Control',
    resolution:'Resolution',
    loading:'Loading rulings…',
    error:'Rulings are temporarily unavailable. Reload to retry.',
    empty:'No matching entry in this collection.',
    matches:'entries',
    choose:'Select a ruling from the list to view details.',
    cards:'Related cards',
    cardHint:'Click a card to filter by ID',
    sources:'Sources & evidence',
    reference:'Reference',
    record:'Version record',
    version:'Recorded version',
    prev:'Previous',
    next:'Next',
    link:'Permalink',
    copyLink:'Copy link',
    copied:'Copied',
    backList:'← Back to list',
    source:'Historical archive',
    category:'Category',
    results:'Search results'
  },
  ko:{
    title:'1103 옛 재정 검색',
    intro:'검토된 옛 재정의 일부이며 완전한 규칙집이 아닙니다. 각 항목의 기록 버전과 출처를 확인하세요.',
    placeholder:'키워드 / 카드명(4개 언어) / 카드 번호…',
    reset:'초기화',
    all:'전체',
    hidden:'비공개 정보',
    activation:'발동·효과 분류',
    battle:'전투·데미지 스텝',
    control:'컨트롤',
    resolution:'효과 처리',
    loading:'재정 불러오는 중…',
    error:'재정 데이터를 불러올 수 없습니다. 새로고침해 주세요.',
    empty:'일치하는 등록 재정이 없습니다.',
    matches:'항목',
    choose:'왼쪽 목록에서 항목을 선택하세요.',
    cards:'관련 카드',
    cardHint:'클릭하여 카드 번호로 필터링',
    sources:'출처와 근거',
    reference:'참고 자료',
    record:'버전 기록',
    version:'기록 버전',
    prev:'이전',
    next:'다음',
    link:'항목 링크',
    copyLink:'링크 복사',
    copied:'복사됨',
    backList:'← 목록으로',
    source:'과거 보존판',
    category:'분류',
    results:'검색 결과'
  }
};

const $=id=>document.getElementById(id);
const q=$('rulings-query');
const clearQ=$('rulings-clear-q');
const catBox=$('rulings-categories');
const resetBtn=$('rulings-reset');
const statusEl=$('rulings-status');
const metaEl=$('rulings-meta');
const layout=$('rulings-layout');
const list=$('rulings-list');
const detail=$('rulings-detail');
const pager=$('rulings-pager');

const categories=['hidden','activation','battle','control','resolution'];
const pageSize=20;
const mobileMQ=window.matchMedia('(max-width:860px)');

let entries=[];
let selected=null;
let activeCategory='';
let page=1;
let revision='';
let referenceVersion='';
let epoch=0;
let controller=null;
let mobileDetailOpen=false;

const lang=()=>window.SrvproWeb.getLanguage();
const t=key=>I18N[lang()]?.[key]||I18N.zh[key]||key;
const norm=s=>String(s??'').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\p{Z}\p{C}]+/gu,'');
const node=(tag,text,cls)=>{
  const n=document.createElement(tag);
  if(text!==undefined)n.textContent=text;
  if(cls)n.className=cls;
  return n;
};
const validId=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9-]{0,100}$/.test(s);
const validCard=n=>Number.isInteger(n)&&n>0&&n<=4294967295;
const safeLink=s=>{
  try{
    const u=new URL(s);
    return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;
  }catch(_){return null;}
};
const linkHost=s=>{
  try{return new URL(s).hostname;}catch(_){return '';}
};

function validate(data,manifest,code){
  if(data?.schemaVersion!==1||data.language!==code||data.contentRevision!==manifest.contentRevision||data.referenceVersion!==manifest.referenceVersion||!Array.isArray(data.entries)||data.entries.length>10000){
    throw Error('snapshot mismatch');
  }
  const ids=new Set();
  for(const e of data.entries){
    if(!validId(e.id)||ids.has(e.id)||!categories.includes(e.category)||typeof e.title!=='string'||typeof e.body!=='string'||typeof e.sourceVersion!=='string'||!Array.isArray(e.cards)||!Array.isArray(e.sources)){
      throw Error('invalid entry');
    }
    ids.add(e.id);
    for(const c of e.cards){
      if(!validCard(c.id)||typeof c.name!=='string'||!Array.isArray(c.rawIds)||c.rawIds.some(n=>!validCard(n))||!c.names||languages.some(l=>typeof c.names[l]!=='string')){
        throw Error('invalid card');
      }
    }
    for(const s of e.sources){
      if(!safeLink(s.url)||typeof s.date!=='string')throw Error('invalid source');
    }
  }
  return data.entries.map(e=>({
    ...e,
    _searchIndex:norm([
      e.title,
      e.body,
      t(e.category),
      ...(e.keywords||[]),
      ...e.cards.flatMap(c=>[c.name,...Object.values(c.names),c.id,...c.rawIds])
    ].join(' '))
  }));
}

async function readJson(url,signal,expected){
  const response=await fetch(url,{cache:'no-store',signal});
  if(!response.ok)throw Error('unavailable');
  const bytes=await response.arrayBuffer();
  if(bytes.byteLength>5*1024*1024||(expected&&bytes.byteLength!==expected.bytes))throw Error('invalid size');
  if(expected&&window.crypto?.subtle){
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    if(hash!==expected.sha256)throw Error('checksum mismatch');
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

function currentHash(){
  const value=window.location.hash.slice(1);
  return validId(value)?value:null;
}

function queryMatches(){
  const raw=q.value.trim();
  if(!raw)return entries;
  const terms=raw.split(/\s+/u).map(norm).filter(Boolean);
  if(!terms.length)return [];
  const numeric=/^\d{1,10}$/.test(raw)?Number(raw):null;
  if(numeric!==null){
    const exactNorm=norm(raw);
    const byCard=entries.filter(e=>e.cards.some(c=>c.id===numeric||c.rawIds.includes(numeric)||Object.values(c.names).some(n=>norm(n)===exactNorm)));
    if(byCard.length)return byCard;
  }
  return entries.filter(e=>terms.every(term=>e._searchIndex.includes(term)));
}

function renderCategories(baseMatches){
  const counts={all:baseMatches.length};
  for(const key of categories)counts[key]=0;
  for(const e of baseMatches)counts[e.category]=(counts[e.category]||0)+1;

  catBox.replaceChildren();
  catBox.setAttribute('aria-label',t('category'));
  for(const key of ['all',...categories]){
    const val=key==='all'?'':key;
    const count=counts[key]||0;
    const btn=node('button',undefined,'rulings-pill'+(val?' cat-'+val:'')+(count===0&&val?' is-zero':''));
    btn.type='button';
    btn.setAttribute('aria-pressed',String(activeCategory===val));
    if(val)btn.append(node('span',undefined,'rulings-pill-dot'));
    btn.append(node('span',t(key)),node('span',String(count),'rulings-pill-count'));
    btn.addEventListener('click',()=>{
      activeCategory=(activeCategory===val&&val)?'':val;
      page=1;
      mobileDetailOpen=false;
      render();
    });
    catBox.append(btn);
  }
}

function renderMeta(){
  metaEl.replaceChildren();
  if(!revision&&!referenceVersion){metaEl.hidden=true;return;}
  if(referenceVersion)metaEl.append(node('span',referenceVersion,'rulings-meta-chip'));
  if(revision)metaEl.append(node('span',revision,'rulings-meta-chip'));
  metaEl.hidden=false;
}

function syncMobileView(){
  layout.classList.toggle('is-mobile-detail',mobileMQ.matches&&mobileDetailOpen&&Boolean(selected));
}

function show(id,opts={}){
  const {changeHash=false,openMobile=false}=opts;
  const e=entries.find(x=>x.id===id)||null;
  selected=e?e.id:null;
  if(openMobile&&e)mobileDetailOpen=true;
  syncMobileView();
  detail.replaceChildren();

  if(!e){
    detail.append(node('div',t('choose'),'rulings-reader-placeholder'));
    for(const btn of list.querySelectorAll('.rulings-item'))btn.setAttribute('aria-current','false');
    return;
  }

  const backBtn=node('button',t('backList'),'rulings-back-btn');
  backBtn.type='button';
  backBtn.addEventListener('click',()=>{
    mobileDetailOpen=false;
    syncMobileView();
  });
  detail.append(backBtn);

  const top=node('div',undefined,'rulings-reader-top');
  const badges=node('div',undefined,'rulings-reader-badges');
  badges.append(node('span',t(e.category),'rulings-cat-tag cat-'+e.category));
  badges.append(node('span',t('version')+': '+e.sourceVersion,'rulings-ver-badge'));
  top.append(badges);

  const actions=node('div',undefined,'rulings-reader-actions');
  const copyBtn=node('button',t('copyLink'),'rulings-link-action');
  copyBtn.type='button';
  copyBtn.addEventListener('click',async()=>{
    const target=new URL('/rulings.html',window.SrvproDesktop?'http://121.4.34.71:7922':location.origin);
    target.searchParams.set('L',lang());target.hash=e.id;
    const url=target.href;
    let copied=false;
    try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(url);copied=true;}}catch(_){}
    if(!copied){
      const field=node('textarea');field.value=url;field.setAttribute('readonly','');field.className='rulings-copy-fallback';
      detail.append(field);field.focus();field.select();
      try{copied=document.execCommand('copy')===true;}catch(_){}
      if(copied)field.remove();
    }
    if(copied){
      copyBtn.textContent=t('copied');copyBtn.classList.add('is-copied');
      setTimeout(()=>{copyBtn.textContent=t('copyLink');copyBtn.classList.remove('is-copied');},1600);
    }
  });
  const permalink=node('a',t('link'),'rulings-link-action');
  permalink.href='#'+e.id;
  actions.append(copyBtn,permalink);
  top.append(actions);
  detail.append(top);

  detail.append(node('h2',e.title));

  const bodyBox=node('div',e.body,'rulings-body cat-'+e.category);
  detail.append(bodyBox);

  if(e.cards.length){
    const sec=node('section',undefined,'rulings-section');
    sec.append(node('h3',t('cards')+' ('+e.cards.length+')','rulings-section-title'));
    const cardsWrap=node('div',undefined,'rulings-cards');
    const activeNum=q.value.trim();
    for(const c of e.cards){
      const chip=node('button',undefined,'rulings-card-chip'+(activeNum===String(c.id)?' is-active':''));
      chip.type='button';
      chip.title=t('cardHint');
      chip.append(node('span',c.name),node('span',String(c.id),'rulings-card-id'));
      chip.addEventListener('click',()=>{
        q.value=String(c.id);
        activeCategory='';
        page=1;
        mobileDetailOpen=false;
        render();
      });
      cardsWrap.append(chip);
    }
    sec.append(cardsWrap);
    detail.append(sec);
  }

  if(e.sources.length){
    const sec=node('section',undefined,'rulings-section');
    sec.append(node('h3',t('sources')+' ('+e.sources.length+')','rulings-section-title'));
    const srcWrap=node('div',undefined,'rulings-sources');
    for(const s of e.sources){
      const href=safeLink(s.url);
      if(!href)continue;
      const card=node('a',undefined,'rulings-source-card');
      card.href=href;
      card.target='_blank';
      card.rel='noopener noreferrer';
      const main=node('div',undefined,'rulings-source-main');
      const kindKey=s.kind==='record'?'record':s.kind==='reference'?'reference':'source';
      main.append(node('span',t(kindKey),'rulings-source-kind'));
      const metaParts=[];
      if(s.date)metaParts.push(s.date);
      if(s.age)metaParts.push('age '+s.age);
      if(metaParts.length)main.append(node('span',metaParts.join(' · '),'rulings-source-meta'));
      card.append(main,node('span',linkHost(href)+' ↗','rulings-source-host'));
      srcWrap.append(card);
    }
    sec.append(srcWrap);
    detail.append(sec);
  }

  if(changeHash)history.replaceState(null,'','#'+e.id);
  for(const btn of list.querySelectorAll('.rulings-item')){
    btn.setAttribute('aria-current',String(btn.dataset.entry===selected));
  }
  detail.scrollTop=0;
}

function render(){
  const baseMatches=queryMatches();
  renderCategories(baseMatches);
  const matches=activeCategory?baseMatches.filter(e=>e.category===activeCategory):baseMatches;
  const pages=Math.max(1,Math.ceil(matches.length/pageSize));
  page=Math.min(Math.max(1,page),pages);

  const hasFilter=Boolean(q.value.trim()||activeCategory);
  clearQ.hidden=!q.value;
  resetBtn.hidden=!hasFilter;
  statusEl.textContent=matches.length
    ?(matches.length===entries.length?String(entries.length)+' '+t('matches'):matches.length+' / '+entries.length+' '+t('matches'))
    :t('empty');

  list.replaceChildren();
  if(!matches.length){
    list.append(node('div',t('empty'),'rulings-empty-box'));
  }else{
    for(const e of matches.slice((page-1)*pageSize,page*pageSize)){
      const button=node('button',undefined,'rulings-item cat-'+e.category);
      button.type='button';
      button.dataset.entry=e.id;
      button.setAttribute('aria-current',String(e.id===selected));
      button.append(node('span',e.title,'rulings-item-title'));
      const meta=node('span',undefined,'rulings-item-meta');
      meta.append(node('span',t(e.category),'rulings-cat-tag cat-'+e.category));
      if(e.cards.length){
        meta.append(node('span',e.cards.map(c=>c.name).join(' / '),'rulings-item-cards'));
      }
      button.append(meta);
      button.addEventListener('click',()=>show(e.id,{changeHash:true,openMobile:true}));
      list.append(button);
    }
  }

  if(selected&&!matches.some(e=>e.id===selected)){
    selected=null;
    mobileDetailOpen=false;
    history.replaceState(null,'',location.pathname+location.search);
  }
  if(!selected&&matches.length){
    if(!mobileMQ.matches||matches.length===1)selected=matches[0].id;
  }
  show(selected);

  pager.hidden=pages<=1;
  $('rulings-page').textContent=page+' / '+pages;
  $('rulings-prev').disabled=page<=1;
  $('rulings-next').disabled=page>=pages;
}

async function load(){
  const token=++epoch;
  controller?.abort();
  controller=new AbortController();
  const code=lang();
  const signal=controller.signal;

  q.setAttribute('aria-label',t('placeholder'));
  list.setAttribute('aria-label',t('results'));
  entries=[];
  list.replaceChildren();
  detail.replaceChildren();
  catBox.replaceChildren();
  pager.hidden=true;
  metaEl.hidden=true;
  statusEl.textContent=t('loading');

  try{
    const manifest=await readJson('/assets/rulings-manifest.json',signal);
    if(manifest?.schemaVersion!==1||typeof manifest.contentRevision!=='string'||!manifest.languages?.[code]){
      throw Error('manifest');
    }
    const expected=manifest.languages[code];
    if(!Number.isSafeInteger(expected.bytes)||expected.bytes<0||expected.bytes>5*1024*1024||!/^[a-f0-9]{64}$/.test(expected.sha256)){
      throw Error('manifest metadata');
    }
    const data=await readJson('/assets/rulings-'+code+'.json',signal,expected);
    const rows=validate(data,manifest,code);
    if(token!==epoch)return;
    entries=rows;
    revision=data.contentRevision;
    referenceVersion=data.referenceVersion;
    renderMeta();
    page=1;
    const hashId=currentHash();
    selected=hashId||selected;
    if(selected){
      const idx=entries.findIndex(e=>e.id===selected);
      if(idx>=0){
        q.value='';
        activeCategory='';
        page=Math.floor(idx/pageSize)+1;
        if(hashId&&mobileMQ.matches)mobileDetailOpen=true;
      }else{
        selected=null;
      }
    }
    render();
  }catch(e){
    if(token===epoch&&e.name!=='AbortError'){
      statusEl.textContent=t('error');
      detail.replaceChildren(node('div',t('error'),'rulings-reader-placeholder'));
    }
  }
}

q.addEventListener('input',()=>{page=1;mobileDetailOpen=false;render();});
clearQ.addEventListener('click',()=>{q.value='';page=1;mobileDetailOpen=false;q.focus();render();});
resetBtn.addEventListener('click',()=>{
  q.value='';
  activeCategory='';
  page=1;
  selected=null;
  mobileDetailOpen=false;
  history.replaceState(null,'',location.pathname+location.search);
  render();
});
$('rulings-prev').addEventListener('click',()=>{page--;list.scrollTop=0;render();});
$('rulings-next').addEventListener('click',()=>{page++;list.scrollTop=0;render();});
mobileMQ.addEventListener?.('change',syncMobileView);

window.addEventListener('hashchange',()=>{
  const id=currentHash();
  if(id&&entries.some(e=>e.id===id)){
    q.value='';
    activeCategory='';
    selected=id;
    page=Math.floor(entries.findIndex(e=>e.id===id)/pageSize)+1;
    mobileDetailOpen=mobileMQ.matches;
    render();
  }
});

window.addEventListener('keydown',ev=>{
  if(ev.key==='/'&&document.activeElement!==q&&!ev.ctrlKey&&!ev.metaKey&&!ev.altKey&&!/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName||'')){
    ev.preventDefault();
    q.focus();
  }else if(ev.key==='Escape'&&document.activeElement===q&&q.value){
    q.value='';
    page=1;
    render();
  }
});

const initialCard=new URLSearchParams(location.search).get('card');
if(initialCard&&/^\d{1,10}$/.test(initialCard))q.value=initialCard;
window.SrvproWeb.init({translations:I18N,onLanguageChange:load});
load();
})();
