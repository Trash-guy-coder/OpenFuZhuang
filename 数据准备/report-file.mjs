// 免接口导表。只把白名单列交给工作台已有的字段、跨行和去重检查。
import {studio as st} from '../工作台/node.mjs';
import {check,IntakeError} from './transport.mjs';
import {erpSales,salesFields,salesGuide,exportHints,extraMapping,inventoryPart,salesPlan,brandScope} from './erp-profiles.mjs';
import {cleanSales,reconcileErp} from './erp-local-rows.mjs';

const extra={
  店铺:['店铺代号','店铺编号','店铺编码','店铺名称','店铺ID','店铺名','网店名称'],
  账号代号:['账户代号','投放账号代号','直播账号代号'],
  业务日:['日期','统计日期','数据日期','业务日期'],
  商品代号:['商品ID','商品编号','宝贝ID','平台商品ID'],
  平台:['渠道平台','销售平台','平台名称','渠道名称'],
  商品ID:['宝贝ID','产品ID','平台商品ID','商品ID(平台)','product_id','item_id','商品编号(平台)'],
  平台SKU:['SKU ID','SKU_ID','平台SKU ID','销售属性ID(SKU)','子SKU ID','SKU编号(平台)'],
  商家编码:['商家SKU编码','SKU商家编码','商家SKU编号','规格商家编码','商家SKU','商家货号(SKU)','outer_sku_id','sku_outer_id'],
  规格原文:['规格','规格名称','商品规格','销售属性','SKU规格','SKU属性','颜色尺码'],
  统计口径:['指标口径'],门店代号:['门店ID']
};
const wrap=labels=>labels.map(st.fold);
const pairs=Object.entries(extra).map(([field,labels])=>[field,new Set(wrap(labels))]);
const platformHeaders=new Set(wrap(['平台',...extra.平台]));
const metricName=k=>k.replace(/^商品/,'').replace(/^(成交|支付)商品件数$/,'$1件数');
const goods=['款号','SKU编码','颜色','尺码'];
const shortTitles={B02:'商品色码表',[erpSales]:salesGuide.name,'sycm-M02':'商品支付日表','compass-M02':'商品成交日表',
  'compass-L01':'直播场报','qianchuan-L03':'素材投放日表',A01:'店铺昨日汇总',A02:'推广账户日汇总',A03:'计划素材日报'};
export const reportName=id=>shortTitles[id]||st.catalog[id].title;
export const reportFields=id=>id===erpSales?salesFields:st.catalog[id].fields;
const guideLabels={
  'sycm-M02':{件数:'支付件数',金额:'支付金额(元)',商品代号:'商品ID'},
  'compass-M02':{件数:'成交件数',金额:'成交金额(元)',商品代号:'商品ID'},
  'compass-L01':{场次号:'场次ID'},'qianchuan-L03':{计划代号:'计划ID',素材代号:'素材ID'}
};
export function templateFields(id){
  // 通用模板只有一个业务日。原表另有明确发货日时才单列并保留销售日期。
  if(id===erpSales)return salesFields.filter(k=>k!=='销售日期');
  const s=st.catalog[id],fields=id==='B02'?goods:[...new Set([...s.req,...s.either,...s.fields])];
  return fields.filter(k=>!s.basis||k!=='统计口径').map(k=>guideLabels[id]?.[k]||k);
}
export const reportGuide=(id,source)=>{
  const hint=exportHints[source]?.[id];
  if(hint)return {name:reportName(id),fields:hint+(id==='M01'?' 还需货主、仓库编号、快照时间和单位，可写在表头上方。':'')};
  if(id===erpSales)return salesGuide;
  const s=st.catalog[id];
  const required=s.req.filter(k=>!(s.basis&&k==='统计口径')).map(k=>guideLabels[id]?.[k]||k);
  return {name:reportName(id),fields:required.join('、')+(s.either.length?'，另选其一（'+s.either.join('、')+'）':'')};
};
export function colText(index){
  let s='';
  for(let n=index+1;n>0;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;
  return s;
}
const blocked=/手机|联系方式|电话|地址|身份证|收货人|收件|姓名|银行|买家账号|买家昵称|会员卡|工号|邮箱|姓名|个人微信|旺旺|快递单号|运单号|订单编号|订单号|订单id|订单明细|订单编码|客户(?:名称|姓名|电话|编号|id)|密码|密钥|工资|薪资|token|secret|cookie|password|email|phone|mobile|authorization|(?:api|access|app)key|(?:buyer|customer|member|order|user)(?:name|id|number|no|account)/i;
// 只允许整列标题精确匹配。客户编号、订单、联系方式和附加说明仍属隐私列。
export const customerStyle=label=>/^客户(?:款号|款式编号|款式编码|货号)$/.test(st.fold(label));
export function sensitiveHeader(row){
  return row.some(cell=>{
    const k=st.fold(cell).replace(/[_·-]/g,'');
    if(/^(?:生产|采购)订单(?:号|编号)$/.test(k))return false;
    if(/^(?:(?:原始|平台|系统|外部|线上|网店|商家)?(?:交易|订单|子订单|退款单|售后单|销售单|出库单|销售出库单|发货单|物流单)(?:号|单号|编号|编码|id)|(?:trade|order|refund|suborder|salesorder|consign|logistics|express)(?:id|no|sn|number|code)|(?:receiver|shipping|buyer|customer|consignee|member)(?:name|contact|tel|nick|address|mobile|email|phone|id|number|account)|tid|oid|soid|ioid|oiid|outeroiid|买家id|收件人|买家|收货人|买家账号|客户id|登录帐号|登录账号|联系人|发货联系人|收货联系人|买家留言|订单备注|买家旺旺|收货地区)$/.test(k))return true;
    return blocked.test(k)||/^(?:员工|买家|收货|客户|会员|顾客|用户|消费者|学员|导购)(?:号|名称|昵称|编号|编码|代码|账号|id)?$/.test(k);
  });
}
const aliasesFor=(s,labels)=>{
  const known=new Set(Object.values(s.aliases).flat());
  return labels.map(label=>{
    const k=st.fold(label);
    if(!k||known.has(k))return label;
    for(const [field,names] of pairs)if(s.fields.includes(field)&&names.has(k))return field;
    return label;
  });
};
function propose(part,source,h,labels,s,scope){
  const mapped=aliasesFor(s,labels),raw=wrap(labels);
  const fixed={},temporary=[];
  const shop=source.group==='shop';
  // 保留所选平台的含义，补足流量表的识别条件。原表的平台列永远优先。
  const usePlatform=shop&&s.fields.includes('平台')&&!raw.some(v=>platformHeaders.has(v));
  if(usePlatform)mapped.push('平台');
  if(['compass-M02','sycm-M02','E01'].includes(s.id)){
    const kinds=s.id==='E01'?['支付','成交']:[s.id==='compass-M02'?'成交':'支付'];
    raw.forEach((label,i)=>{
      const k=metricName(label);
      if(kinds.some(kind=>k===kind+'件数'||k===kind+'金额(元)'||k===kind+'金额'))mapped[i]=k;
    });
  }
  // 支付、成交和净销分开处理。仅在原列清楚标明时才使用该列口径。
  if(s.id==='M02'){
    const pay=raw.some(k=>metricName(k)==='支付件数'),sold=raw.some(k=>metricName(k)==='成交件数');
    if(pay!==sold){
      const kind=pay?'支付':'成交';
      for(let i=0;i<raw.length;i++){
        const k=metricName(raw[i]);
        if(k===kind+'件数')mapped[i]='件数';
        if(k===kind+'金额'||k===kind+'金额(元)')mapped[i]='金额';
      }
      if(!mapped.some(k=>st.fold(k)==='统计口径'))fixed.统计口径=kind+'件数';
    }
  }
  const {map,ambiguous,score}=st.suggest(mapped,s);
  if(score<0||Object.keys(map).length<2)return;
  if(usePlatform){
    if(map.平台!==labels.length)return;
    delete map.平台;
    fixed.平台=source.name;
  }
  if(s.id==='sycm-M02'&&metricName(raw[map.件数]||'')!=='支付件数')return;
  if(s.id==='compass-M02'&&metricName(raw[map.件数]||'')!=='成交件数')return;
  if(s.id==='compass-L01'&&!('观看人数' in map||'场次号' in map))return;
  if(s.id==='M01'&&part.native)for(const [k,meta] of Object.entries(part.native.ctx))fixed[k]=meta.value;
  if(s.id==='C01'&&part.native?.dateBasis&&map.动作===undefined&&!ambiguous.includes('动作'))fixed.动作=part.native.dateBasis;
  for(const field of ['店铺','账号代号']){
    if(s.req.includes(field)&&s.defaults.includes(field)&&map[field]===undefined&&!ambiguous.includes(field)){
      fixed[field]=scope;temporary.push(field);
    }
  }
  const plan={use:true,table:s.id,header:h,map,amb:ambiguous,fixed,photos:{}};
  const errors=st.verify(part,plan);
  if(s.id==='P01'&&!Object.hasOwn(map,'平台SKU'))return;
  return {plan,errors,temporary,score};
}
export function inspectReport(part,source,scope){
  part=inventoryPart(part);
  const {sheet,data}=part;
  const skip=why=>({view:{sheet,why,count:0}});
  const candidates=[];
  let best;
  for(let h=0;h<Math.min(12,data.length-1);h++){
    const n=part.native;
    if(n&&n.h!==h)continue;
    const labels=st.headersOf(part,h);
    if(labels.filter(Boolean).length<2)continue;
    for(const id of source.tables){
      if(id==='B02'||part.locked&&id!==part.locked)continue;
      if(n&&(n.kind==='transfer'?!['W01','W02'].includes(id):id!==n.kind))continue;
      if(id===erpSales&&n?.kind!==erpSales)continue;
      const p=id===erpSales?salesPlan(part,scope):propose(part,source,h,labels,st.catalog[id],scope);
      if(!p)continue;
      if(!p.errors.length)candidates.push(p);
      else if(!best||best.score<p.score)best=p;
    }
  }
  if(!candidates.length){
    if(best)return skip(reportName(best.plan.table)+' · '+best.errors.slice(0,4).join('，'));
    return part.native?skip('未能核实该报表的必要列，请按本页字段参考检查单品、日期和数量。'):null;
  }
  // 同一商品日报既有访客又有交易时，只在流量表完整覆盖交易列时优先保留更多字段。
  if(candidates.length===2){
    const full=candidates.find(p=>p.plan.table==='E01')?.plan;
    const daily=candidates.find(p=>p.plan.table==='M02')?.plan;
    if(full&&daily?.fixed.统计口径&&full.header===daily.header&&
      Object.values(daily.map).every(i=>Object.values(full.map).includes(i))){
      candidates.splice(candidates.findIndex(p=>p.plan===daily),1);
    }
  }
  const {plan,temporary}=candidates[0],{table,header:h,map,fixed}=plan;
  if(candidates.some(p=>p.plan.header!==h))return skip('多处出现表头，请分开导出每张明细表。');
  if(candidates.length>1)return skip('同时符合多种报表（'+candidates.map(p=>reportName(p.plan.table)).join('、')+'），请分表导出。');
  const count=data.length-h-1,header=data[h].n,labels=st.headersOf(part,h);
  if(sensitiveHeader(data[h].c))return skip('含个人、订单或登录相关列。请在原平台导出汇总表。');
  if(part.lastMergeRow>=header)return skip('明细有合并单元格，请将原表展开再导出。');
  if(count>20000)return skip('超过两万行，请缩小导出范围。');
  const raw=wrap(labels);
  const metric=table==='M02'?metricName(raw[map.件数]).match(/^(支付|成交)件数$/)?.[1]:null;
  if(metric){
    const amounts=raw.map(metricName).filter(k=>/^(支付|成交)?金额(?:\(元\))?$/.test(k));
    if(amounts.some(k=>!k.startsWith(metric)))return skip('金额和'+metric+'件数的口径不一致，请导出同一口径的金额。');
  }
  if(['sycm-M02','compass-M02'].includes(table)&&raw[map.金额]==='金额')
    return skip('金额没有标明支付或成交口径，请导出对应金额列。');
  const platformCols=source.group==='shop'?raw.flatMap((k,i)=>platformHeaders.has(k)?[i]:[]):[];
  if(platformCols.length>1)return skip('平台有多个候选列，请保留唯一的平台列。');
  const mapping=Object.entries(map).flatMap(([field,j])=>{
    const indexes=j===-1?st.reasonPair(labels):[j];
    return indexes.filter(i=>!part.native||i<part.native.titles.length).map(i=>{
      const at=part.layout?.type==='sizes'?part.layout.fixed[i]:i+1+(part.offset||0);
      return {field,col:at?colText(at-1):'各尺码',name:part.native?.titles[i]||labels[i]};
    });
  });
  const n=part.native;
  if(n)mapping.push(...extraMapping(part,plan,colText));
  let brand;
  try{
    brand=brandScope(part,h);
    for(let pos=h+1;pos<data.length;pos++){
      const {c}=data[pos];
      if(metric&&map.统计口径!==undefined&&c[map.统计口径]){
        const stated=metricName(st.fold(c[map.统计口径]));
        check(stated===metric||stated===metric+'件数','统计口径与'+metric+'件数不一致，请回原表核实。');
      }
      if(table==='C01'&&n?.dateBasis&&map.动作!==undefined&&c[map.动作]){
        check(st.fold(c[map.动作])===st.fold(n.dateBasis),'售后动作和件数列的口径不一致，请按动作核实。');
      }
      if(platformCols.length&&c[platformCols[0]]){
        const value=st.fold(c[platformCols[0]]);
        check(source.platformNames.some(k=>st.fold(k)===value),'平台列与所选店铺平台不符，请分平台导入。');
      }
    }
  }catch(e){return skip(e instanceof IntakeError?e.message:'请检查品牌或平台是否一致。')}
  const basis=st.catalog[table]?.basis||fixed.统计口径||fixed.动作||
    (table===erpSales?(n.dateBasis||'业务日')+'，销售、发货、赠品、退款和退货分别保留':null);
  return {part,plan,...brand,removed:n?.removed,view:{sheet,header,count,table,title:reportName(table),mapping,
    ...(n?{nonData:n.removed.length,context:Object.entries(n.ctx).map(([field,x])=>({field,line:x.line})),missing:n.missing||[]}:{}),
    ...(temporary.length?{temporary}:{}),...(fixed.平台?{platform:fixed.平台}:{}),...(basis?{basis}:{}),
    ...(part.layout?.type==='sizes'?{expanded:true}:{})}};
}
export function resolveTimeZone(timeZone=''){
  if(!timeZone){
    const local=Intl.DateTimeFormat().resolvedOptions().timeZone||'local';
    return {timeZone:local,source:'local'};
  }
  check(typeof timeZone==='string'&&timeZone.trim().length>0,'请提供有效的品牌时区。');
  const tz=timeZone.trim();
  try{new Intl.DateTimeFormat('en-CA',{timeZone:tz}).format(0)}
  catch{throw new IntakeError('不支持的品牌时区：'+tz)}
  return {timeZone:tz,source:'provided'};
}
export function dayOf(clock=Date.now,timeZone=''){
  const date=new Date(clock());
  if(timeZone){
    const {timeZone:tz}=resolveTimeZone(timeZone);
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
    const pick=type=>parts.find(p=>p.type===type)?.value;
    return [pick('year'),pick('month'),pick('day')].join('-');
  }
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}
export function cleanReports(selected,file,goodsResult,clock,options={}){
  const standard=selected.filter(c=>c.plan.table!==erpSales);
  const parts=standard.map(c=>c.part),plans=Object.fromEntries(standard.map(c=>[c.part.id,c.plan]));
  for(const field of ['店铺','账号代号']){
    if(selected.some(c=>c.view.temporary?.includes(field))&&selected.some(c=>c.plan.map[field]!==undefined))
      throw new IntakeError('部分子表有'+field+'，部分缺少。请分开勾选，避免用临时代号混合统计。');
  }
  let batch;
  const tzInput=options?.timeZone??file?.timeZone??'';
  const tz=resolveTimeZone(tzInput);
  const day=dayOf(clock,tzInput);
  try{batch=parts.length?st.clean(parts,plans,{scope:file.scope,day}):{rows:[],zones:{}}}
  catch{throw new IntakeError('所选子表未通过部门规则，请核实同一品牌、表头、格式与编号。')}
  const index=new Map(selected.map(c=>[c.part.id,c.view.sheet]));
  const list=batch.rows.map(row=>({
    id:row.id,table:row.table,sheet:index.get(row.part),line:row.line,status:row.status,
    values:row.values,reason:row.errors.join('，'),notes:row.notes,steps:row.steps,
    ...(row.originalResult?{originalResult:row.originalResult}:{}),
    ...(row.duplicateOf?{duplicateOf:row.duplicateOf}:{})
  }));
  list.push(...cleanSales(selected.filter(c=>c.plan.table===erpSales),day));
  if(goodsResult){
    const {rows,origin,held}=goodsResult;
    function add(info,values,reason=''){
      const [,sheet,line]=info.来源位置.match(/^表 (\d+) · 原行 (\d+)$/);
      list.push({id:'B02-'+info.序号,table:'B02',sheet:Number(sheet),line:Number(line),
        status:reason?'hold':'ok',values,reason,notes:[],steps:[],...(info.原规格?{spec:info.原规格}:{})});
    }
    rows.forEach((v,i)=>add(origin[i],v));
    held.forEach(h=>add(h,h.商品,h.原因));
  }
  list.sort((a,b)=>a.sheet-b.sheet||a.line-b.line);
  const skuChecks=reconcileErp(selected,list);
  for(const row of list)if(row.table===erpSales)row.erpSource=file.provider||file.source;
  const counts={ok:0,hold:0,dupe:0,skip:0};
  const reasons=new Map();
  for(const row of list){
    counts[row.status]++;
    if(row.status==='hold'){
      if(!reasons.has(row.reason))reasons.set(row.reason,{reason:row.reason,first:'表 '+row.sheet+' · 原行 '+row.line,count:0});
      reasons.get(row.reason).count++;
    }
  }
  const restricted=!!batch.zones.ads;
  check(!restricted||Object.keys(batch.zones).length===1&&!goodsResult,'投放资料须单独保存。');
  const run={source:file.provider||file.source,mode:'local',scope:file.scope,report:'reports',day,timezone:tz.timeZone,timezoneSource:tz.source,readAt:new Date(clock()).toISOString(),
    ...(skuChecks?{skuChecks}:{}),
    read:list.length,kept:counts.ok,held:counts.hold,folded:counts.dupe,excluded:counts.skip,restricted,
    tables:[...new Set(list.map(r=>r.table))],temporary:[...new Set(selected.flatMap(c=>c.view.temporary||[]))],
    usage:restricted?'投放受限，仅供获授权的负责人复核':'内部复核，不将不同来源、范围和口径的金额或件数相加'};
  return {run,list,reasons:[...reasons.values()].sort((a,b)=>b.count-a.count).slice(0,5)};
}
