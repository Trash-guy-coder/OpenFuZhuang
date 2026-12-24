import {mkdir,writeFile,readFile,lstat,rename,realpath,rm} from 'node:fs/promises';
import {resolve,join,relative,isAbsolute,dirname} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {locate,headers,suggest,identify,extraColumns,selectionFor,fetchApproved,limits,only,sameTable} from './office-records.mjs';
import {check} from './transport.mjs';
import {officeFilename} from '../工作台/batch-tools.js';

export const home=()=>join(homedir(),'OpenFuZhuang-Data','办公取数');
const project=fileURLToPath(new URL('../',import.meta.url));
const identifier=()=>randomBytes(12).toString('hex');
const planError='选表范围已改变或已过期，请重新识别列名。';
const json=x=>JSON.stringify(x,null,2)+'\n';
const write=(p,s)=>writeFile(p,s,{flag:'wx',mode:0o600,encoding:'utf8'});
const validScope=s=>typeof s==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(s);
export function checkPlan(input){
  check(only(input,['scope','tables'])&&validScope(input.scope),'请填一个字母开头的品牌代号，可加数字、短横线或下划线，最多 32 位。');
  check(Array.isArray(input.tables)&&input.tables.length>0&&input.tables.length<=limits.tables,'每批选择 1 至 8 张同一品牌的表。');
  const tables=input.tables.map(locate);
  check(new Set(tables.map(sameTable)).size===tables.length,'同一张子表只能选一次。');
  return {scope:input.scope,tables};
}
function canonical(t){
  const {source,report,where:w}=t;
  if(source==='feishu')return {source,report,address:'https://'+w.host+'/base/'+w.app+'?table='+w.table+'&view='+w.view};
  return {source,report,address:w.docid||w.base,sheet:w.sheet_title||w.table};
}
const digest=data=>createHash('sha256').update(data).digest('hex');
const fingerprint=f=>digest(JSON.stringify([f.id,f.name,f.kind]));
function restore(t,fields,history){
  if(!history)return;
  const index=history.tables.findIndex(o=>JSON.stringify(o)===JSON.stringify(canonical(t)));
  if(index<0)return;
  // 只沿用上次主动选过的列。即使本次出现新的同义列，也不能扩大选择。
  const proposed={},changed=[],marks=history.marks?.[index];
  for(const [key,name] of Object.entries(history.maps[index])){
    const f=fields.find(f=>f.name===name);
    if(f&&(!marks||marks[key]===fingerprint(f)))proposed[key]=name;
    else changed.push(key);
  }
  return {proposed,restored:true,changed,legacy:!marks};
}
export async function prepare(input,driver,{signal,clock=Date.now,onStep=()=>{},history}={}){
  const plan=checkPlan(input);
  const tables=[];
  for(const t of plan.tables){
    signal?.throwIfAborted();
    onStep({index:tables.length,rows:0});
    const fields=await headers(t,driver,{signal});
    const result=t.report==='auto'?{...identify(fields),automatic:true}:
      (restore(t,fields,history?.scope===plan.scope?history:null)??{proposed:suggest(t.report,fields)});
    tables.push({...t,fields,...result});
  }
  return {id:identifier(),scope:plan.scope,tables,expiry:clock()+limits.ttl};
}
export function present(plan){
  return {id:plan.id,scope:plan.scope,expiry:plan.expiry,tables:plan.tables.map(t=>({
    ...canonical(t),columns:t.fields.map(f=>f.name),proposed:t.proposed,extras:extraColumns(t.report,t.fields),
    ...(t.automatic?{automatic:true,candidates:t.candidates}:{}),
    ...(t.restored?{restored:true,changed:t.changed,legacy:t.legacy}:{})
  }))};
}
// 改资料类型只重用本次已展示的表头。旧确认立即失效，原到期时间不延长。
export function changeType(plan,request,clock=Date.now){
  check(plan&&clock()<plan.expiry&&only(request,['id','index','report'])&&request.id===plan.id&&
    Number.isInteger(request.index)&&request.index>=0&&request.index<plan.tables.length,planError);
  const {index,report}=request;
  const tables=plan.tables.slice();
  const {source,where,fields}=tables[index];
  tables[index]={source,where,fields,report,proposed:suggest(report,fields)};
  return {...plan,id:identifier(),tables};
}
function confirm(plan,answer,clock){
  check(plan&&clock()<plan.expiry&&only(answer,['id','maps','confirm','remember'])&&answer.id===plan.id&&answer.confirm===true&&
    Array.isArray(answer.maps)&&answer.maps.length===plan.tables.length&&typeof answer.remember==='boolean',planError);
  plan.tables.forEach((t,i)=>selectionFor(plan.scope,t,t.fields,answer.maps[i]));
}
export function safeDir(p){
  const diff=relative(project,p);
  return !/^[/\\]{2}/.test(p)&&(diff==='..'||diff.startsWith('..\\')||diff.startsWith('../')||isAbsolute(diff));
}
export async function rootDir(root,existing=false){
  root=resolve(root);
  check(safeDir(root),'结果目录须在项目之外的本机位置。');
  // 在创建子目录之前核实最近的已有父目录，防止链接把输出带回源码树。
  let current=root;
  for(;;){
    try{await lstat(current);break}
    catch(e){
      if(e.code!=='ENOENT'||dirname(current)===current)throw e;
      current=dirname(current);
    }
  }
  const outside=resolve(await realpath(current),relative(current,root));
  check(safeDir(outside)&&!(await lstat(current)).isSymbolicLink(),'结果目录不可使用链接。');
  if(existing)check(current===root&&root===outside,'保存位置已变化，请重新选择文件夹。');
  else await mkdir(root,{recursive:true,mode:0o700});
  const dir=await realpath(root);
  check(dir===outside&&safeDir(dir)&&!(await lstat(root)).isSymbolicLink(),'结果目录不可使用链接。');
  return dir;
}
const savedName='选表范围.local.json';
export async function previous(root){
  try{
    const file=join(root,savedName),stat=await lstat(file);
    if(stat.isSymbolicLink()||!stat.isFile()||stat.size>65536||!safeDir(await realpath(file)))return null;
    const data=JSON.parse(await readFile(file,'utf8'));
    const safe=checkPlan({scope:data.scope,tables:data.tables});
    if(data.maps?.length!==safe.tables.length)return null;
    if(data.marks&&(!Array.isArray(data.marks)||data.marks.length!==safe.tables.length))return null;
    return {scope:safe.scope,tables:safe.tables.map(canonical),marks:data.marks,maps:data.maps.map((m,i)=>{
      const names=Object.values(m);
      selectionFor(safe.scope,safe.tables[i],names.map(name=>({name})),m);
      if(data.marks)check(only(data.marks[i],Object.keys(m))&&Object.keys(m).every(k=>
        typeof data.marks[i][k]==='string'&&/^[a-f0-9]{64}$/.test(data.marks[i][k])),planError);
      return m;
    })};
  }catch{return null}
}
export async function remember(root,plan,maps){
  const dest=await rootDir(root);
  const data=plan?{scope:plan.scope,tables:plan.tables.map(canonical),maps,
    marks:maps.map((m,i)=>Object.fromEntries(Object.entries(m).map(([k,n])=>
      [k,fingerprint(plan.tables[i].fields.find(f=>f.name===n))])))}:null;
  const tmp=join(dest,'.'+identifier()+'.local.json');
  await write(tmp,json(data));
  await rename(tmp,join(dest,savedName));
}
export async function collectBatch(plan,answer,driver,{signal,clock=Date.now,onStep=()=>{}}={}){
  confirm(plan,answer,clock);
  const collected=[];
  let count=0;
  for(const [index,table] of plan.tables.entries()){
    signal?.throwIfAborted();
    const onPage=rows=>onStep({index,rows});
    onPage(0);
    const result=await fetchApproved(plan.scope,table,table.fields,answer.maps[index],driver,{
      signal,max:Math.min(limits.rows,limits.batch-count),onPage
    });
    count+=result.run.read;
    check(result.run.read===result.run.held+result.run.kept,'原表数量与核对数量不一致。');
    collected.push(result);
  }
  return collected;
}
const outputs={workbook:'核对与标准表.xlsx',tags:join('整理结果','款式打标.html')};
const changedFile='本批文件已移动或内容发生变化，请在结果文件夹核对。';
// 仅打开本次进程亲自生成并核对过的普通文件。浏览器不能传入文件路径。
export async function verifiedTarget(output,kind){
  const {folder,proof}=output;
  check(typeof kind==='string'&&Object.hasOwn(proof,kind)&&(kind==='folder'||Object.hasOwn(outputs,kind)),changedFile);
  try{
    const dir=await lstat(folder);
    check(dir.isDirectory()&&!dir.isSymbolicLink()&&await realpath(folder)===folder&&safeDir(folder),changedFile);
    const path=join(folder,kind==='folder'?'本批完成.json':kind==='workbook'&&output.summary?.archive?'资料索引.xlsx':outputs[kind]);
    const stat=await lstat(path);
    check(stat.isFile()&&!stat.isSymbolicLink()&&stat.size===proof[kind].size&&await realpath(path)===path,changedFile);
    check(digest(await readFile(path))===proof[kind].sha,changedFile);
    return kind==='folder'?folder:path;
  }catch{check(false,changedFile)}
}
const stamp=data=>({sha:digest(data),size:Buffer.byteLength(data)});
// 所有平台完整读完才进入写盘阶段。对外的结果目录仅在清洗和对账均完成后出现。
export async function deliver(results,{root=home(),existingRoot=false,signal,demo=false,day}={}){
  signal?.throwIfAborted();
  const {runAgent}=await import('../工作台/agent.mjs');
  const dir=await rootDir(root,existingRoot),scope=results[0].run.scope;
  check(results.length<=limits.tables&&results.every(r=>r.run.scope===scope),'同一批只处理一个品牌。');
  const name=(demo?'模拟_':'批次_')+new Date().toISOString().replace(/\D/g,'').slice(0,14)+'_'+identifier().slice(0,10);
  const tmp=join(dir,'.未完成_'+name);
  await mkdir(tmp,{mode:0o700});
  try{
    const paths=[],sheets=[],inputs=[];
    for(const [i,r] of results.entries()){
      signal?.throwIfAborted();
      const {source,report,read,kept,held}=r.run;
      const name=officeFilename(i,source,report);
      check(name,'不支持该办公资料类型。');
      const path=join(tmp,name);
      const body=JSON.stringify(r);
      check(Buffer.byteLength(body)<32*1024*1024,'单表核对文件过大，请按波段拆分。');
      await write(path,body+'\n');
      inputs.push(stamp(body+'\n'));
      paths.push(path);
      sheets.push({source,report,read,kept,held});
    }
    signal?.throwIfAborted();
    const proof={};
    const onWorkbook=async bytes=>{
      await write(join(tmp,outputs.workbook),bytes);
      proof.workbook=stamp(bytes);
    };
    const {report:r}=await runAgent(['--scope',scope,'--out',join(tmp,'整理结果'),'--no-model',...(day?['--day',day]:[]),...paths],{onWorkbook});
    signal?.throwIfAborted();
    check(proof.workbook,'未生成本批核对表，请核对表格范围。');
    if(r.styleTags?.page==='款式打标.html')proof.tags=stamp(await readFile(join(tmp,outputs.tags)));
    const read=sheets.reduce((sum,t)=>sum+t.read,0);
    check(r.stats&&read===r.stats.read&&read===r.stats.ok+r.stats.dupe+r.stats.hold+r.stats.skip,'整理后数量未对上，请核对表格范围。');
    const summary={demo,day:r.day,sheets,status:r.status,
      read,kept:r.stats.ok,held:r.stats.hold,folded:r.stats.dupe,skipped:r.stats.skip,
      bound:r.binding.bound,unbound:r.binding.unbound,roles:r.todo?.roles||0,
      rolesImported:r.styleTags?.imported||0,styles:r.styleTags?.total||0};
    check(summary.rolesImported+summary.roles===summary.styles,'款式角色数量未对上，请回查商品色码表。');
    const folder=join(dir,name);
    const marker=json({...summary,format:'ofz-office/1',inputs});
    await write(join(tmp,'本批完成.json'),marker);
    proof.folder=stamp(marker);
    signal?.throwIfAborted();
    await rename(tmp,folder);
    return {summary,folder,proof,review:r.reviewGroups};
  }catch(e){
    // 仅清理本次独占创建的临时批次。已交付的目录和原件不在此范围。
    try{
      if(dirname(tmp)===dir&&safeDir(tmp)&&!(await lstat(tmp)).isSymbolicLink()&&await realpath(tmp)===tmp)
        await rm(tmp,{recursive:true,maxRetries:2});
    }catch{}
    throw e;
  }
}
export async function receive(plan,answer,driver,opts={}){
  const results=await collectBatch(plan,answer,driver,opts);
  opts.onClean?.();
  const delivered=await deliver(results,opts);
  if(answer.remember&&!opts.demo){
    try{await remember(opts.settingsRoot||opts.root||home(),plan,answer.maps);delivered.remembered=true}
    catch{delivered.remembered=false}
  }
  return delivered;
}
// 模拟平台各自的列、记录和分页回执，不需要账号，也不调用任何官方程序。
export function exercise(){
  const input={scope:'DEMO',tables:[
    {source:'feishu',report:'B02',address:'https://demo.feishu.cn/base/example?table=tblA&view=vewA'},
    {source:'dingtalk',report:'D01',address:'DemoBase',sheet:'DemoSheet'},
    {source:'wecom',report:'C03',address:'s3_demo',sheet:'验货'}
  ]};
  const sample={
    feishu:[['款号','SKU编码','颜色','尺码'],['00127','00127001','雾蓝色','M'],['00127','00127002','雾蓝色','L']],
    dingtalk:[['款号','稿版','过稿时间','评审结果','评审理由'],['00127','V1','2026-09-01 14:00','改后再看','袖口太宽'],['00127','V2','2026-09-03 14:00','通过','袖口已收窄']],
    wecom:[['仓代号','检验批','SKU编码','实退量','实检量','可复架量'],['WH-A','QC1','00127001',5,5,5],['WH-A','QC2','00127002',6,4,5]]
  };
  const driver={async read(source,args){
    const [names,...rows]=sample[source];
    const data=(i,ids)=>{
      const columns=ids?args[args.indexOf('--field-ids')+1].split(','):source==='feishu'?
        JSON.parse(args[args.indexOf('--data')+1]).field_names:JSON.parse(args.at(-1)).field_titles;
      return Object.fromEntries(names.map((k,j)=>[ids?'f'+j:k,rows[i][j]]).filter(([k])=>columns.includes(k)));
    };
    if(source==='feishu'){
      if(args[1]==='GET')return {code:0,data:{has_more:false,items:names.map((field_name,j)=>({field_name,field_id:'fld'+j,type:1}))}};
      const n=JSON.parse(args[args.indexOf('--params')+1]).page_token?1:0;
      return {code:0,data:{has_more:!n,total:2,...(n?{}:{page_token:'page2'}),items:[{record_id:'rec'+n,fields:data(n)}]}};
    }
    if(source==='dingtalk'){
      if(args[1]==='field')return {ok:true,data:{fields:names.map((name,j)=>({name,fieldId:'f'+j,type:'text'}))}};
      return {ok:true,data:{nextCursor:'',totalCount:2,records:rows.map((_,j)=>({recordId:'r'+j,cells:data(j,true)}))}};
    }
    if(args[1]==='fields')return {errcode:0,has_more:false,fields:names.map((field_title,j)=>({field_title,field_id:'f'+j}))};
    return {errcode:0,has_more:false,total:2,records:rows.map((_,j)=>({record_id:'r'+j,values:data(j)}))};
  }};
  return {driver,input};
}
export async function demoBatch(options={}){
  const {driver,input}=exercise();
  const plan=await prepare(input,driver,options);
  return receive(plan,{id:plan.id,maps:plan.tables.map(t=>t.proposed),confirm:true,remember:false},driver,
    {...options,demo:true,day:'2026-09-30'});
}
