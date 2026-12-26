import {studio as st,XLSX,fflate} from '../工作台/node.mjs';
import {createReviewWorkbook} from '../工作台/xlsx-output.js';
import {check,IntakeError} from './transport.mjs';
import {manager,parseLabels,designCounts} from './design-model.mjs';

const headers=['款号','开发号','款名','品类','款式标签','打标提示','任务校验'];
const backToManager='交经理核对';
const prompt='在款式标签列下拉选择，多项用顿号隔开';
const deliveryPrompt='请填款式标签，多项用顿号，另存后发回设计经理';
const explain='只接受基础款、图案款、质感款、结构款。多项请用顿号隔开。';
const invalid='表格与派发任务不一致。请使用原打标表，只填写「款式标签」列。';
const idPattern=/^OFZ14:([a-f0-9]{24}):([a-f0-9]{24}):([a-f0-9]{24})$/;
const text=v=>String(v??'');
const record=s=>[s.style,s.dev,s.name,s.category];
export const visibleRow=s=>({id:s.id,style:s.style,dev:s.dev,name:s.name,category:s.category,labels:s.labels,hint:s.reason||'',...(s.handBack?{handBack:true}:{})});
export function templateBook(){
  const {sheet,finish}=createReviewWorkbook(fflate);
  sheet('设计初稿',[['款号','开发号','款名','设计人','款式标签','品类','季节','系列']],[22,22,32,20,36,20,18,22],[],'template');
  return Buffer.from(finish());
}
export function taskBook(batch,task,styles,delivery=false){
  const {sheet,finish}=createReviewWorkbook(fflate);
  const rows=styles.map(s=>[...record(s),s.labels.join('、'),s.handBack?backToManager:s.reason||(delivery?deliveryPrompt:prompt),'OFZ14:'+batch+':'+task+':'+s.id]);
  sheet('款式打标',[headers,...rows],[22,22,30,19,34,48,14],[],true);
  return Buffer.from(finish());
}
export async function readTask(bytes){
  check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=24*1024*1024,'请选一份不超过 24 MiB 的打标表。');
  let parts;
  try{parts=await st.loadBatch([{name:'款式打标.xlsx',blob:new Blob([bytes])}])}
  catch{throw new IntakeError('无法读取打标表，请保留 XLSX 格式和原列。')}
  check(parts.length===1,invalid);
  const [first,...rows]=parts[0].data;
  check(headers.every((k,i)=>first.c[i]===k)&&!first.c.slice(headers.length).some(v=>text(v).trim()),invalid);
  let batch='',task='';
  const seen=new Set(),styles=[];
  for(const row of rows){
    const cells=row.c.map(text);
    const m=idPattern.exec(cells[6]||'');
    check(m&&(!batch||m[1]===batch&&m[2]===task)&&!seen.has(m[3])&&!cells.slice(7).some(v=>v.trim()),invalid);
    batch=m[1];task=m[2];seen.add(m[3]);
    const [style='',dev='',name='',category='',v='',hint='']=cells;
    check((!!style!==!!dev)&&[style,dev,name,category,hint].every(x=>x.length<=100&&!st.unsafeValue(x)),invalid);
    const tag=parseLabels(v);
    check(!tag.invalid&&(!v.trim()||tag.labels.length),'第 '+row.n+' 行的款式标签不能识别。'+explain);
    const handBack=hint===backToManager;
    check(!handBack||!tag.labels.length,'退回经理的款式请留空标签。');
    styles.push({id:m[3],style,dev,name,category,labels:tag.labels,reason:hint===prompt||hint===deliveryPrompt||handBack?'':hint,
      ...(handBack?{handBack:true}:{})});
  }
  check(styles.length,invalid);
  return {batch,task,styles};
}
export function readSubmission(job,file){
  const assignment=job.tasks.find(t=>t.id===file.task);
  check(file.batch===job.id&&assignment,'打标表属于另一批，或任务已重新分发。请选择当前批次的打标表。');
  const expected=new Map(job.data.styles.filter(s=>s.task===file.task).map(s=>[s.id,s]));
  check(expected.size===file.styles.length,invalid);
  const updates=[];
  let same=0;
  for(const v of file.styles){
    const s=expected.get(v.id);
    check(s&&record(s).every((x,i)=>x===record(v)[i])&&s.reason===v.reason,invalid);
    expected.delete(v.id);
    if(v.handBack){
      check(assignment.owner!==manager,invalid);
      if(s.handoff){same++;continue}
      check(!s.labels.length,'已完成的款式不能退回。');
      updates.push({id:v.id,handBack:true});continue;
    }
    if(!v.labels.length)continue;
    check(!s.handoff||assignment.owner===manager,'本款已退回经理。请由经理核对，不接受原表再次打标。');
    if(s.labels.length){
      check(s.labels.join()===v.labels.join(),'本表包含已经归档的不同标签，已停止合并。请核对当前版本。');
      same++;continue;
    }
    updates.push({id:v.id,labels:v.labels});
  }
  check(!expected.size,invalid);
  check(updates.length,same?'这份打标表中的标签已经合并，请勿重复交回。':'打标表里还没有填入任何款式标签。');
  return {task:assignment.id,updates};
}
const meta=['name','category','series','season','color','version','role'];
const titles=['款名','品类','系列','季节或波段','颜色','版次','款式角色'];
const status=s=>!s?'待补编号':s.source||(s.handoff?'退回经理待核':'待打标');
const label=s=>s?.labels.join('、')||'';
// 归属来自已核对任务，交回表可由同事代填。没有独立实名凭据时不推断实际填表人。
function detail(r,s){
  const a=s?.audit||{};
  return {款键:s?.id||'',原款号:r.originalStyle??r.style,原开发号:r.originalDev??r.dev,
    编号依据:r.basis||'',对照行:r.via||'',凭证位置:r.evidence||'',编号核对时间:r.checkedAt||'',
    台账摘要:r.ledger||'',附件索引行:(r.keys?.assetLines||[]).join('、'),原平台标签索引行:(r.keys?.tagLines||[]).join('、'),
    链接索引行:(r.keys?.linkLines||[]).join('、'),原待核索引行:(r.keys?.issueLines||[]).join('、'),编号提示:r.warning||'',
    任务代号:a.task||s?.task||'',任务归属:a.role||'',交回方式:a.channel||'',合并时间:a.at||'',标签版本:a.version||'',
    提交人代号:a.verified?a.role:'',提交人核对:a.verified?'经理已核对交回人':a.task?'未核对交回人':'',
    退回原任务:s?.handoff?.task||'',退回时间:s?.handoff?.at||''};
}
export function snapshotBook(d,original){
  const {sheet,finish}=createReviewWorkbook(fflate);
  const styles=new Map(d.styles.map(v=>[v.id,v])),refs=new Map(d.rows.map(r=>[r.ref,styles.get(r.item)]));
  const list=d.styles.map(s=>[...record(s),label(s),status(s),s.lines,s.source?'':s.reason]);
  sheet('款式清单',[['款号','开发号','款名','品类','款式标签','标签来源','对应行数','待核说明'],...list],[22,22,26,17,35,18,15,34]);
  if(d.corrections?.length)sheet('标签更正记录',[
    ['款键','款号','开发号','任务代号','更正前','更正后','原来源','原任务归属','原合并时间','原版本','原交回方式','原交回人已核对','更正角色','更正时间','版本'],
    ...d.corrections.map(c=>[c.item,styles.get(c.item)?.style||'',styles.get(c.item)?.dev||'',c.task,
      c.before.join('、'),c.after.join('、'),c.source,c.priorRole,c.priorAt,c.priorVersion,c.priorChannel,
      c.priorVerified?'是':'否',c.role,c.at,c.version])]);
  const rawTagText=r=>r.invalidTag?(r.tag?r.tag+'（含未映射词待核）':'需核对原表'):r.tag;
  const lines=d.rows.map(r=>{
    const s=styles.get(r.item);
    return [r.ref,r.sheet,r.row,r.style,r.dev,...meta.map(k=>r.meta[k]||''),rawTagText(r),label(s),status(s),r.reason,...Object.values(detail(r,s))];
  });
  sheet('逐行标签',[['证据','工作表序号','原行','款号','开发号',...titles,'原款式标签','款式标签','标签来源','待核说明',...Object.keys(detail({}))],...lines]);
  const conflicts=d.rows.filter(r=>r.warning);
  if(conflicts.length)sheet('编号冲突',[['证据','工作表序号','原行','款号','编号提示'],...conflicts.map(r=>[r.ref,r.sheet,r.row,r.style,r.warning])]);
  if(d.noCode)sheet('待补编号',[['证据','工作表序号','原行','问题'],...d.rows.filter(r=>r.reason).map(r=>[r.ref,r.sheet,r.row,r.reason])]);
  if(d.mapping?.length){
    const columns=fields=>fields.map(f=>f.field+'（'+(f.cols.length?'第 '+f.cols.join('、')+' 列':'平台字段')+'）').join('，');
    sheet('列对应',[['工作表序号','表头原行','核对类型','列对应','表头核对说明'],...d.mapping.flatMap(m=>[
      [m.sheet,m.header,'款式分工',columns(m.fields),'编号依据和处理去向见逐行标签'],
      ...(m.templates||[]).map(t=>[m.sheet,m.header,t.id+' '+t.name,columns(t.fields),t.notes])
    ])],[15,15,30,68,56]);
  }
  // 原工作簿保持不动。按原有证据编号把标签接回已清洗的业务行，不按顺序或款名猜测。
  if(original){
    const book=XLSX.read(original,{type:'buffer',cellFormula:false,cellHTML:false});
    for(const name of book.SheetNames){
      if(!['逐行核对','评审回顾','D01','D02','D03','D04','D06','S04'].includes(name))continue;
      const matrix=XLSX.utils.sheet_to_json(book.Sheets[name],{header:1,defval:'',raw:true,blankrows:false});
      const header=matrix.shift(),e=header?.indexOf('证据');
      if(!(e>=0))continue;
      const cols=header.map((k,i)=>['款式标签','标签来源'].includes(k)?-1:i).filter(i=>i!==-1);
      sheet(name,[[...cols.map(i=>header[i]),'款式标签','标签来源'],...matrix.map(row=>{
        const s=refs.get(row[e]);
        return [...cols.map(i=>row[i]),label(s),refs.has(row[e])?status(s):''];
      })]);
    }
  }
  return Buffer.from(finish());
}
export function mergedData(d){
  const styles=new Map(d.styles.map(s=>[s.id,s]));
  return {format:'ofz-design-clean/1',counts:designCounts(d),version:d.version||0,history:d.histories||[],
    ...(d.corrections?.length?{corrections:d.corrections}:{}),
    styles:d.styles.map(s=>({款号:s.style,开发号:s.dev,款名:s.name,品类:s.category,款式标签:s.labels,标签来源:status(s),对应行数:s.lines,款键:s.id,任务代号:s.audit?.task||s.task||''})),
    rows:d.rows.map(r=>{
      const s=styles.get(r.item);
      return {证据:r.ref,工作表序号:r.sheet,原行:r.row,款号:r.style,开发号:r.dev,...Object.fromEntries(meta.map((k,i)=>[titles[i],r.meta[k]||''])),
        原款式标签:r.invalidTag?(r.tag?r.tag+'（含未映射词待核）':'需核对原表'):r.tag,款式标签:s?.labels||[],标签来源:status(s),待核说明:r.reason,...detail(r,s)};
    })};
}
export const taskFile=t=>t.owner===manager?'设计经理'+(t.supplement?'_补充'+t.order:'')+'_待打标.xlsx':'设计人'+String(t.order).padStart(2,'0')+'_待打标.xlsx';
