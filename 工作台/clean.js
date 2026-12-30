'use strict';
function makeCleaner(db,kit,cat) {
  const journey=(typeof makeJourney==='function'?makeJourney:require('./journey.js').makeJourney)();
  const linker=(typeof makeLinker==='function'?makeLinker:require('./linkage.js').makeLinker)(cat);
  const {assert,plain,own,compact,unsafeValue,codeOk,context,headersOf,catalog,verify}=cat;
  const lexicon={D01:['结果'],B02:['颜色','尺码'],B03:['颜色'],B04:['尺码']};
  const reasons=['已核对原表','已由部门确认','只保留确认版','不在本批范围'];
  const isId=k=>db.fields[k]?.type==='标识文本';
  const numeric=k=>['数值','非负数','十进制金额'].includes(db.fields[k]?.type);
  const requiredId=kit.recordKeys;
  const tuple=(v,keys)=>JSON.stringify(keys.map(k=>[k,v[k]??null]));
  const datePast=new Set(['业务日','评审时间','观察日','业务时间','快照时间','开播时间','下播时间','开始时间','结束时间','验证日','修订时间','转款确认日']);
  const noFraction=new Set(['修订序号','展示顺序','件数','批准量','实退量','实检量','可复架量','异常量','观看人数','观看人次','访客数','成交笔数','整体成交订单数','成交订单数','展示次数','点击次数']);
  const blankMarker=v=>['-','--','—','暂无'].includes(v);
  const add=(r,msg)=>{if(!r.errors.includes(msg))r.errors.push(msg)};
  const note=(r,msg)=>{if(!r.notes.includes(msg))r.notes.push(msg)};
  const business=(typeof makeDepartmentChecks==='function'?makeDepartmentChecks:require('./department-exports.js').makeDepartmentChecks)(add,note);
  for(const k of business.integer)noFraction.add(k);
  for(const k of business.past)datePast.add(k);
  function ruleMap(list) {
    assert(Array.isArray(list)&&list.length<=400,'每批最多使用 400 条对照。');
    const rules=new Map();
    for(const item of list){
      assert(plain(item)&&Object.keys(item).every(k=>['table','field','from','to'].includes(k)),'对照表结构不正确。');
      const {table,field,from,to}=item;
      assert(own(lexicon,table)&&lexicon[table].includes(field),'对照只能用于评审结果、颜色和尺码。');
      assert([from,to].every(x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=32&&!unsafeValue(x)&&!blankMarker(x)),'请核对对照内容，不得填写个人资料、空值或公式。');
      if(table==='D01')assert(!own(db.results,from)&&Object.values(db.results).includes(to),'仅可将未知评审词对照到已有结果。');
      const key=JSON.stringify([table,field,from]);
      assert(!rules.has(key),'同一词只能有一种解释。');
      rules.set(key,to);
    }
    return rules;
  }
  function validateAction(a,s){
    assert(plain(a)&&Object.keys(a).every(k=>['set','reason','skip'].includes(k))&&reasons.includes(a.reason)&&
      (a.skip===undefined||typeof a.skip==='boolean')&&plain(a.set),'人工操作格式有误。');
    for(const [k,v] of Object.entries(a.set)){
      assert(s.fields.includes(k)&&!(s.basis&&k==='统计口径')&&typeof v==='string'&&!unsafeValue(v,isId(k),k),'修正内容涉及受保护字段、疑似敏感信息或公式。请回源核实。');
    }
  }
  function normalized(k,raw,r,s,ctx,rules) {
    const type=db.fields[k].type;
    if(plain(raw)){
      if(raw.bad){add(r,k+' · '+raw.bad);r.frozen=true;return null}
      if(own(raw,'date')){
        if(typeof raw.date!=='string'||!type.startsWith('日期')){add(r,k+' · Excel 日期格式与目标列不符');return null}
        raw=raw.date;
      }else{add(r,k+' · 无法识别的单元格');return null}
    }
    if(typeof raw==='number'){
      if(!Number.isFinite(raw)||Math.abs(raw)>=1e15){add(r,k+' · 数值精度可疑，取原始文本');return null}
      if(type==='标识文本'&&!['行号','收退行号','过款序号','用料行号','原收货行号','调拨行号','分录行号','需求行号'].includes(k)){
        add(r,k+' · Excel 数字型编号，请核实原始文本');return null;
      }
      if(type.startsWith('日期')){add(r,k+' · 请提供文本日期或 Excel 日期单元格');return null}
    }
    const rawText=String(raw??''), trim=rawText.trim();
    if(trim!==rawText)r.steps.push(k+' 去首尾空白');
    if(!trim||blankMarker(trim)){
      if(trim)r.steps.push(k+' 空值标记');
      return null;
    }
    let v=trim;
    if(isId(k)){
      if(/^[+-]?(?:\d+(?:\.\d+)?[Ee][+-]?\d+|\d+\.0+)$/.test(compact(v))||/[\n\t\u200B-\u200F\uFEFF]/.test(v))add(r,k+' · 编号疑似变形，取原始文本');
      if(/^(?:小计|合计|总计|汇总|总合计|全部|subtotal|total)$/i.test(v)||blankMarker(v))add(r,k+' · 请核实是否为汇总行或空编号');
    }else if(type.startsWith('日期')){
      v=compact(v).replace(/^(\d{4})年(\d{1,2})月(\d{1,2})日/,'$1-$2-$3').replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3').replace(/\s+/g,' ');
      if(type==='日期')v=v.replace(/[ T]00:00(?::00)?$/,'');
      const date=kit.stamp(v);
      if(!date||(type==='日期时间'&&date.length===10)||(type==='日期'&&date.length!==10)){
        add(r,k+' · 日期或时间不完整');return trim;
      }
      if(datePast.has(k)&&date.slice(0,10)>ctx.day)add(r,k+' · 晚于截止日');
      v=date;
    }else if(numeric(k)){
      const money=type==='十进制金额';
      v=compact(v);
      if(s.id==='G01'&&(k==='目标值'||k==='实际值')&&/^(%|％|百分比|百分数)$/.test(r.values.指标单位||''))v=v.replace(/%$/,'');
      if(money&&/^[¥￥]/.test(v)&&r.values.币种&&!/^(?:CNY|人民币)$/i.test(r.values.币种))add(r,k+' · 金额符号和币种需核实');
      if(money)v=v.replace(/^[¥￥]\s*/,'');
      if(/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(v))v=v.replace(/,/g,'');
      const m02Net=s.id==='M02'&&kit.isNetSalesBasis(r.values.统计口径);
      const allowSigned=type!=='非负数'||(m02Net&&k==='件数');
      if(!/^-?\d+(\.\d+)?$/.test(v)||v.replace(/\D/g,'').length>28||
        (v.startsWith('-')&&(!allowSigned||s.source||['消耗','归因金额'].includes(k)||(s.id==='M02'&&k==='金额'&&!m02Net)))||
        (noFraction.has(k)&&/\.\d*[1-9]/.test(v))||
        (s.source&&money&&/\.\d{3,}$/.test(v))){
        add(r,k+' · 请核实数值和单位');return trim;
      }
      if(noFraction.has(k))v=v.replace(/\.0+$/,'');
    }
    if(k==='修订序号'){
      if(!/^\d{1,12}$/.test(v))add(r,'修订序号须为不超过 12 位的非负整数');
      else v=String(Number(v));
    }
    const mapped=rules.get(JSON.stringify([s.id,k,v]))||
      (s.zone==='common'&&['颜色','尺码'].includes(k)?rules.get(JSON.stringify(['B02',k,v])):null);
    if(k==='结果'&&s.id==='D01'){
      r.originalResult=v;
      if(own(db.results,v))v=db.results[v];
      else if(mapped)v=mapped;
      else add(r,'未知评审结果 · 核实后可批量对照');
    }else if(mapped){
      r.tags['归组'+k]=mapped;
      r.steps.push(k+' 归组，原值保留');
    }
    if(v!==trim)r.steps.push(k+(mapped?' 人工对照':' 规范格式'));
    return v;
  }
  let salesMetrics;
  function checkRow(s,r,ctx) {
    const v=r.values;
    const missing=s.req.filter(k=>!v[k]);
    if(s.either.length&&!s.either.some(k=>v[k]))missing.push(s.either.join('或'));
    if(missing.length)add(r,'缺少 '+missing.join('、'));
    if(v.观察日&&v.观察日<(v.业务日||v.开播时间?.slice(0,10)||''))add(r,'观察日早于业务发生日');
    if(s.source){
      if(!codeOk(v.店铺||v.账号代号))add(r,'请用字母开头的店铺或账号代号');
      if(s.basis&&v.统计口径!==s.basis)add(r,'平台口径与报表不匹配');
    }
    business.check(s,r,ctx);
    switch(s.base){
      case 'B01':
        if(['开发转款','已确认开发号'].includes(v.来源)){
          if(v.店铺)add(r,'开发转款只适用于品牌内的开发号，不应混入店铺');
          if(v.生效日>ctx.day||v.失效日&&v.失效日<=ctx.day)note(r,'转款未生效或已过期，不作为开发号对照');
        }
        if(v.失效日&&v.生效日>=v.失效日)add(r,'生效日须早于失效日');
        if(/淘|天猫|抖|罗盘|生意参谋|京东|唯品|小红书|视频号|拼多多/.test(v.来源)&&!v.店铺)add(r,'平台编号对照缺少店铺');
        break;
      case 'D01':
        if(!v.原因)note(r,'评审原因未说明，保留空值');
        if(v.转款状态&&(!v.开发号||!v.款号))note(r,'缺少转款两端编号，保留原稿');
        break;
      case 'ERP-SKU':{
        if(v.销售口径确认!=='已核实')add(r,'请核对店铺、SKU、日期及净售定义后确认销售口径');
        if(!['业务日','销售日期','发货日期','支付日期'].includes(v.日期口径))add(r,'日期口径不明');
        const facts=salesMetrics??=(typeof makeMetrics==='function'?makeMetrics:require('./metrics.js').makeMetrics)(db,cat);
        const err=facts.erpIssue(v);
        if(err)add(r,err);
        break;
      }
      case 'D03':
        if(v.文件摘要){
          v.文件摘要=v.文件摘要.toLowerCase();
          if(!/^[a-f0-9]{64}$/.test(v.文件摘要))add(r,'图片摘要须为原文件 SHA256');
        }
        if(!v.文件摘要||!v.授权依据||!v.文件版本||!v.款号)note(r,'逐图授权待核，请按图片摘要、款号、文件版本和授权依据绑定');
        if(!v.到期日||v.到期日<=ctx.day)note(r,'授权到期或期限未核，不复用素材');break;
      case 'S02.order':
        if(journey.cancelled(v)){
          r.cancelReview='采购撤单待跟单确认，暂停当前敞口与交期判断';note(r,r.cancelReview);
        }
        else if(!journey.activeOrder(v))add(r,'采购状态无法判定，请跟单核实原单');
        if(!v.首诺日)note(r,'缺少首诺日，不计算准时率');
        if(v.修订原因&&!v.修订时间&&!v.修订序号)note(r,'修订原因仅作并列说明，不能据此排序');
        break;
      case 'C01':if(v.原因分类)note(r,'原因分类可能重叠，不能相加当作退货总量');break;
      case 'O01':if(!v.店铺)note(r,'未提供来源店铺，不能跨店合并。导出只含一个店铺时可指定整表固定值');break;
      case 'M07':if(v.轮次)note(r,'按原轮次保留，意向、签单、追单和撤单不能直接累计');break;
      case 'T01':
        if(!v.颜色&&!v.放行范围&&v.样板状态)note(r,'没有明确的适用颜色或放行范围，不外推到整款');
        if(!v.样衣号&&!v.颜色)note(r,'未提供样衣号和颜色，无法区分完全相同的样衣行');
        break;
      case 'S02.receipt':
        if(v.合格量&&+v.合格量>+v.数量)add(r,'合格量超过本行数量');
        if(/冲回|冲销/.test(v.动作)&&!v.原收货行号)add(r,'冲回需对应原收货行');
        break;
      case 'S03':
        if(v.用量口径&&!['计划','核定','实耗'].includes(v.用量口径))add(r,'用量口径请核对计划、核定或实耗');
        if(v.用量口径==='实耗'&&!v.生产批次)note(r,'生产批次未注明，仅保留原表，不跨批累计');
        if(v.单耗&&!v.用量口径)note(r,'用量口径未明，不能推定计划或实耗');
        if(v.单耗&&(!v.单位||!v.含损标记))add(r,'单耗需同时有单位和含损标记');break;
      case 'M01':if(Number(v.库存量)<0)add(r,'负库存请回仓库核查，未改成零');break;
      case 'M03':if(!v.成本||!v.净收入||!v.渠道费)note(r,'财务项不齐，不估算利润');break;
      case 'C02':
        if(!kit.approvedAnswer(v.审核状态))add(r,'答复尚未确认审核通过');
        if(v.失效日&&v.失效日<=ctx.day)add(r,'答复已失效');
        break;
      case 'C05':
        v.审核状态||='待审';
        if(v.审核状态!=='待审')add(r,'高频问题只收待审记录，审核后另交 C02');
        if(v.出现次数&&!/^[1-9]\d*$/.test(v.出现次数))add(r,'出现次数需为正整数，没有统计时只填线索');
        note(r,'待审问题，不能作为客服话术。草稿只供本机审核。');
        break;
      case 'L05':
        if(!['待复核','已复核','待审','已审'].includes(v.复核状态))add(r,'复核状态请填待复核或已复核');
        if(!/^(?:\d{1,3}:)?[0-5]?\d:[0-5]\d$/.test(v.来源时间点||''))add(r,'请用时:分:秒或分:秒标明来源时间点');
        else{
          const raw=v.来源时间点,parts=raw.split(':').map(Number);
          if(parts.length===2)parts.unshift(0);
          const seconds=parts[0]*3600+parts[1]*60+parts[2];
          r.liveTime={raw,seconds};
          v.来源时间点=parts.map(n=>String(n).padStart(2,'0')).join(':');
          note(r,'原时间点 '+raw+'，距开播 '+seconds+' 秒。');
        }
        note(r,'只记录讲解内容，不推断成交原因。');
        break;
      case 'C03':
        if(+v.可复架量>+v.实检量||+v.实检量>+v.实退量)add(r,'应满足可复架量 ≤ 实检量 ≤ 实退量');
        if(v.异常量&&+v.异常量>+v.实检量)add(r,'异常量超过实检量');
        if(v.实检量&&+v.实检量<+v.实退量)note(r,'仅抽检，不能外推全部退件');
        break;
      case 'P01':if(!v.商家编码)add(r,'缺商家编码，禁止猜配');break;
      case 'L01':if(v.下播时间&&v.下播时间<=v.开播时间)add(r,'下播须晚于开播，跨午夜请写日期');break;
      case 'L02':if(v.结束时间&&v.结束时间<=v.开始时间)add(r,'过款结束须晚于开始');break;
      case 'L03':if(v.授权状态!=='已授权')note(r,'授权状态待核，不复用素材');break;
      case 'A03':note(r,'消耗保留上游单位，不并入元口径');break;
    }
  }
  function groupBy(rows,key) {
    const groups=new Map();
    for(const r of rows){
      const k=key(r);if(k==null)continue;
      if(!groups.has(k))groups.set(k,[]);
      groups.get(k).push(r);
    }
    return groups;
  }
  function reconcile(rows,variants,options={},dict=new Map()){
    const active=rows.filter(r=>!r.skip&&!r.upstream);
    const grades=active.filter(r=>r.table==='T02'&&!r.redacted&&r.values.基码尺寸!=null);
    for(const group of groupBy(grades,r=>tuple(r.values,['版型号','版次','部位','基码','单位'])).values()){
      const dimensions=new Map();
      for(const r of group){
        if(!dimensions.has(r.measure))dimensions.set(r.measure,new Set());
        dimensions.get(r.measure).add(r.values.基码尺寸);
      }
      const unclear=dimensions.size>1&&dimensions.has(undefined);
      for(const r of group)if(unclear||dimensions.get(r.measure).size>1)
        add(r,'同一版型、版次、部位及基码的基准尺寸或量法矛盾，请核对成衣、净体量法和原表');
    }
    const canonDim=(field,raw,tags)=>{
      if(!raw)return '';
      if(tags?.['归组'+field])return tags['归组'+field];
      return dict.get(JSON.stringify(['B02',field,raw]))||raw;
    };
    const byKey=groupBy(active,r=>{
      const s=catalog[r.table],keys=requiredId(s,r.values);
      if(keys.some(k=>s.req.includes(k)&&!r.values[k])||s.id==='D01'&&!(r.values.款号||r.values.开发号))return null;
      return r.table+':'+tuple(r.values,keys);
    });
    for(const group of byKey.values()){
      if(group.length<2)continue;
      const first=group[0];
      if(first.table==='O01'&&!first.values.店铺&&group.some(r=>r.part!==first.part)){
        for(const r of group){add(r,'多个来源的海外库存缺少店铺，请核对每张表的来源店铺');r.group=first.id}
      }else if(group.some(r=>r.errors.length||variants.get(r)!==variants.get(first))){
        for(const r of group){add(r,'同一业务键有不同内容或异常，请整组确认');r.group=first.id}
      }else{
        for(const r of group.slice(1))r.duplicateOf=first.id;
      }
    }
    const unique=active.filter(r=>!r.duplicateOf&&!r.errors.length);
    const tables=groupBy(unique,r=>r.table);
    const list=id=>tables.get(id)||[];
    business.compare(list,groupBy,tuple);
    const dates=groupBy(list('D01'),r=>cat.reviewDay(r.values));
    for(const group of dates.values()){
      if(group.length>1&&group.some(r=>r.values.评审时间.length===10))
        for(const r of group){add(r,'同稿当日多次评审需具体时间');r.group=group[0].id}
    }
    const links=groupBy(list('B01'),r=>tuple(r.values,['来源','店铺','来源编号']));
    for(const group of links.values()){
      group.sort((a,b)=>a.values.生效日.localeCompare(b.values.生效日));
      let last=null;
      for(const r of group){
        if(last&&r.values.生效日<(last.values.失效日||'9999-99-99')){
          add(r,'同店编号生效区间重叠');add(last,'同店编号生效区间重叠');
          r.group=last.group=last.group||last.id;
        }
        if(!last||(r.values.失效日||'9999-99-99')>(last.values.失效日||'9999-99-99'))last=r;
      }
    }
    // 汇总同批与库内有效且唯一的 B02 主档；主档自身冲突时拒绝选首条或末条。
    const badB02=new Map(),skuMasters=new Map(),localSkus=new Set(),localStyles=new Set();
    if(options.book){
      for(const b of options.book.rows.values()){
        if(b.table!=='B02'||!b.values?.SKU编码)continue;
        const sku=b.values.SKU编码;
        skuMasters.set(sku,{id:b.id,款号:b.values.款号,颜色:b.values.颜色||'',尺码:b.values.尺码||'',
          canonColor:canonDim('颜色',b.values.颜色,b.tags),canonSize:canonDim('尺码',b.values.尺码,b.tags),past:true});
      }
    }
    for(const r of active){
      if(r.table!=='B02'||!r.values.SKU编码)continue;
      if(r.errors.length){
        badB02.set(r.values.SKU编码,r.group||r.id);
        skuMasters.delete(r.values.SKU编码);
      }
    }
    for(const r of list('B02')){
      const v=r.values,sku=v.SKU编码;
      localSkus.add(sku);localStyles.add(v.款号);
      if(badB02.has(sku))continue;
      const prior=skuMasters.get(sku);
      if(prior&&prior.款号&&v.款号&&prior.款号!==v.款号){
        badB02.set(sku,prior.id);
        skuMasters.delete(sku);
        continue;
      }
      skuMasters.set(sku,{id:r.id,款号:v.款号,颜色:v.颜色||'',尺码:v.尺码||'',
        canonColor:canonDim('颜色',v.颜色,r.tags),canonSize:canonDim('尺码',v.尺码,r.tags),past:false});
    }
    const orderKey=r=>tuple(r.values,['采购单号','行号','交付批']);
    const pastOrders=[],pastLive=[];
    if(options.book&&(list('S02.order').length||list('S02.receipt').length||list('L02').length)){
      for(const r of options.book.rows.values()){
        if(r.table==='S02.order')pastOrders.push(r);
        if(r.table==='L01'||r.table==='compass-L01')pastLive.push(r);
      }
    }
    const incoming=new Set(list('S02.order'));
    const orders=groupBy([...incoming,...pastOrders],orderKey);
    // 交期变更不创造新采购。原始身份或首诺矛盾时只保留核对记录。
    for(const group of orders.values()){
      if(!group.some(r=>incoming.has(r)))continue;
      const disagree=(items,k)=>new Set(items.map(r=>r.values[k]).filter(Boolean)).size>1;
      if(['供方代号','SKU编码','单位'].some(k=>disagree(group,k))){
        for(const r of group)if(incoming.has(r))add(r,'同一采购行和交付批的供方、SKU 或单位有冲突');
      }
      if(group.length<2)continue;
      for(const items of groupBy(group,r=>r.values.交付节点).values()){
        if(items.length<2)continue;
        const inconsistent=['订量','首诺日'].some(k=>disagree(items,k));
        for(const r of items){
          if(!incoming.has(r))continue;
          if(inconsistent)add(r,'同一采购节点的首诺日或订量有冲突，请核对原回签');
          else note(r,'同一交付批的改期记录，订量只计一次');
        }
      }
    }
    for(const [type,keys,dims] of [
      ['M02',['店铺','业务日','商品代号','统计口径','观察日'],['SKU编码']],
      ['G02',['计划期','款号','版次'],['渠道','颜色','尺码','SKU编码']],
      ['R03',['门店代号','业务日','履约方式'],['渠道']],
      ['O01',['海外地点','渠道SKU','快照时间'],['店铺']]
    ]){
      for(const group of groupBy(list(type),r=>tuple(r.values,keys)).values()){
        if(group.length>1&&dims.some(k=>group.some(r=>r.values[k])&&group.some(r=>!r.values[k])))
          for(const r of group)note(r,'同批存在不同明细范围，汇总与细行分开查看，不能叠加');
      }
    }
    const sessions=journey.liveIndex([...list('L01'),...list('compass-L01'),...pastLive]);
    for(const r of unique){
      const v=r.values,s=catalog[r.table];
      if(s.id!=='B02'&&s.zone==='common'){
        const sku=s.id==='P01'?v.商家编码:v.SKU编码;
        if(sku){
          if(badB02.has(sku)){
            const ref=badB02.get(sku);
            add(r,'色码表该 SKU 主档存在冲突，请先核对主档（'+ref+'）');
            r.group=r.group||ref;
            r.skuCheck={state:'conflict',fields:['SKU主档'],master:ref};
          }else if(skuMasters.has(sku)){
            const m=skuMasters.get(sku);
            const styleDiff=!!(v.款号&&m.款号&&v.款号!==m.款号);
            const colorDiff=!!(v.颜色&&m.颜色&&canonDim('颜色',v.颜色,r.tags)!==m.canonColor);
            const sizeDiff=!!(v.尺码&&m.尺码&&canonDim('尺码',v.尺码,r.tags)!==m.canonSize);
            if(styleDiff){add(r,'款号与色码表的 SKU 归属不一致');r.group=r.group||m.id}
            const dimDiffs=[...(colorDiff?['颜色']:[]),...(sizeDiff?['尺码']:[])];
            if(dimDiffs.length){
              add(r,'SKU '+dimDiffs.join('、')+'与色码表不一致（主档 '+m.id+'）');
              r.group=r.group||m.id;
            }
            if(styleDiff||dimDiffs.length){
              r.skuCheck={state:'conflict',fields:[...(styleDiff?['款号']:[]),...dimDiffs],master:m.id};
            }else{
              const hasColor=!!(v.颜色&&m.颜色),hasSize=!!(v.尺码&&m.尺码);
              const checked=[...(v.款号&&m.款号?['款号']:[]),...(hasColor?['颜色']:[]),...(hasSize?['尺码']:[])];
              if(hasColor&&hasSize){
                r.skuCheck={state:'verified',master:m.id,checked};
              }else{
                const missing=[...(!hasColor?['颜色']:[]),...(!hasSize?['尺码']:[])];
                r.skuCheck={state:'insufficient',master:m.id,checked,missing,reason:'缺少'+missing.join('、')+'，未验证色码'};
              }
            }
          }else{
            if(localSkus.size)note(r,'本批无对应 SKU，不猜配');
            r.skuCheck={state:'insufficient',reason:skuMasters.size?'无对应有效 SKU 主档':'缺少有效 SKU 主档'};
          }
        }else{
          r.skuCheck={state:'not_applicable'};
        }
        if(v.款号&&localStyles.size&&!localStyles.has(v.款号))note(r,'本批色码表未找到该款');
      }
      if(s.id==='S02.receipt'&&orders.size){
        const candidates=orders.get(orderKey(r));
        if(!candidates)note(r,'本批采购单未找到对应交付批');
        else if(!candidates.some(o=>o.values.SKU编码===v.SKU编码&&o.values.单位===v.单位))add(r,'收退行与采购批的 SKU 或单位不一致');
      }
      if(s.id==='L02'){
        const check=journey.liveReview(v,sessions);
        if(check==='场次待匹配'||check.includes('缺少下播时间')){
          r.liveReview=check;note(r,check);
        }else if(check)add(r,check);
      }
    }
    const byId=new Map(rows.map(r=>[r.id,r]));
    for(const r of rows){
      if(r.duplicateOf&&byId.get(r.duplicateOf).errors.length){
        add(r,'同一业务键的主记录待核');r.group=r.duplicateOf;delete r.duplicateOf;
      }
      r.status=r.skip?'skip':r.errors.length?'hold':r.duplicateOf?'dupe':'ok';
    }
  }
  function skuCheckSummary(rows){
    const summary={verified:0,conflict:0,insufficient:0,notApplicable:0,byTable:{}};
    for(const r of rows){
      if(r.zone!=='common'||r.skip||r.upstream||r.duplicateOf||r.table==='B02')continue;
      const state=r.skuCheck?.state||(r.status==='ok'?'not_applicable':'');
      if(!state)continue;
      const key=state==='not_applicable'?'notApplicable':state;
      summary[key]++;
      const bucket=summary.byTable[r.table]??={verified:0,conflict:0,insufficient:0,notApplicable:0};
      bucket[key]++;
    }
    return summary;
  }
  function statsFor(rows){
    const stats={read:rows.length,ok:0,hold:0,dupe:0,skip:0,notes:0,edited:0,normalized:0};
    for(const r of rows){
      stats[r.status]++;
      if(r.status==='ok'&&r.notes.length)stats.notes++;
      if(r.action)stats.edited++;
      if(r.steps.length)stats.normalized++;
    }
    assert(stats.ok+stats.hold+stats.dupe+stats.skip===stats.read,'行数核对失败，已停止交付。');
    return stats;
  }
  function profileFor(source,rows) {
    const s=catalog[source.table],available=rows.filter(r=>!r.redacted&&!r.upstream&&!r.skip);
    const fields=s.fields.map(k=>{
      const distinct=new Set();
      let count=0,ready=0;
      for(const r of available){
        const v=r.values[k];
        if(v===null||v===undefined||v==='')continue;
        count++;distinct.add(v);
        if(r.status==='ok')ready++;
      }
      return {字段:k,要求:s.req.includes(k)?'必取':s.either.includes(k)?'至少一项':'可选',
        提供:count,空白:available.length-count,不同值:distinct.size,可用中有值:ready};
    });
    return {part:source.part,table:source.table,参与:available.length,未参与:rows.length-available.length,fields};
  }
  function cardsFor(rows){
    const cards=new Map();
    for(const r of rows){
      if(!cat.pictureTable(r.table)||r.status!=='ok')continue;
      const v=r.values;
      if(!cards.has(v.款号))cards.set(v.款号,{款号:v.款号,色码:[],评审:[],关联:{}});
      if(r.table==='B02')cards.get(v.款号).色码.push({SKU编码:v.SKU编码,颜色:v.颜色,尺码:v.尺码,...r.tags,证据:r.id});
    }
    for(const r of rows){
      if(r.status!=='ok'||r.zone!=='common')continue;
      if(r.link&&!cards.has(r.link.款号))cards.set(r.link.款号,{款号:r.link.款号,色码:[],评审:[],关联:{},来自款式库:true});
      if(r.link&&r.table!=='D01'&&cards.has(r.link.款号)){
        const refs=cards.get(r.link.款号).关联;
        (refs[r.table]??=[]).push(r.id);
      }
      if(r.table!=='D01')continue;
      const v=r.values;
      if(r.link&&cards.has(r.link.款号))cards.get(r.link.款号).评审.push({版次:v.版次,时间:v.评审时间,结果:v.结果,原因:v.原因,证据:r.id,...reviewContext(r)});
    }
    for(const c of cards.values())c.评审.sort((a,b)=>a.时间.localeCompare(b.时间));
    return [...cards.values()];
  }
  function reviewContext(r){
    const details={已配款号:r.link?.款号,转款证据:r.values.开发号?r.link?.对照:null};
    for(const k of ['系列','季节','穿着场景','评审阶段','评审岗位','评审事件号','颜色','渠道','原因类型'])if(r.values[k])details[k]=r.values[k];
    return Object.fromEntries(Object.entries(details).filter(([,v])=>v));
  }
  function reviewFor(rows){
    const events=rows.filter(r=>r.table==='D01'&&r.status==='ok').sort((a,b)=>a.values.评审时间.localeCompare(b.values.评审时间));
    const buckets=groupBy(events,r=>tuple(r.values,['波段','结果']));
    const groups=[];
    for(const g of buckets.values()){
      const v=g[0].values;
      groups.push({波段:v.波段,结果:v.结果,条数:g.length,有原因:g.filter(r=>r.values.原因).length,
        证据:g.map(r=>({定位:r.id,评审时间:r.values.评审时间,款号:r.values.款号,开发号:r.values.开发号,版次:r.values.版次,原因:r.values.原因,...reviewContext(r)}))});
    }
    return {total:events.length,missing:events.filter(r=>!r.values.原因).length,development:events.filter(r=>!r.values.款号).length,groups};
  }
  function clean(parts,plans,options){
    context(options);
    const {day,scope,rules=[],edits={}}=options;
    const dict=ruleMap(rules);
    assert(plain(edits)&&plain(plans),'批次格式不正确。');
    const rows=[],sources=[],variants=new Map(),usedEdits=new Set(),tagInputs=new Map();
    // 仅核对报表中明示的品牌列，代号与名称分开。品牌值不进入异常信息。
    const brands=new Map(Object.entries(options.book?.brandIdentity||{})),commonBrands={};
    for(const part of parts){
      const p=plans[part.id],errors=verify(part,p);
      const missing=options.reviewMissing===true?cat.missingForReview(part,p,errors):[];
      assert(!errors.length||missing.length,part.id+' · '+errors.join(' / '));
      if(!p.use)continue;
      if(part.upstream)assert(part.upstream.scope===scope,'上游品牌批次代号不同，请分批处理。');
      const s=catalog[p.table],labels=headersOf(part,p.header);
      const brandCols=labels.flatMap((v,i)=>cat.brandField(v)?[[i,cat.brandField(v)]]:[]);
      const goods=s.id==='B02'?labels.map(cat.fold):null;
      const specCols=goods?.flatMap((k,i)=>/^(规格名称|原规格|销售规格|颜色规格|销售属性|规格原文|规格值|规格属性|规格)$/.test(k)?[i]:[]);
      const proof=part.handoff?.evidence?.identity;
      if(s.zone==='common'&&proof){
        for(const [k,v] of Object.entries(proof)){
          if(!k.endsWith('Hash'))continue; // 明文身份仍需用各行原列复核
          assert(!brands.has(k)||brands.get(k)===v,'多个品牌或编号体系，请分批核对原表。');
          brands.set(k,v);commonBrands[k]=v;
        }
      }
      const tagCols=cat.tags.columns(s,p,labels);
      const titleCols=s.id==='D05'?labels.flatMap((name,i)=>['款名','款式名称','产品名称','款式名','商品名','商品名称'].includes(cat.fold(name))?[i]:[]):[];
      const mapped=new Set([...cat.columnIndexes(s,p.map,labels),...Object.keys(p.photos||{}).map(Number)]);
      for(const {i} of tagCols)mapped.add(i);
      const splitUsed=part.derived&&part.derived.h===p.header&&s.id==='B02'&&
        (p.map.尺码===part.derived.at+1||p.map.颜色===part.derived.at);
      if(splitUsed)mapped.add(part.derived.from);
      const pair=s.id==='D01'&&p.map.原因===-1?cat.reasonPair(labels):null;
      const spare=labels.map((v,i)=>!mapped.has(i)&&!(part.derived?.h===p.header&&i>=part.derived.at)?i:-1).filter(i=>i>=0);
      sources.push({part:part.id,sha256:part.hash,table:p.table,zone:s.zone,format:part.format,
        ...(tagCols.length?{tagColumns:tagCols.map(({i,field})=>({field,column:i+1+(part.offset||0)}))}:{}),
        header:part.data[p.header].n,sheet:part.sheet,upstream:part.upstream?.source||null,
        ...(splitUsed?{split:{原列:part.derived.from+1+(part.offset||0),颜色:part.derived.at+1+(part.offset||0),尺码:part.derived.at+2+(part.offset||0)}}:{}),
        ...(p.origin?{recognition:p.origin}:{}),
        ...(part.layout?{layout:part.layout}:{}),
        map:Object.fromEntries(Object.entries(p.map).map(([k,v])=>[k,part.layout?.type==='sizes'?
          part.layout.fixed[v]??part.layout.sizes.map(x=>x.column):
          v===-1?pair.map(i=>i+1+(part.offset||0)):v+1+(part.offset||0)])),
        ...(Object.keys(p.photos||{}).length?{photos:Object.fromEntries(Object.entries(p.photos).map(([i,k])=>[Number(i)+1+(part.offset||0),cat.canonicalView(k)]))}:{}),
        fixed:{...p.fixed},ignored:spare.length,skippedSheets:part.skipped?.length||0});
      for(const row of part.data.slice(p.header+1)){
        const id=part.id+'-'+row.n+(row.sourceColumn?'-C'+row.sourceColumn:'');
        const r={id,part:part.id,line:row.n,table:p.table,zone:s.zone,values:{},tags:{},errors:[],notes:[],steps:[]};
        if(splitUsed){
          if(row.c[part.derived.at])r.steps.push(p.origin==='已自动拆分明确色码'?'按明确规格自动分出原色和尺码':'按已确认规格列分出原色和尺码');
          else note(r,'规格无法唯一拆分，请核实该行');
        }
        rows.push(r);
        if(row.sourceColumn)r.steps.push('按尺码展开，原表第 '+row.sourceColumn+' 列');
        if(part.layout?.type==='ledger')r.steps.push('核对借贷双层表头');
        if(row.problem){add(r,row.problem);r.frozen=true}
        if(row.upstreamHold){
          r.upstream=true;r.frozen=true;
          if(row.reasons?.length)for(const reason of row.reasons)add(r,'取数待核 · '+reason);
          else add(r,'上游已隔离，请在取数环节回查');
          continue;
        }
        if(row.c.length!==labels.length){
          add(r,'明细列数与表头不符，请检查原表');r.frozen=true;r.redacted=true;
          for(const k of [...s.keys,...s.either]){
            const raw=row.c[p.map[k]];
            if(typeof raw==='string'&&!unsafeValue(raw,isId(k),k))r.values[k]=raw.trim()||null;
          }
          continue;
        }
        const action=own(edits,id)?edits[id]:null;
        if(s.localOnly&&!action&&labels.every((h,i)=>!mapped.has(i)||h&&typeof row.c[i]==='string'&&h===row.c[i].trim())){
          r.skip=true;r.frozen=true;r.steps.push('排除分页重复表头');continue;
        }
        for(const [i,k] of brandCols){
          const value=row.c[i];
          if(value==null||value===''||cat.fold(value)===cat.fold(labels[i]))continue;
          const v=String(value).trim();
          if(!v)continue;
          assert(!plain(value)&&(!brands.has(k)||brands.get(k)===v),
            part.id+' · 第 '+row.n+' 行有多个品牌或无法核实的品牌，请按同一品牌分批导出后再配款。');
          brands.set(k,v);
          if(s.zone==='common')commonBrands[k]=v;
        }
        const original={};
        let rejected=false;
        let split=null;
        if(pair){
          split=pair.map(i=>row.c[i]);
          if(split.some(v=>typeof v==='string'&&unsafeValue(v)))rejected=true;
          original.原因=split.find(v=>typeof v==='object')??split.find(v=>String(v??'').trim())??'';
        }
        for(const k of s.fields){
          if(k==='原因'&&split)continue;
          const raw=own(p.map,k)?row.c[p.map[k]]:p.fixed[k]??(s.basis&&k==='统计口径'?s.basis:'');
          if(typeof raw==='string'&&(unsafeValue(raw,isId(k),k)||['C05','L05'].includes(s.id)&&cat.unsafeNote(raw))){
            rejected=true;
            if(s.keys.includes(k))original[k]=null;
          }else original[k]=raw;
        }
        if(rejected){
          add(r,'含疑似个人信息、敏感内容或公式，回源处理');r.frozen=true;
          // 必须在冲突计算中阻止同键脏行穿透，界面和输出不带被拦截的值。
          for(const k of [...s.keys,...s.either])if(typeof original[k]==='string')r.values[k]=original[k].trim()||null;
          r.redacted=true;continue;
        }
        // Excel 原生百分比存为比例。仅限经营指标、明确百分单位和百分格式三者同时成立。
        if(s.id==='G01'&&/^(?:%|％|百分比|百分数)$/.test(String(original.指标单位||'').trim())){
          for(const k of ['目标值','实际值']){
            const rate=original[k]?.percent;
            if(typeof rate==='number'&&/^-?\d{1,12}(?:\.\d{1,15})?$/.test(String(rate))){
              original[k]=String(Number(String(rate)+'e2'));
              r.steps.push(k+' 按原表百分格式读取');
            }
          }
        }
        if(action){
          assert(!Object.values(original).some(raw=>plain(raw)&&raw.bad),'请回源修正公式、链接或错误值。');
          validateAction(action,s);usedEdits.add(id);
          r.action=action.reason;r.skip=!!action.skip;
          r.manual=Object.keys(action.set);
        }
        for(const k of s.fields){
          const v=action&&own(action.set,k)?action.set[k]:original[k];
          r.values[k]=normalized(k,v,r,s,options,dict);
        }
        if(split&&!own(action?.set||{},'原因')){
          const [yes,no]=split.map(x=>String(x??'').trim().length>0);
          if(yes&&no)add(r,'通过和未过原因同时有值，请确认真实原话');
          else if((no&&r.values.结果==='通过')||(yes&&r.values.结果==='不通过'))add(r,'评审结论与原因所在列不一致');
          else if(yes||no)r.steps.push(yes?'读取通过原因':'读取未过原因');
        }
        if(action&&!action.skip){
          r.delta=Object.keys(action.set).map(k=>{
            const raw=original[k];
            const before=typeof raw==='string'?raw:typeof raw==='number'&&!isId(k)?String(raw):typeof raw?.date==='string'?raw.date:null;
            return {字段:k,原值:before||null,新值:r.values[k]};
          });
        }
        if(s.localOnly&&s.id!=='O02'&&s.id!=='O01'){
          for(const k of s.keys)if(/^(?:单据合计|本页合计|本页小计|累计|总合计)$/i.test(r.values[k]||''))add(r,'疑似汇总行，不能与明细重复计入');
        }
        if(s.id==='T02'){
          const i=labels.findIndex(k=>/^(量法|测量口径|尺寸口径|量体方式|测量方式)$/.test(k));
          const method=cat.fold(row.c[i]);
          if(/^(成衣|净体)(尺寸|量法)?$/.test(method))r.measure=method.slice(0,2);
        }
        if(goods){
          if(cat.needsItemReview(goods,row.c))add(r,'含组合装、套件或赠品标记 · 需核实单品关系');
          for(const col of specCols){
            const {pairs,duplicate}=cat.parseNamedSpec(row.c[col]);
            if(duplicate||pairs.some(([k,v])=>r.values[k]&&r.values[k]!==v))add(r,'单列色码与原规格不符，请回原表核实');
          }
        }
        checkRow(s,r,options);
        if(['C05','L05'].includes(s.id)&&action)assert(!Object.values(action.set).some(cat.unsafeNote),'请仅填写匿名整理结果。');
        // 草稿只给负责人在 C05 核对页审阅，机器可用记录和款式库里不带草稿。
        if(s.id==='C05'){
          r.draft=r.values.草拟答复;
          r.values.草拟答复=null;
          if(r.delta)r.delta=r.delta.filter(x=>x.字段!=='草拟答复');
        }
        if(r.frozen&&action)assert(false,'请回源修正公式、链接或错误值。');
        if(tagCols.length&&!r.skip&&!r.frozen&&!r.errors.length)tagInputs.set(id,cat.tags.extract(tagCols,row.c));
        if(titleCols.length===1){
          const name=row.c[titleCols[0]];
          if(typeof name==='string'&&name.length<=80&&!unsafeValue(name)&&!r.errors.length&&!r.skip)r.tagName=name.trim();
        }
        // D05 一款一条。不同商品标题、商品 ID、价格等未选字段只属于各自原行，
        // 不参与整款判重。所有原行仍参与款图收集和标签核对，其他业务表维持原有判重规则。
        const unused=s.id==='D05'?[]:spare.map(j=>[labels[j],row.c[j]]);
        variants.set(r,JSON.stringify([r.values,r.originalResult,unused,r.draft]));
      }
    }
    const photoOnly=!parts.length&&parts.media?.loose.length&&options.book?.cards.size;
    assert(photoOnly||sources.length&&rows.length,'请至少选择一张有明细的工作表。');
    assert(Object.keys(edits).length===usedEdits.size,'人工修正与当前行不匹配，请重置本批次后重试。');
    reconcile(rows,variants,options,dict);
    for(const r of rows){if(r.redacted)r.values={};if(r.status!=='ok')delete r.delta;}
    for(const r of rows)if(r.table==='Q01'&&r.status==='ok')r.productionReview=business.completion(r.values);
    const batch={scope,day,rows};
    linker.bind(batch,options);
    if(rows.some(r=>r.table==='ERP-SKU')){
      const sales=(salesMetrics??=(typeof makeMetrics==='function'?makeMetrics:require('./metrics.js').makeMetrics)(db,cat))
        .aggregateSales(rows.filter(r=>r.table==='ERP-SKU'),{cutoffDay:day});
      batch.erpSales={audit:sales.erpAudit,facts:sales.facts,discrepancies:sales.discrepancies};
    }
    if(rows.some(r=>['M02','sycm-M02','compass-M02'].includes(r.table))){
      const metrics=(typeof makeMetrics==='function'?makeMetrics:require('./metrics.js').makeMetrics)(db,cat);
      batch.reconciliation=metrics.salesCheck(rows);
      const byId=new Map(rows.map(r=>[r.id,r]));
      for(const item of batch.reconciliation.items){
        const issues=[item.quantityDiff!=='0'?'合计减分码差 '+item.quantityDiff+' 件':'',
          item.amountDiff&&item.amountDiff!=='0'?'金额不平':'',item.scopeConflict?'归属不一致':''].filter(Boolean);
        const r=byId.get(item.refs[0]);
        r.salesReview='商品运营核对 · '+issues.join('、');
        note(r,r.salesReview);
      }
    }
    for(const r of rows)if(r.status==='ok'&&r.zone==='common'){
      const issue=r.productionReview||r.liveReview||r.cancelReview;
      if(issue)r.businessReview=issue;
    }
    const skuCheck=skuCheckSummary(rows);
    const byPart=groupBy(rows,r=>r.part),byZone=groupBy(rows,r=>r.zone);
    for(const x of sources)x.stats=statsFor(byPart.get(x.part));
    const zones=Object.fromEntries([...byZone].map(([zone,list])=>[zone,statsFor(list)]));
    if(photoOnly)zones.common=statsFor([]);
    const profiles=sources.map(s=>profileFor(s,byPart.get(s.part)));
    const cards=cardsFor(rows);
    // 多个商品名不能任选其一充当整款名称。核对页独立按原行显示商品标题。
    const names=new Map();
    for(const row of rows)if(row.tagName&&['ok','dupe'].includes(row.status)){
      const no=row.values.款号;
      names.set(no,names.has(no)&&names.get(no)!==row.tagName?null:row.tagName);
    }
    for(const row of rows)if(row.tagName&&names.get(row.values.款号)===null)delete row.tagName;
    cat.tags.collect(cards,rows,tagInputs,cat.pictureTable);
    if(tagInputs.size)batch[Symbol.for('ofz.tagInputs')]=tagInputs;
    if(options.book)for(const c of cards){
      const old=options.book.styleTags.get(c.款号);
      if(!old||c.特征待核)continue;
      const incoming=c[Symbol.for('ofz.colorEvidence')]||[];
      const colors=new Set(incoming.map(x=>x.颜色));
      const incomingSkus=new Set(c.色码.map(x=>x.SKU编码));
      const remaining=new Set(options.book.cards.get(c.款号).skus
        .filter(r=>!incomingSkus.has(r.values.SKU编码)).map(r=>r.values.颜色));
      const retainedSizes=new Set(options.book.cards.get(c.款号).skus.filter(r=>!incomingSkus.has(r.values.SKU编码))
        .map(r=>JSON.stringify([r.values.颜色,r.values.尺码])));
      const sizes=(old.colors||[]).filter(x=>colors.has(x.颜色)&&(x.尺码?retainedSizes.has(JSON.stringify([x.颜色,x.尺码])):remaining.has(x.颜色)));
      const mismatch=sizes.some(x=>x.特征.join('、')!==c.款式特征.join('、'));
      const other=(old.colors||[]).filter(x=>!colors.has(x.颜色)&&remaining.has(x.颜色));
      // 分两批提交的黑色和白色也要互核。缺列不撤销之前的待核。
      if(old.hold||mismatch||incoming.length&&other.some(x=>x.特征.join('、')!==c.款式特征.join('、'))){
        c.特征待核=true;
        c.特征待核原因=old.hold?.reason||(mismatch?'同款同色尺码特征不一致':'同款异色特征不一致');
        c.色款特征差异=old.hold?.colors||[...other,...sizes,...incoming];
        c.款式特征=[];c.特征来源='';
      }
    }
    for(const r of rows)if(r.tagName!==undefined)delete r.tagName;
    // 仅传给同一工作进程内的入库逻辑，不随结构化克隆或 JSON 带出品牌原值。
    cat.brandProof(Object.fromEntries(brands));
    if(Object.keys(commonBrands).length)batch[Symbol.for('ofz.brandIdentity')]=commonBrands;
    return {...batch,skuCheck,sources,profiles,journey:journey.profile(rows),review:reviewFor(rows),stats:statsFor(rows),zones,cards};
  }
  return {clean,journey,completion:business.completion,lexicon,reasons,ruleMap,statsFor,groupBy,cardsFor,reviewFor,linker};
}
if(typeof module!=='undefined')module.exports={makeCleaner};
