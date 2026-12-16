(function(){
'use strict';
const languages=['zh','ja','en','ko'];
const I18N={
zh:{title:'1103 旧裁定查询',intro:'首批已核查的旧裁定，并非完整规则手册。条目以标注版本及历史出处为准。',placeholder:'关键词 / 卡名 / 卡号',reset:'清空',all:'全部分类',hidden:'非公开信息',activation:'发动与效果分类',battle:'战斗与伤害步骤',control:'控制权',resolution:'效果处理',loading:'正在读取裁定…',error:'裁定数据暂不可用，请刷新重试。',empty:'没有匹配的已收录裁定。',matches:'条目数',choose:'选择条目查看详情。',cards:'关联卡片',sources:'出处与证据',reference:'参考资料',record:'版本记录',version:'记录版本',prev:'上一页',next:'下一页',link:'条目链接',source:'历史存档',category:'分类',results:'查询结果'},
ja:{title:'1103 旧裁定検索',intro:'確認済みの旧裁定の一部です。完全なルール集ではありません。記載のバージョンと出典をご確認ください。',placeholder:'キーワード / カード名 / ID',reset:'クリア',all:'すべての分類',hidden:'非公開情報',activation:'発動・効果分類',battle:'戦闘・ダメージステップ',control:'コントロール',resolution:'効果処理',loading:'裁定を読み込み中…',error:'裁定データを取得できません。再読み込みしてください。',empty:'一致する収録裁定がありません。',matches:'件数',choose:'項目を選択してください。',cards:'関連カード',sources:'出典と根拠',reference:'参考資料',record:'バージョン記録',version:'記録バージョン',prev:'前へ',next:'次へ',link:'項目リンク',source:'過去の保存版',category:'分類',results:'検索結果'},
en:{title:'1103 Historical Rulings',intro:'An initial collection of reviewed historical rulings, not a complete rulebook. See each entry’s recorded version and source.',placeholder:'Keyword / card name / ID',reset:'Clear',all:'All categories',hidden:'Hidden information',activation:'Activation & effect types',battle:'Battle & Damage Step',control:'Control',resolution:'Effect resolution',loading:'Loading rulings…',error:'Rulings are temporarily unavailable. Reload to retry.',empty:'No matching entry in this collection.',matches:'Entries',choose:'Select an entry to see its details.',cards:'Related cards',sources:'Sources and evidence',reference:'Reference',record:'Version record',version:'Recorded version',prev:'Previous',next:'Next',link:'Entry link',source:'Historical archive',category:'Category',results:'Search results'},
ko:{title:'1103 옛 재정 검색',intro:'검토된 옛 재정의 일부이며 완전한 규칙집이 아닙니다. 각 항목의 기록 버전과 출처를 확인하세요.',placeholder:'키워드 / 카드명 / 카드 번호',reset:'초기화',all:'전체 분류',hidden:'비공개 정보',activation:'발동 및 효과 분류',battle:'전투 및 데미지 스텝',control:'컨트롤',resolution:'효과 처리',loading:'재정 불러오는 중…',error:'재정 데이터를 불러올 수 없습니다. 새로고침해 주세요.',empty:'일치하는 등록 재정이 없습니다.',matches:'항목 수',choose:'항목을 선택하여 자세히 보세요.',cards:'관련 카드',sources:'출처와 근거',reference:'참고 자료',record:'버전 기록',version:'기록 버전',prev:'이전',next:'다음',link:'항목 링크',source:'과거 보존판',category:'분류',results:'검색 결과'}
};
const $=id=>document.getElementById(id),q=$('rulings-query'),category=$('rulings-category'),list=$('rulings-list'),detail=$('rulings-detail'),status=$('rulings-status'),pager=$('rulings-pager');
const categories=['hidden','activation','battle','control','resolution'],pageSize=20;
let entries=[],selected=null,page=1,revision='',referenceVersion='',epoch=0,controller;
const lang=()=>window.SrvproWeb.getLanguage();
const t=key=>I18N[lang()][key]||key;
const norm=s=>String(s??'').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\p{Z}\p{C}]+/gu,'');
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const validId=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9-]{0,100}$/.test(s);
const validCard=n=>Number.isInteger(n)&&n>0&&n<=4294967295;
const safeLink=s=>{try{const u=new URL(s);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch(_){return null;}};
function validate(data,manifest,code){
 if(data?.schemaVersion!==1||data.language!==code||data.contentRevision!==manifest.contentRevision||data.referenceVersion!==manifest.referenceVersion||!Array.isArray(data.entries)||data.entries.length>10000)throw Error('snapshot mismatch');
 const ids=new Set();
 for(const e of data.entries){
  if(!validId(e.id)||ids.has(e.id)||!categories.includes(e.category)||typeof e.title!=='string'||typeof e.body!=='string'||typeof e.sourceVersion!=='string'||!Array.isArray(e.cards)||!Array.isArray(e.sources))throw Error('invalid entry');
  ids.add(e.id);
  for(const c of e.cards)if(!validCard(c.id)||typeof c.name!=='string'||!Array.isArray(c.rawIds)||c.rawIds.some(n=>!validCard(n))||!c.names||languages.some(l=>typeof c.names[l]!=='string'))throw Error('invalid card');
  for(const s of e.sources)if(!safeLink(s.url)||typeof s.date!=='string')throw Error('invalid source');
 }
 return data.entries;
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
function setCategories(){
 const old=category.value;category.replaceChildren();
 for(const key of ['all',...categories]){const opt=node('option',t(key));opt.value=key==='all'?'':key;category.append(opt);}
 category.value=categories.includes(old)?old:'';
 q.setAttribute('aria-label',t('placeholder'));category.setAttribute('aria-label',t('category'));list.setAttribute('aria-label',t('results'));
}
function currentHash(){const value=window.location.hash.slice(1);return validId(value)?value:null;}
function show(id,changeHash=false){
 const e=entries.find(x=>x.id===id);selected=e?.id||null;
 detail.replaceChildren();
 if(!e){detail.append(node('p',t('choose'),'muted'));return;}
 detail.append(node('h2',e.title),node('p',t(e.category)+' · '+t('version')+': '+e.sourceVersion,'muted'),node('p',e.body,'rulings-body'));
 const permalink=node('a',t('link'));permalink.href='#'+e.id;detail.append(permalink);
 detail.append(node('h3',t('cards')));
 for(const c of e.cards){const btn=node('button',c.name+' · '+String(c.id),'web-button rulings-card');btn.type='button';btn.addEventListener('click',()=>{q.value=String(c.id);category.value='';page=1;render();});detail.append(btn);}
 detail.append(node('h3',t('sources')));
 for(const s of e.sources){const link=node('a',t(s.kind==='record'?'record':s.kind==='reference'?'reference':'source')+(s.date?' · '+s.date:'')+(s.age?' · age '+s.age:''),'rulings-source');link.href=safeLink(s.url);link.target='_blank';link.rel='noopener noreferrer';const wrap=node('div');wrap.append(link);detail.append(wrap);}
 if(changeHash){history.replaceState(null,'','#'+e.id);if(window.matchMedia('(max-width:640px)').matches)detail.scrollIntoView({block:'start'});}
 for(const btn of list.querySelectorAll('.rulings-item'))btn.setAttribute('aria-current',String(btn.dataset.entry===selected));
}
function filtered(){
 const query=q.value.trim(),terms=query.split(/\s+/u).map(norm).filter(Boolean),numeric=/^\d{1,10}$/.test(query)?Number(query):null;
 return entries.filter(e=>{
  if(category.value&&e.category!==category.value)return false;
  if(!terms.length)return !query;
  if(numeric!==null)return e.cards.some(c=>c.id===numeric||c.rawIds.includes(numeric)||Object.values(c.names).some(n=>norm(n)===norm(query)));
  const text=norm([e.title,e.body,t(e.category),...(e.keywords||[]),...e.cards.flatMap(c=>[c.name,...Object.values(c.names),c.id,...c.rawIds])].join(' '));
  return terms.every(term=>text.includes(term));
 });
}
function render(){
 const matches=filtered(),pages=Math.max(1,Math.ceil(matches.length/pageSize));page=Math.min(Math.max(1,page),pages);
 status.textContent=(matches.length?t('matches')+': '+matches.length:t('empty'))+(revision?' · '+revision+' · '+referenceVersion:'');
 list.replaceChildren();
 for(const e of matches.slice((page-1)*pageSize,page*pageSize)){
  const button=node('button',undefined,'rulings-item');button.type='button';button.dataset.entry=e.id;button.setAttribute('aria-current',String(e.id===selected));
  button.append(node('strong',e.title),node('small',t(e.category)+' · '+e.cards.map(c=>c.name).join(' / ')));button.addEventListener('click',()=>show(e.id,true));list.append(button);
 }
 if(selected&&!matches.some(e=>e.id===selected)){selected=null;history.replaceState(null,'',location.pathname+location.search);}
 if(!selected&&matches.length===1)selected=matches[0].id;
 show(selected);
 pager.hidden=pages<=1;$('rulings-page').textContent=page+' / '+pages;$('rulings-prev').disabled=page<=1;$('rulings-next').disabled=page>=pages;
}
async function load(){
 const token=++epoch;controller?.abort();controller=new AbortController();const code=lang(),signal=controller.signal;setCategories();
 entries=[];list.replaceChildren();detail.replaceChildren();pager.hidden=true;status.textContent=t('loading');
 try{
  const manifest=await readJson('/assets/rulings-manifest.json',signal);
  if(manifest?.schemaVersion!==1||typeof manifest.contentRevision!=='string'||!manifest.languages?.[code])throw Error('manifest');
  const expected=manifest.languages[code];
  if(!Number.isSafeInteger(expected.bytes)||expected.bytes<0||expected.bytes>5*1024*1024||!/^[a-f0-9]{64}$/.test(expected.sha256))throw Error('manifest metadata');
  const data=await readJson('/assets/rulings-'+code+'.json',signal,expected);
  const rows=validate(data,manifest,code);
  if(token!==epoch)return;
  entries=rows;revision=data.contentRevision;referenceVersion=data.referenceVersion;page=1;selected=currentHash()||selected;
  if(selected){const i=entries.findIndex(e=>e.id===selected);if(i>=0){q.value='';category.value='';page=Math.floor(i/pageSize)+1;}else selected=null;}
  render();
 }catch(e){if(token===epoch&&e.name!=='AbortError'){status.textContent=t('error');detail.replaceChildren();}}
}
q.addEventListener('input',()=>{page=1;render();});category.addEventListener('change',()=>{page=1;render();});
$('rulings-reset').addEventListener('click',()=>{q.value='';category.value='';page=1;selected=null;history.replaceState(null,'',location.pathname+location.search);render();});
$('rulings-prev').addEventListener('click',()=>{page--;render();});$('rulings-next').addEventListener('click',()=>{page++;render();});
window.addEventListener('hashchange',()=>{const id=currentHash();if(id&&entries.some(e=>e.id===id)){q.value='';category.value='';selected=id;page=Math.floor(entries.findIndex(e=>e.id===id)/pageSize)+1;render();}});
const initialCard=new URLSearchParams(location.search).get('card');if(initialCard&&/^\d{1,10}$/.test(initialCard))q.value=initialCard;
window.SrvproWeb.init({translations:I18N,onLanguageChange:load});load();
})();
