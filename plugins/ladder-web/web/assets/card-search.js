(function (global) {
  'use strict';
  const texts = {
    zh:['查卡','输入卡名、卡号或关键词','查询','仅1103卡池','关闭','查询中…','没有符合条件的卡片','查询暂不可用，请重试','卡池外','禁止','限制','准限制','无限制','衍生物 / 不可投入','1103生效卡文','现代卡文','百鸽详情','选择卡片查看效果','符合条件','其他语言卡文','历史卡池内同卡','等级/阶级/连接值','返回结果','输入关键词，或直接查询浏览卡池','高级筛选','搜索范围','卡名 / 卡号','效果文本','卡名与效果','种类','子类型','属性','种族','等级 / 阶级 / 连接值','攻击力','守备力','禁限状态','不限','最低','最高','未知 (?)','重置筛选','排序','匹配度','卡号','卡名','升序','降序','上一页','下一页','跳转','复制卡号','已复制','复制失败','勘误后对照（不适用1103）','空格分隔多个关键词（AND）；效果仅搜索当前语言的生效卡文，缺失时回退。','怪兽','魔法','陷阱','页','查询参数无效','卡片名称','卡图','连接箭头','灵摆刻度','查询范围内无匹配','卡片类型'],
    ja:['カード検索','カード名・ID・キーワード','検索','1103カードプールのみ','閉じる','検索中…','該当カードなし','検索できません。再試行してください','プール外','禁止','制限','準制限','無制限','トークン / 投入不可','1103適用テキスト','現行テキスト','カード詳細（外部）','カードを選んで効果を表示','該当件数','他言語のテキスト','旧環境の同一カード','レベル／ランク／リンク','検索結果へ','キーワードを入力、または検索で一覧表示','詳細検索','検索対象','カード名 / ID','効果テキスト','名前と効果','種類','サブタイプ','属性','種族','レベル／ランク／リンク','攻撃力','守備力','制限区分','指定なし','最小','最大','不明 (?)','条件をリセット','並び順','関連度','カードID','カード名','昇順','降順','前へ','次へ','移動','IDをコピー','コピー済み','コピーできません','エラッタ後の比較（1103非適用）','空白区切りのキーワードはAND検索。効果は表示言語の適用テキストのみ（欠落時は他言語）。','モンスター','魔法','罠','ページ','検索条件が無効です','カード名','カード画像','リンクマーカー','Pスケール','条件に該当なし','カード種類'],
    en:['Card lookup','Card name, ID or keywords','Search','1103 pool only','Close','Searching…','No matching cards','Search unavailable. Please retry.','Outside pool','Forbidden','Limited','Semi-limited','Unlimited','Token / not deck eligible','1103 active text','Modern text','External card details','Select a card for its effect','Matches','Text in another language','Historical print','Level / Rank / Link','Back to results','Enter keywords or search to browse the pool','Advanced filters','Search in','Name / ID','Effect text','Name and effect','Category','Subtype','Attribute','Monster type','Level / Rank / Link','ATK','DEF','Limit status','Any','Min','Max','Unknown (?)','Reset filters','Sort by','Relevance','Card ID','Name','Ascending','Descending','Previous','Next','Go','Copy ID','Copied','Copy failed','Post-errata comparison (not active in 1103)','Space-separated keywords use AND. Effect search uses active text in the selected language, with fallback if missing.','Monster','Spell','Trap','Page','Invalid search parameters','Card names','Card image','Link arrows','Pendulum scales','No matches in selected scope','Card type'],
    ko:['카드 검색','카드명, ID 또는 키워드','검색','1103 카드 풀만','닫기','검색 중…','일치하는 카드 없음','검색할 수 없습니다. 다시 시도하세요','카드 풀 외','금지','제한','준제한','무제한','토큰 / 덱 투입 불가','1103 적용 텍스트','현행 텍스트','외부 카드 상세','카드를 선택하여 효과 확인','검색 결과','다른 언어 텍스트','구 환경의 동일 카드','레벨 / 랭크 / 링크','검색 결과로','키워드를 입력하거나 검색하여 목록 표시','상세 검색','검색 범위','카드명 / ID','효과 텍스트','이름과 효과','종류','세부 유형','속성','종족','레벨 / 랭크 / 링크','공격력','수비력','금지·제한','전체','최소','최대','미정 (?)','필터 초기화','정렬','관련도','카드 ID','카드명','오름차순','내림차순','이전','다음','이동','ID 복사','복사됨','복사 실패','에라타 이후 비교 (1103 미적용)','공백으로 나눈 키워드는 AND 검색. 효과는 표시 언어의 적용 텍스트만 검색하며 없으면 다른 언어로 대체합니다.','몬스터','마법','함정','페이지','잘못된 검색 조건','카드명','카드 이미지','링크 마커','펜듈럼 스케일','조건에 맞는 카드 없음','카드 유형']
  };
  const typeKeys=['normal','effect','fusion','ritual','spirit','union','gemini','tuner','synchro','token','quickplay','continuous','equip','field','counter','flip','toon','xyz','pendulum','specialSummon','link','normalSpellTrap'];
  const typeBits=[0x10,0x20,0x40,0x80,0x200,0x400,0x800,0x1000,0x2000,0x4000,0x10000,0x20000,0x40000,0x80000,0x100000,0x200000,0x400000,0x800000,0x1000000,0x2000000,0x4000000,0];
  const typeNames={
    zh:'通常|效果|融合|仪式|灵魂|同盟|二重|调整|同调|衍生物|速攻|永续|装备|场地|反击|反转|卡通|超量|灵摆|特殊召唤|连接|通常'.split('|'),
    ja:'通常|効果|融合|儀式|スピリット|ユニオン|デュアル|チューナー|シンクロ|トークン|速攻|永続|装備|フィールド|カウンター|リバース|トゥーン|エクシーズ|ペンデュラム|特殊召喚|リンク|通常'.split('|'),
    en:'Normal|Effect|Fusion|Ritual|Spirit|Union|Gemini|Tuner|Synchro|Token|Quick-Play|Continuous|Equip|Field|Counter|Flip|Toon|Xyz|Pendulum|Special Summon|Link|Normal'.split('|'),
    ko:'일반|효과|융합|의식|스피릿|유니온|듀얼|튜너|싱크로|토큰|속공|지속|장착|필드|카운터|리버스|툰|엑시즈|펜듈럼|특수 소환|링크|일반'.split('|')
  };
  const normalFilterNames={zh:['通常怪兽','通常魔法/陷阱'],ja:['通常モンスター','通常魔法・罠'],en:['Normal Monster','Normal Spell/Trap'],ko:['일반 몬스터','일반 마법/함정']};
  const subtypeLabel=k=>k==='normal'?normalFilterNames[lang()][0]:k==='normalSpellTrap'?normalFilterNames[lang()][1]:typeNames[lang()][typeKeys.indexOf(k)];
  const raceNames={
    zh:'战士族|魔法师族|天使族|恶魔族|不死族|机械族|水族|炎族|岩石族|鸟兽族|植物族|昆虫族|雷族|龙族|兽族|兽战士族|恐龙族|鱼族|海龙族|爬虫类族|念动力族|幻神兽族|创造神族|幻龙族|电子界族|幻想魔族'.split('|'),
    ja:'戦士族|魔法使い族|天使族|悪魔族|アンデット族|機械族|水族|炎族|岩石族|鳥獣族|植物族|昆虫族|雷族|ドラゴン族|獣族|獣戦士族|恐竜族|魚族|海竜族|爬虫類族|サイキック族|幻神獣族|創造神族|幻竜族|サイバース族|幻想魔族'.split('|'),
    en:'Warrior|Spellcaster|Fairy|Fiend|Zombie|Machine|Aqua|Pyro|Rock|Winged Beast|Plant|Insect|Thunder|Dragon|Beast|Beast-Warrior|Dinosaur|Fish|Sea Serpent|Reptile|Psychic|Divine-Beast|Creator God|Wyrm|Cyberse|Illusion'.split('|'),
    ko:'전사족|마법사족|천사족|악마족|언데드족|기계족|물족|화염족|암석족|비행야수족|식물족|곤충족|번개족|드래곤족|야수족|야수전사족|공룡족|어류족|해룡족|파충류족|사이킥족|환신야수족|창조신족|환룡족|사이버스족|환상마족'.split('|')
  };
  const attrNames={zh:'地|水|炎|风|光|暗|神'.split('|'),ja:'地|水|炎|風|光|闇|神'.split('|'),en:'EARTH|WATER|FIRE|WIND|LIGHT|DARK|DIVINE'.split('|'),ko:'땅|물|화염|바람|빛|어둠|신'.split('|')};
  const languageNames={zh:'中文',ja:'日本語',en:'English',ko:'한국어'};
  const statusKeys=['forbidden','limited','semi','unlimited','outside','token'];
  const statusLabels=[9,10,11,12,8,13];
  let dialog=null;
  const lang=()=>global.SrvproWeb?.getLanguage()||'zh';
  const words=()=>texts[lang()]||texts.zh;
  const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
  const button=(text,cls)=>{const n=el('button',text,cls);n.type='button';return n;};
  const validId=id=>Number.isInteger(id)&&id>0&&id<=4294967295;
  function cardStatus(card){return card.status||(!card.inPool?'outside':!card.deckEligible?'token':statusKeys[card.limit]);}
  function statusTag(card){const key=cardStatus(card);return el('span',words()[statusLabels[statusKeys.indexOf(key)]]||'?', 'card-search-status status-'+key);}
  function bitName(value,dict){return dict[lang()]?.[Math.log2(value)]||String(value??'—');}
  function describeType(type){
    const t=Number(type)||0,l=words(),names=typeNames[lang()],out=[];
    if(t&1)out.push(l[56]);else if(t&2)out.push(l[57]);else if(t&4)out.push(l[58]);
    typeBits.forEach((bit,i)=>{if(bit&&(t&bit))out.push(names[i]);});
    if(t===2||t===4)out.push(names[21]);
    return out.join(' / ')||'—';
  }
  const stat=v=>v===-2?'?':v==null||v<0?'—':String(v);
  async function copyId(value) {
    if(navigator.clipboard?.writeText){try{await navigator.clipboard.writeText(value);return true;}catch(_){}}
    const input=el('textarea');input.value=value;input.style.position='fixed';input.style.opacity='0';(dialog||document.body).append(input);input.select();
    let ok=false;try{ok=document.execCommand('copy');}catch(_){}input.remove();return ok;
  }
  function open(){
    if(dialog?.open)return;
    const previous=document.activeElement,d=el('dialog',null,'card-search-dialog');dialog=d;
    const l=words(),heading=el('h2',l[0]),close=button(l[4],'card-search-close'),header=el('header');
    heading.id='card-search-title';d.setAttribute('aria-labelledby',heading.id);header.append(heading,close);
    const form=el('form',null,'card-search-form'),main=el('div',null,'card-search-main');
    const input=el('input');input.type='search';input.maxLength=128;input.autocomplete='off';input.placeholder=l[1];input.setAttribute('aria-label',l[1]);
    const submit=el('button',l[2]);submit.type='submit';
    const filter=el('label',null,'card-search-filter'),only=el('input');only.type='checkbox';only.checked=true;filter.append(only,el('span',l[3]));
    main.append(input,submit,filter);
    const advanced=el('details',null,'card-search-advanced'),advSummary=el('summary',l[24]);advanced.append(advSummary);
    const grid=el('div',null,'card-search-filter-grid'),controls={};
    const field=(parent,name,title,control)=>{
      const label=el('label',null,'card-search-field');label.append(el('span',title),control);parent.append(label);controls[name]=control;control.name=name;return control;
    };
    const select=(parent,name,title,options,initial='')=>{
      const n=el('select');for(const [value,text] of options){const o=el('option',text);o.value=value;n.append(o);}n.value=initial;return field(parent,name,title,n);
    };
    const any=[['',l[37]]],options=(keys,labels)=>keys.map((k,i)=>[k,labels[i]]);
    select(grid,'scope',l[25],options(['name','effect','all'],l.slice(26,29)),'name');
    const category=select(grid,'category',l[29],[...any,...options(['monster','spell','trap'],l.slice(56,59))]);
    const subtype=select(grid,'subtype',l[30],[...any,...typeKeys.map(k=>[k,subtypeLabel(k)])]);
    const attr=select(grid,'attribute',l[31],[...any,...attrNames[lang()].map((name,i)=>[String(2**i),name])]);
    const race=select(grid,'race',l[32],[...any,...raceNames[lang()].map((name,i)=>[String(2**i),name])]);
    function range(key,label,max,unknown){
      const wrap=el('div',null,'card-search-range'),title=el('span',label),row=el('div');wrap.append(title,row);grid.append(wrap);
      for(const suffix of ['Min','Max']){const n=el('input');n.type='number';n.min='0';n.max=String(max);n.step='1';n.placeholder=l[suffix==='Min'?38:39];n.setAttribute('aria-label',label+' '+n.placeholder);n.name=key+suffix;controls[n.name]=n;row.append(n);}
      if(unknown){const lab=el('label',null,'card-search-unknown'),n=el('input');n.type='checkbox';n.name=key+'Unknown';controls[n.name]=n;lab.append(n,el('span',l[40]));wrap.append(lab);}
      return wrap;
    }
    const levelRange=range('level',l[33],255,false),atkRange=range('atk',l[34],999999,true),defRange=range('def',l[35],999999,true);
    const status=select(grid,'status',l[36],[...any,...statusKeys.map((k,i)=>[k,l[statusLabels[i]]])]);
    const reset=button(l[41],'card-search-reset');
    advanced.append(grid,el('p',l[55],'card-search-hint'),reset);
    const sorting=el('div',null,'card-search-sorting');
    const sort=select(sorting,'sort',l[42],options(['relevance','id','name','atk','def','level','status'],[l[43],l[44],l[45],l[34],l[35],l[33],l[36]]),'relevance');
    const order=select(sorting,'order',l[42],options(['asc','desc'],l.slice(46,48)),'asc');
    order.parentElement.firstChild.textContent='';order.setAttribute('aria-label',l[42]);order.disabled=true;
    form.append(main,advanced,sorting);
    const message=el('p',l[23],'card-search-message');message.setAttribute('role','status');
    const panes=el('div',null,'card-search-panes'),left=el('section',null,'card-search-left'),results=el('div',null,'card-search-results'),detail=el('section',l[17],'card-search-detail');
    results.setAttribute('aria-label',l[18]);detail.setAttribute('aria-live','polite');
    const pager=el('div',null,'card-search-pager'),prev=button(l[48]),next=button(l[49]),pageNo=el('input'),pageLabel=el('span'),go=button(l[50]);
    pageNo.type='number';pageNo.min='1';pageNo.step='1';pageNo.setAttribute('aria-label',l[59]);pager.append(prev,pageLabel,next,pageNo,go);pager.hidden=true;
    left.append(results,pager);panes.append(left,detail);d.append(header,form,message,panes);document.body.append(d);
    let controller=null,detailController=null,timer=null,epoch=0,detailEpoch=0,dispose=null,page=1,totalPages=0,version=null,composing=false,selectedId=null;
    function syncSelected(){
      for(const btn of results.querySelectorAll('.card-search-result')){
        const active=selectedId!=null&&btn.dataset.targetId===String(selectedId);
        btn.classList.toggle('is-selected',active);
        btn.setAttribute('aria-pressed',active?'true':'false');
      }
    }
    function clearDetail(){++detailEpoch;selectedId=null;syncSelected();detailController?.abort();dispose?.();dispose=null;detail.textContent=l[17];d.classList.remove('has-card');}
    function clearSearch(){++epoch;controller?.abort();clearTimeout(timer);results.replaceChildren();pager.hidden=true;clearDetail();}
    async function request(url,signal){const r=await fetch(url,{signal,credentials:'omit',cache:'no-store'});if(!r.ok)throw Object.assign(new Error(String(r.status)),{status:r.status});return r.json();}
    function countActiveFilters(){
      let count=0;
      for(const [k,n] of Object.entries(controls)){
        if(k==='sort'||k==='order')continue;
        if(k==='scope'){if(n.value!=='name')count++;continue;}
        if(!n.disabled&&(n.type==='checkbox'?n.checked:n.value!==''))count++;
      }
      return count;
    }
    function syncFilters(){
      const cat=category.value,old=subtype.value;
      const allowed=cat==='monster'?typeKeys.filter((_,i)=>i<=9||(i>=15&&i<=20)):cat==='spell'?['normalSpellTrap','ritual','quickplay','continuous','equip','field']:cat==='trap'?['normalSpellTrap','continuous','counter']:typeKeys;
      subtype.replaceChildren();for(const [value,label] of [...any,...allowed.map(k=>[k,subtypeLabel(k)])]){const o=el('option',label);o.value=value;subtype.append(o);}
      subtype.value=allowed.includes(old)?old:'';
      const disable=cat==='spell'||cat==='trap';
      for(const n of [attr,race]){n.disabled=disable;if(disable)n.value='';}
      for(const [key,wrap] of [['level',levelRange],['atk',atkRange],['def',defRange]]){
        const unknown=controls[key+'Unknown'];if(disable&&unknown)unknown.checked=false;
        if(unknown)unknown.disabled=disable;
        for(const suffix of ['Min','Max']){const n=controls[key+suffix];n.disabled=disable||Boolean(unknown?.checked);if(n.disabled)n.value='';}
        wrap.classList.toggle('disabled',disable);
      }
      order.disabled=sort.value==='relevance';if(order.disabled)order.value='asc';
      const activeCount=countActiveFilters();
      advSummary.textContent=activeCount?`${l[24]} (${activeCount})`:l[24];
    }
    async function showCard(id){
      if(!validId(id))return;
      clearDetail();selectedId=id;syncSelected();const token=detailEpoch,language=lang();detailController=new AbortController();detail.textContent=l[5];d.classList.add('has-card');
      try{
        const card=await request('/api/cards/'+id+'?lang='+language,detailController.signal);if(!d.open||token!==detailEpoch)return;
        detail.replaceChildren();const back=button(l[22],'card-search-back');back.addEventListener('click',()=>{clearDetail();results.querySelector('button')?.focus();});
        const title=el('h3',card.name),meta=el('div',null,'card-search-meta');meta.append(el('span',String(card.cardId)),statusTag(card));
        const copy=button(l[51],'card-search-copy');let copyTimer;
        copy.addEventListener('click',async()=>{clearTimeout(copyTimer);copy.disabled=true;copy.textContent=await copyId(String(card.queriedId||card.cardId))?l[52]:l[53];copy.disabled=false;copyTimer=setTimeout(()=>{if(copy.isConnected)copy.textContent=l[51];},1500);});meta.append(copy);
        if(card.queriedId&&card.queriedId!==card.cardId)meta.append(el('small','#'+card.queriedId));
        const body=el('div',null,'card-search-info'),image=el('a',null,'card-search-image');
        image.href='https://ygocdb.com/card/'+(card.queriedId||card.cardId);image.target='_blank';image.rel='noopener noreferrer';image.setAttribute('aria-label',l[62]+' '+card.name);
        image.append(el('span',card.name,'card-image-fallback'));
        const facts=el('div',null,'card-search-facts');
        facts.append(el('p',describeType(card.type)));
        if(card.type&1){
          const tags=el('div',null,'card-search-tags');
          if(card.attribute)tags.append(el('span',bitName(card.attribute,attrNames),'card-search-tag'));
          if(card.race)tags.append(el('span',bitName(card.race,raceNames),'card-search-tag'));
          if(card.level!=null)tags.append(el('span',l[21]+': '+card.level,'card-search-tag'));
          tags.append(el('span','ATK '+stat(card.atk)+(card.def!=null?' / DEF '+stat(card.def):''),'card-search-tag'));
          if(card.lscale!=null)tags.append(el('span',l[64]+': '+card.lscale+'/'+card.rscale,'card-search-tag'));
          if(card.linkMarker!=null)tags.append(el('span',l[63]+': '+[[1,'↙'],[2,'↓'],[4,'↘'],[8,'←'],[32,'→'],[64,'↖'],[128,'↑'],[256,'↗']].filter(([bit])=>card.linkMarker&bit).map(([,arrow])=>arrow).join(' '),'card-search-tag'));
          facts.append(tags);
        }
        const actions=el('div',null,'card-search-actions');
        const link=el('a',l[16]);link.href=image.href;link.target='_blank';link.rel='noopener noreferrer';actions.append(link);
        if(validId(card.relatedPoolCardId)){const related=button(l[20]+' #'+card.relatedPoolCardId);related.addEventListener('click',()=>showCard(card.relatedPoolCardId));actions.append(related);}
        facts.append(actions);
        const names=el('details',null,'card-search-names');names.append(el('summary',l[61]));const dl=el('dl');for(const [code,name] of Object.entries(card.names||{})){if(name){dl.append(el('dt',languageNames[code]||code),el('dd',name));}}names.append(dl);
        body.append(image,facts);detail.append(back,title,meta,body,names,el('h4',card.activeHeader|| (card.textSource==='history'?l[14]:l[15])),el('div',card.activeText??card.desc??'','card-search-desc'));
        if(card.comparisonText!=null){const comparison=el('details',null,'card-search-comparison');comparison.append(el('summary',l[54]),el('p',card.comparisonHeader||''),el('div',card.comparisonText,'card-search-desc'));detail.append(comparison);}
        const sourceMeta=el('div',null,'card-search-source-meta');
        sourceMeta.append(el('span',(card.textSource==='history'?l[14]:l[15])+' · '+card.textVersion));
        if(card.textFallback)sourceMeta.append(el('span',' · '+l[19]+': '+(languageNames[card.textLanguage]||card.textLanguage)));
        detail.append(sourceMeta);
        if(global.SrvproCardImages)dispose=global.SrvproCardImages.mount(image,{cardId:card.queriedId||card.cardId,language});
      }catch(error){if(error.name!=='AbortError'&&token===detailEpoch&&d.open){detail.replaceChildren(el('p',l[7]));const back=button(l[22]);back.addEventListener('click',clearDetail);detail.append(back);}}
    }
    async function search(target=1,browse=true,explicit=false){
      clearSearch();const q=input.value.trim(),token=epoch,language=lang();page=target;
      if(!q&&!browse){message.textContent=l[23];return;}
      if([...q].length>64||!form.reportValidity()){message.textContent=l[60];return;}
      message.textContent=l[5];controller=new AbortController();
      try{
        const params=new URLSearchParams({q,lang:language,poolOnly:only.checked?'1':'0',limit:'20',page:String(page),browse:'1'});
        for(const [key,n] of Object.entries(controls))if(!n.disabled&&(n.type==='checkbox'?n.checked:n.value!==''))params.set(key,n.type==='checkbox'?'1':n.value);
        const data=await request('/api/cards/search?'+params,controller.signal);if(!d.open||token!==epoch)return;
        const newVersion=data.catalogVersion+'|'+data.poolVersion;
        if(page>1&&version&&version!==newVersion){version=newVersion;return search(1);}
        version=newVersion;totalPages=data.totalPages;
        if(page>totalPages&&totalPages>0)return search(totalPages);
        message.textContent=data.total?l[18]+': '+data.total+' · '+((page-1)*data.pageSize+1)+'–'+Math.min(page*data.pageSize,data.total):l[6];
        for(const card of data.results){
          const targetId=card.queriedId||card.cardId;
          const item=button('','card-search-result status-'+cardStatus(card));item.dataset.cardId=String(card.cardId);item.dataset.targetId=String(targetId);item.dataset.cardStatus=cardStatus(card);item.setAttribute('aria-pressed','false');
          const line=el('div',null,'card-search-result-title');line.append(el('strong',card.name),statusTag(card));
          const summary=el('small',card.cardId+' · '+describeType(card.type)+(card.atk!=null?' · '+stat(card.atk)+(card.def!=null?'/'+stat(card.def):''):''));
          item.append(line,summary);item.addEventListener('click',()=>showCard(targetId));results.append(item);
        }
        pager.hidden=totalPages<=1;pageLabel.textContent=page+' / '+totalPages;pageNo.max=String(Math.max(totalPages,1));pageNo.value=String(page);prev.disabled=page<=1;next.disabled=page>=totalPages;
        if(data.total===1&&(explicit||!global.matchMedia('(max-width: 640px)').matches))showCard(data.results[0].queriedId||data.results[0].cardId);
      }catch(error){if(error.name!=='AbortError'&&token===epoch&&d.open)message.textContent=error.status===400?l[60]:l[7];}
    }
    const hasFilters=()=>Object.entries(controls).some(([k,n])=>!['scope','sort','order'].includes(k)&&!n.disabled&&(n.type==='checkbox'?n.checked:n.value!==''));
    function goPage(target){if(Number.isInteger(target)&&target>=1&&target<=totalPages&&target!==page)search(target);}
    prev.addEventListener('click',()=>goPage(page-1));next.addEventListener('click',()=>goPage(page+1));go.addEventListener('click',()=>goPage(Number(pageNo.value)));pageNo.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();goPage(Number(pageNo.value));}});
    input.addEventListener('compositionstart',()=>{composing=true;clearSearch();});
    input.addEventListener('compositionend',()=>{composing=false;clearSearch();timer=setTimeout(()=>search(1,Boolean(input.value.trim())||hasFilters()),250);});
    input.addEventListener('input',()=>{if(composing)return;clearSearch();timer=setTimeout(()=>search(1,Boolean(input.value.trim())||hasFilters()),250);});
    only.addEventListener('change',()=>{if(only.checked&&status.value==='outside')status.value='';search();});
    form.addEventListener('change',e=>{if(e.target===only||e.target===input)return;if(e.target===status&&status.value==='outside')only.checked=false;syncFilters();search();});
    form.addEventListener('submit',e=>{e.preventDefault();if(!composing)search(1,true,true);});
    reset.addEventListener('click',()=>{only.checked=true;for(const n of Object.values(controls)){if(n.type==='checkbox')n.checked=false;else n.value='';}controls.scope.value='name';sort.value='relevance';order.value='asc';syncFilters();search(1,Boolean(input.value.trim())||hasFilters());});
    close.addEventListener('click',()=>d.close());
    d.addEventListener('click',e=>{if(e.target===d)d.close();});
    d.addEventListener('close',()=>{clearSearch();d.remove();dialog=null;if(previous?.isConnected)previous.focus();});
    syncFilters();d.showModal();input.focus();
  }
  function trigger(){const n=button(words()[0],'site-settings-button');n.dataset.cardSearchTrigger='';n.addEventListener('click',open);return n;}
  global.SrvproCardSearch=Object.freeze({open,trigger});
})(window);
