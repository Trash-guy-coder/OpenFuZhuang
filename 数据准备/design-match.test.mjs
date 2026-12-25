// 本套使用虚构的款式和记录，不读取用户的历史表格或授权。
import test from 'node:test';
import assert from 'node:assert/strict';
import {join,dirname,basename} from 'node:path';
import {mkdtemp,realpath,rm,mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {XLSX,unzip,workbook} from '../工作台/node.mjs';
import {createPreparation} from './prep-service.mjs';
import {key,checkReceipt} from './prep-model.mjs';
import {designRows,makeDesignData,groupWork,manager,designCounts} from './design-model.mjs';
import {matchStats} from './design-identifiers.mjs';
import {previewLedger,reviewBook,ledgerSelection} from './design-ledger.mjs';
import {mergedData} from './design-workbooks.mjs';
import {cleanDepartment} from './office-department.mjs';
import {publishArchive} from './office-index.mjs';
import {digest} from './office-values.mjs';

const book=tabs=>Buffer.from(workbook(tabs));
const getRows=(buffer,tab)=>XLSX.utils.sheet_to_json(XLSX.read(buffer,{type:'buffer'}).Sheets[tab],{header:1,defval:'',raw:true});
const fake=()=>Date.parse('2026-12-24T08:30Z');
const part=(arr,i=0)=>designRows({id:'F01S0'+(i+1),sheet:i+1,data:arr.map((c,n)=>({c,n:n+1}))},0,{day:'2026-12-24'});
const batch=(...inputs)=>({id:key(),rev:key(),data:makeDesignData(inputs.map(part))});
const preview=(j,csv)=>previewLedger(j,'csv',Buffer.from(csv),fake);
const select=(plan,manual=[])=>({preview:plan.id,confirm:true,sameBrand:true,choices:manual});
const example='品牌,款名,品类,设计人,SKU,颜色,记录编号,原平台标签\n组一,晴,外套,小青,A01,黑,R1,基础款\n组一,晴,外套,小青,A02,白,R2,属性\n组一,晴,外套,阿禾,B01,蓝,R3,属性\n组一,夜,半裙,,,绿,R4,杂项\n组一,云,上衣,小青,C01,黄,R5,属性\n组一,雾,衬衣,,,紫,R6,属性\n';
const ledger='品牌,款号,SKU,颜色,款名,品类,记录编号\n组一,F1,A01,黑,晴,外套,\n组一,F1,A02,白,晴,外套,\n组一,F2,B01,蓝,晴,外套,\n组一,F3,,,夜,半裙,\n组一,F4,,,,,R5\n';
async function folder(t){
  const p=await realpath(tmpdir()),root=await realpath(await mkdtemp(join(p,'ofz-design16-')));
  t.after(async()=>{
    assert.equal(dirname(root),p);assert.match(basename(root),/^ofz-design16-\w+$/);
    await rm(root,{recursive:true,force:true});
  });
  return root;
}
async function setup(t,options={}){
  const root=options.root||await folder(t);
  let current,target;
  const api=await createPreparation({root,clock:fake,launch:async path=>{target=path},...options});
  t.after(()=>api.close());
  const call=async(type,opts={})=>{
    const v=await api.run({type,...opts},{root:join(root,'本机输出')});
    if(v.work)current=v.work;return v;
  };
  const act=(type,args)=>call(type,{id:current.id,rev:current.rev,...args});
  async function accept(id,index=0){
    const v=await call('submit',{id,index,confirm:true});assert.ok(v.delivery.designId,v.delivery.warning);
    await call('designOpen',{id:v.delivery.designId});return v;
  }
  async function start(csv=example,company=false){
    if(company){
      const profile={name:'试运行',id:'',channels:['shop'],origins:['design'],assignments:[{team:'team8',owner:'',report:'DStyle'}]};
      const {board}=await call('configure',{profile,rev:''});
      await call('start',{id:board.company.tasks[0].id,rev:board.rev});
    }else await call('designStart');
    const v=await api.file('csv',Buffer.from(csv));
    assert.ok(!v.sheets[0].why||v.sheets[0].linkable);
    return accept(v.id);
  }
  const sheet=async()=>Buffer.from((await act('designSheet')).bytes,'base64');
  const plan=(csv=ledger)=>api.designFile('match-csv',Buffer.from(csv));
  const link=(v,choices=[])=>act('designLink',{preview:v.id,sameBrand:true,confirm:true,choices});
  const assign=(selected=current.people.map(p=>p.id),extra=false)=>act(extra?'designAppend':'designAssign',{selected,routes:[]});
  const launch=async(kind,task)=>{await act('designLaunch',{kind,task});return target};
  return {api,root,call,act,accept,start,sheet,plan,link,assign,launch,get work(){return current}};
}
test('跨子表唯一 SKU 与已确认转款自动接回，原行保留，两号并存，同款多色同任务',()=>{
  const j=batch([['款号','品牌','SKU','颜色','开发号','转款状态'],['A','示例','SKU1','黑','K','已转款'],['A','示例','SKU2','白','','']],
    [['品牌','SKU','颜色','开发号','设计师'],['示例','SKU1','黑','','甲'],['示例','SKU2','白','','甲'],['示例','','','K','甲'],['示例','','','D','乙']]);
  assert.deepEqual(designCounts(j.data),{total:2,existing:0,done:0,pending:2,noCode:0});
  assert.equal(j.data.styles[0].lines,5);
  assert.deepEqual(matchStats(j.data),{direct:3,auto:3,manual:0,development:1,conflicts:0,missing:0});
  const out=mergedData(j.data);
  assert.equal(out.rows[4].开发号,'K');assert.equal(out.rows[4].款号,'A');assert.equal(out.rows[4].原款号,'');
  assert.equal(out.rows[4].对照行,'F01S01-2');
  assert.equal(out.rows[1].款键,out.rows[2].款键);
  assert.equal(groupWork(j.data,[]).get(manager).length,2);
});
test('无款号原表可直接导入。强依据批量确认，名称与品类相同仍逐行点选，缺号留底',async t=>{
  const m=await setup(t);
  const start=await m.start(example,true);
  assert.deepEqual(m.work.counts,{total:0,noCode:6,done:0,pending:0,existing:0});
  assert.equal(start.board.company.tasks[0].status,'review');
  await assert.rejects(m.assign());
  const log=await m.act('designTrace');
  assert.equal(log.mapping[0].templates.length,6);
  assert.ok(log.mapping[0].templates.every(t=>t.notes.includes('缺少')));
  assert.equal(log.rows.length,6);assert.deepEqual(log.mapping[0].fields.find(v=>v.field==='SKU').cols,[5]);
  assert.doesNotMatch(JSON.stringify(log),/R1|R2|小青|阿禾|基础款/);
  const plan=await m.plan();
  assert.equal(plan.sameBrand,true);
  assert.deepEqual([plan.ready,plan.checkable,plan.blocked],[4,1,1]);
  assert.equal(plan.rows[3].manual,true);
  const v=await m.link(plan);
  assert.deepEqual(v.linked,{applied:4,manual:0,cleared:0});assert.ok(!v.warning);
  assert.deepEqual(m.work.counts,{total:3,noCode:2,done:0,pending:3,existing:0});
  const r=v.board.company.tasks[0].result;
  assert.equal(r.read,6);assert.equal(r.dupe,1);assert.equal(r.design.noCode,2);checkReceipt(r,r);
  await assert.rejects(m.link(plan),/过期|失效/);
  const next=await m.plan();
  assert.equal(next.unchanged,4);
  assert.equal(next.rows.length,2);
  await m.link(next,[next.rows[0].choice]);
  assert.equal(m.work.match.manual,1);
  const report=getRows(await readFile(await m.launch('book')),'逐行标签');
  assert.equal(report[1][3],'F1');assert.equal(report[2][3],'F1');
  assert.equal(report[3][3],'F2');assert.equal(report[4][3],'F3');assert.equal(report[5][3],'F4');assert.equal(report[6][3],'');
  assert.equal(report[4][report[0].indexOf('编号依据')],'同款名和品类线索');
  assert.equal(getRows(await m.sheet(),'编号核对').length,2);
  await m.assign([m.work.people[0].id]);
  assert.deepEqual(m.work.tasks.map(t=>[t.name,t.total]),[['小青',2],['设计经理',2]]);
});
test('品牌不符、编号重叠、颜色尺码冲突、撤销转款、仅同名都不自动匹配',async()=>{
  const j=batch([['品牌','款名','品类','颜色','尺码','SKU','开发号'],['甲','同名','衣','红','L','S1',''],
    ['甲','同名','衣','红','L','S2',''],['甲','同名','衣','红','L','S3',''],['甲','同名','衣','','','',''],
    ['甲','另一件','裤','','','','D1']]);
  await assert.rejects(preview(j,'品牌,款号,SKU\n乙,F1,S1'),/品牌/);
  await assert.rejects(preview(j,'品牌,款号,SKU\n甲,F1,S1\n乙,F1,S2'),/品牌/);
  await assert.rejects(preview(j,'品牌,款号,SKU,手机号\n甲,F1,S1,X'),/人员/);
  await assert.rejects(preview(j,'款号,SKU,SKU\nF1,S1,S2'),/多列/);
  const p=await preview(j,'品牌,款号,SKU,颜色,尺码,款名,品类,开发号,转款状态\n甲,A,S1,蓝,L,同名,衣,,\n甲,B,S2,红,M,同名,衣,,\n甲,A,S3,,,,,,\n甲,B,S3,,,,,,\n甲,C,,,,,,D1,已撤销');
  assert.equal(p.view.ready,0);
  assert.equal(p.view.checkable,0);assert.equal(p.view.blocked,5);
  assert.throws(()=>ledgerSelection(j,p,select(p),fake),/没有/);
  const conflict=batch([['款号','SKU','尺码','设计人'],['A','S1','L','甲'],['B','S1','L','乙'],['','S1','L','甲']]);
  assert.equal(conflict.data.rows[2].blocked,true);
  assert.equal(conflict.data.styles.filter(s=>s.owner).length,0);
  const p2=await preview(conflict,'款号,SKU\nA,S1');
  assert.equal(p2.view.ready,0);
});
test('只认同平台同店且在业务日有效的商品对照，失效日当天不再匹配',async()=>{
  const j=batch([['平台','店铺','平台商品ID','业务日','设计师'],['平台甲','店一','H1','2026-12-12','甲'],
    ['平台甲','店一','H1','2026-12-23','乙'],['平台乙','店一','H1','2026-12-15','丙'],['平台甲','店二','H1','2026-12-12','丁']]);
  const p=await preview(j,'平台,店铺,平台商品ID,生效日,失效日,正式款号\n平台甲,店一,H1,2026-12-12,2026-12-23,A');
  assert.equal(p.view.ready,1);assert.equal(p.view.rows[0].to,'款号 A');assert.equal(p.view.blocked,3);
  assert.equal(p.view.sameBrand,false);
  const b01=await preview(j,'来源,店铺,来源编号,生效日,失效日,款号\n平台甲,店一,H1,2026-12-12,2026-12-23,A');
  assert.equal(b01.view.ready,1);assert.equal(b01.view.rows[0].to,'款号 A');
  assert.throws(()=>ledgerSelection(j,p,{...select(p),sameBrand:false},fake),/品牌/);
  assert.throws(()=>ledgerSelection(j,p,select(p,[p.view.rows[0].choice]),fake),/不能修改/);
  assert.throws(()=>ledgerSelection(j,p,select(p),()=>fake()+600000),/过期/);
});
test('本批核对表只列空号，自动定位保留前导零。跨批、错行、缺凭证、伪造候选均拦截',async t=>{
  const m=await setup(t);await m.start();
  const original=await m.sheet();
  const rows=getRows(original,'编号核对');
  assert.equal(rows.length,7);assert.equal(rows[0][10],'正式款号');
  const xml=Buffer.from(unzip(original)['xl/worksheets/sheet1.xml']).toString('utf8');
  assert.match(xml,/min="11"[^>]+style="4"/);assert.match(xml,/min="14"[^>]+hidden="1"/);
  const filled=rows.map(r=>r.slice());filled[1][10]='00107';
  const check=arr=>m.api.designFile('match-xlsx',book({编号核对:arr}));
  await assert.rejects(check(filled),/凭证/);
  filled[1][12]='档案册第 1 页';filled[2][10]='00107';filled[2][12]='档案册第 2 页';
  const bad=filled.map(r=>r.slice());[bad[1][13],bad[2][13]]=[bad[2][13],bad[1][13]];
  await assert.rejects(check(bad),/本批|当前批次/);
  const other=await setup(t);await other.start();
  await assert.rejects(other.api.designFile('match-xlsx',book({编号核对:filled})),/当前批次/);
  let plan=await check(filled);
  assert.equal(plan.ready,2);assert.equal(plan.skipped,4);
  await assert.rejects(m.link(plan,[key()]),/修改/);
  plan=await check([filled[0],...filled.slice(1).reverse()]);
  await m.link(plan);
  assert.equal(m.work.counts.total,1);assert.equal(m.work.counts.noCode,4);
  const audit=JSON.parse(await readFile(join(await m.launch('result'),'款式清洗.json')));
  assert.equal(audit.styles[0].款号,'00107');assert.equal(audit.rows[0].凭证位置,'档案册第 1 页');
  assert.equal(audit.rows[0].台账摘要,audit.history[0].stamp);
  assert.equal(audit.rows[0].款键,audit.rows[1].款键);
  assert.doesNotMatch(JSON.stringify(audit),/小青|阿禾|OFZ16\.|R1|基础款/);
});
test('编号补充后只派新增款，经理补表不覆盖，旧任务可交回，多选和版本可追溯',async t=>{
  const m=await setup(t);await m.start();
  await m.link(await m.plan('品牌,记录编号,款号\n组一,R1,F1\n组一,R4,F3'));
  await m.assign();
  const first=m.work.tasks,firstFile=await readFile(await m.launch('task',first[0].id));
  const repeated=await m.assign();assert.equal(repeated.reused,true);
  assert.deepEqual(m.work.tasks,first);
  const v=await m.plan('品牌,记录编号,款号\n组一,R2,F1\n组一,R5,F4\n组一,R6,F5');
  await m.link(v);assert.equal(m.work.unassigned,2);
  assert.equal(m.work.counts.total,4);assert.equal(m.work.match.auto,5);
  await assert.rejects(m.assign(),/补充/);
  await m.assign([m.work.people[0].id],true);
  const items=m.work.tasks;
  assert.equal(items.length,4);assert.deepEqual(items.slice(0,2),first);
  assert.equal(new Set(items.map(t=>t.file)).size,4);
  assert.deepEqual(await readFile(await m.launch('task',first[0].id)),firstFile);
  await assert.rejects(m.assign([],true),/补派/);
  const data=getRows(firstFile,'款式打标');data[1][4]='质感款、图案款';
  const submission=book({款式打标:data});
  const inbox=await m.api.designFile('return',submission);
  await m.act('designAccept',{selections:[inbox.id]});
  await assert.rejects(m.api.designFile('return',submission));
  const task=first[1].id;
  const rows=(await m.act('designRows',{task})).rows;
  await m.act('designSave',{task,updates:[{id:rows[0].id,labels:['基础款']}]});
  const results=JSON.parse(await readFile(join(await m.launch('result'),'款式清洗.json')));
  for(const r of results.rows.slice(0,2)){
    assert.deepEqual(r.款式标签,['图案款','质感款']);assert.equal(r.任务代号,first[0].id);
    assert.equal(r.标签版本,1);assert.equal(r.交回方式,'交回表');assert.equal(r.提交人代号,'');assert.equal(r.合并时间,new Date(fake()).toISOString());
  }
  assert.equal(results.rows[3].标签版本,2);assert.equal(results.rows[3].交回方式,'本机点选');
  assert.equal(results.rows[3].任务归属,'设计经理');
  await m.link(await m.plan('品牌,记录编号,款号\n组一,R3,F2'));
  const final=JSON.parse(await readFile(join(await m.launch('result'),'款式清洗.json')));
  assert.equal(final.version,2);assert.deepEqual(final.rows.slice(0,2),results.rows.slice(0,2));
  assert.equal(m.work.counts.done,2);
  const same=await m.start();
  assert.equal(same.delivery.reused,true);assert.equal(m.work.counts.done,2);
  assert.deepEqual(m.work.tasks.map(t=>t.id),items.map(t=>t.id));
  assert.equal((await m.call('designList')).jobs[0].sourceKey,undefined);
});
async function mockArchive(root,source='feishu'){
  const folder=join(root,'资料_设计开发_20261224_'+key().slice(0,10));
  await mkdir(folder);
  const fields=['品牌','款名','品类','颜色','款图'].map((name,i)=>({id:'c'+i,name,type:'text',kind:'text'}));
  const table={source,number:1,title:'虚构设计表',audit:{reported:6,pages:1,groups:1},whole:true,identity:['','颜色',''],fields,excluded:0,available:fields.length,rows:[]};
  for(let i=1;i<=6;i++){
    const values={品牌:'示例',款名:'款'+i,品类:'外套',颜色:'色'+i,款图:''};
    const item={order:i,id:'rec'+i,values,keys:['',values.颜色,''],basis:'原行',relations:[],links:[],
      tags:[{column:'资料分类',label:'平台标签'},{column:'来源',label:'图案款'}],
      assets:[{column:'款图',name:'示意'+i+'.png',size:3,state:'仅保存索引'}],
      issues:[{column:'款图',reason:'附件缺少可核对的款号，保留原行关联'}]};
    if(i===3)item.issues.push({column:'款图',reason:'另一个问题'});
    table.rows.push(item);
  }
  const clean=await cleanDepartment(folder,[table],'Batch_private','team8');
  assert.deepEqual([clean.summary.standardRows,clean.summary.basicRows,clean.summary.numbering.missing],[0,6,6]);
  assert.equal(clean.design.styles.length,0);
  await publishArchive(folder,[table],'Batch_private',false,null,{source,ignored:0},clean);
  return folder;
}
for(const source of ['feishu','dingtalk','wecom'])test(source+' 本机归档接续，原件保留，凭唯一记录号核对，旧位置只候选，原标签和其他待核不丢失',async t=>{
  const root=await folder(t),path=await mockArchive(root,source);
  const m=await setup(t,{root,selectFolder:async()=>path});
  const lib=await readFile(join(path,'资料库.json'));
  const a=await m.call('chooseArchive');
  assert.equal(a.archive.read,6);assert.equal(a.archive.selected,6);
  assert.doesNotMatch(JSON.stringify(a.archive),/rec1|款1|虚构|平台标签/);
  const opened=await m.accept(a.archive.id);
  assert.equal(opened.delivery.receipt.basic,6);assert.notEqual(opened.delivery.folder,path);
  assert.equal(m.work.counts.noCode,6);assert.equal(m.work.tasks.length,0);
  const old=book({编号核对:[['仅核对'],['说明'],[''],[''],[''],['子表','读取序号','基础表行号','附件页行号','待核页行号','正式款号','开发号','凭证位置'],
    [1,2,3,3,3,'A','','台账第 2 行']]});
  const prev=await m.api.designFile('match-xlsx',old);
  assert.equal(prev.ready,0);assert.equal(prev.checkable,1);assert.equal(prev.rows[1].manual,true);
  const p=await m.plan('记录编号,正式款号,品牌\nrec1,A,示例\nrec2,A,示例\nrec3,B,示例');
  assert.equal(p.ready,3);assert.equal(p.sameBrand,true);
  assert.deepEqual(p.rows.map(r=>r.assetLines),[[2],[3],[4],[5],[6],[7]]);
  const v=await m.link(p);
  assert.deepEqual(v.linked,{applied:3,manual:0,cleared:3});
  assert.deepEqual(m.work.counts,{total:2,existing:0,done:0,pending:2,noCode:3});
  assert.equal(v.delivery.receipt.issues,4);checkReceipt(v.delivery.receipt,v.delivery.receipt);
  const out=JSON.parse(await readFile(join(await m.launch('result'),'款式清洗.json')));
  assert.equal(out.rows[0].附件索引行,'2');assert.equal(out.rows[0].款键,out.rows[1].款键);
  assert.equal(out.rows[0].原平台标签索引行,'2、3');
  assert.equal(out.rows[2].原待核索引行,'4、5');
  assert.doesNotMatch(JSON.stringify(out),/"平台标签"|图案款|rec1/);
  await m.assign([]);assert.equal(m.work.tasks.length,1);assert.equal(m.work.tasks[0].total,2);
  const previous=m.work.id;
  const again=await m.call('chooseArchive');
  assert.equal((await m.accept(again.archive.id)).delivery.reused,true);assert.equal(m.work.id,previous);
  assert.deepEqual(await readFile(join(path,'资料库.json')),lib);
});
test('归档文件缺失、被改动、由页面任意提交本机路径均不能接续',async t=>{
  const root=await folder(t),path=await mockArchive(root);
  const m=await setup(t,{root,selectFolder:async()=>path});
  await assert.rejects(m.call('chooseArchive',{path}));
  const {archive}=await m.call('chooseArchive');
  await writeFile(join(path,'资料索引.xlsx'),'原件有变');
  await assert.rejects(m.accept(archive.id),/完整/);
  await assert.rejects(m.call('chooseArchive'),/完整/);
  assert.equal((await m.call('designList')).jobs.length,0);
});
test('选择交经理与未填写分开。交回表不能覆盖经理处理，保留退回任务与处理时间',async t=>{
  const m=await setup(t),staff=await setup(t);
  await m.start('款号,设计师\nA,小青\nB,小青\nC,小青');await m.assign();
  const id=m.work.tasks[0].id;
  const own=await readFile(await m.launch('task',id));
  const inbox=await staff.api.designFile('inbox',own);
  const [a,b,c]=inbox.rows;
  const made=await staff.call('designReturn',{id:inbox.id,updates:[{id:a.id,handBack:true},{id:b.id,labels:['基础款']}]});
  assert.equal(made.returned,1);assert.equal(made.done,1);
  const handed=Buffer.from(made.bytes,'base64'),item=await m.api.designFile('return',handed);
  assert.equal(item.count,1);assert.equal(item.returned,1);
  await assert.rejects(m.act('designAccept',{selections:[item.id],verified:[key()]}));
  const out=await m.act('designAccept',{selections:[item.id],verified:[item.id]});
  assert.equal(out.merged,1);assert.equal(m.work.counts.pending,2);assert.equal(m.work.returned,1);
  assert.equal((await m.act('designRows',{task:manager})).rows[0].id,a.id);
  await assert.rejects(m.act('designSave',{task:id,updates:[{id:a.id,labels:['图案款']}]}),/经理/);
  await assert.rejects(m.act('designSave',{task:manager,updates:[{id:c.id,labels:['基础款']}]}));
  await m.act('designSave',{task:manager,updates:[{id:a.id,labels:['图案款','结构款']}]});
  assert.equal(m.work.counts.pending,1);assert.equal(m.work.returned,0);
  await assert.rejects(m.api.designFile('return',handed),/已经合并/);
  const result=JSON.parse(await readFile(join(await m.launch('result'),'款式清洗.json')));
  assert.equal(result.rows[0].退回原任务,id);assert.equal(result.rows[0].标签来源,'设计经理');
  assert.deepEqual(result.rows[0].款式标签,['图案款','结构款']);assert.deepEqual(result.rows[2].款式标签,[]);
  assert.equal(result.rows[0].标签版本,2);
  assert.equal(result.rows[1].提交人代号,'设计人01');
  assert.equal(result.rows[1].提交人核对,'经理已核对交回人');
  assert.equal(result.rows[0].提交人代号,'');assert.equal(result.rows[0].提交人核对,'未核对交回人');
  assert.doesNotMatch(JSON.stringify(result),/小青/);
});
test('正式号与独立开发号分开，不因同列、同名或同一 SKU 擅自认定已转款。转款生效方可整组接回',async t=>{
  const m=await setup(t);
  await m.start('品牌,款名,款号,开发号,SKU,设计人\n样例,秋衣,AA,K1,S1,甲\n样例,秋衣,,K1,S1,甲\n样例,秋衣,,K1,,甲\n样例,半裙,,K2,,乙\n样例,风衣,,K3,,甲');
  assert.equal(m.work.counts.total,4);
  const unconfirmed=await m.plan('品牌,开发号,正式款号\n样例,K1,AA');
  assert.equal(unconfirmed.ready,0);assert.equal(unconfirmed.checkable,2);
  await assert.rejects(m.link(unconfirmed,[unconfirmed.rows[0].choice]),/拆/);
  const p=await m.plan('品牌,开发号,正式款号,转款状态,转款确认日\n样例,K1,AB,已确认,2026-12-01\n样例,K2,CC,已转款,2036-01-01\n样例,K3,F1,已确认,2026-12-01\n样例,K3,F2,转款撤销,2026-12-02');
  assert.equal(p.ready,0);assert.equal(p.checkable,0);
  const ok=await m.plan('品牌,来源,来源编号,款号,店铺,生效日,失效日\n样例,开发转款,K1,AA,,2026-01-02,\n样例,已确认开发号,K2,SK-05,,2026-12-01,\n样例,开发转款,K3,TT,,2026-01-01,2026-12-24');
  assert.equal(ok.ready,3);assert.equal(ok.blocked,1);
  await m.link(ok);
  assert.equal(m.work.counts.total,3);
  const r=JSON.parse(await readFile(join(await m.launch('result'),'款式清洗.json')));
  assert.equal(r.rows[0].款键,r.rows[1].款键);assert.equal(r.rows[2].款键,r.rows[0].款键);
  assert.equal(r.rows[3].款号,'SK-05');assert.equal(r.rows[3].原开发号,'K2');assert.equal(r.rows[3].开发号,'K2');
  assert.equal(r.rows[4].款号,'');assert.equal(r.rows[4].开发号,'K3');
  await m.assign();
  const locked=await m.plan('品牌,开发号,正式款号,转款状态\n样例,K3,FF,已确认');
  assert.equal(locked.ready,0);assert.equal(locked.locked,1);
});
test('记录编号不唯一、同 SKU 不同颜色、有冲突的强依据隔离。附件相同与货号相同只给线索',async()=>{
  const sha='a'.repeat(64);
  const j=batch([['款名','品类','记录编号','SKU','颜色','附件摘要','货号'],
    ['甲','衣','A','','白','',''],['乙','裙','A','','红','',''],['丙','裤','','S1','白','',''],['丁','裤','','S1','红','',''],
    ['戊','衣','B','S2','','',''],['己','衣','','','',sha,''],['庚','衣','','','','','Q7']]);
  const p=await preview(j,'记录编号,款号,SKU,附件摘要\nA,F1,,\n,F2,S1,\nB,F3,,\n,F4,S2,\n,F5,,'+sha+'\n,Q7,,');
  assert.equal(p.view.ready,0);assert.equal(p.view.blocked,5);assert.equal(p.view.checkable,2);
  assert.equal(p.view.rows[5].manual,true);assert.equal(p.view.rows[6].manual,true);
  assert.doesNotMatch(JSON.stringify(p.view),/a{64}/);
});
test('原有已派任务不被冲突的设计人覆盖，可同时放行另一款',async t=>{
  const m=await setup(t);
  await m.start('款号,设计人,记录编号\n甲,小青,R1\n,小梅,R2\n,小雨,R3');
  await m.assign();
  const orig=m.work.tasks[0];
  const p=await m.plan('款号,记录编号\n甲,R2\n乙,R3');
  assert.equal(p.blocked,1);assert.equal(p.ready,1);
  assert.match(p.rows[0].why,/设计人冲突/);
  await m.link(p);
  assert.deepEqual(m.work.tasks[0],orig);
  assert.equal(m.work.unassigned,1);assert.equal(m.work.counts.noCode,1);
});
test('仅有 SKU 的原表可以直接选台账，独立重启复用本批，单文件关联附表不包含其他商品表',async t=>{
  const m=await setup(t);
  await m.start('SKU,颜色\n0013,白\n0014,黄');
  const v=await m.plan('SKU,正式款号,颜色\n0013,SK-007,白\n0014,SK-007,黄');
  assert.equal(v.ready,2);assert.equal(v.sameBrand,false);
  await m.link(v);assert.equal(m.work.counts.total,1);
  await m.call('designStart');
  const data=await m.api.file('xlsx',book({原款:[['SKU','ERP款式编码','设计师'],['X1','001','甲']],
    附表:[['SKU','色名'],['X1','白']],其他:[['SKU','色名'],['X2','灰']]}));
  assert.equal(data.sheets[1].linkable,true);
  assert.match(data.sheets[2].why,/跳过/);
  const next=await m.accept(data.id,-1);
  assert.equal(next.delivery.receipt.read,2);assert.equal(next.delivery.receipt.dupe,1);
  assert.equal(m.work.match.auto,1);
});
test('同一批重复提交不新建分工，双窗口争用后只保留一次结果',async t=>{
  const root=await folder(t);
  const one=await setup(t,{root}),two=await setup(t,{root});
  const attempts=await Promise.allSettled([one.start(),two.start()]);
  assert.ok(attempts.some(v=>v.status==='fulfilled'));
  for(const r of attempts)if(r.status==='rejected')assert.match(r.reason.message,/另一个窗口正在修改任务/);
  await one.start();await two.start();
  assert.equal(one.work.id,two.work.id);
  assert.equal((await one.call('designList')).jobs.length,1);
  assert.equal((await readdir(join(root,'本机输出'))).length,1);
});
