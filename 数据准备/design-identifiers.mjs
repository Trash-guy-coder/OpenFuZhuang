// 设计分工的编号证据。只在同一个已选品牌／批次内建立索引，原值和确认依据分开保存。
import {createHash} from 'node:crypto';
import {foldDesign} from './design-fields.mjs';

const patterns={
  sku:/^(?:erpsku|sku|sku编码|sku编号|erpsku编码|erpsku编号|企业sku|skucode)$/,
  size:/^(?:尺码|尺码名称|size)$/,
  transfer:/^(?:转款状态|开发转款状态|转大货状态)$/,
  when:/^(?:转款确认日|转款确认日期)$/,
  source:/^(?:来源|对照来源)$/,sourceKey:/^(?:来源编号)$/,
  from:/^(?:生效日|生效日期|有效起始日)$/,to:/^(?:失效日|失效日期|有效截止日)$/,
  usingDay:/^(?:业务日|业务日期|取数业务日)$/,
  shop:/^(?:店铺|店铺代码|店铺代号|店铺编号)$/,platform:/^(?:平台|销售平台)$/,
  product:/^(?:商品代号|平台商品编号|平台商品id|平台商品代号)$/,
  record:/^(?:记录编号|原记录编号|记录id|原记录id|recordid|平台记录id)$/,
  sha:/^(?:附件sha256|原文件sha256|文件sha256|sha256|附件摘要)$/,
  article:/^(?:货号|商品货号|款号候选|产品货号|样衣编号|样衣号|设计稿编号)$/,
  personEvidence:/^(?:凭证位置|依据位置|确认依据|核对凭证)$/,
  ref:/^(?:核对标识|批次校验)$/,sheet:/^(?:子表|表序号|子表序号|工作表序号)$/,order:/^(?:读取序号)$/,
  originalRow:/^(?:原行|原表行号|原行号)$/,assetLine:/^(?:附件页行号|附件索引行)$/,
  basicLine:/^(?:基础表行号)$/,issueLine:/^(?:待核页行号)$/
};
export const keyNames={sku:'SKU',size:'尺码',record:'记录编号',sha:'附件摘要',product:'平台商品代号',shop:'店铺',platform:'平台',usingDay:'业务日',transfer:'转款状态',article:'待确认编号列'};
export function keyColumns(headers){
  const keys=headers.map(foldDesign);
  return Object.fromEntries(Object.entries(patterns).map(([name,re])=>[name,keys.flatMap((h,i)=>re.test(h)?[i]:[])]));
}
const clean=v=>String(v??'').trim();
const digest=s=>createHash('sha256').update(s).digest('hex');
export const feishuScope=t=>t?.source==='feishu'&&t.where?.app&&t.where.table?
  digest(JSON.stringify(['feishu',t.where.app,t.where.table])):'';
export const keyHash=v=>typeof v==='string'&&v.trim().length<=256&&/^[a-z0-9._~+=/$:-]+$/i.test(v.trim())?digest(v.trim()):'';
const iso=v=>{
  if(v&&typeof v==='object')v=v.date;
  const m=/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T]\d\d:\d\d(?::\d\d)?)?$/.exec(clean(v));
  if(!m)return '';
  const s=m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');
  return Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s?s:'';
};
const converted=new Set(['已转款','转款已确认','已确认转款','已转大货','已确认']);
const revoked=new Set(['转款撤销','已撤销','撤销转款','已取消','作废','已作废','已撤回','已失效']);
export function rowKeys(cols,cells,{code,safe},day){
  const raw=k=>cols[k].length===1?cells[cols[k][0]]:undefined;
  const out={};
  for(const k of ['sku','size','shop','platform','product','article']){
    const value=code(raw(k));
    if(value)out[k]=value;
  }
  if(cols.sku.length>1&&cols.sku.some(i=>clean(cells[i])))out.duplicateSku=true;
  const rec=keyHash(raw('record'));if(rec)out.record=rec;
  const sha=clean(raw('sha')).toLowerCase();if(/^[a-f0-9]{64}$/.test(sha))out.hashes=[sha];
  const usingDay=iso(raw('usingDay'));if(usingDay)out.day=usingDay;
  const from=iso(raw('from')),to=iso(raw('to')),at=iso(raw('when'));
  const transfer=clean(raw('transfer')),source=clean(raw('source'));
  const inactive=revoked.has(transfer)||cols.transfer.length>1||['from','to','when'].some(k=>cols[k].length>1||clean(raw(k))&&!iso(raw(k)))||
    !!(from&&to&&from>=to)||!!(at&&at>day);
  if(from)out.from=from;
  if(to)out.to=to;
  if(inactive)out.invalid=true;
  if(inactive||from&&day<from||to&&day>=to)out.inactive=true;
  const b01=source==='开发转款'||source==='已确认开发号';
  const sourceKey=code(raw('sourceKey'));
  if(b01&&sourceKey)out.transferDev=sourceKey;
  // B01 商品对照也可直接使用，店铺和生效日必须在表里。
  if(!b01&&sourceKey&&from&&out.shop&&code(source)){
    if(out.product&&out.product!==sourceKey||out.platform&&out.platform!==source)out.invalid=out.inactive=true;
    else{out.product=sourceKey;out.platform=source}
  }
  if(converted.has(transfer)||b01&&!transfer&&from&&out.transferDev&&!clean(raw('shop')))out.confirmed=true;
  if(b01&&(!from||!out.transferDev||clean(raw('shop'))))out.invalid=out.inactive=true;
  if(transfer&&!out.confirmed)out.unconfirmed=true;
  if(cols.personEvidence.length)out.evidence=safe(raw('personEvidence'),100);
  return out;
}
export const dayOf=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
export const conflict='编号依据冲突，请设计经理核对';
export const rawProblem='原表编号不明确，请核对原列';
export const platformKey=k=>k.platform&&k.shop&&k.product?JSON.stringify([k.platform,k.shop,k.product]):'';
export function skuConflict(a,b){
  return ['color','size'].some(k=>a[k]&&b[k]&&a[k]!==b[k]);
}
export function makeIndex(){
  const entries=new Map();
  function add(key,entry){
    if(!key)return;
    let group=entries.get(key);
    if(!group)entries.set(key,group={...entry});
    else{
      if(group.style!==entry.style||skuConflict(group,entry)||entry.blocked)group.blocked=true;
      if(!group.color)group.color=entry.color;
      if(!group.size)group.size=entry.size;
      if(entry.confirmed)group.confirmed=true;
    }
  }
  return {add,get:key=>key?entries.get(key):undefined};
}
// 直接款号与开发号各自保留。二者同列只作线索，明确转款状态才可推到其他行。
export function resolveInitial(rows){
  const bySku=makeIndex(),byDev=makeIndex(),dimensions=makeIndex();
  for(const r of rows){
    const k=r.keys,style=r.style,dev=k.transferDev||r.dev;
    if(dev&&(style||k.inactive||k.confirmed||r.invalid)){
      byDev.add(dev,{style,ref:r.ref,confirmed:!!k.confirmed,blocked:!style||r.invalid||k.inactive||!!(k.transferDev&&r.dev&&k.transferDev!==r.dev)});
    }
    if(k.sku)dimensions.add(k.sku,{color:r.meta.color,size:k.size});
    if(k.sku&&(style||r.invalid||k.inactive))bySku.add(k.sku,{style,ref:r.ref,color:r.meta.color,size:k.size,blocked:r.invalid||k.inactive});
  }
  for(const r of rows){
    const k=r.keys,s=bySku.get(k.sku),d=byDev.get(k.transferDev||r.dev);
    const badSku=dimensions.get(k.sku)?.blocked||s&&(s.blocked||skuConflict(s,{color:r.meta.color,size:k.size}));
    const badDev=d?.blocked&&(!r.style||k.confirmed||d.confirmed);
    if(r.style&&(badSku||k.duplicateSku))r.warning='SKU 对应冲突，保留原款号，交经理核对';
    const hasConflict=!r.style&&badSku||badDev||k.inactive||k.duplicateSku&&!r.style||d?.confirmed&&s?.style&&d.style!==s.style&& !r.style||
      d?.confirmed&&r.style&&d.style!==r.style||!r.style&&r.dev&&s?.style&&d?.style&&d.style!==s.style;
    r.originalStyle=r.style;r.originalDev=r.dev;
    if(r.invalid||hasConflict){
      r.reason=r.invalid?rawProblem:conflict;r.blocked=true;r.basis='待核';continue;
    }
    if(r.style)r.basis='原表款号';
    else if(d?.confirmed&&d.style){
      r.style=d.style;r.basis='已确认转款';r.via=d.ref;
    }else if(s?.style&&!r.dev){
      r.style=s.style;r.basis='同品牌唯一 SKU';r.via=s.ref;
    }else if(r.dev)r.basis='原表开发号';
    else r.basis='待核';
    if(r.style||r.dev)r.reason='';
  }
}
export function matchStats(d){
  let direct=0,auto=0,manual=0,development=0,conflicts=0;
  for(const r of d.rows){
    if(r.reason){if(r.blocked)conflicts++;continue}
    if(!r.style)development++;
    if(r.manual)manual++;
    else if(r.via||r.mapped)auto++;
    else direct++;
  }
  return {direct,auto,manual,development,conflicts,missing:d.noCode-conflicts};
}
