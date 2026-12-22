// 独立压力演练，不发起平台请求。只生成虚构的色码、设计评审与验货记录。
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {prepare,receive} from './office-batch.mjs';

const tables=[],n=10000;
for(let i=0;i<4;i++)tables.push({source:'feishu',report:'B02',address:'https://demo.feishu.cn/base/mock?table=tbl'+i+'&view=vewA'});
for(let i=0;i<2;i++){
  tables.push({source:'dingtalk',report:'D01',address:'DemoBase',sheet:'sheet'+i});
  tables.push({source:'wecom',report:'C03',address:'s3_demo',sheet:'验货'+i});
}
const number=(tag,i)=>tag+String(i).padStart(7,'0');
let pages=0;
function page(offset){
  pages++;
  return Array.from({length:100},(_,k)=>offset+k);
}
const driver={async read(s,a){
  if(s==='feishu'){
    if(a[1]==='GET')return {code:0,data:{has_more:false,items:['款号','SKU编码','颜色','尺码'].map((field_name,i)=>({field_name,field_id:'f'+i}))}};
    const start=Number(JSON.parse(a[a.indexOf('--params')+1]).page_token||0),base=Number(a[2].match(/tbl(\d)/)[1])*n;
    const items=page(start).map(i=>({record_id:'rec'+i,fields:{款号:number('K',base+i),SKU编码:number('A',base+i),颜色:'藏青',尺码:'M'}}));
    return {code:0,data:{has_more:start+100<n,...(start+100<n?{page_token:String(start+100)}:{}),total:n,items}};
  }
  if(s==='dingtalk'){
    if(a[1]==='field')return {data:{fields:['款号','稿版','过稿时间','评审结果','评审理由'].map((name,j)=>({fieldId:'f'+j,name}))}};
    const start=a.includes('--cursor')?Number(a.at(-1)):0,base=Number(a[a.indexOf('--table-id')+1].at(-1))*n;
    const records=page(start).map(i=>({recordId:'r'+i,cells:{f0:number('K',i+base),f1:'V1',f2:'2026-09-01 09:30',f3:'通过',f4:'袖口合适'}}));
    return {success:true,data:{records,totalCount:n,nextCursor:start+100<n?String(start+100):''}};
  }
  if(a[1]==='fields')return {errcode:0,has_more:false,fields:['仓代号','检验批','SKU编码','实退量','实检量','可复架量'].map((field_title,j)=>({field_title,field_id:'f'+j}))};
  const p=JSON.parse(a.at(-1)),start=Number(p.cursor||0),base=Number(p.sheet_title.at(-1))*n+2*n;
  return {errcode:0,total:n,has_more:start+100<n,...(start+100<n?{next_cursor:String(start+100)}:{}),
    records:page(start).map(i=>({record_id:'r'+i,values:{仓代号:'WH0',检验批:number('B',base+i),SKU编码:number('A',base+i),实退量:5,实检量:5,可复架量:4}}))};
}};
const root=await mkdtemp(join(tmpdir(),'ofz-mcp-stress-'));
try{
  const start=Date.now(),plan=await prepare({scope:'DemoTest',tables},driver);
  assert.equal(pages,0);
  const {summary:s,folder}=await receive(plan,{id:plan.id,confirm:true,remember:false,maps:plan.tables.map(t=>t.proposed)},driver,{root,demo:true,day:'2026-09-30'});
  const {format,inputs,...receipt}=JSON.parse(await readFile(join(folder,'本批完成.json'),'utf8'));
  assert.deepEqual(receipt,s);
  assert.equal(format,'ofz-office/1');
  assert.equal(inputs.length,8);
  console.log('读取',s.read,'可用',s.kept,'待核',s.held,'配款',s.bound,'未配',s.unbound,'页数',pages,'秒',(Date.now()-start)/1000);
  assert.equal(pages,800);
  assert.deepEqual([s.sheets.length,s.read,s.kept,s.held,s.bound,s.unbound,s.roles],[8,80000,80000,0,40000,0,40000]);
  console.log('PASS 仅虚构回执，8 张表、800 页、8 万行与 4 万款全部相符');
}finally{await rm(root,{recursive:true,force:true})}
