// 在本机按款号汇总设计任务。开发号独立成组，不用 SKU、图片或标题猜款号。
import {studio as st,db} from '../工作台/node.mjs';
import {check} from './transport.mjs';
import {randomBytes} from 'node:crypto';
import {savedPictures} from './office-view.mjs';
import {keyColumns,rowKeys,dayOf,keyHash,keyNames,resolveInitial} from './design-identifiers.mjs';
import {foldDesign,designerField,styleField,devField,tagField,designerValues} from './design-fields.mjs';

const key=()=>randomBytes(12).toString('hex');
export const features=st.tags.features;
export const manager='manager';
export const identity=(s)=>s.style?'style:'+s.style:'dev:'+s.dev;
const distinct=a=>[...new Set(a)];
const empty=/^(?:-+|—|无|空|未填|不详|未知|未分配|待分配|待定|暂无|未定|待补|待标|未标注|未打标|待打标|未标|空白|null|none|n\/a)$/i;
const fmt=v=>String(v??'').trim();
const normalize=v=>fmt(v).normalize('NFKC').replace(/\s+/g,' ');
const reserved=/(?:^|\b)(?:ghp_|sk-|cli_|ou_|on_|ou-|wxid_|wm[0-9a-z_-]{12}|ding[0-9a-z_-]{9}|bearer |token|secret|cookie|password|openid|userid)|^[a-z0-9_-]{19,}$/i;
function safe(v,max=60){
  if(v==null||typeof v==='object'||typeof v==='boolean')return '';
  const value=fmt(v);
  return !value||value.length>max||st.unsafeValue(value)||/[〔〕\x00-\x1f]/.test(value)||reserved.test(value)?'':value;
}
export function code(v){
  if(typeof v==='number'&&(!Number.isSafeInteger(v)||v<0))return '';
  // 服装款号里常见 SK-05、SK-2026-012。只放行短的纯数字分段，其他凭据样式仍然拦截。
  if(typeof v==='string'&&/^SK-\d{1,6}(?:-\d{1,6})?$/.test(v.trim()))return v.trim();
  const value=safe(v,100);
  return !value||empty.test(value)||/[、，,;；|]/u.test(value)||/^(?:款号|款式编号|合计|总计|小计|开发号|汇总)$/.test(value)?'':value;
}
export function designerName(raw){
  if(typeof raw!=='string'||/[\r\n\t]/.test(raw))return '';
  const v=normalize(raw);
  return v&&!empty.test(v)&&safe(v,32)&&!/(?:离职|(?:^|[（(])停用|待确认|已停用|未指定|设计经理$)/.test(v)&&
    /^(?=.*\p{L})[\p{L}\p{N} .·_()\-]{1,32}$/u.test(v)&&!/\d{6,}/.test(v)?v:'';
}
export function parseLabels(input){
  const parts=(Array.isArray(input)?input:[input]).flatMap(x=>{
    const v=normalize(x);
    return !v||empty.test(v)?[]:v.split(/[,、;|/\s]+/u).filter(Boolean);
  });
  const labels=features.filter(k=>parts.some(v=>v===k||v===k.slice(0,-1)));
  const invalid=parts.some(v=>!features.some(k=>v===k||v===k.slice(0,-1)));
  return {labels,invalid};
}
export function confirmedLabels(input){
  check(Array.isArray(input)&&input.length>0&&input.length<=features.length&&new Set(input).size===input.length&&input.every(v=>features.includes(v)),
    '请从基础款、图案款、质感款、结构款中至少选择一项。');
  return features.filter(k=>input.includes(k));
}
const metaFields={
  labelMode:/^特征填写方式$/,
  size:/^(?:尺码|尺码名称|size)$/,
  name:/^(?:款名|品名|商品名称|款式名称|款式名|产品名称|设计款名|stylename)$/,
  category:/^(?:品类|分类|类目|款式品类|品类名称|category)$/,
  series:/^(?:系列|系列名称|款式系列|series)$/,
  season:/^(?:季节|季度|季节波段|波段|上新波段|season)$/,
  color:/^(?:颜色|色名|颜色名称|color)$/,
  version:/^(?:版次|稿版|版本号|稿件版本|版本|version)$/,
  role:/^(?:款式角色|商品角色|产品角色|货品角色|stylerole)$/
};
const brandField=h=>/^(?:品牌|品牌名|品牌名称|brand|brandname)$/.test(foldDesign(h))?'brand':
 /^(?:品牌代号|品牌编码|品牌编号|品牌代码|brandcode|brandid)$/.test(foldDesign(h))?'brandCode':'';
export function designColumns(headers){
  const find=fn=>headers.flatMap((h,i)=>fn(h)?[i]:[]);
  return {keys:keyColumns(headers),styles:find(styleField),devs:find(devField),owners:find(designerField),tags:find(tagField),
    metadata:Object.fromEntries(Object.entries(metaFields).map(([k,re])=>[k,find(h=>re.test(foldDesign(h)))])),
    brands:find(brandField).map(i=>[i,brandField(headers[i])])};
}
export const hasCodes=cols=>!!(cols.styles.length||cols.devs.length);
export function designEvidence(cols,online=false){
  const m=cols.metadata,k=cols.keys;
  return hasCodes(cols)||!!(m.name.length&&(m.category.length||cols.owners.length||cols.brands.length||k.sku.length||k.article.length||online)||
    k.sku.length&&(cols.owners.length||cols.tags.length||m.category.length||online)||k.record.length&&(cols.owners.length||m.name.length)||
    k.article.length&&(cols.owners.length||m.category.length)||k.product.length&&k.platform.length&&k.shop.length||online&&cols.owners.length);
}
export function columnNames(cols){
  const groups=[['款号',cols.styles],['开发号',cols.devs],['设计人',cols.owners],['款式标签',cols.tags],
    ['款名',cols.metadata.name],['品类',cols.metadata.category],['颜色',cols.metadata.color],
    ...Object.entries(keyNames).map(([k,name])=>[name,cols.keys[k]])];
  return groups.filter(([,v])=>v.length).map(([field,indices])=>({field,cols:indices.map(i=>i+1)}));
}
export function findDesignHeader(part,allowKeys=false){
  const plans=[],keys=[];
  for(let h=0;h<Math.min(12,part.data.length-1);h++){
    const cols=designColumns(part.data[h].c);
    if(designEvidence(cols))plans.push({cols,header:h});
    else if(allowKeys&&(cols.keys.sku.length||cols.keys.record.length||cols.keys.sha.length))keys.push({cols,header:h,keysOnly:true});
  }
  if(!plans.length&&keys.length===1)return keys[0];
  if(plans.length!==1)return {why:plans.length?'有多行款号表头，请只保留一行。':'请保留款号或开发号列。不能用 SKU 代替款号。'};
  return plans[0];
}
function uniqueCode(indices,cells){
  const values=indices.map(i=>cells[i]).filter(v=>v!=null&&fmt(v)&&!empty.test(fmt(v)));
  const codes=distinct(values.map(code));
  return {value:codes.length===1?codes[0]:'',invalid:!!values.length&&(codes.length!==1||!codes[0])};
}
function pickOwner(values){
  const names=new Set();
  let invalid=false;
  for(const x of values){
    if(x!==null&&(!normalize(x)||empty.test(normalize(x))))continue;
    const value=designerName(x);
    if(value)names.add(value);else invalid=true;
  }
  return {names:[...names],invalid};
}
// 仅将原资料中必要的款式信息带入局部任务。设计人单独保存在本机分工文件内。
const reports=db.departments.find(d=>d.ids.includes('D01'))?.ids||['D01','D03'];
const reportNames=new Map(db.sources.map(d=>[d.id,d.name]));
function templatePreview(part,header){
  return reports.map(id=>{
    const spec=st.catalog[id],plan=st.auto(part,header,id);
    plan.photos={};
    const has=name=>plan.map[name]>=0;
    const missing=spec.req.filter(k=>!has(k));
    if(spec.either.length&&!spec.either.some(has))missing.push(spec.either.join('或'));
    const fields=Object.entries(plan.map).filter(([,n])=>n>=0).map(([field,n])=>({field,cols:[n+1]}));
    const notes=missing.length?'缺少'+missing.join('、'):plan.amb.length?'同类列不唯一':
      st.verify(part,plan).length||fields.some(f=>st.conflict(f.field,part.data[header].c[f.cols[0]-1],spec))?
      '表头、单位或列对应待核':'表头符合，须另核对内容';
    return {id,name:reportNames.get(id),fields,notes};
  });
}
export function designRows(part,header=0,options={}){
  const cols=designColumns(part.data[header].c);
  if(!designEvidence(cols,!!options.online)&&!options.force)return null;
  const day=options.day||dayOf();
  const rows=[],brands={brand:new Set(),brandCode:new Set()};
  for(let j=header+1;j<part.data.length;j++){
    const {c,n}=part.data[j];
    const style=uniqueCode(cols.styles,c),dev=uniqueCode(cols.devs,c);
    const reason=style.invalid||dev.invalid?'编号列存在歧义':!style.value&&!dev.value?'缺少有效款号或开发号':'';
    const keys=rowKeys(cols.keys,c,{code,safe},day),online=options.online?.[j-header-1];
    if(online){
      const rec=keyHash(online.id);if(rec)keys.record=rec;
      keys.order=online.order;
      if(online.tableScope)keys.tableScope=online.tableScope;
      const pictures=savedPictures(online.assets);
      if(pictures.length)keys.pictures=pictures;
      keys.assetLines=online.assetLines||[];keys.issueLines=online.issueLines||[];
      keys.tagLines=online.tagLines||[];keys.linkLines=online.linkLines||[];
      keys.hashes=(online.assets||[]).map(a=>a.sha).filter(s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s));
      keys.held=(online.issues||[]).filter(a=>a.reason==='附件缺少可核对的款号，保留原行关联').length;
    }
    for(const [i,k] of cols.brands){
      const v=fmt(c[i]);if(v)brands[k].add(v);
      check(brands[k].size<=1,'发现多个品牌，请按品牌分别导出。');
    }
    const meta={};
    for(const [k,indices] of Object.entries(cols.metadata)){
      const values=distinct(indices.map(i=>safe(c[i])).filter(Boolean));
      if(values.length===1)meta[k]=values[0];
    }
    if(meta.role&&!st.tags.roles.includes(meta.role))delete meta.role;
    const values=options.owners?.[j-header-1]??cols.owners.flatMap(i=>designerValues(c[i]));
    const owner=pickOwner(values);
    const tagInputs=cols.tags.map(i=>parseLabels(c[i]));
    const accepted=distinct(tagInputs.filter(v=>v.labels.length).map(v=>v.labels.join('、')));
    const invalidTag=tagInputs.some(v=>v.invalid)||accepted.length>1;
    rows.push({part:part.id,sheet:part.sheet,row:n,ref:part.id+'-'+n,style:style.value,dev:dev.value,reason,meta,
      tag:accepted.join(' / '),invalidTag,owner,keys,invalid:style.invalid||dev.invalid});
  }
  const mapping=columnNames(cols);
  if(options.owners&&!cols.owners.length)mapping.push({field:'设计人',cols:[]});
  const templates=options.ledger?[]:templatePreview(part,header);
  return {rows,brands,mapping:{sheet:part.sheet,header:part.data[header].n,fields:mapping,templates},hasOwner:!!cols.owners.length||!!options.owners,hasTags:!!cols.tags.length};
}
export function makeDesignData(parts,{resolved=false}={}){
  const usable=parts.filter(Boolean);
  if(!usable.length)return null;
  for(const k of ['brand','brandCode'])check(new Set(usable.flatMap(v=>[...v.brands[k]])).size<=1,'发现多个品牌，请按品牌分别导出。');
  const scope=Object.fromEntries(['brand','brandCode'].map(k=>[k,[...new Set(usable.flatMap(t=>[...t.brands[k]]))][0]||'']));
  const mapping=usable.map(p=>p.mapping).filter(Boolean);
  const rows=[],items=new Map(),people=new Map();
  const refs=new Set();
  const inputs=usable.flatMap(p=>p.rows.map(row=>({...row})));
  if(!resolved)resolveInitial(inputs);
  for(const raw of inputs){
    const {owner,...row}=raw;
    row.eligible=owner.invalid?null:owner.names.length===1?owner.names[0]:owner.names.length?null:'';
    check(!refs.has(row.ref),'原表行号重复，请核对表格。');refs.add(row.ref);
    rows.push(row);
    if(row.reason)continue;
    const code=identity(row);
    if(!items.has(code))items.set(code,{id:key(),style:row.style,dev:row.style?'':row.dev,name:'',category:'',
      names:new Set(),ambiguous:false,existing:new Set(),conflict:false,lines:0,
      byColor:new Map(),blankColors:new Set(),byVersion:new Map(),additive:true});
    const s=items.get(code);
    s.lines++;
    s.name||=row.meta.name||'';s.category||=row.meta.category||'';
    for(const name of owner.names)s.names.add(name);
    s.ambiguous||=owner.invalid||!!row.warning;
    if(row.tag){
      s.existing.add(row.tag);
      s.additive&&=!!row.meta.size&&!!row.meta.color&&row.meta.labelMode==='逐行补充且各尺码设计相同';
    }
    s.conflict||=row.invalidTag;
    const color=row.meta.color||'',ver=row.meta.version||'';
    if(color){
      if(row.tag){
        if(!s.byColor.has(color))s.byColor.set(color,{tags:new Set(),refs:[]});
        s.byColor.get(color).tags.add(row.tag);
        if(!s.byColor.get(color).refs.includes(row.ref))s.byColor.get(color).refs.push(row.ref);
      }else if(!row.invalidTag)s.blankColors.add(color);
    }
    if(ver&&row.tag){
      if(!s.byVersion.has(ver))s.byVersion.set(ver,new Set());
      s.byVersion.get(ver).add(row.tag);
    }
    row.item=s.id;
  }
  const styles=[];
  for(const {names,ambiguous,existing,conflict,byColor,blankColors,byVersion,...s} of items.values()){
    const colorEntries=[...byColor.entries()].map(([color,v])=>({color,tags:[...v.tags],refs:v.refs}));
    const colorSigs=new Set(colorEntries.map(x=>x.tags.join(' / ')));
    const colorConflict=colorEntries.length>1&&colorSigs.size>1;
    const versionSigs=new Set([...byVersion.values()].map(v=>[...v].join(' / ')));
    const versionConflict=byVersion.size>1&&versionSigs.size>1;
    const blankOnlyColors=[...blankColors].filter(c=>!byColor.has(c));
    const sizeConflict=!versionConflict&&colorEntries.some(c=>c.tags.length>1);
    if(s.additive&&!colorConflict&&!versionConflict&&!conflict&&existing.size>1){
      const union=new Set([...existing].flatMap(v=>v.split('、')));
      existing.clear();existing.add(features.filter(v=>union.has(v)).join('、'));
    }
    delete s.additive;
    const disagree=conflict||existing.size>1;
    const locked=!disagree&&existing.size===1;
    const tagReason=conflict&&existing.size>1?'原表标签不一致且含未映射词':
      conflict?'原表含未映射特征词，需核对':
      sizeConflict?'同款同色尺码特征不一致，请经理确认整款标签':
      colorConflict?'同款异色标签不一致，请经理确认整款标签':
      versionConflict?'同款改稿前后标签不一致，请核对最新版本':
      '原表标签不一致或待核';
    const reason=disagree?tagReason:names.size>1?'同款有多位设计人':ambiguous?'设计人需核对':names.size===0?'未填写设计人':'';
    let owner='';
    if(!locked&&!reason){
      const [name]=names;
      if(!people.has(name))people.set(name,{id:key(),name,count:0});
      const p=people.get(name);p.count++;owner=p.id;
    }
    styles.push({...s,owner,reason:locked?'':reason,labels:locked?[...existing][0].split('、'):[],source:locked?'原表':'',task:'',
      ...(colorConflict?{colorDiffs:colorEntries}:{}),
      ...(locked&&blankOnlyColors.length?{untaggedColors:blankOnlyColors}:{})});
  }
  return {rows,styles,scope,mapping,people:[...people.values()],hasOwner:usable.some(t=>t.hasOwner),hasTags:usable.some(t=>t.hasTags),
    noCode:rows.filter(r=>r.reason).length};
}
export function designCounts(d){
  const total=d.styles.length,existing=d.styles.filter(v=>v.source==='原表'||v.importedLabels?.length).length;
  const done=d.styles.filter(v=>v.labels.length).length;
  const conflicts=d.rows.filter(r=>r.warning).length;
  return {total,existing,done,pending:total-done,noCode:d.noCode,...(conflicts?{conflicts}:{})};
}
// 只将冲突行数带入回执。证据、SKU 和原行号留在本机结果表。
export function syncDesignCounts(receipt,data){
  const next=designCounts(data);
  receipt.issues+=(next.conflicts||0)-(receipt.design?.conflicts||0);
  receipt.design=next;
}
export function designStats(d){
  const read=d.rows.length,ok=d.styles.length,hold=d.noCode,dupe=read-ok-hold;
  return {read,ok,hold,dupe,skip:0,standardRows:read,basicRows:0};
}
export function groupWork(d,selected){
  const available=new Set(d.people.map(p=>p.id));
  check(Array.isArray(selected)&&selected.length===new Set(selected).size&&selected.every(x=>available.has(x)),'设计人选项已变更，请刷新重试。');
  const included=new Set(selected),groups=new Map();
  for(const s of d.styles){
    if(s.labels.length)continue;
    const owner=!s.handoff&&s.owner&&included.has(s.owner)?s.owner:manager;
    if(!groups.has(owner))groups.set(owner,[]);
    groups.get(owner).push(s);
  }
  if(groups.has(manager)){
    const list=groups.get(manager);groups.delete(manager);groups.set(manager,list);
  }
  return groups;
}
