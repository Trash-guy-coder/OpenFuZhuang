// 钉钉和企微的文件选择器。只在已连接的平台上按一次点选查一页。
// 查询词由项目的部门清单提供，文件名、网页参数和搜索摘要不进入指令。
import {randomBytes} from 'node:crypto';
import {check} from './transport.mjs';

const keywords={
  '经营管理':['经营','产销','项目'],'财务':['预算','科目','贡献'],'人事行政':['交接','招聘','培训'],
  '数字化与信息':['同步','对账','会员'],'仓储物流':['库存','收货','退货','调拨'],'多品牌与海外':['海外','库存','销售'],
  '商品企划与运营':['商品','色码','企划','订货'],'设计开发':['设计','款式','样衣','素材'],'技术与版样':['打样','封样','放码'],
  '供应链采购':['采购','工厂','面料','辅料'],'生产与质量':['生产','质检','工序'],'线下零售':['门店','零售','履约'],
  '电商与新零售':['流量','转化','售后','直播'],'客服售后':['退款','退货','客服','尺码'],'直播投放':['直播','投放','达人','寄样']
};
const error='没有取得可核对的表格列表。请检查账号、表格权限或更新本机连接工具。';
const allowed=['dingtalk','wecom'];
const plain=v=>v&&typeof v==='object'&&!Array.isArray(v);
const keyOK=v=>typeof v==='string'&&/^[A-Za-z0-9_][\w.-]{0,159}$/.test(v);
const validCursor=c=>typeof c==='string'&&c.length<=1024&&!/^[-@]|^error-v1:|[\x00-\x20\x7f]/i.test(c);
const label=v=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,256):'';
const day=v=>typeof v==='string'?v.match(/^\d{4}-\d{2}-\d{2}/)?.[0]||'':'';

export function pickerTabs(source,team){
  const tabs=[{mode:'recent',title:'最近打开'}];
  if(source==='feishu')return [...tabs,{mode:'updated',title:'最近更新'},{mode:'mine',title:'我的表格'}];
  check(allowed.includes(source),error);
  if(source==='wecom')tabs.push({mode:'updated',title:'最近更新'});
  for(const [n,title] of (Object.hasOwn(keywords,team)?keywords[team]:[]).entries())tabs.push({mode:'topic'+n,title});
  return tabs;
}
export function listCommand(source,team,mode,cursor=''){
  check(allowed.includes(source)&&validCursor(cursor),error);
  if(source==='wecom'&&mode==='newest'&&!cursor)
    return ['disk','files','list','--json',JSON.stringify({scope:'recent_files',limit:1})];
  const tab=pickerTabs(source,team).find(t=>t.mode===mode);
  check(tab,error);
  if(source==='dingtalk'){
    const pick=mode==='recent'?['list','--limit','10']:['search','--query',tab.title];
    return ['aitable','base',...pick,...(cursor?['--cursor',cursor]:[]),'--format','json'];
  }
  const page={limit:20,...(cursor?{cursor}:{})};
  if(mode==='recent')return ['disk','files','list','--json',JSON.stringify({scope:'recent_files',...page})];
  return ['doc','search','--json',JSON.stringify({keywords:mode==='updated'?[]:[tab.title],doc_types:['smartsheet'],
    search_scope:'title',sort_by:'modify_time',number_of_fragments:0,hl_fragment_len:0,...page})];
}
function envelope(o){
  check(plain(o)&&!o.error&&!o.warning&&!o.partial&&!o.partialSuccess&&!o.partial_success&&!o.truncated&&
    o.success!==false&&o.ok!==false&&!['error','failed','partial','partial_success','failure'].includes(o.status)&&
    [o.code,o.errcode].every(v=>v==null||[0,'0','OK','Success'].includes(v)),error);
}
function pageData(reply,name){
  const layers=[];
  function visit(data,depth){
    check(depth<6&&layers.length<24,error);
    envelope(data);layers.push(data);
    for(const k of ['result','data','page','pagination'])if(plain(data[k]))visit(data[k],depth+1);
  }
  visit(reply,0);
  const get=(...keys)=>{
    const all=layers.flatMap(o=>keys.filter(k=>o[k]!=null).map(k=>o[k]));
    check(all.every(v=>v===all[0]),error);
    return all[0];
  };
  const next=get('nextCursor','next_cursor')??'',more=get('hasMore','has_more');
  check(validCursor(next)&&(more===undefined||more===!!next),error);
  const count=get(name+'_count','returnedCount');
  const rows=get(name)??(count===0||more===false&&layers.some(o=>o.errcode===0)?[]:undefined);
  check(Array.isArray(rows)&&rows.length<=100&&(count===undefined||rows.length===count),error);
  return {rows,next};
}
export function listPage(source,mode,reply){
  check(allowed.includes(source),error);
  const ding=source==='dingtalk',disk=!ding&&['recent','newest'].includes(mode);
  const {rows,next}=pageData(reply,ding?'bases':disk?'files':'docs');
  const entries=[],seen=new Set();
  let omitted=0;
  for(const row of rows){
    if(!plain(row)){omitted++;continue}
    // 微盘最近列表也包含文件夹及普通文件，既不显示，也不使用微盘文件 ID 代替文档 ID。
    if(!ding&&(disk?row.type:row.doc_type)!=='smartsheet')continue;
    const key=ding?row.baseId:row.docid;
    const title=label(ding?row.baseName:disk?row.file_name:row.doc_name);
    if(!keyOK(key)||(!ding&&key.length<5)||!title){omitted++;continue}
    if(seen.has(key))continue;
    seen.add(key);
    const date=day(ding?row.modifiedTime??row.updateTime:disk?row.update_time:row.modify_time);
    entries.push({id:randomBytes(16).toString('hex'),kind:ding?'aitable':'smartsheet',key,title,date});
  }
  return {entries,next,omitted};
}

// 只在内存核对本次钉钉组织和账号。CLI 返回明确的组织及用户时，每次调用都指定同一 profile。
export function dingProfile(o){
  const p=plain(o?.profile)?o.profile:o;
  const org=p?.corpId??p?.corp_id,who=p?.userId??p?.user_id;
  return keyOK(org)&&keyOK(who)?org+':'+who:'';
}
export function selectedReader(call,profile){
  return async(source,team,mode,cursor,signal)=>{
    const args=listCommand(source,team,mode,cursor);
    signal?.throwIfAborted();
    if(source==='dingtalk'){
      const o=await call(source,['auth','status','--readonly','--format','json'],{signal});
      check(o?.authenticated===true&&o.success!==false&&(!profile||profile===dingProfile(o)),'钉钉组织或账号已切换，请重新连接后选表。');
    }else{
      check(await call(source,['auth','show','--status'],{signal})==='authorized','企业微信已断开，请重新连接后选表。');
    }
    signal?.throwIfAborted();
    const reply=await call(source,args,{signal});
    signal?.throwIfAborted();
    return listPage(source,mode,reply);
  };
}
