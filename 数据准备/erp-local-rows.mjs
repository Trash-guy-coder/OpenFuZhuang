// 仅用于本机 ERP 导表。保留每行的原始粒度，不把发货、赠品、支付和退货相加或相减。
import {studio as st,db} from '../工作台/node.mjs';
import {createKit} from './core.js';
import {erpSales,goodsReasons,salesFields,qtyFields as quantity,checkIdentifier,needsItemReview,decodeSpec} from './erp-profiles.mjs';
const {stamp}=createKit(db);
const plain=x=>x==null||typeof x==='string'||typeof x==='number';
const val=x=>String(x??'').trim();
const numberText=/^-?\d+(?:\.\d+)?$/;
function issue(r,text){
  if(!r.errors.includes(text))r.errors.push(text);
}
function hold(r,text){
  r.status='hold';
  delete r.duplicateOf;
  if(!r.reason)r.reason=text;
  else if(!r.reason.includes(text))r.reason+='，'+text;
}
function cell(value,field,row,kind='text'){
  if(value==null||value==='')return null;
  if(!plain(value)){
    if(kind==='day'&&typeof value.date==='string')value=value.date;
    else {issue(row,field+'含公式、链接或异常格式，请回源检查');return null}
  }
  if(typeof value==='number'&&(!Number.isFinite(value)||Math.abs(value)>=1e15||kind==='id')){
    issue(row,field+'须用原始文本，不能恢复丢失的编号或精度');return null;
  }
  const text=val(value);
  if(!text)return null;
  if(text.length>800||st.unsafeValue(text,kind==='id')){issue(row,field+'含可疑值，已隔离');return null}
  if(kind==='id'&&(checkIdentifier(text)||/[\r\n\t]|^[+-]?(?:\d+(?:\.\d+)?e[+-]?\d+|\d+\.0+)$/i.test(text))){
    issue(row,field+'疑似变形或不完整，请核实原始编号');return null;
  }
  if(kind==='day'){
    const date=stamp(text.normalize('NFKC').replace(/^(\d{4})年(\d{1,2})月(\d{1,2})日/,'$1-$2-$3')
      .replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3'));
    if(!date||date.length>10&&!date.endsWith(' 00:00:00')){
      issue(row,'单品销售汇总需要明确的业务日期，不能截断明细时间');return text;
    }
    return date.slice(0,10);
  }
  if(kind==='qty'||kind==='money'){
    let n=text.normalize('NFKC');
    if(kind==='money')n=n.replace(/^¥\s*/,'');
    if(/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(n))n=n.replaceAll(',','');
    if(!numberText.test(n)||n.replace(/\D/g,'').length>28){
      issue(row,field+'请核实数值与单位');return text;
    }
    if(kind==='qty')n=n.replace(/\.0+$/,'');
    if(n.startsWith('-')&&!['净销售件数','净销售数量','净销售金额','虚拟库存'].includes(field))issue(row,field+'为负数，请核实统计口径');
    return n;
  }
  return text;
}

export function cleanSales(selected,day){
  const rows=[],groups=new Map();
  for(const {part,plan} of selected){
    const {native:n}=part;
    const used=new Set(Object.values(plan.map));
    for(const {n:line,c} of part.data.slice(plan.header+1)){
      const r={id:part.id+'-'+line,table:erpSales,sheet:part.sheet,line,errors:[],status:'ok',
        values:{},reason:'',notes:[],steps:[],basis:n.dateBasis||'业务日'};
      rows.push(r);
      if(c.length!==n.t.length){hold(r,'明细列数与表头不符，请检查原表');delete r.errors;continue}
      const v=r.values;
      for(const k of salesFields){
        const src=Object.hasOwn(plan.map,k)?c[plan.map[k]]:plan.fixed[k];
        const kind=['业务日','销售日期','支付日期','退款日期','退货日期','观察日'].includes(k)?'day':['单位','币种','渠道','销售口径确认'].includes(k)?'text':k.endsWith('金额')?'money':quantity.includes(k)||k==='统计时库存量'?'qty':'id';
        v[k]=cell(src,k,r,kind);
      }
      if(!v.SKU编码||!v.业务日||!v.店铺)issue(r,'缺少业务日、店铺或 SKU 编码');
      if(v.业务日&&v.业务日>day)issue(r,'业务日晚于截止日');
      for(const k of ['销售日期','支付日期','退款日期','退货日期','观察日'])if(v[k]&&v[k]>day)issue(r,k+'晚于截止日');
      if(!quantity.some(k=>v[k]!=null))issue(r,'没有可核实的数量，留空不能当作零');
      if(quantity.some(k=>v[k]?.includes('.')&&(k.endsWith('件数')||['件','双','套','个','条','箱'].includes(v.单位))))
        issue(r,'计件单位出现小数，请核实');
      if(v.单位&&!['件','pcs','pc'].includes(st.fold(v.单位))&&quantity.some(k=>k.endsWith('件数')&&v[k]!=null))
        issue(r,'件数列与原表单位不符，请核实');
      if(v.币种&&!/^(?:CNY|RMB|人民币|元|人民币元|￥|¥)$/i.test(v.币种)&&Object.entries(v).some(([k,x])=>k.endsWith('金额')&&x!=null))
        issue(r,'金额列带有其他币种，请核实币种与单位，不自动换算');
      if(n.id==='wdt'&&v.发货总量!=null)r.notes.push('发货总量可包含赠品和退款商品，不能作为净售件数');
      if(r.errors.length)hold(r,r.errors.join('，'));
      delete r.errors;
      if(!v.SKU编码||!v.业务日||!v.店铺)continue;
      const key=JSON.stringify([r.basis,v.店铺,v.业务日,v.仓代号,v.SKU编码,v.渠道,v.观察日]);
      if(!groups.has(key))groups.set(key,[]);
      // 额外列的差异也阻止折叠。仅用于这次判重，不写出额外列。
      const extra=c.flatMap((x,i)=>used.has(i)||!val(x)?[]:[[n.t[i],x]]);
      groups.get(key).push({r,compare:JSON.stringify([v,extra])});
    }
  }
  for(const group of groups.values()){
    if(group.length<2)continue;
    if(group.some(x=>x.r.status!=='ok'||x.compare!==group[0].compare)){
      for(const {r} of group)hold(r,'同店同日同仓的 SKU 记录存在冲突，不能累加');
    }else for(const {r} of group.slice(1)){r.status='dupe';r.duplicateOf=group[0].r.id}
  }
  return rows;
}
function equalSum(total,values){
  if(![total,...values].every(n=>typeof n==='string'&&n.length<42&&numberText.test(n)))return null;
  const scale=Math.max(...[total,...values].map(n=>n.split('.')[1]?.length||0));
  const units=n=>{const [i,d='']=n.split('.');return BigInt(i+d.padEnd(scale,'0'))};
  return units(total)===values.reduce((sum,v)=>sum+units(v),0n);
}
function evidence(n,c,r){
  const sample={errors:[]},v=r.values;
  const get=(k,kind)=>n.map[k]===undefined?null:cell(c[n.map[k]],k,sample,kind);
  const fields={款号:v.款号||get('款号','id'),颜色:get('颜色'),尺码:get('尺码')};
  const spec=get('原规格');
  if(spec){
    const parsed=decodeSpec({values:fields,spec});
    if(parsed.specConflict)issue(sample,'单列色码与原规格不符');
    for(const text of parsed.review||[])issue(sample,text);
  }
  if(needsItemReview(n.t,c))issue(sample,goodsReasons.policyReason);
  const detail={...fields,原规格:spec};
  if(r.table==='M01'){
    if(['jst','guanyi'].includes(n.id))detail.订单占有数=get('订单占有数','qty');
    if(n.id==='jst')detail.虚拟库存=get('虚拟库存','qty');
    if(n.id==='km'&&['实际总库存','totalavailablestocksum'].includes(n.t[n.map.库存量])&&
      equalSum(v.库存量,[v.已锁量,v.账面可用量,v.次品库存量])===false)
      issue(sample,'实际总库存与锁定、实际可用、次品之和不符');
    if(n.id==='jst'&&n.t[n.map.仓代号]==='wms_co_id'&&v.仓代号==='0')
      issue(sample,'分仓编号 0 可能是全仓合计，请核实分仓范围');
  }
  for(const msg of sample.errors)hold(r,msg);
  return detail;
}
// 通用导表也要读取可核实的原表色码列。未映射的列仅作比对证据，不替换业务字段。
function genericEvidence(source,c,r){
  const detail={},issues={errors:[]};
  for(const k of keys){
    const columns=source.columns[k];
    if(columns.length>1&&!r.values[k])hold(r,k+'存在多个候选列，无法核实 SKU 归属');
    detail[k]=r.values[k]|| (columns.length===1?cell(c[columns[0]],k,issues,k==='款号'?'id':'text'):null);
  }
  for(const message of issues.errors)hold(r,message);
  return detail;
}
const keys=['款号','颜色','尺码'];
// 只用当前勾选的、已通过检查且 SKU 唯一的商品表。按行留证，不回写原表。
export function reconcileErp(selected,list){
  const bySheet=new Map();
  for(const {part,plan} of selected){
    if(plan.table!==erpSales&&st.catalog[plan.table]?.zone!=='common')continue;
    const headers=st.headersOf(part,plan.header).map(st.fold);
    const columns=Object.fromEntries(keys.map(k=>[k,headers.flatMap((h,i)=>st.catalog.B02.aliases[k].includes(h)?[i]:[])]));
    bySheet.set(part.sheet,{n:part.native,columns,byLine:new Map(part.data.map(r=>[r.n,r.c]))});
  }
  const dictionary=new Map(),blocked=new Set();
  for(const r of list){
    if(r.table!=='B02'||!r.values?.SKU编码)continue;
    const sku=r.values.SKU编码;
    if(r.status!=='ok'||dictionary.has(sku))blocked.add(sku);
    else dictionary.set(sku,r);
  }
  const hasCatalog=dictionary.size+blocked.size>0;
  const stats={catalog:hasCatalog,matched:0,conflict:0,unmatched:0,unverified:0,source:0};
  const linked=[];
  for(const r of list){
    const source=bySheet.get(r.sheet);
    if(!source||r.table==='B02'||r.status==='skip')continue;
    const c=source.byLine.get(r.line);
    const sku=r.table==='P01'?r.values.商家编码:r.values.SKU编码;
    const native=source.n;
    if(!c||native&&c.length!==native.t.length+(native.missing?.length||0))continue;
    if(!sku&&(!native||r.table==='M02'&&native.map.SKU编码===undefined))continue;
    const detail=native?evidence(native,c,r):genericEvidence(source,c,r);
    if(!sku)continue;
    const item=dictionary.get(sku);
    const data={sku,...detail};
    r.erp=data;
    linked.push(r);
    if(blocked.has(sku)){
      data.state='商品表的 SKU 待核';
      hold(r,'对应商品的 SKU 待核，未自动配款');
      stats.unverified++;continue;
    }
    if(!item){
      if(detail.款号){
        data.state='原表自带款号';
        if(r.status!=='dupe')stats.source++;
      }else{
        data.state=hasCatalog?'本批无对应 SKU':'未选择商品档案';
        if(r.status!=='dupe')stats.unmatched++;
      }
      continue;
    }
    data.match={sheet:item.sheet,line:item.line,id:item.id};
    const differences=keys.filter(k=>detail[k]&&item.values[k]&&detail[k]!==item.values[k]);
    if(differences.length){
      data.state='与商品表不符';stats.conflict++;
      data.conflict=Object.fromEntries(differences.map(k=>[k,[detail[k],item.values[k]]]));
      hold(r,'与商品色码表的'+differences.join('、')+'不一致，未自动配款');
      continue;
    }
    const hasColor=!!(detail.颜色&&item.values.颜色),hasSize=!!(detail.尺码&&item.values.尺码);
    data.state='SKU 一致';
    data.colorSizeVerified=hasColor&&hasSize;
    data.resolved=Object.fromEntries(keys.map(k=>[k,item.values[k]]));
    if(r.status!=='dupe')stats.matched++;
  }
  if(!linked.length)return null;
  // 如原行经二次校验转入待核，不能留下指向它的“有效重复”。
  const held=new Set(list.filter(r=>r.status==='hold').map(r=>r.id));
  for(const r of linked)if(held.has(r.duplicateOf))hold(r,'本组原始记录待核，不能折叠');
  return stats;
}
