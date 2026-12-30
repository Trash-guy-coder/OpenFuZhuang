// 只列出用户指定的一份多维表格文件。目录使用固定命令，禁止从单元格或响应链接继续打开其他文件。
import {check,IntakeError,officeReadReply} from './transport.mjs';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_][\w.-]{0,159}$/.test(v);
const validApp=v=>id(v)&&/^[A-Za-z0-9]+$/.test(v);
const bad='请填写一个飞书多维表格、钉钉 AI 表格或企微智能表格的原文件链接。';
const incomplete='无法确认文件的完整子表目录。请核对平台权限、文件类型及工具版本。';
const changed='子表目录已改变。请重新核对全部子表，再确认读取。';
export function fileTarget(source,address){
  check(typeof address==='string'&&address.trim()===address&&address.length<=2048&&!/[\s\\]/.test(address),bad);
  if(id(address)&&['dingtalk','wecom'].includes(source)){
    check(source!=='wecom'||address.length>=5,bad);
    return {source,key:address,address};
  }
  let u;
  try{u=new URL(address)}catch{throw new IntakeError(bad)}
  check(u.protocol==='https:'&&!u.port&&!u.username&&!u.password,bad);
  let key;
  if(source==='feishu'){
    check(/(^|\.)feishu\.cn$/.test(u.hostname),bad);
    key=/^\/base\/([a-zA-Z0-9]+)\/?$/.exec(u.pathname)?.[1];
    check(validApp(key),bad);
  }else if(source==='dingtalk'){
    check(u.hostname==='alidocs.dingtalk.com'&&u.searchParams.getAll('baseId').length<=1,bad);
    const node=/^\/i\/nodes\/([\w-]+)\/?$/.exec(u.pathname)?.[1];
    key=u.searchParams.get('baseId')??node;
    check(id(key),bad);
    // 地址可能包含节点 ID 和不同的 Base ID。只按明确的 Base ID 请求，确认页显示实际标识。
    if(key!==node)return {source,key,address:key};
  }else{
    check(source==='wecom'&&u.hostname==='doc.weixin.qq.com',bad);
    key=/^\/smartsheet\/([\w-]+)\/?$/.exec(u.pathname)?.[1];
    check(id(key)&&key.length>=5,bad);
  }
  return {source,key,address:u.origin+u.pathname};
}
export function directoryCommand({source,key}){
  check(id(key),bad);
  if(source==='feishu'&&validApp(key))return ['base','+table-list','--as','user','--base-token',key,'--format','json'];
  if(source==='dingtalk')return ['aitable','base','get','--base-id',key,'--format','json'];
  check(source==='wecom'&&key.length>=5,bad);
  return ['smartsheet','sheets','list','--json',JSON.stringify({docid:key})];
}
function verified(o){
  check(o&&typeof o==='object'&&!Array.isArray(o)&&!o.error&&!o.warning&&!o.partial&&!o.partialSuccess&&!o.partial_success&&
    !o.truncated&&o.complete!==false&&o.success!==false&&o.ok!==false&&!o.has_more&&!o.hasMore&&!o.nextCursor&&!o.next_cursor&&
    !o.page_token&&(!o.identity||o.identity==='user')&&[o.code,o.errcode].every(c=>c==null||[0,'0','Success','OK'].includes(c)),incomplete);
}
export async function discover(file,driver,signal){
  signal?.throwIfAborted();
  const {source,key}=file;
  if(source==='feishu'&&driver.capabilities){
    const caps=driver.capabilities();
    check(caps.directory&&caps.table,'飞书缺少子表目录或记录权限。请在个人连接中点「在飞书补充只读授权」，或选择单个视图。');
  }
  check(typeof driver.directory==='function',incomplete);
  const result=officeReadReply(source,await driver.directory(file,signal));
  signal?.throwIfAborted();
  const wecom=source==='wecom',feishu=source==='feishu';
  let data=result;
  for(let i=0;i<5;i++){
    verified(data);
    if(data.tables||data.sheets||data.tableList)break;
    data=data.data??data.result;
  }
  verified(data);
  if(wecom)check(result.errcode===0||data.errcode===0,incomplete);
  const rows=wecom?data.sheets:data.tables??data.tableList;
  const n=wecom?data.sheets_count:data.total??data.tableCount;
  check(Array.isArray(rows)&&(n==null||n===rows.length),incomplete);
  const reported=data.baseId??data.base_token??data.docid;
  check(reported==null||reported===key,incomplete);
  const tables=[],seen=new Set();
  let ignored=Array.isArray(data.dashboards)?data.dashboards.length:0;
  for(const s of rows){
    verified(s);
    if(wecom&&s.type==='dashboard'){ignored++;continue}
    check(!wecom||s.type==null||['smartsheet','smart_sheet'].includes(s.type),incomplete);
    const ref=wecom?s.sheet_id:s.table_id??s.tableId??s.id;
    const title=wecom?s.title:s.name??s.tableName??s.table_name??s.title;
    check(id(ref)&&(!feishu||/^tbl[A-Za-z0-9]+$/.test(ref))&&!seen.has(ref)&&typeof title==='string'&&
      title.trim().length&&title.length<=256&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(title),incomplete);
    seen.add(ref);
    const where=feishu?{app:key,table:ref}:wecom?{docid:key,sheet_id:ref}:{base:key,table:ref};
    const directoryCount=wecom?s.record_count:undefined;
    const directoryFields=wecom?s.field_count:undefined;
    check(directoryCount==null||Number.isSafeInteger(directoryCount)&&directoryCount>=0,incomplete);
    check(directoryFields==null||Number.isSafeInteger(directoryFields)&&directoryFields>=0,incomplete);
    tables.push({source,where,title,whole:true,directoryCount,directoryFields});
  }
  check(tables.length,'这份文件没有可读取的数据子表。请核对子表共享范围。');
  return {tables,ignored};
}
export async function checkDirectory(plan,driver,signal){
  if(!plan.file)return;
  const next=await discover(plan.file,driver,signal);
  const byId=new Map(next.tables.map(t=>[t.where.table??t.where.sheet_id,t]));
  check(next.tables.length===plan.tables.length&&plan.tables.every(t=>{
    const current=byId.get(t.where.table??t.where.sheet_id);
    return current&&current.title===t.title&&current.directoryCount===t.directoryCount&&current.directoryFields===t.directoryFields;
  }),changed);
}
