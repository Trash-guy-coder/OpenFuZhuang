'use strict';
// 先确定可追溯的唯一归属，再单独生成供人挑选的候选。候选分数不进入自动配款条件。
function makeLinker(cat){
  const {assert,own,catalog,unsafeValue}=cat;
  const key=(...x)=>JSON.stringify(x);
  const sourceOf=t=>t==='compass-M02'?'电商罗盘':t==='sycm-M02'?'生意参谋':'';
  const platform=r=>r.table==='E01'?r.values.平台:sourceOf(r.table);
  const channel=r=>platform(r)?key(platform(r),r.values.店铺,r.values.商品代号):'';
  const skuOf=r=>r.table==='P01'?r.values.商家编码:r.values.SKU编码;
  const main=t=>t==='D05'||t==='B02';
  const needs=r=>{
    if(r.zone!=='common'||r.status!=='ok'||main(r.table))return false;
    const v=r.values;
    return !!(v.款号||v.开发号||skuOf(r)||platform(r)||r.table==='M02');
  };
  const rowKey=r=>{
    const s=catalog[r.table],v=r.values;
    const keys=cat.recordKeys(s,v);
    return key(r.table,...keys.map(k=>[k,v[k]??null]));
  };
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const productCode=r=>r.values.商品代号||r.values.商品ID;
  const descriptor=r=>[r.values.款号,skuOf(r),r.values.开发号,productCode(r),r.values.店铺,r.values.业务日,...(r.table==='E01'?[r.values.平台]:[])].map(n=>n||'');
  function identity(r){
    if(platform(r))return ['商品',platform(r),r.values.店铺,r.values.商品代号];
    if(!r.values.款号&&skuOf(r))return ['SKU',skuOf(r)];
    if(!r.values.款号&&r.values.开发号)return ['开发号',r.values.开发号];
    return null;
  }
  const aliasKey=(id,begin)=>key(...id,begin||'');
  function aliasFor(r,item,day){
    const id=identity(r);
    if(!item.remember)return null;
    assert(id&&id.every(Boolean),'该行无法安全记忆编号，请仅确认当前记录。');
    const interval=id[0]==='商品';
    const from=interval?item.from:'',to=interval?item.to:'';
    const valid=t=>typeof t==='string'&&/^\d{4}-\d\d-\d\d$/.test(t)&&Number.isFinite(+new Date(t))&&new Date(t).toISOString().slice(0,10)===t;
    if(interval)assert(valid(from)&&valid(to)&&from<=r.values.业务日&&r.values.业务日<to&&from<to&&from<=day,'记忆平台编号必须给出覆盖该业务日的有效期，截止日当天不生效。');
    return {id,from,to,style:item.style};
  }
  function addPeriod(index,k,x){
    if(!index.has(k))index.set(k,[]);
    index.get(k).push(x);
  }
  function orderDates(group){
    for(const list of group.values()){
      list.sort((a,b)=>a.from.localeCompare(b.from));
      let end='';
      for(const x of list){
        end=end>x.to?end:x.to;x.through=end;
      }
    }
  }
  function atDay(group,k,day){
    const list=group.get(k)||[];
    let a=0,b=list.length;
    while(a<b){const m=(a+b)>>1;if(list[m].from<=day)a=m+1;else b=m}
    let chosen=null;
    for(let i=a-1;i>=0&&list[i].through>day;i--){
      const x=list[i];if(day>=x.to)continue;
      if(x.invalid||chosen&&chosen.style!==x.style)return {invalid:true};
      if(chosen&&chosen.style===x.style&&chosen.kind===x.kind&&chosen.from!==x.from)return {invalid:true};
      if(!chosen||x.kind==='平台')chosen=x;
    }
    return chosen;
  }
  // 款样同列是线索。只有原表明确转款或经本人确认的对照才可连接更早的评审。
  function development(r,day){
    if(r.zone!=='common'||r.skip||r.redacted||r.upstream||r.frozen||!['ok','hold'].includes(r.status))return null;
    const v=r.values;
    if(r.table==='B01'&&['开发转款','已确认开发号'].includes(v.来源)&&v.来源编号){
      const valid=r.status==='ok'&&!v.店铺&&v.生效日<=day&&(!v.失效日||day<v.失效日);
      return {dev:v.来源编号,style:v.款号,valid,stop:!valid};
    }
    if(!['D01','T01'].includes(r.table)||!v.开发号)return null;
    const yes=['已转款','转款已确认','已确认转款','已转大货','已确认'].includes(v.转款状态);
    const stop=['转款撤销','已撤销','撤销转款','已取消','作废','已作废','已撤回'].includes(v.转款状态);
    const valid=yes&&r.status==='ok'&&!!v.款号&&(!v.转款确认日||v.转款确认日<=day);
    return {dev:v.开发号,style:v.款号,valid,stop:stop||yes&&!valid};
  }
  function buildIndex(book,rows,day='9999-12-31'){
    const styles=new Set(),skus=new Map(),periods=new Map(),lookup=new Map(),badSku=new Set(),pending=new Map();
    const devs=new Map(),bookDays=new Map(book?.events?.map(e=>[e.id,e.day]));
    const add=(r,past)=>{
      const d=development(r,day);
      if(d&&(!past||!(bookDays.get(r.id.split('/')[0])>day))){
        if(!devs.has(d.dev))devs.set(d.dev,{targets:new Set()});
        const group=devs.get(d.dev);
        if(d.style)group.targets.add(d.style);
        if(d.stop)group.invalid=true;
        if(d.valid)group.proof={style:d.style,id:r.id,past};
      }
      const v=r.values;
      if(r.status!=='ok')return;
      if(main(r.table))styles.add(v.款号);
      if(r.table==='B02'){
        if(skus.has(v.SKU编码)&&skus.get(v.SKU编码).style!==v.款号)badSku.add(v.SKU编码);
        skus.set(v.SKU编码,{style:v.款号,color:v.颜色||'',size:v.尺码||'',
          canonColor:r.tags?.归组颜色||v.颜色||'',canonSize:r.tags?.归组尺码||v.尺码||'',id:r.id,past});
      }
      if(r.table==='B01'){
        const k=key(v.来源,v.店铺,v.来源编号);
        addPeriod(periods,k,{kind:'平台',style:v.款号,from:v.生效日,to:v.失效日||'9999-12-31',id:r.id,past});
      }
    };
    // 同批完整交回旧区间的失效日和新款的生效日时，按本批修订预览。
    // 仅相同款号、相同业务键能替代旧区间。改属别款仍须按冲突处理。
    if(book){
      const updates=new Map();
      for(const r of rows)if(['B01','T01','D01'].includes(r.table)&&r.status==='ok')updates.set(rowKey(r),r.values.款号);
      for(const [k,r] of book.rows){
        if(updates.has(k)&&updates.get(k)===r.values.款号)continue;
        add(r,true);
      }
    }
    for(const r of rows){
      if(r.table==='B02'&&r.status==='hold'&&r.values.SKU编码)badSku.add(r.values.SKU编码);
      if(r.table==='B01'&&r.status==='hold'&&r.values.来源&&r.values.来源编号&&r.values.店铺){
        addPeriod(periods,key(r.values.来源,r.values.店铺,r.values.来源编号),{invalid:true,from:'',to:'9999-12-31'});
      }
      add(r,false);
    }
    function remember(a,id,past){
      if(a.id[0]==='商品'){
        addPeriod(periods,key(...a.id.slice(1)),{kind:'确认',style:a.style,from:a.from,to:a.to,id,past});return;
      }
      const k=key(...a.id),old=lookup.get(k);
      if(old&&old.style!==a.style)lookup.set(k,{invalid:true});
      else lookup.set(k,{style:a.style,id,past});
    }
    if(book)for(const a of book.aliases.values())remember(a,a.proof,true);
    for(const r of rows)if(r.status==='ok'&&r.chosen?.alias){
      const a=r.chosen.alias;
      remember(a,r.id,false);pending.set(r.id,a);
    }
    orderDates(periods);
    return {styles,skus,periods,lookup,badSku,pending,devs};
  }
  function determine(index,r,past){
    const {styles,skus,periods,lookup,badSku}=index,v=r.values,sku=skuOf(r),id=identity(r);
    const direct=v.款号&&styles.has(v.款号)?v.款号:null;
    const bySku=sku?skus.get(sku):null;
    const remembered=id?lookup.get(key(...id)):null;
    const period=channel(r)?atDay(periods,channel(r),v.业务日):null;
    const manual=r.chosen||past?.chosen;
    const dev=id?.[0]==='开发号'?index.devs.get(id[1]):null;
    const transfer=dev?.proof;
    // 一稿多款、撤销、已确认别名不一致时按原开发号保留。不能默认把一个稿的全部意见摊给每个款。
    if(dev&&(dev.invalid||dev.targets.size>1||
      remembered?.style&&dev.targets.size&&!dev.targets.has(remembered.style)))
      return {blocked:true,developmentHold:!remembered&&!manual,reason:'开发号有多重归属、撤回或转款依据待核，请核实原记录'};
    const targets=[direct,bySku?.style,remembered?.style,period?.style,manual?.style,transfer?.style].filter(Boolean);
    const dimConflict=!!(bySku&&((v.颜色&&bySku.color&&(r.tags?.归组颜色||v.颜色)!==bySku.canonColor)||
      (v.尺码&&bySku.size&&(r.tags?.归组尺码||v.尺码)!==bySku.canonSize)));
    const conflict=!!(sku&&badSku.has(sku)||remembered?.invalid||period?.invalid||new Set(targets).size>1||
      v.款号&&bySku&&bySku.style!==v.款号||dimConflict);
    if(conflict)return {blocked:true,reason:dimConflict?'SKU 色码与商品色码表不一致，人工关联不能绕开硬冲突':'同一编号归属冲突或有效期重叠，请先核实对照'};
    if(direct)return {link:{款号:direct,依据:index.local?.has(direct)?'同批原款号':'库内原款号'}};
    if(!v.款号&&bySku)return {link:{款号:bySku.style,依据:bySku.past?'库内 SKU':'同批 SKU',对照:bySku.id}};
    if(period?.style&&styles.has(period.style)&&period.kind==='平台'&&index.skuStyles.has(period.style)){
      return {link:{款号:period.style,依据:period.past?'库内同平台、店铺及业务日':'按来源、店铺及业务日',对照:period.id}};
    }
    if(transfer&&styles.has(transfer.style)){
      return {link:{款号:transfer.style,依据:transfer.past?'库内已确认转款':'原表已确认转款',对照:transfer.id}};
    }
    if(manual&&styles.has(manual.style))return {link:{款号:manual.style,依据:r.chosen?'人工确认':'库内已确认的同一记录',...(past&&!r.chosen?{对照:past.id}:{})}};
    const a=remembered||period?.kind==='确认'&&period;
    if(a&&styles.has(a.style))return {link:{款号:a.style,依据:'已确认的'+id[0]+'对照',对照:a.id}};
    if(platform(r))return {reason:'缺少有效的同店编号对照或款号，保留原平台粒度'};
    if(v.款号)return {reason:'本批和库内都找不到这个款号'};
    if(sku)return {reason:'没有对应的 SKU 或确认过的别名'};
    if(v.开发号)return {reason:'只有开发号，尚未确定正式款号'};
    return {reason:'缺少可用的款号或商品编号对照'};
  }
  const weakNote=/^本批无对应 SKU|^本批色码表未找到|^缺少有效的同店|^本批和库内|^没有对应的 SKU|^同一编号归属冲突|^只有开发号|^开发号有多重归属|^缺少可用的款号/;
  function bind(result,options={},historical=false){
    const {rows,day,scope}=result,book=options.book,choices=options.links||{};
    assert(!book||book.scope===scope,'款式库与当前品牌代号不一致。');
    assert(cat.plain(choices),'本批配款决定格式错误。');
    let used=0;
    // 人工确认可能同时建立整批可用的别名。先按确认前的资料和既有规则判定。
    const firstIndex=!historical&&Object.keys(choices).length?buildIndex(book,rows,day):null;
    const metrics={masters:0,eligible:0,bound:0,unbound:0,manual:0,blocked:0,other:0,firstAuto:0,firstRule:0,firstUnbound:0,firstUnknown:0,ruleBound:0,byTable:{}};
    for(const r of rows)if(needs(r)&&own(choices,r.id)){
      const x=choices[r.id];
      assert(cat.plain(x)&&typeof x.style==='string'&&!unsafeValue(x.style,true)&&x.style&&same(x.evidence,descriptor(r)),'源编号已变，请撤销旧配款后再处理。');
      const alias=aliasFor(r,x,day);
      r.chosen={style:x.style,...(alias?{alias}:{})};
      used++;
    }
    assert(used===Object.keys(choices).length,'本批数据有变化，请先撤销相关配款。');
    const index=buildIndex(book,rows,day);
    index.local=new Set();index.skuStyles=new Set();
    if(book)for(const r of book.rows.values())if(r.table==='B02')index.skuStyles.add(r.values.款号);
    for(const r of rows)if(main(r.table)&&r.status==='ok'){
      index.local.add(r.values.款号);if(r.table==='B02')index.skuStyles.add(r.values.款号);
    }
    if(firstIndex){firstIndex.skuStyles=index.skuStyles;firstIndex.local=index.local}
    for(const r of rows){
      if(r.zone!=='common'||r.status!=='ok')continue;
      if(main(r.table)){metrics.masters++;continue}
      if(!needs(r)){metrics.other++;continue}
      if(r.chosen&&!historical)assert(index.styles.has(r.chosen.style),'目标款号已变，请撤回配款后核实。');
      const old=book?.rows.get(rowKey(r));
      const prior=old&&same(descriptor(old),descriptor(r))?old:null;
      const hit=determine(index,r,prior);
      const byRule=link=>/^(?:已确认的|库内已确认的同一记录)/.test(link?.依据||'');
      if(historical||old){
        // 旧库缺少首次判定时不从最终归属倒推。修订、补配及迟到主档沿用首次样本。
        r.firstMatch=(historical?r:old).firstMatch||'unknown';
      }else{
        const initial=firstIndex?determine(firstIndex,{...r,chosen:undefined},null):hit;
        r.firstMatch=!initial.link?'unbound':byRule(initial.link)?'rule':'auto';
      }
      const field=({auto:'firstAuto',rule:'firstRule',unbound:'firstUnbound',unknown:'firstUnknown'})[r.firstMatch];
      assert(field&&own(metrics,field),'首次配款依据无效。');
      metrics[field]++;
      delete r.link;delete r.unbound;delete r.blocked;delete r.developmentHold;
      if(r.notes)r.notes=r.notes.filter(x=>!weakNote.test(x));
      const bucket=metrics.byTable[r.table]??={eligible:0,bound:0,unbound:0};
      metrics.eligible++;bucket.eligible++;
      if(hit.link){
        r.link=hit.link;metrics.bound++;bucket.bound++;
        if(r.chosen)metrics.manual++;
        else if(byRule(hit.link))metrics.ruleBound++;
      }else{
        metrics.unbound++;bucket.unbound++;r.unbound=hit.reason;
        if(hit.blocked){metrics.blocked++;r.blocked=true;if(hit.developmentHold)r.developmentHold=true}
        if(r.notes)r.notes.push(hit.reason);
      }
      if(r.chosen&&!historical&&!options.allowBlocked)assert(!hit.blocked&&hit.link?.款号===r.chosen.style,'当前选择与已核实编号冲突，未应用。请检查同店有效期、款号和 SKU。');
    }
    metrics.rate=metrics.eligible?Math.round(1000*metrics.bound/metrics.eligible)/10:null;
    metrics.firstAutoRate=metrics.eligible&&!metrics.firstUnknown?Math.round(1000*metrics.firstAuto/metrics.eligible)/10:null;
    result.binding=metrics;
    return index;
  }
  // 只从常规业务表白名单列中临时读取配款线索。其余未选列不进入匹配器或款式库。
  const labelHints={
    title:/^(?:商品名称|商品名|商品标题|商品全称|产品标题|产品名称|宝贝标题|宝贝名称|款名|款式名称|货品名称|产品名|货品名|品名|推广宝贝名|标题|itemtitle|productname)$/,
    color:/^(?:原色|色名|颜色|颜色分类|原始颜色|销售颜色|花色|色别|颜色名称|color)$/,
    size:/^(?:原码|尺码|尺码名称|销售尺码|原始尺码|码数|尺号|size)$/,
    spec:/^(?:规格|规格名称|销售规格|商品规格|规格原文|规格信息|销售属性|sku规格|规格属性|颜色尺码|色码组合|属性值)$/
  };
  function hints(parts,plans,result,splitSpec,limit=Infinity){
    const pending=new Map();
    for(const r of result.rows){
      if(r.unbound&&!r.blocked&&!r.redacted&&!r.frozen)pending.set(r.id,r);
      if(pending.size>=limit)break;
    }
    const extra=new Map();
    if(!pending.size)return extra;
    for(const p of parts){
      const plan=plans[p.id],s=catalog[plan?.table];
      if(p.locked||!plan?.use||s?.zone!=='common'||main(plan.table)||!s)continue;
      const labels=cat.headersOf(p,plan.header).map(cat.fold);
      const cols=Object.entries(labelHints).map(([k,re])=>[k,labels.findIndex(x=>re.test(x))]).filter(([,j])=>j>=0);
      if(!cols.length)continue;
      for(const x of p.data.slice(plan.header+1)){
        const id=p.id+'-'+x.n,r=pending.get(id);
        if(!r)continue;
        const a={};
        for(const [k,j] of cols){
          const v=x.c[j];
          if(typeof v!=='string'||!v.trim()||v.length>100||unsafeValue(v)||!cat.safeLabel(v))continue;
          a[k]=v.trim();
        }
        const pair=a.spec&&splitSpec(a.spec);
        if(pair){a.color??=pair[0];a.size??=pair[1]}
        if(Object.keys(a).length)extra.set(id,a);
      }
    }
    return extra;
  }
  const canon=s=>cat.fold(s||'').replace(/[^\p{L}\p{N}]/gu,'');
  const grams=s=>new Set(s.length===1?[s]:Array.from({length:Math.max(0,s.length-1)},(_,i)=>s.slice(i,i+2)));
  function jaccard(a,b){
    if(!a||!b)return 0;
    if(a===b)return 1;
    const x=grams(a),y=grams(b);
    let hit=0;for(const g of x)if(y.has(g))hit++;
    return Math.max(2*hit/(x.size+y.size||1),Math.min(a.length,b.length)>=4&&(a.includes(b)||b.includes(a))?.88:0);
  }
  function candidates(rows,book){
    const styles=new Map(),terms=new Map();
    const add=(k,item)=>{
      if(!k)return;
      if(!terms.has(k))terms.set(k,new Set());
      terms.get(k).add(item);
    };
    function load(r){
      const pair=development(r,'9999-12-31');
      if(pair?.style&&!pair.stop&&r.status==='ok')add('d'+pair.dev,pair.style);
      if(!main(r.table)||r.status!=='ok')return;
      const v=r.values,no=v.款号;
      if(!styles.has(no)){
        const data={no,names:new Set(),variants:new Set(),colors:new Set(),sizes:new Set(),codes:new Set(),colorLabels:new Set(),sizeLabels:new Set()};
        styles.set(no,data);add('n'+canon(no),no);
      }
      const d=styles.get(no);
      if(v.款名&&!d.names.has(v.款名)){
        d.names.add(v.款名);
        for(const g of grams(canon(v.款名).slice(0,60)))add('t'+g,no);
      }
      if(v.SKU编码){
        d.codes.add(v.SKU编码);
        const a=canon(v.颜色),b=canon(v.尺码);
        d.variants.add(key(a,b));d.colors.add(a);d.sizes.add(b);
        d.colorLabels.add(v.颜色);d.sizeLabels.add(v.尺码);
        add('s'+canon(v.SKU编码),no);add('v'+key(a,b),no);
      }
    }
    if(book)for(const r of book.rows.values())load(r);
    for(const r of rows)load(r);
    function suggest(r,extra={},vision=[]){
      const v=r.values,clues=[v.款号,skuOf(r),v.开发号,productCode(r)].filter(Boolean);
      const a=canon(v.颜色||extra.color),b=canon(v.尺码||extra.size),title=canon(extra.title);
      const pool=new Set();
      const include=(k,cap=400)=>{
        const t=terms.get(k);
        if(t&&t.size<=cap)for(const x of t)pool.add(x);
      };
      const paired=!v.款号&&v.开发号?terms.get('d'+v.开发号):null;
      if(paired?.size===1)include('d'+v.开发号);
      const pics=new Map(vision.map(p=>[p.style,p]));
      for(const u of pics.keys())pool.add(u);
      for(const x of clues){
        include('n'+canon(x));include('s'+canon(x));
        for(const seg of x.split(/[-_. /]/).slice(0,5))if(seg.length>=3)include('n'+canon(seg));
      }
      if(title)for(const g of grams(title.slice(0,80)))include('t'+g,240);
      if(a&&b)include('v'+key(a,b),24);
      const list=[];
      for(const no of pool){
        const c=styles.get(no);if(!c)continue;
        const proof=[];let score=0;
        const why=(n,t)=>{score+=n;proof.push(t)};
        if(paired?.has(no))why(72,'原表中开发号和款号同行，需核实转款');
        if(clues.some(x=>canon(x)===canon(no)))why(59,'编号写法相近');
        else if(clues.some(x=>canon(x).startsWith(canon(no))&&canon(no).length>=3))why(33,'编号前段相同');
        if([...c.codes].some(sk=>clues.some(x=>canon(x)===canon(sk))))why(54,'色码编号相近');
        let sim=0,name='';
        for(const text of c.names){const n=jaccard(canon(text),title);if(n>sim){sim=n;name=text}}
        if(sim>=.25)why(Math.round(sim*50),sim===1?'品名一致':'标题相似');
        if(a&&b&&c.variants.has(key(a,b)))why(23,'颜色、尺码同一行');
        else{
          if(a&&c.colors.has(a))why(10,'颜色相同');
          if(b&&c.sizes.has(b))why(5,'尺码相同');
        }
        if(pics.has(no))why(pics.get(no).score*.72,pics.get(no).exact?'图片相似 · 原图一致':'图片相似 '+pics.get(no).score);
        if(score>=20)list.push({style:no,name:name||[...c.names][0]||'',rank:Math.min(99,Math.round(score)),proof});
      }
      return list.sort((a,b)=>b.rank-a.rank||a.style.localeCompare(b.style)).slice(0,5);
    }
    return {styles,suggest};
  }
  // 待核行没有正式配款。仅允许检视已有款号或唯一 SKU 对应的参考图，不能写回该行。
  function referenceLookup(book,rows){
    const {styles,skus,badSku}=buildIndex(book,rows);
    return r=>{
      if(r.zone!=='common'||r.skip||r.redacted||r.frozen||r.upstream||r.unbound||r.blocked)return null;
      if(r.link)return r.link;
      const code=r.values.款号,sku=skuOf(r);
      if(main(r.table)&&['ok','dupe'].includes(r.status))return {款号:code,依据:'原款号'};
      if(!['hold','dupe'].includes(r.status)||sku&&badSku.has(sku))return null;
      const bySku=sku&&skus.get(sku)?.style;
      if(code&&bySku&&code!==bySku)return null;
      const style=code||bySku;
      return style&&styles.has(style)?{款号:style,依据:code?'按原款号参考':'按 SKU 参考',pending:true}:null;
    };
  }
  return {bind,needs,main,rowKey,hints,candidates,sourceOf,identity,descriptor,aliasKey,channel,referenceLookup};
}
if(typeof module!=='undefined')module.exports={makeLinker};
