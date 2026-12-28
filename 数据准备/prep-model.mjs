// 每个参与岗位只领一项起步任务。岗位、资料和验收问题直接引用取数标准。
import {randomBytes} from 'node:crypto';
import {designDepartment,designReport} from './design-fields.mjs';
import {db,studio} from '../工作台/node.mjs';
import {departments} from './office-department.mjs';
import {check} from './transport.mjs';
import {only} from './office-records.mjs';

export const key=()=>randomBytes(12).toString('hex');
// 自动批次仅用 A–P 表示 16 种半字节，保留 64 位随机空间，避免触发手机号检查。
// 会话、预览等内部标识继续使用原有的十六进制 key。
export function batchSuffix(bytes=randomBytes(8)){
  const alphabet='ABCDEFGHIJKLMNOP';
  let suffix='';
  for(const byte of bytes)suffix+=alphabet[byte>>4]+alphabet[byte&15];
  return suffix;
}
export const isKey=s=>typeof s==='string'&&/^[0-9a-f]{24}$/.test(s);
export const channels=[
  ['shop','电商平台'],['live','直播带货'],['store','线下门店'],['wholesale','批发档口'],['order','工厂接单'],['overseas','多品牌与海外']
];
export const origins=[
  ['design','自主设计'],['source','选款进货'],['outsource','合作工厂生产'],['factory','自有车间']
];
const teams=[...db.departments].sort((a,b)=>a.center-b.center).concat(db.specialists);
const byReport=new Map(db.sources.map(s=>[s.id,s]));
const roleOrder=['B02','D01','T01','S02.order','Q02','M01','E01','L01','C01','R01','O01','G01','M03','X01','I01'];
const reasons={
  B02:'用款号、颜色、尺码和 SKU 把各部门的记录接到同一款。',D01:'保留每一版的评审结果和原始理由。',T01:'确认生产或上架时用的是哪一版样衣。',
  'S02.order':'保留首诺交期、订量和交付节点，后续能核对改期。',Q02:'外发生产也要保留来料或成衣的验收结论。',
  M01:'保留同一时点的库存，区分现货和可售量。',E01:'区分店铺、商品和日期，核实流量与转化口径。',
  L01:'先选一场已结束的直播，核实场次与成交口径。',C01:'区分退款、实际退回与换货，避免重复统计。',
  R01:'按商品核实门店销售、退货和净售数量。',O01:'按品牌和地点拆开资料，避免把不同渠道的编号当作同一款。',
  G01:'先核对一个月的目标与实际结果。',M03:'只处理财务核准的单款汇总。',X01:'从一个岗位的交接步骤开始，验证换人能否接手。',
  I01:'用一次同步任务核对读取量和写入量。'
};
function material(id,start,boundary){
  const s=byReport.get(id),spec=studio.catalog[id];
  return {id,title:s.name,owner:s.owner,find:s.report,start:start||s.scope,boundary:boundary||s.check,
    why:reasons[id]||s.check,question:s.question,when:s.when,check:s.check,unit:s.grain,
    fields:spec.req,oneOf:spec.either,restricted:spec.zone!=='common',mode:s.mode,
    localOnly:spec.zone!=='common'||!!s.localOnly||s.mode.includes('本机导入')};
}
export const roles=departments.map((d,i)=>{
  const team=teams[i],first=team.ids[0];
  const choices=[material(first,team.start,team.boundary)];
  if(d.id===designDepartment)choices.unshift({
    id:designReport,title:'款式分工与打标',owner:'设计经理',mode:'本机或办公平台',localOnly:false,restricted:false,
    find:'本季已有的款式表、设计台账或评审记录。保留现有编号、SKU 和设计人即可。',start:'同一品牌一批，已有标签的款不重复派发。',
    fields:[],oneOf:['款号','开发号'],unit:'同一款号只打标一次，单独的开发号按开发号整理。',
    boundary:'设计人只用于本机分工。未选的款交给设计经理。建议从设计初稿开始就加「款式标签」列。',
    why:'让设计人给自己的款式打标，经理处理未分配的款式。',when:'首轮整理历史款，此后从设计初稿开始。',
    question:'接手的人能否按款号查到款式标签，并解释这款的设计特征？',
    check:'抽查原表和打标后的款式清单，核对款号、原行和标签。不要把款式角色当成款式标签。'
  });
  for(const alt of team.ids.slice(1))choices.push(material(alt));
  return {team:d.id,name:d.name,base:first,choices};
}).sort((a,b)=>roleOrder.indexOf(a.base)-roleOrder.indexOf(b.base));
export function definition(team,report){
  const role=roles.find(x=>x.team===team);
  const spec=role?.choices.find(x=>x.id===report);
  check(spec,'这份任务不属于当前部门，请核对任务单。');
  return {role,spec};
}
function validPicks(list,options){
  return Array.isArray(list)&&list.length>0&&list.length<=options.length&&new Set(list).size===list.length&&list.every(v=>options.some(([k])=>k===v));
}
export function recommend(c,m){
  check(validPicks(c,channels)&&validPicks(m,origins),'请各选至少一种经营方式和产品来源。');
  const sales=c.some(k=>k!=='order');
  const wanted=new Set(['B02']);
  if(m.includes('design'))wanted.add('D01');
  if(m.includes('design')||m.includes('factory')||c.includes('order'))wanted.add('T01');
  if(m.some(k=>['source','factory','outsource'].includes(k)))wanted.add('S02.order');
  if(m.includes('factory')||m.includes('outsource')||c.includes('order'))wanted.add('Q02');
  if(sales||m.includes('factory'))wanted.add('M01');
  if(c.includes('shop'))wanted.add('E01');
  if(c.includes('live'))wanted.add('L01');
  if(c.some(k=>k==='shop'||k==='live'||k==='store'))wanted.add('C01');
  if(c.includes('store'))wanted.add('R01');
  if(c.includes('overseas'))wanted.add('O01');
  return roles.filter(x=>wanted.has(x.base)).map(x=>{
    let report=x.team===designDepartment?designReport:x.base;
    if(report==='Q02'&&m.includes('factory'))report='Q01';
    if(report==='S02.order'&&m.includes('source')&&!m.includes('factory')&&!m.includes('outsource'))report='S01';
    return {team:x.team,report,owner:''};
  });
}
export function shortLabel(text,limit=24){
  return typeof text==='string'&&text.length<=limit&&/^[\p{L}\p{N} ·&（）()_-]*$/u.test(text)&&
    (!text||!studio.unsafeValue(text)&&!/^(?:cli_|ghp_|sk-|Bearer )/i.test(text));
}
export const flags=['trace','answer'];
export function validExperience(value){
  return only(value,['text','source'])&&[['text',160],['source',80]].every(([k,max])=>{
    const v=value[k];
    return typeof v==='string'&&v.length<=max&&v.trim()===v&&/[\p{L}\p{N}]/u.test(v)&&!studio.unsafeNote(v);
  });
}
export const receiptKeys=['read','standard','ok','held','basic','dupe','skip','target','issues','missing'];
export function ticket(t){
  return {format:'ofz-task/1',id:t.id,team:t.team,report:t.report};
}
export function checkTicket(t){
  check(only(t,['format','id','team','report'])&&t.format==='ofz-task/1'&&isKey(t.id),'请选择本程序生成的部门任务单。');
  definition(t.team,t.report);
  return t;
}
export function sameTask(a,b){
  return a?.id===b?.id&&a?.report===b?.report&&a?.team===b?.team;
}
// 回执是交接计数，不能替代负责人验收，更不能携带业务原文、地址或账号。
export function checkReceipt(r,t){
  const fail='回执与任务不符或行数无法核对，请换用原始回执。';
  check(only(r,['format','id','team','report','batch','origin','day','design',...receiptKeys])&&r.format==='ofz-receipt/1'&&
    isKey(r.id)&&isKey(r.batch)&&sameTask(t,r)&&['local','feishu','wecom','dingtalk'].includes(r.origin)&&
    typeof r.day==='string'&&/^20\d\d-\d\d-\d\d$/.test(r.day)&&Number.isFinite(Date.parse(r.day))&&
    new Date(r.day).toISOString().startsWith(r.day)&&receiptKeys.every(k=>Number.isSafeInteger(r[k])&&r[k]>=0&&r[k]<=10000000),fail);
  const {spec}=definition(t.team,t.report);
  check(!spec.localOnly||r.origin==='local',fail);
  if(t.report===designReport&&r.target)check(r.design?.total>=r.target,fail);
  if(r.design!==undefined){
    const d=r.design,names=['total','existing','done','pending','noCode'];
    check(t.team===designDepartment&&only(d,[...names,'conflicts'])&&
      (d.conflicts===undefined||Number.isSafeInteger(d.conflicts)&&d.conflicts>0&&d.conflicts<=Math.min(r.read,r.issues))&&names.every(k=>Number.isSafeInteger(d[k])&&d[k]>=0&&d[k]<=r.read)&&
      d.total===d.done+d.pending&&d.existing<=d.done&&d.noCode+d.total<=r.read,fail);
  }
  check(r.read<=180000&&r.read===r.standard+r.basic&&r.standard===r.ok+r.held+r.dupe+r.skip&&r.target<=r.ok,fail);
  return r;
}
export function receipt(task,origin,day,c,target,issues=0,missing=0,design){
  return checkReceipt({...ticket(task),format:'ofz-receipt/1',batch:key(),day,origin,
    read:c.standardRows+c.basicRows,standard:c.standardRows,basic:c.basicRows,ok:c.ok,held:c.hold,
    skip:c.skip,dupe:c.dupe,target,issues:issues+(design?.conflicts||0),missing,...(design?{design}:{})},task);
}
export function blockers(r){
  if(!r)return [];
  const out=[];
  if(r.design?.pending)out.push('还有 '+r.design.pending+' 款需要打标。请分发任务或导入打标表。');
  if(r.design?.noCode)out.push(r.design.noCode+' 行缺少可核对的款号或开发号，可在设计打标中导入同品牌台账自动匹配。');
  if(!r.read)out.push('本次没有读到数据行，请换一份有记录的表。');
  if(r.basic)out.push(r.basic+' 行只做了基础清洗。请核对表头和任务要求，或选对资料类型后再交。');
  if(r.held)out.push(r.held+' 行未通过部门校验。请查看结果表中的待核原因。');
  if(r.skip)out.push(r.skip+' 行已排除，请确认范围后重新整理。');
  const conflicts=r.design?.conflicts||0;
  if(conflicts)out.push(conflicts+' 行 SKU 对应多个款号，请设计经理打开款式清洗表「编号冲突」，核对原行后重新提交。');
  if(r.issues>conflicts&&r.report==='M02')out.push('请商品运营查看业务对账和资料索引，核实合计与分码差额后重新提交。');
  else if(r.issues>conflicts&&r.report==='Q01')out.push('请生产负责人查看问题汇总，核实完工与分项入库数量。');
  else if(r.issues>conflicts)out.push('资料索引有 '+(r.issues-conflicts)+' 个待核事项，请在本批结果中查看原行。');
  if(r.missing)out.push('有 '+r.missing+' 张子表未读取，请核对可读范围。');
  if(r.read&&!r.target)out.push('还没有符合本次任务的可用记录，请核对所选原表。');
  return out;
}
export function progress(t){
  const r=t.result,problems=blockers(r),archived=!!r?.read;
  const qualified=!!r&&!problems.length;
  const passed=qualified&&t.trace&&t.answer;
  const status=passed?'done':!r?(t.started?'working':'new'):qualified?'confirm':'review';
  return {status,archived,qualified,passed:!!passed,problems};
}
export function viewTask(t){
  const {role,spec}=definition(t.team,t.report);
  const state=progress(t);
  return {...ticket(t),dispatch:(t.retired?.length||0)+1,submission:t.seen?.length||0,owner:t.owner||spec.owner,name:role.name,title:spec.title,assignee:t.owner||'',
    experienceReady:!!(state.passed&&validExperience(t.experience)),trace:!!t.trace,answer:!!t.answer,result:t.result||null,external:!!t.external,hasFolder:!!t.local,...state,
    ...(t.versions?{versions:t.versions}:{}),...(t.replacement?{replacement:t.replacement}:{}),
    ...(t.answer?{experience:t.experience??null}:{}),
    ...(state.passed&&!spec.restricted?{stored:!!t.stored,...(t.local?{folderName:t.local.path.split(/[\\/]/).at(-1)}:{})}:{})};
}
// 电商与两个专项岗位共用部分表号，按资料只计一次。设计分工另列，不混入部门标准表数。
export function coverage(group){
  const rows=new Map();
  for(const role of roles)for(const spec of role.choices){
    const id=spec.id;
    if(!rows.has(id))rows.set(id,{report:id,title:spec.title,department:byReport.get(id)?.group||role.name,
      excluded:!!group.excluded?.includes(id),status:'new',latest:0,answers:[]});
  }
  for(const [index,round] of [...group.history,group].entries()){
    for(const t of round.tasks){
      if(!t.result)continue;
      const row=rows.get(t.report);
      for(const prior of t.submissions||[])if(prior.answer)
        row.answers.push({number:index+1,experience:prior.experience??null,prior:true});
      if(progress(t).passed){
        row.status='done';row.latest=index+1;
        row.answers.push({number:index+1,experience:t.experience??null});
      }else if(!row.latest)row.status='returned';
    }
  }
  const items=[...rows.values()],counted=items.filter(x=>!x.excluded&&x.report!==designReport);
  return {items,total:counted.length,passed:counted.filter(x=>x.latest).length};
}
function suggestNext(t,items){
  const {role,spec}=definition(t.team,t.report);
  const row=id=>items.find(x=>x.report===id);
  if(!progress(t).passed&&!row(t.report).excluded)return {report:t.report,why:'本轮还没通过，先把这份资料核清。'};
  const available=role.choices.filter(x=>!row(x.id).excluded);
  const first=available.find(x=>!row(x.id).latest);
  if(first)return {report:first.id,why:row(first.id).status==='returned'?'这份资料交回过，还需要核对验收。':'还没验收过这份资料。'+first.question};
  if(!available.length)return {report:null,why:'本岗资料均不适用，请先恢复一项或在企业设置暂停此岗。'};
  const repeat=available.includes(spec)?spec:available[0];
  return {report:repeat.id,why:'适用资料都验收过了，可按周期再整理。'+repeat.when};
}
export function summarize(group){
  if(!group)return null;
  const history=group.history||[],number=history.length+1;
  const tasks=group.tasks.filter(t=>t.enabled).map(t=>({...viewTask(t),schedule:group.schedule,number,submissions:t.submissions||[]}));
  const previous=history.at(-1)?.tasks||[];
  const compare={matched:0,now:0,before:0};
  for(const t of tasks){
    const last=previous.find(p=>p.enabled&&p.team===t.team&&p.report===t.report);
    if(!last?.result||!t.result)continue;
    t.previousHeld=last.result.held;
    compare.matched++;compare.now+=t.result.held;compare.before+=t.previousHeld;
  }
  const totals={total:tasks.length};
  for(const k of ['archived','qualified','trace','answer','passed'])totals[k]=tasks.filter(t=>t[k]).length;
  totals.answer=tasks.filter(t=>t.experienceReady).length;
  const missingExperience=tasks.filter(t=>t.passed&&!t.experienceReady).map(t=>t.name+' · '+t.title);
  for(const k of ['new','working','confirm','review','done'])totals[k]=tasks.filter(t=>t.status===k).length;
  const cumulative=coverage(group);
  for(const t of tasks)t.next=suggestNext(t,cumulative.items);
  return {id:group.id,name:group.name,channels:group.channels,origins:group.origins,tasks,totals,cumulative,missingExperience,
    number,schedule:group.schedule,compare,history:history.map(r=>r.schedule)};
}
