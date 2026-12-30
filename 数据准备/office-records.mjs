// 读取已授权的指定子表。数据来源不提供 URL、shell 或可调用方法名。
import {readFileSync} from 'node:fs';
import {designerField,designPersonType,styleField,devField} from './design-fields.mjs';
import {cell} from './office.mjs';
import {createKit} from './core.js';
import {makeCatalog} from '../工作台/catalog.js';
import {officeReports} from '../工作台/batch-tools.js';
import {target as baseTarget} from './feishu.mjs';
import {validate,reviewRows} from './collect.mjs';
import {check,IntakeError,officeReadReply} from './transport.mjs';
import {platforms} from './office-cli.mjs';

const db=JSON.parse(readFileSync(new URL('./标准.json',import.meta.url),'utf8'));
const {catalog,fold,safeLabel,unsafeValue,conflict,tags,reasonLabel}=makeCatalog(db,createKit(db));
const allowedIds=new Set(officeReports);
export const reports=db.sources.filter(t=>allowedIds.has(t.id)).map(({id,name,group,required,optional,oneOf=[]})=>({id,name,group,required,optional,oneOf}));
const plain=o=>o&&typeof o==='object'&&!Array.isArray(o);
export const only=(o,keys)=>plain(o)&&Object.keys(o).every(k=>keys.includes(k));
const id=s=>typeof s==='string'&&/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,159}$/.test(s);
const text=(s,n)=>typeof s==='string'&&s.length>0&&s.length<=n&&s.trim()===s&&!/[\x00-\x1f\x7f]/.test(s);
const invalid='请核对平台、指定表格和子表，不能填写密钥或分享口令。';
const mismatch='表头、权限或查询结果与确认范围不一致。请重新识别列名。';
const paging='无法确认所有页均已读完，请缩小范围并从头重读。';
export const limits={tables:8,rows:20000,batch:80000,fields:500,ttl:15*60*1000};
export function locate(input){
  check(only(input,['source','report','address','sheet'])&&typeof input.source==='string'&&Object.hasOwn(platforms,input.source)&&
    (input.report===undefined||input.report==='auto'||allowedIds.has(input.report)),invalid);
  const {source,report='auto',address,sheet=''}=input;
  check(text(address,2048)&&typeof sheet==='string',invalid);
  let where;
  if(source==='feishu'){
    try{
      const u=new URL(address);
      check(!sheet&&[...u.searchParams.keys()].every(k=>['table','view','from','copy_link','open_in_browser','fromScene'].includes(k)),invalid);
      const {app,table,view}=baseTarget(address);
      check(id(app)&&id(table)&&id(view),invalid);
      where={app,table,view,host:u.hostname};
    }catch{throw new IntakeError('请粘贴带有 table 和 view 的飞书 /base/ 视图地址。')}
  }else if(source==='dingtalk'){
    let base=address,table=sheet;
    if(!id(address)){
      let u;try{u=new URL(address)}catch{throw new IntakeError(invalid)}
      check(u.origin==='https://alidocs.dingtalk.com'&&!u.username&&!u.password,invalid);
      const q=u.searchParams;
      base=q.get('baseId')||/^\/i\/nodes\/([a-zA-Z0-9_-]+)\/?$/.exec(u.pathname)?.[1];
      const ids=[table,...q.getAll('tableId'),...q.getAll('sheetId')].filter(Boolean);
      check(q.getAll('baseId').length<=1&&ids.length&&new Set(ids).size===1,'请提供明确的钉钉 Base ID 和数据表 ID。');
      table=ids[0];
    }
    check(id(base)&&id(table),'请提供明确的钉钉 Base ID 和数据表 ID。');
    where={base,table};
  }else{
    let docid=address;
    if(!id(address)){
      let u;try{u=new URL(address)}catch{throw new IntakeError(invalid)}
      check(u.origin==='https://doc.weixin.qq.com'&&!u.username&&!u.password,invalid);
      docid=/^\/smartsheet\/([a-zA-Z0-9_-]+)\/?$/.exec(u.pathname)?.[1];
    }
    check(id(docid)&&docid.length>=5&&text(sheet,100)&&!/[\\/@?#:]/.test(sheet),'请填写企微智能表格地址和实际子表名称。');
    where={docid,sheet_title:sheet};
  }
  return {source,report,where};
}
export const sameTable=t=>JSON.stringify([t.source,t.source==='feishu'?[t.where.app,t.where.table]:t.where]);
const js=JSON.stringify;
function args(t,isFields,cursor,selection){
  const {source,where:w}=t;
  if(source==='feishu'){
    const path='/open-apis/bitable/v1/apps/'+w.app+'/tables/'+w.table;
    const params={page_size:100,...(cursor?{page_token:cursor}:{})};
    return ['api',isFields?'GET':'POST',path+(isFields?'/fields':'/records/search'),'--as','user','--format','json','--params',js(params),
      ...(isFields?[]:['--data',js({...(t.whole===true?{}:{view_id:w.view}),field_names:selection.map(x=>x.name),automatic_fields:false})])];
  }
  if(source==='dingtalk')return ['aitable',...(isFields?['field','list']:['record','query']),'--base-id',w.base,'--table-id',w.table,
    '--format','json',...(isFields?[]:['--field-ids',selection.map(x=>x.id).join(','),'--limit','100',...(cursor?['--cursor',cursor]:[])])];
  return ['smartsheet',isFields?'fields':'records','list','--json',js({...w,limit:selection?Math.min(100,Math.floor(9999/selection.length)):100,...(cursor?{cursor}:{}),
    ...(isFields?{}:{field_titles:selection.map(x=>x.name)})})];
}
function unpack(s,r,meta,previousTotal,directoryTotal,received){
  r=officeReadReply(s,r);
  const complete=x=>plain(x)&&!x.error&&x.success!==false&&x.ok!==false&&!x.partial_success&&!x.partialSuccess&&!x.partial&&!x.truncated&&
    (!x.outcome||['success','ok'].includes(x.outcome))&&[x.errcode,x.code].every(c=>c==null||[0,'0','OK','Success'].includes(c));
  check(complete(r),mismatch);
  const p=r.data??r;
  check(complete(p)||s==='dingtalk'&&meta&&Array.isArray(p),mismatch);
  if(s==='feishu'){
    check(r.identity===undefined||['user','readonly-app'].includes(r.identity),mismatch);
    const page=plain(p.data)&&!('items' in p)&&!('has_more' in p)&&!('total' in p)&&!('page_token' in p)?p.data:p;
    check(complete(page)&&[r,p,page].every(v=>v.complete!==false&&(!v.identity||v.identity===r.identity)),mismatch);
    check(typeof page.has_more==='boolean','飞书未返回有效的分页结束标记，请刷新后再试。');
    return {rows:page.items??(page.total===0?[]:undefined),more:page.has_more,next:page.page_token,total:page.total};
  }
  if(s==='dingtalk'){
    // 不同 CLI 版本可能将记录、总数和游标分放于 data、result 或 pagination。
    // 只遍历回执的外层元数据，不在业务单元格内查找分页指令。
    const levels=[],sets=[];
    function visit(o,depth){
      check(depth<=5&&levels.length<24&&complete(o)&&!['failed','failure','error','partial_success','partial'].includes(o.status),mismatch);
      levels.push(o);
      for(const key of meta?['fields','fieldList']:['records'])if(Object.hasOwn(o,key))sets.push(o[key]);
      for(const key of ['data','result','pagination','page']){
        if(plain(o[key]))visit(o[key],depth+1);
        else if(meta&&key==='data'&&Array.isArray(o[key]))sets.push(o[key]);
      }
    }
    visit(r,0);
    check(sets.length===1&&Array.isArray(sets[0]),mismatch);
    const pick=(...keys)=>{
      const found=levels.flatMap(o=>keys.filter(k=>o[k]!=null).map(k=>o[k]));
      check(found.every(x=>x===found[0]),paging);
      return found[0];
    };
    const next=pick('nextCursor','next_cursor','cursor'),more=pick('hasMore','has_more');
    const total=pick('totalCount','total_count','total');
    check(next===undefined||typeof next==='string'&&!next.trim().startsWith('error-v1:'),paging);
    check(more===undefined||typeof more==='boolean',paging);
    if(meta){
      check(!more&&!next,paging);
      return {rows:sets[0],more:false,total};
    }
    check(next!==undefined||typeof more==='boolean'||Number.isSafeInteger(total??previousTotal),paging);
    check(more||next||levels.every(x=>x.complete!==false),paging);
    return {rows:sets[0],more:more??!!next,next,total};
  }
  check((r.errcode===0||p.errcode===0)&&!p.warning,mismatch);
  const rows=meta?p.fields:p.records;
  const count=meta?p.fields_count:p.records_count;
  check(count==null||Number.isSafeInteger(count)&&count===(rows?.length??0),'企微单页数量与实际返回项数不一致。');
  if(directoryTotal===0&&(rows==null||Array.isArray(rows)&&rows.length===0)&&!p.has_more&&!p.next_cursor&&(p.total==null||p.total===0))
    return {rows:[],more:false,total:0};
  if(!meta&&rows==null&&!p.has_more&&!p.next_cursor&&!p.total)throw new IntakeError('所选企微子表没有可读取的记录，请核对子表和权限。');
  const expected=p.total??previousTotal??directoryTotal;
  check(typeof p.has_more==='boolean'||'next_cursor' in p||(Array.isArray(rows)&&expected===received+rows.length),paging);
  return {rows,more:p.has_more??!!p.next_cursor,next:p.next_cursor,total:p.total};
}
async function pages(t,driver,selection,opts={}){
  let page=1;
  try{return await readPages(t,driver,selection,opts,n=>{page=n})}catch(e){
    if(!t.whole||!(e instanceof IntakeError))throw e;
    const reason=e.message===paging?'分页回执不完整，已停止，未交付部分结果。':e.message;
    throw new IntakeError('「'+t.title+'」'+(selection?'记录':'字段')+'第 '+page+' 页，'+reason);
  }
}
async function readPages(t,driver,selection,{signal,onPage=()=>{},max=limits.rows,proof},current){
  const meta=!selection,seen=new Set(),all=[];
  let cursor='',total,bytes=0;
  const pageSize=t.source==='wecom'&&selection?Math.min(100,Math.floor(9999/selection.length)):100;
  for(let i=0;i<=Math.ceil(Math.max(limits.rows,max)/pageSize)+20;i++){
    current(i+1);
    signal?.throwIfAborted();
    const result=await driver.read(t.source,args(t,meta,cursor,selection),signal,!meta&&t.whole===true&&t.source==='feishu');
    signal?.throwIfAborted();
    const p=unpack(t.source,result,meta,total,t.whole===true?(meta?t.directoryFields:t.directoryCount):undefined,all.length);
    check(Array.isArray(p.rows)&&p.rows.length<=(meta&&t.source==='dingtalk'?limits.fields:100)&&typeof p.more==='boolean',paging);
    if(p.total!=null){
      check(Number.isSafeInteger(p.total)&&p.total>=0&&(total===undefined||p.total===total),paging);
      total=p.total;
    }
    const bound=meta?limits.fields:max;
    check((total??0)<=bound&&all.length+p.rows.length<=bound,meta?'表头超过 500 列，请用小一些的业务子表。':t.whole?'文件超过本批 8 万行或 50 万个单元格，未交付不完整的文件。':'超过单表 2 万行或本批 8 万行，请分批读取。');
    for(const row of p.rows){
      const entry=meta?heading(row):record(t,row,selection);
      check(!seen.has(entry.id)&&id(entry.id),'记录或字段编号缺失、重复，无法完整核对。');
      seen.add(entry.id);all.push(entry);
      bytes+=Buffer.byteLength(js(entry));
    }
    check(bytes<=24*1024*1024,'本表数据过大，请缩小范围。');
    if(!meta)onPage(all.length);
    if(!p.more){
      // 飞书列出字段的官方示例在 has_more=false 时仍返回最后一个 field_id。
      // 只接受能与末字段或完整总数相互核对的末页，绝不拿末页标记继续翻页。
      const tail=t.source==='feishu'&&meta&&text(p.next,4096)&&!p.next.startsWith('-')&&p.rows.length>0&&
        (p.next===all.at(-1)?.id||total===all.length&&!seen.has('cursor:'+p.next));
      check(total==null||total===all.length,'平台报告 '+total+' 项，实际收到 '+all.length+' 项。请确认原表未被修改后重试。');
      check(!p.next||tail,'平台返回的结束标记和下一页信息不一致，已停止读取。');
      if(proof)Object.assign(proof,{pages:i+1,total:total??null,bytes});
      return all;
    }
    check(t.source!=='dingtalk'||!meta,paging);
    check((p.rows.length>0||t.whole&&t.source==='dingtalk')&&text(p.next,4096)&&!p.next.startsWith('-')&&!seen.has('cursor:'+p.next),paging);
    seen.add('cursor:'+p.next);cursor=p.next;
  }
  throw new IntakeError(paging);
}
function heading(field){
  check(plain(field),mismatch);
  const name=field.field_name??field.field_title??field.name??field.fieldName;
  const kind=field.field_type??field.type??field.fieldType??field.ui_type??'';
  check(text(name,256)&&['number','string'].includes(typeof kind),mismatch);
  const ref=field.property_reference??field.property_twowaylinkrecords;
  const target=field.property?.table_id??field.property?.tableId??field.config?.linkedTableId??field.associationTableId??ref?.sheet_id??ref?.sub_id;
  return {id:field.field_id??field.fieldId??field.id,name,kind:String(kind),...(id(target)?{target}:{}),
    ...(text(ref?.sub_title,100)&&safeLabel(ref.sub_title)?{targetTitle:ref.sub_title}:{}),
    ...(ref?.pad_id?{targetDoc:id(ref.pad_id)?ref.pad_id:'未核实'}:{})};
}
const badColumn=/手机|买家|客户|工资|薪资|联系方式|身份证|员工|工号|收件人|姓名|地址|联系人|人员|负责人|电话|面单|运单|邮箱|附件|链接|头像|照片|图片|成本|毛利|核价|利润|投放费用|单价|密码|授权码|口令|密钥|token|secret|cookie|password|[:@/\\]/i;
const blockedType=/attachment|contact|person|user|phone|file|location|url|member|image|email|creator|modifier|ww_group|lookup|association|formula|two_way_link|reference/i;
export async function headers(t,driver,opts){
  const all=await pages(t,driver,null,opts);
  const fields=all.filter(f=>!designerField(f.name)&&f.name.length<=60&&safeLabel(f.name)&&!badColumn.test(fold(f.name))&&!blockedType.test(f.kind)&&
    (t.source!=='feishu'||!['11','13','15','17','18','19','20','21','22','23','1003','1004'].includes(f.kind)));
  check(fields.length>0,'没有可读取的普通字段，请先核对原表。');
  check(new Set(fields.map(f=>f.name)).size===fields.length,'表中有重名列，请先在子表里明确列名。');
  return fields;
}
// 完整资料只用于桌面端。原有标准报表的字段过滤、映射和校验保持独立。
const privateColumn=/手机|买家|客户|工资|薪资|联系方式|身份证|员工|工号|收件人|姓名|收货|地址(?!链接)|联系人|人员|负责人|电话|面单|运单|邮箱|头像|成本|毛利|净利|核价|利润|投放费用|底价|工价|进货价|报价|单价|cost|profit|密码|授权码|口令|密钥|token|secret|cookie|password|email|phone|mobile|address|[:@/\\]/i;
function richKind(source,kind){
  const k=kind.toLowerCase().replace(/^field_type_/,'').replace(/[_ -]/g,'');
  if(source==='feishu'&&/^\d+$/.test(k))return ({1:'text',2:'number',3:'tag',4:'tag',5:'date',7:'boolean',15:'url',17:'file',
    18:'relation',19:'lookup',20:'formula',21:'relation',1001:'date',1002:'date',1005:'text'})[k];
  if(/^(attachment|attachments|file|files|image|images|picture)$/.test(k))return 'file';
  if(/^(url|hyperlink|link|website)$/.test(k))return 'url';
  if(/^(select|singleselect|multiselect|multiple(select|options)|option|tags?|singleoption)$/.test(k))return 'tag';
  if(/^(relation|association|reference|linkrecords?|twowaylink(records)?|onewaylink(records)?|duplexlink|bidirectionalassociation|bidirectionallink|unidirectionallink)$/.test(k))return 'relation';
  if(/^(lookup|filterup|rollup|referencefield)$/.test(k))return 'lookup';
  if(/^(formula|calculation)$/.test(k))return 'formula';
  if(/^(number|numeric|rating|progress|currency|percent|percentage|decimal|integer|float)$/.test(k))return 'number';
  if(/^(date|datetime|day|createdtime|modifiedtime|createtime|updatetime|lastmodifiedtime)$/.test(k))return 'date';
  if(/^(checkbox|boolean|check)$/.test(k))return 'boolean';
  if(/^(text|richtext|multilinetext|multiline|singlelinetext|string|barcode|autonumber|autoserial|serialnumber)$/.test(k))return 'text';
}
export async function archiveHeaders(t,driver,opts){
  const all=await pages(t,driver,null,opts);
  const design=t.whole&&t.design===true&&all.some(f=>(styleField(f.name)||devField(f.name))&&['text','tag','number','lookup','formula'].includes(richKind(t.source,f.kind)));
  const fields=all.flatMap(f=>{
    const type=richKind(t.source,f.kind);
    if(designerField(f.name)){
      if(design&&(designPersonType(t.source,f.kind)||['text','tag'].includes(type)))return [{...f,type:'designer'}];
      return [];
    }
    return type&&safeLabel(f.name.replace(/附件|链接/g,'资料'))&&!privateColumn.test(fold(f.name))&&
      !['__proto__','constructor','prototype'].includes(f.name)?[{...f,type}]:[];
  });
  check(fields.length||t.whole,'没有可选的资料列。请核对权限及字段类型。');
  check(new Set(fields.map(f=>f.name)).size===fields.length,'存在同名列，请先在原表明确列名。');
  return {fields,excluded:all.length-fields.length};
}
export const archiveLimit=source=>source==='dingtalk'?100:source==='wecom'?150:200;
export async function archiveRows(t,selection,driver,opts={}){
  check(selection.length<=limits.fields&&(selection.length||t.whole&&!t.fields.length),mismatch);
  const verify=async()=>{
    const current=await archiveHeaders(t,driver,opts);
    const byId=new Map(current.fields.map(f=>[f.id,f]));
    const expected=t.whole?t.fields:selection;
    if(t.whole)check(current.excluded===t.excluded&&current.fields.length===expected.length,mismatch);
    check(expected.every(f=>byId.has(f.id)&&['kind','name','target','targetTitle','targetDoc'].every(k=>byId.get(f.id)[k]===f[k])),mismatch);
  };
  await verify();
  const width=archiveLimit(t.source);
  const batches=Math.ceil(selection.length/width);
  const audit={groups:batches,pages:0,reported:null};
  let rows=[],index,bytes=0;
  for(let group=0;group<batches;group++){
    const proof={};
    const cols=selection.slice(group*width,(group+1)*width);
    const part=await pages(t,driver,cols,{...opts,proof,onPage:n=>opts.onPage?.(n,group+1,batches)});
    bytes+=proof.bytes;
    check(bytes<=24*1024*1024,'本表数据过大，请缩小范围。');
    audit.pages+=proof.pages;
    if(proof.total!==null)audit.reported=proof.total;
    if(!group){
      rows=part;
      if(batches>1)index=new Map(rows.map(r=>[r.id,r.values]));
    }else{
      check(part.length===rows.length&&part.every(row=>index.has(row.id)),'分列读取时记录发生变化，未合并本批。请确认原表稳定后重试。');
      for(const row of part)Object.assign(index.get(row.id),row.values);
    }
  }
  if(t.whole&&batches&&t.directoryCount!=null){
    check(rows.length===t.directoryCount,'企微目录行数和可读行数不一致，请核对子表权限及原表变化。');
    audit.reported=t.directoryCount;
  }
  if(t.whole||batches>1)await verify();
  if(opts.audit)Object.assign(opts.audit,audit);
  return rows;
}
// 只在原表有明确标签或分开的评审理由时显示附加列，不改变业务表本来的必需项。
export function extraColumns(report,fields){
  const extras={};
  if(!allowedIds.has(report))return extras;
  for(const {name} of fields){
    const key=tags.label(name)||(report==='D01'?reasonLabel(name):null);
    if(key)(extras[key]??=[]).push(name);
  }
  return extras;
}
export function suggest(report,fields){
  const s=reports.find(r=>r.id===report);
  check(s,invalid);
  const used=new Set(),result={};
  for(const k of [...s.required,...s.optional]){
    const spec=catalog[s.id],names=spec.aliases[k]||[fold(k)];
    const choices=fields.filter(f=>names.includes(fold(f.name))&&!conflict(k,f.name,spec));
    if(s.id==='D01'&&k==='原因'&&choices.some(f=>reasonLabel(f.name)))continue;
    if(choices.length===1&&!used.has(choices[0].name)){result[k]=choices[0].name;used.add(choices[0].name)}
  }
  for(const [key,choices] of Object.entries(extraColumns(report,fields))){
    if(choices.length!==1||used.has(choices[0]))continue;
    if(reasonLabel(key)&&fields.some(f=>catalog.D01.aliases.原因.includes(fold(f.name))&&!reasonLabel(f.name)))continue;
    result[key]=choices[0];used.add(choices[0]);
  }
  return result;
}
// 只在唯一一种表的每个必需字段都有唯一对应时预选。排序只用于给人展示候选。
export function identify(fields){
  const matches=[];
  for(const s of reports){
    const map=suggest(s.id,fields);
    const missing=s.required.filter(k=>!map[k]);
    if(s.oneOf.length&&!s.oneOf.some(k=>map[k]))missing.push(s.oneOf.join('或'));
    const total=s.required.length+Number(!!s.oneOf.length);
    const found=total-missing.length;
    if(found>=2)matches.push({report:s.id,found,missing,map});
  }
  const complete=matches.filter(m=>m.missing.length===0);
  if(complete.length===1)return {report:complete[0].report,proposed:complete[0].map,candidates:[]};
  const choices=complete.length?complete:matches.sort((a,b)=>a.missing.length-b.missing.length||b.found-a.found).slice(0,3);
  return {report:'auto',proposed:{},candidates:choices.map(({report,found,missing})=>({report,found,missing}))};
}
function record(t,row,selection){
  check(plain(row),mismatch);
  const raw=t.source==='feishu'?row.fields:t.source==='dingtalk'?row.cells:row.values;
  check(plain(raw),mismatch);
  const keys=new Map();
  for(const f of selection){
    for(const n of t.source==='dingtalk'?[f.id]:t.source==='wecom'?[f.name,f.id]:[f.name]){
      check(!keys.has(n)||keys.get(n)===f.name,mismatch);keys.set(n,f.name);
    }
  }
  const values=Object.create(null);
  for(const [k,v] of Object.entries(raw)){
    check(keys.has(k)&&!Object.hasOwn(values,keys.get(k)),mismatch);
    values[keys.get(k)]=v;
  }
  return {id:row.recordId??row.record_id??row.id,values};
}
export function selectionFor(scope,t,fields,map){
  check(allowedIds.has(t.report),'请先确定每张表的资料类型。');
  const options=extraColumns(t.report,fields),extras={},normal={};
  const s=reports.find(x=>x.id===t.report);
  check(only(map,[...s.required,...s.optional,...Object.keys(options)]),mismatch);
  const names=Object.values(map);
  check(new Set(names).size===names.length,'同一列不能重复使用。');
  for(const [k,name] of Object.entries(map)){
    if(options[k]){
      check(options[k].includes(name),mismatch);
      extras[k]=name;
    }else{
      check(!tags.label(name)&&(!reasonLabel(name)||k==='原因'),mismatch);
      normal[k]=name;
    }
  }
  check(!normal.原因||!extras.通过原因&&!extras.未过原因,'请只选择统一的评审原因，或分别选择通过与未过原因。');
  const config={scope,source:t.source,report:t.report,fields:normal};
  validate(config);
  const selection=Object.entries(map).map(([key,name])=>{
    check(safeLabel(name)&&!badColumn.test(fold(name)),mismatch);
    const problem=conflict(key,name,catalog[t.report]);
    check(!problem,problem);
    return fields.find(f=>f.name===name);
  });
  check(selection.every(Boolean),mismatch);
  return {config,selection,extras};
}
// 单选、多选只提取纯文本选项，陌生值留作待核标记，不保留原文。
function readTag(field,raw){
  const choices=Array.isArray(raw)?raw:[raw];
  check(choices.length<=64,mismatch);
  const value=choices.map(x=>{
    if(only(x,['id','name','color'])&&typeof x.name==='string')return x.name;
    if(only(x,['id','text','style','type'])&&typeof x.text==='string')return x.text;
    return cell('文本',x);
  }).join('、');
  check(value.length<=800&&!unsafeValue(value),'标签含可疑内容，请先在原表核实。');
  const parsed=tags.extract([{field,i:0}],[value]);
  if(field==='款式角色')return [...new Set([...parsed.roles,...(parsed.invalid?['未识别']:[])])].join('、');
  return [...new Set(parsed.features)].join('、')||(parsed.hasFeature?'未识别':'');
}
export async function fetchApproved(scope,t,displayed,map,driver,opts={}){
  const {config,selection,extras}=selectionFor(scope,t,displayed,map);
  const current=await headers(t,driver,opts);
  check(selection.every(f=>current.some(c=>c.id===f.id&&c.name===f.name&&c.kind===f.kind)),mismatch);
  const records=await pages(t,driver,selection,opts);
  const rows=records.map(({id,values:v})=>{
    const values={},labels={},reasons={};
    for(const [k,name] of Object.entries(map)){
      let x=v[name];
      if(t.source==='dingtalk'&&plain(x)&&only(x,['value','type','fieldId'])&&Object.hasOwn(x,'value'))x=x.value;
      if(tags.label(k)){labels[k]=readTag(k,x);continue}
      if(t.source==='dingtalk'&&selection.some(f=>f.name===name&&f.kind==='singleSelect')&&
        only(x,['id','name','color'])&&typeof x.name==='string')x=x.name;
      const type=db.fields[reasonLabel(k)?'原因':k].type;
      if(type==='日期'&&typeof x==='string'&&x.endsWith(' 00:00:00'))x=x.slice(0,10);
      const value=cell(type,x);
      check(!unsafeValue(value,type==='标识文本'),'发现疑似隐私、链接或公式，请先在原表脱敏再读取。');
      const reason=t.report==='D01'?reasonLabel(name):null;
      if(reason)reasons[reason]=value;else values[k]=value;
    }
    const {通过原因:yes,未过原因:no}=reasons;
    if(yes!=null||no!=null)values.原因=yes||no||'';
    return {ref:id,values,labels,reasonSide:yes&&no?'both':yes?'yes':no?'no':''};
  });
  // 仅供本机试读在验货异常行被分流前核对虚构值，普通取数不传回调。
  if(opts.checkRows)opts.checkRows(rows);
  const result=reviewRows(config,rows);
  if(Object.keys(extras).length){
    result.run.extraFields=extras;
    result.rows.forEach((r,i)=>Object.assign(r,rows[result.origin[i].序号-1].labels));
  }
  return result;
}
