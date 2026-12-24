// 只查本人有权查看的多维表格。查询结果中的摘要、地址、分页令牌和所有者不下发到选表页。
import {randomBytes} from 'node:crypto';
import {check} from './transport.mjs';
const token=v=>typeof v==='string'&&/^[a-zA-Z0-9]{3,160}$/.test(v);
const ok='飞书没有返回可核对的表格列表。请确认本人已授权搜索云文档。';
const modes=['recent','updated','mine'];
export function searchArgs(mode,cursor=''){
  check(modes.includes(mode)&&typeof cursor==='string'&&cursor.length<=4096&&!/^[-@]|[\x00-\x20]/.test(cursor),ok);
  return ['drive','+search','--as','user','--doc-types','bitable','--only-title','--sort',mode==='recent'?'open_time':'edit_time',
    ...(mode==='mine'?['--mine']:[]),'--page-size','20',...(cursor?['--page-token',cursor]:[]),'--format','json'];
}
export function wikiArgs(node){
  check(token(node),ok);
  return ['api','GET','/open-apis/wiki/v2/spaces/get_node','--as','user','--params',JSON.stringify({token:node,obj_type:'wiki'}),'--format','json'];
}
function payload(reply){
  check(reply&&reply.ok!==false&&(!reply.identity||reply.identity==='user')&&!reply.error&&!reply.truncated&&!reply.partial&&
    (reply.code==null||reply.code===0)&&reply.data&&!reply.data.error,ok);
  return reply.data;
}
export function wikiBase(reply,key){
  const {node}=payload(reply);
  check(node?.obj_type==='bitable'&&token(node.obj_token)&&(!node.node_token||node.node_token===key),'此知识库节点无法核实为多维表格，请选择另一份原表。');
  return node.obj_token;
}
export function searchPage(reply){
  const data=payload(reply);
  const rows=data.results??[];
  check(Array.isArray(rows)&&rows.length<=20&&(!data.has_more||typeof data.page_token==='string'&&data.page_token),ok);
  const entries=[],seen=new Set();
  for(const item of rows){
    const meta=item?.result_meta??{};
    let url;
    try{url=new URL(meta.url??item?.url)}catch{continue}
    if(url.protocol!=='https:'||url.port||url.username||url.password||!/(^|\.)feishu\.cn$/.test(url.hostname))continue;
    const [,kind,key]=/^\/(base|wiki)\/([a-zA-Z0-9]+)\/?$/.exec(url.pathname)||[];
    const type=String(meta.doc_types??item.doc_type??'').toUpperCase();
    if(!token(key)||seen.has(kind+key)||kind==='wiki'&&!['BITABLE','WIKI'].includes(type)||kind==='base'&&type&&type!=='BITABLE')continue;
    const title=String(item.title_highlighted??item.title??meta.title??'').replace(/<\/?h>/ig,'')
      .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,256);
    if(!title)continue;
    const date=String(meta.update_time_iso||'').match(/^\d{4}-\d\d-\d\d/)?.[0]||'';
    const id=randomBytes(16).toString('hex');
    seen.add(kind+key);
    entries.push({id,key,kind,title,date});
  }
  return {entries,next:data.has_more?data.page_token:'',omitted:rows.length-entries.length};
}
