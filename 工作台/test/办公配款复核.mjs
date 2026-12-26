// Node.js 22，从项目根目录运行 node 工作台/test/办公配款复核.mjs。
// 只用虚构表和模拟回执。可用 --package 指定可信的、已解压的同版办公取数包。
import assert from 'node:assert/strict';
import {mkdtemp, readFile, realpath, rm, lstat, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {one} from './标准样例.mjs';
import {Papa, unzip} from '../node.mjs';

const args=process.argv.slice(2);
if(args.length && !(args.length===2 && args[0]==='--package' && args[1].trim())){
  throw new Error('用法  node 工作台/test/办公配款复核.mjs [--package 已解压的轻量包目录]');
}
const load=name=>import(args.length ? pathToFileURL(resolve(args[1],'数据准备',name)).href :
  new URL('../../数据准备/'+name,import.meta.url).href);
const {reports}=await load('office-records.mjs');
const {prepare,receive}=await load('office-batch.mjs');
const platforms=['feishu','dingtalk','wecom'];
// B02 本身提供款号。以下五类表不以款号归属每条记录。
const independent=new Set(['B03','D04','S01','L01','L04']);
assert.equal(reports.length,23);
assert.equal(new Set(reports.map(r=>r.id)).size,23);

function target(source,sheet){
  if(source==='feishu')return {source,address:'https://demo.feishu.cn/base/test?table='+sheet+'&view=vewA'};
  if(source==='dingtalk')return {source,address:'DemoBase',sheet};
  return {source,address:'s3_demo',sheet};
}

// 模拟各平台的字段与记录格式。三个编号刻意取不同值，避免错用字段也能通过。
function sample(report,other=false){
  const [headers,values]=Papa.parse(one(report),{skipEmptyLines:true}).data;
  const ids=other ? ['ST009','SKU0097','6990000000003'] : ['ST001','SKU0012','6901000000004'];
  for(const [i,name] of ['款号','SKU编码','条码'].entries()){
    const pos=headers.indexOf(name);
    if(pos>=0)values[pos]=ids[i];
  }
  const data=byId=>Object.fromEntries(headers.map((name,i)=>[byId?'f'+i:name,values[i]]));
  return (source,args)=>{
    if(source==='feishu'){
      const fields=headers.map((field_name,i)=>({field_name,field_id:'f'+i,type:1}));
      return {code:0,data:{has_more:false,...(args[1]==='GET'?{items:fields}:{total:1,items:[{record_id:'rec1',fields:data(false)}]})}};
    }
    if(source==='dingtalk'){
      const fields=headers.map((name,i)=>({name,fieldId:'f'+i,type:'text'}));
      return {ok:true,data:args[1]==='field'?{fields}:{totalCount:1,nextCursor:'',records:[{recordId:'rec1',cells:data(true)}]}};
    }
    assert.equal(source,'wecom');
    const fields=headers.map((field_title,i)=>({field_title,field_id:'f'+i}));
    return {errcode:0,has_more:false,...(args[1]==='fields'?{fields}:{total:1,records:[{record_id:'rec1',values:data(false)}]})};
  };
}

function sheetId(source,args){
  if(source==='feishu')return /\/tables\/([^/]+)\//.exec(args[2])?.[1];
  if(source==='dingtalk')return args[args.indexOf('--table-id')+1];
  return JSON.parse(args[args.indexOf('--json')+1]).sheet_title;
}

async function checkFiles(folder,summary,tables,types,expectedStyle){
  const doc=JSON.parse(await readFile(join(folder,'本批完成.json'),'utf8'));
  const {format,inputs,...saved}=doc;
  assert.equal(format,'ofz-office/1');
  assert.deepEqual(saved,summary);
  assert.equal(inputs.length,tables.length);
  for(const [i,t] of tables.entries()){
    const raw=await readFile(join(folder,'0'+(i+1)+'_'+t.source+'_'+types[i]+'_核对.json'));
    assert.equal(raw.length,inputs[i].size);
    assert.equal(createHash('sha256').update(raw).digest('hex'),inputs[i].sha);
  }
  assert.ok((await stat(join(folder,'核对与标准表.xlsx'))).size>0);
  const files=unzip(await readFile(join(folder,'整理结果','common.zip')));
  const rows=Buffer.from(files['标准记录.jsonl']).toString('utf8').trim().split('\n').map(JSON.parse);
  assert.equal(rows.length,tables.length);
  assert.deepEqual(rows.map(r=>r.表).sort(),[...types].sort());
  assert.deepEqual(rows.filter(r=>r.配款).map(r=>r.配款.款号),summary.bound ? ['ST001'] : []);
  assert.equal(rows.filter(r=>r.未配原因).length,summary.unbound);
  if(types.includes('L02')){
    // 这组只有过款与可选色码主档。能归款，也必须等场次时间核实后才算有效上播。
    assert.equal(rows.find(r=>r.表==='L02').场次待核,'场次待匹配');
    assert.equal(files['款式历程.jsonl'],undefined);
  }
  const masters=rows.filter(r=>r.表==='B02');
  assert.deepEqual(masters.map(r=>r.记录.款号),expectedStyle ? [expectedStyle] : []);
}

async function verify(base,id,primary,anchor,mode,first){
  const own=sample(id),ref=sample('B02',mode==='other');
  const driver={async read(source,args){
    const sheet=sheetId(source,args);
    assert.ok(sheet==='tblMain'||sheet==='tblAnchor');
    const lookup=sheet==='tblAnchor';
    assert.equal(source,lookup?anchor:primary);
    return (lookup?ref:own)(source,args);
  }};
  const tables=[target(primary,'tblMain')],types=[id];
  if(anchor){
    tables.push(target(anchor,'tblAnchor'));
    types.push('B02');
    if(first){tables.reverse();types.reverse()}
  }
  const plan=await prepare({scope:'Trial23',tables},driver);
  assert.deepEqual(plan.tables.map(t=>t.report),types);
  const answer={id:plan.id,confirm:true,remember:false,maps:plan.tables.map(t=>t.proposed)};
  const {folder,summary:s}=await receive(plan,answer,driver,{root:base,demo:true,day:'2026-10-18'});
  assert.equal(dirname(folder),base);
  const eligible=Number(id!=='B02' && !independent.has(id));
  const bound=mode==='match'?eligible:0,unbound=eligible-bound;
  assert.deepEqual([s.demo,s.read,s.kept,s.held,s.skipped,s.folded],[true,tables.length,tables.length,0,0,0]);
  assert.deepEqual([s.bound,s.unbound,s.status],[bound,unbound,unbound||id==='L02'?'review':'ready']);
  assert.equal(s.roles+s.rolesImported,s.styles);
  const style=mode==='other'?'ST009':types.includes('B02')?'ST001':null;
  await checkFiles(folder,s,tables,types,style);
  return s;
}

const temp=await realpath(tmpdir());
const base=await mkdtemp(join(temp,'ofz-sim-'));
let passed=0;
async function run(id,primary,anchor=null,mode='single',first=false){
  try{
    const result=await verify(base,id,primary,anchor,mode,first);
    passed++;
    return result;
  }catch(error){
    console.error('未通过',id,primary,anchor||'单表',mode,first?'色码表在前':'业务表在前');
    throw error;
  }
}
try{
  let single=0,paired=0,unrelated=0;
  for(const {id,name} of reports){
    for(const [i,t] of platforms.entries()){
      single+=(await run(id,t)).unbound;
      if(id==='B02')continue;
      for(const [j,ref] of platforms.entries()){
        paired+=(await run(id,t,ref,'match',i<=j)).bound;
        unrelated+=(await run(id,t,ref,'other',i<=j)).unbound;
      }
    }
    console.log('通过',id,name);
  }
  assert.deepEqual([passed,single,paired,unrelated],[465,51,153,153]);
  console.log('465 组本机模拟通过。单表缺对照 51 组，编号相符时配对 153 组，编号不符时 153 组均未误配。');
  console.log('未连接真实企业账号，未验证企业权限和限流。');
}finally{
  // 只清理本次独占的模拟目录。
  if(dirname(base)===temp && /^ofz-sim-[A-Za-z0-9]{6}$/.test(basename(base)) &&
     !(await lstat(base)).isSymbolicLink() && await realpath(base)===base){
    await rm(base,{recursive:true,maxRetries:2});
  }
}
