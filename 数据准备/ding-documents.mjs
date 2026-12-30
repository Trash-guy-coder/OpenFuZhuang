// 只列本人「我的文档」的当前一层。空间、节点与翻页凭据始终留在本机服务。
import {randomBytes} from 'node:crypto';
import {check,officeReadReply} from './transport.mjs';

const bad='未取得可核对的钉钉文档目录，请核对组织及文档访问权限。';
const paging='钉钉文档目录分页不完整，请刷新当前目录。';
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_][\w.-]{0,159}$/.test(x);
const plain=o=>o&&typeof o==='object'&&!Array.isArray(o);
const validCursor=x=>typeof x==='string'&&x.length<=1024&&!/^[-@]|^error-v1:|[\x00-\x20\x7f]/i.test(x);
const kinds=new Map([['axls','sheet'],['able','aitable'],['adoc','document'],['xlsx','xlsx'],['xls','xls'],['csv','csv'],['tsv','tsv']]);
export const workbookKinds=['sheet','xlsx','xls','csv','tsv'];
export const spaceArgs=()=>['wiki','space','list','--type','myWikiSpace','--format','json'];
export function nodeArgs(workspace,folder='',cursor=''){
  check(validId(workspace)&&(folder===''||validId(folder))&&validCursor(cursor),bad);
  return ['wiki','node','list','--workspace',workspace,...(folder?['--folder',folder]:[]),
    '--limit','20',...(cursor?['--cursor',cursor]:[]),'--format','json'];
}
function page(reply,key){
  const top=officeReadReply('dingtalk',reply);
  check(plain(top)&&top.success===true,bad);
  const layers=[top];
  for(const field of ['data','result','pagination'])if(plain(top[field]))layers.push(top[field]);
  for(const o of layers)check(!o.error&&!o.warning&&!o.partial&&!o.truncated&&!o.partialSuccess&&!o.partial_success&&
    o.success!==false&&o.ok!==false&&o.complete!==false&&!['error','failed','failure','partial','partial_success'].includes(o.status)&&
    [o.code,o.errcode].every(v=>v==null||[0,'0','OK','Success'].includes(v)),bad);
  const pick=(...keys)=>{
    const values=layers.flatMap(o=>keys.filter(k=>o[k]!=null).map(k=>o[k]));
    check(values.every(x=>x===values[0]),paging);
    return values[0];
  };
  const rows=pick(key),more=pick('hasMore','has_more'),count=pick('returnedCount');
  const next=pick('nextPageToken','pageToken','nextCursor','nextToken','next_page_token')??'';
  check(Array.isArray(rows)&&rows.length<=50&&(count===undefined||count===rows.length),bad);
  check(validCursor(next)&&typeof more==='boolean'&&more===!!next,paging);
  return {rows,next};
}
export function personalSpace(reply){
  const {rows,next}=page(reply,'wikiSpaces');
  check(!next&&rows.length===1&&validId(rows[0]?.workspaceId),bad);
  return rows[0].workspaceId;
}
export function documentPage(reply,workspace){
  const {rows,next}=page(reply,'nodes');
  const entries=[],seen=new Set();
  let omitted=0;
  for(const row of rows){
    const kind=row?.nodeType==='folder'?'folder':row?.nodeType==='file'?kinds.get(String(row.extension).toLowerCase()):null;
    const title=typeof row?.name==='string'?row.name.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,256):'';
    if(!kind||!title||!validId(row?.nodeId)||row.linkSourceInfo||row.isDeleted||
      (workspace&&row.workspaceId!=null&&row.workspaceId!==workspace)){omitted++;continue}
    if(seen.has(row.nodeId))continue;
    seen.add(row.nodeId);
    entries.push({kind,key:row.nodeId,title,date:'',id:randomBytes(16).toString('hex')});
  }
  return {entries,omitted,next};
}

// 钉钉普通表格的工作表目录不含记录。只把短期选项和显示名交给页面。
export function dingSheets(reply){
  const problem='钉钉没有返回可核对的工作表目录，请改读整份表格或核对工具版本。';
  const top=officeReadReply('dingtalk',reply);
  check(plain(top),problem);
  const layers=[top,top.data,top.result,top.data?.result,top.result?.data].filter(plain);
  const lists=[];
  for(const o of layers){
    check(!o.error&&!o.errors?.length&&!o.warning&&!o.partial&&!o.truncated&&!o.partialSuccess&&!o.partial_success&&
      o.success!==false&&o.ok!==false&&o.complete!==false&&!o.hasMore&&!o.has_more&&!o.nextCursor&&!o.nextToken&&
      !/^(?:error|fail(?:ed|ure)?|partial(?:_success)?)$/i.test(o.status)&&
      [o.code,o.errcode].every(v=>v==null||[0,'0','OK','Success'].includes(v)),problem);
    for(const v of [o.sheets,o.sheetList,o.worksheets,o.result,o.data])if(Array.isArray(v))lists.push(v);
  }
  check(lists.length===1&&lists[0].length>0&&lists[0].length<=500&&
    layers.every(o=>o.returnedCount==null||o.returnedCount===lists[0].length),problem);
  const seen=new Set();
  return lists[0].map(row=>{
    const key=row?.sheetId??row?.sheet_id??row?.id;
    const label=row?.sheetName??row?.name??row?.title;
    const title=typeof label==='string'?label.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,256):'';
    check(validId(key)&&!seen.has(key)&&title,problem);
    seen.add(key);
    return {id:randomBytes(16).toString('hex'),key,title};
  });
}
