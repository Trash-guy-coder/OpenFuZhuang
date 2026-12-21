import {mkdir,writeFile,readFile,lstat,rename,realpath,rm} from 'node:fs/promises';
import {resolve,join,relative,isAbsolute,dirname} from 'node:path';
import {randomBytes} from 'node:crypto';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {locate,headers,suggest,selectionFor,fetchApproved,limits,only,sameTable} from './office-records.mjs';
import {check} from './transport.mjs';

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
export async function prepare(input,driver,{signal,clock=Date.now,onStep=()=>{}}={}){
  const plan=checkPlan(input);
  const tables=[];
  for(const t of plan.tables){
    signal?.throwIfAborted();
    onStep({index:tables.length,rows:0});
    const fields=await headers(t,driver,{signal});
    tables.push({...t,fields,proposed:suggest(t.report,fields)});
  }
  return {id:identifier(),scope:plan.scope,tables,expiry:clock()+limits.ttl};
}
export function present(plan){
  return {id:plan.id,scope:plan.scope,expiry:plan.expiry,tables:plan.tables.map(t=>({
    ...canonical(t),columns:t.fields.map(f=>f.name),proposed:t.proposed
  }))};
}
function confirm(plan,answer,clock){
  check(plan&&clock()<plan.expiry&&only(answer,['id','maps','confirm','remember'])&&answer.id===plan.id&&answer.confirm===true&&
    Array.isArray(answer.maps)&&answer.maps.length===plan.tables.length&&typeof answer.remember==='boolean',planError);
  plan.tables.forEach((t,i)=>selectionFor(plan.scope,t,t.fields,answer.maps[i]));
}
function safeDir(p){
  const diff=relative(project,p);
  return !/^[/\\]{2}/.test(p)&&(diff==='..'||diff.startsWith('..\\')||diff.startsWith('../')||isAbsolute(diff));
}
async function rootDir(root){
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
  await mkdir(root,{recursive:true,mode:0o700});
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
    return {scope:safe.scope,tables:safe.tables.map(canonical),maps:data.maps.map((m,i)=>{
      const names=Object.values(m);
      selectionFor(safe.scope,safe.tables[i],names.map(name=>({name})),m);
      return m;
    })};
  }catch{return null}
}
export async function remember(root,plan,maps){
  const dest=await rootDir(root);
  const data=plan?{scope:plan.scope,tables:plan.tables.map(canonical),maps}:null;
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
// 所有平台完整读完才进入写盘阶段。对外的结果目录仅在清洗和对账均完成后出现。
export async function deliver(results,{root=home(),signal,demo=false,day}={}){
  signal?.throwIfAborted();
  const {runAgent}=await import('../工作台/agent.mjs');
  const dir=await rootDir(root),scope=results[0].run.scope;
  check(results.length<=limits.tables&&results.every(r=>r.run.scope===scope),'同一批只处理一个品牌。');
  const name=(demo?'模拟_':'批次_')+new Date().toISOString().replace(/\D/g,'').slice(0,14)+'_'+identifier().slice(0,10);
  const tmp=join(dir,'.未完成_'+name);
  await mkdir(tmp,{mode:0o700});
  try{
    const paths=[],sheets=[];
    for(const [i,r] of results.entries()){
      signal?.throwIfAborted();
      const {source,report,read,kept,held}=r.run;
      const path=join(tmp,String(i+1).padStart(2,'0')+'_'+source+'_'+report+'_核对.json');
      const body=JSON.stringify(r);
      check(Buffer.byteLength(body)<32*1024*1024,'单表核对文件过大，请按波段拆分。');
      await write(path,body+'\n');
      paths.push(path);
      sheets.push({source,report,read,kept,held});
    }
    signal?.throwIfAborted();
    const {report:r}=await runAgent(['--scope',scope,'--out',join(tmp,'整理结果'),'--no-model',...(day?['--day',day]:[]),...paths]);
    signal?.throwIfAborted();
    const read=sheets.reduce((sum,t)=>sum+t.read,0);
    check(r.stats&&read===r.stats.read&&read===r.stats.ok+r.stats.dupe+r.stats.hold+r.stats.skip,'整理后数量未对上，请核对表格范围。');
    const summary={demo,day:r.day,sheets,status:r.status,
      read,kept:r.stats.ok,held:r.stats.hold,folded:r.stats.dupe,skipped:r.stats.skip,
      bound:r.binding.bound,unbound:r.binding.unbound,roles:r.todo?.roles||0};
    const folder=join(dir,name);
    await write(join(tmp,'本批完成.json'),json(summary));
    signal?.throwIfAborted();
    await rename(tmp,folder);
    return {summary,folder};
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
    try{await remember(opts.root||home(),plan,answer.maps);delivered.remembered=true}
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
