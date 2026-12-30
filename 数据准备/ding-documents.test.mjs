import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {XLSX} from '../工作台/node.mjs';
import {choiceFixture} from './office-archive-fixture.mjs';
import {createOffice} from './office-service.mjs';
import {createPicker} from './office-picker.mjs';
import {selectedReader} from './office-choose.mjs';
import fs from 'node:fs/promises';
import childProcess from 'node:child_process';
import timers from 'node:timers/promises';
import {syncBuiltinESMExports} from 'node:module';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {IntakeError} from './transport.mjs';
import {dingWorkbookCommand,loadDingWorkbook} from './office-assets.mjs';
import {personalSpace,documentPage,nodeArgs,dingSheets} from './ding-documents.mjs';

const source='dingtalk',workspaceId='TestWorkspace',profile='Org:User';
const success=data=>({success:true,status:'success',error:{},meta:{},data:{hasMore:false,...data}});
const spaces=success({wikiSpaces:[{workspaceId}]});
const file=(extension,name)=>({nodeId:'private_'+extension,nodeType:'file',extension,name,workspaceId});
const files=[file('axls','虚构款式'),file('able','模拟看板'),file('adoc','虚构文字')];
const folder={nodeType:'folder',nodeId:'private_dir',name:'虚构目录',workspaceId};
const page=success({nodes:files});
function directory(calls,reply=()=>page){
  return selectedReader(async(s,args)=>{
    assert.equal(s,source);
    calls.push(args);
    if(args[0]==='auth')return {authenticated:true,corpId:'Org',userId:'User'};
    if(args[1]==='space'){
      assert.deepEqual(args,['wiki','space','list','--type','myWikiSpace','--format','json']);
      return spaces;
    }
    assert.deepEqual(args.slice(0,5),['wiki','node','list','--workspace',workspaceId]);
    return reply(args);
  },profile);
}
test('我的文档只列当前页，识别表格、文档和上传原表，拒绝冲突或不完整的目录',()=>{
  assert.equal(personalSpace(spaces),workspaceId);
  assert.throws(()=>personalSpace(success({wikiSpaces:[{workspaceId},{workspaceId:'Other'}]})));
  assert.throws(()=>personalSpace(success({wikiSpaces:[{workspaceId}],hasMore:true,nextCursor:'PAGE'})));
  assert.throws(()=>nodeArgs('--other'));
  assert.throws(()=>nodeArgs(workspaceId,'@file'));
  assert.throws(()=>nodeArgs(workspaceId,'','-flag'));
  const nodes=[...files,folder,...['xlsx','xls','csv','tsv'].map(x=>file(x,x)),files[0],
    file('pdf','忽略'),{...files[1],linkSourceInfo:{}},{...files[0],workspaceId:'Other'},{...files[2],isDeleted:true}];
  const result=documentPage(success({nodes}),workspaceId);
  assert.deepEqual(result.entries.map(e=>e.kind),['sheet','aitable','document','folder','xlsx','xls','csv','tsv']);
  assert.equal(result.omitted,4);
  for(const patch of [{hasMore:true},{nextCursor:'orphan'},{returnedCount:9},{partial:true},{error:{message:'private'}},{nodes:null}])
    assert.throws(()=>documentPage(success({nodes:files,...patch}),workspaceId),e=>!e.message.includes('private'));
});
test('从我的文档逐层进入、翻页、去重、返回，旧选项与注入路径不可用',async()=>{
  const calls=[];
  const driver={listOfficeFiles:directory(calls,args=>{
    if(!args.includes('--folder'))return success({nodes:[...files,folder]});
    assert.equal(args[args.indexOf('--folder')+1],folder.nodeId);
    if(args.includes('--cursor')){
      assert.equal(args[args.indexOf('--cursor')+1],'PrivateCursor');
      return success({nodes:files.slice(0,2)});
    }
    return success({nodes:[files[0]],hasMore:true,nextCursor:'PrivateCursor'});
  })};
  const panel=createPicker({driver,source,teamId:'team8',reset(){},allowDocument:false});
  const act=(action,data={})=>panel.action({action,...data});
  assert.deepEqual((await act('state')).tabs[0],{mode:'documents',title:'我的文档'});
  await assert.rejects(act('list',{mode:'recent'}));
  await assert.rejects(act('list',{mode:'documents',folder:folder.nodeId}));
  assert.equal(calls.length,0);
  const list=await act('list',{mode:'documents'});
  assert.equal(calls.length,3);
  assert.equal(list.files[0].disabled,true);
  await assert.rejects(act('choose',{id:list.files[2].id}));
  const sub=await act('choose',{id:list.files[3].id});
  assert.equal(sub.folder,folder.name);
  assert.equal(sub.more,true);
  assert.doesNotMatch(JSON.stringify([sub,list]),/private_|TestWorkspace|PrivateCursor|最近打开/);
  assert.equal((await act('more')).files.length,2);
  const back=await act('up');
  assert.equal(back.folder,undefined);
  assert.equal(back.files.length,4);
  await assert.rejects(act('up'));
  await assert.rejects(act('choose',{id:sub.files[0].id}));
  assert.equal(calls.filter(a=>a[1]==='space').length,1);
  panel.close();
});
test('普通表格逐份确认，账号切换、过期、错误选项、重复确认均拒绝',async()=>{
  let now=0,downloads=0;
  const driver={listOfficeFiles:directory([])};
  const p=createPicker({driver,source,teamId:'team8',reset(){},clock:()=>now,onWorkbook:async()=>{downloads++;return {}}});
  const list=await p.action({action:'list',mode:'documents'});
  const choose=()=>p.action({action:'choose',id:list.files[0].id});
  const confirm=(id,other)=>p.action({action:'confirm',download:false,id,...other});
  const first=await choose();
  assert.equal(first.state,'file');
  assert.notEqual(first.id,list.files[0].id);
  await assert.rejects(confirm(first.id,{download:true}));
  await assert.rejects(confirm(first.id,{key:'other'}));
  await p.action({action:'back'});
  const second=await choose();
  await assert.rejects(confirm(first.id));
  now+=16*60*1000;
  await assert.rejects(confirm(second.id));
  assert.equal(downloads,0);
  await p.action({action:'back'});
  const third=await choose();
  assert.equal((await confirm(third.id)).state,'workbook');
  await assert.rejects(confirm(third.id));
  assert.equal(downloads,1);
  const switched=selectedReader(async()=>({authenticated:true,userId:'Other',corpId:'Org'}),profile);
  await assert.rejects(switched(source,'设计开发','documents',''),/切换/);
});
test('普通钉钉表格与上传的工作簿使用固定导出路径，不接受链接或外部文件名',()=>{
  assert.deepEqual(dingWorkbookCommand('sheet','Sample').args,['sheet','export','--node','Sample','--output','./workbook.xlsx','--format','json']);
  for(const k of ['xlsx','xls','csv','tsv'])assert.deepEqual(dingWorkbookCommand(k,'Sample').args,
    ['drive','download','--node','Sample','--output','./workbook.'+k,'--format','json']);
  for(const k of ['aitable','folder','document','../xlsx'])assert.throws(()=>dingWorkbookCommand(k,'Sample'));
  for(const key of ['--out','@param','https://example.test','./other'])assert.throws(()=>dingWorkbookCommand('sheet',key));
});
async function desktop(t,department){
  const root=await mkdtemp(join(tmpdir(),'ofz-dd-test-'));
  const {driver,calls}=choiceFixture();
  driver.listOfficeFiles=directory([]);
  driver.dingWorkbook=async(item,signal)=>{
    signal.throwIfAborted();
    assert.equal(item.key,files[0].nodeId);
    calls.push([source,'workbook']);
    const book=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['款号','SKU','颜色','尺码'],['A0001','SKU0001','蓝','M']]),'测试子表');
    return {ext:'xlsx',bytes:Buffer.from(XLSX.write(book,{type:'buffer',bookType:'xlsx'}))};
  };
  const service=await createOffice({full:true,desktop:true,driver,root,autoLaunch:false,launch:async()=>{}});
  t.after(async()=>{service.close();await rm(root,{recursive:true,force:true,maxRetries:3})});
  const u=new URL(service.address);
  const act=async(action,data={})=>(await fetch(u.origin+'/local',{method:'POST',headers:{
    'content-type':'application/json',origin:u.origin,'x-office-session':u.hash.slice(1)},body:JSON.stringify({action,...data})})).json();
  async function wait(){
    for(let i=0;i<200;i++){
      const r=await act('state');
      if(!['reading','cleaning','login'].includes(r.state))return r;
      await new Promise(done=>setTimeout(done,15));
    }
    assert.fail('超时');
  }
  await act('connect',{source});assert.equal((await wait()).state,'idle');
  const {picker}=await act('pickDepartment',{department});
  const cmd=(action,args)=>act('picker',{id:picker.id,command:{action,...args}});
  const list=await cmd('list',{mode:'documents'});
  assert.deepEqual(list.files.map(f=>f.format),['sheet','aitable','document']);
  return {list,cmd,calls,act,root,wait,driver};
}
for(const department of ['team8','team7'])test('桌面版 '+department+' 确认一份普通表格后进入原表核对，不自动交付',async t=>{
  const {list,cmd,calls,act,root}=await desktop(t,department);
  const pending=await cmd('choose',{id:list.files[0].id});
  assert.equal(pending.state,'file');
  assert.equal(calls.length,0);
  const before=await readdir(root);
  const result=await cmd('confirm',{id:pending.id,download:false});
  assert.equal(result.state,'workbook',result.error);
  assert.equal(result.task,department==='team8');
  assert.equal(result.view.sheets.length,1);
  assert.deepEqual(await readdir(root),before);
  assert.deepEqual(calls,[[source,'workbook']]);
  assert.equal((await act('state')).state,'idle');
  assert.ok((await cmd('confirm',{id:pending.id,download:false})).error);
});
test('文字文档只在确认后保存选中的正文，不跟随链接，不读取其他表',async t=>{
  const {list,cmd,calls,wait}=await desktop(t,'team8');
  const pending=await cmd('choose',{id:list.files[2].id});
  assert.equal(calls.length,0);
  const r=await cmd('confirm',{id:pending.id,download:false});
  assert.equal(r.state,'reading',r.error);
  const done=await wait();
  assert.equal(done.state,'done',done.hint);
  assert.deepEqual(calls,[[source,'doc']]);
  assert.ok((await readdir(done.folder)).includes('文档_1_钉钉.txt'));
});

test('临时导出失败或取消时不切到整理页，不产生本机交付或重复读取',async t=>{
  const {list,cmd,act,driver,root}=await desktop(t,'team8');
  const before=await readdir(root);
  const choose=()=>cmd('choose',{id:list.files[0].id});
  const confirm=id=>cmd('confirm',{id,download:false});
  let started,finish;
  const start=new Promise(ok=>{started=ok});
  const late=new Promise(ok=>{finish=ok});
  driver.dingWorkbook=async()=>{throw Error('PRIVATE')};
  const failure=await confirm((await choose()).id);
  assert.match(failure.error,/钉钉表格导出/);assert.doesNotMatch(failure.error,/PRIVATE/);
  assert.equal((await cmd('back')).state,'list');
  const picked=await choose();
  driver.dingWorkbook=async()=>{started();return late};
  const request=confirm(picked.id);
  await start;
  assert.ok((await confirm(picked.id)).error);
  assert.equal((await act('cancelPicker')).state,'idle');
  finish({ext:'csv',bytes:Buffer.from('款号,颜色')});
  assert.ok((await request).error);
  const current=await act('state');
  assert.equal(current.state,'idle');assert.ok(!current.preparation.active);
  assert.deepEqual(await readdir(root),before);
});

// 虚构官方命令的回执和文件，不执行平台命令，也不接触现有账号。
function simulateTool(t,dispatch){
  const runs=[];
  t.mock.method(childProcess,'spawn',(exe,args,{cwd})=>{
    assert.equal(exe,'test-only');
    const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),kill(){}});
    runs.push({args,cwd});
    setImmediate(async()=>{
      const {out='',err='',code=0,file}=await dispatch(args);
      if(file)await fs.writeFile(join(cwd,'workbook.xlsx'),file);
      child.stdout.end(out);child.stderr.end(err);child.emit('close',code);
    });
    return child;
  });
  syncBuiltinESMExports();
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()});
  return runs;
}
const sample=()=>{
  const book=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['款号','SKU','颜色','尺码'],['0007','ABC','蓝','L']]),'模拟工作表');
  return Buffer.from(XLSX.write(book,{type:'buffer',bookType:'xlsx'}));
};
const download=(key='DemoFile',sheet)=>loadDingWorkbook('test-only',{},{kind:'sheet',key},profile,new AbortController().signal,sheet);
test('整份表格接受钉钉的文字完成提示或成功 JSON，仍必须核实本次文件并清理',async t=>{
  const file=sample();
  let out;
  const runs=simulateTool(t,()=>({file,out}));
  for(out of ['导出完成: ./workbook.xlsx\r\n','正在导出...\n导出完成：workbook.xlsx',
    '导出任务已提交\n'+JSON.stringify(success({outputPath:'./workbook.xlsx'})),JSON.stringify({outputPath:'workbook.xlsx'})]){
    const data=await download();
    assert.equal(data.ext,'xlsx');
    assert.deepEqual(data.bytes,file);
    const last=runs.at(-1);
    assert.deepEqual(last.args.slice(-2),['--profile',profile]);
    await assert.rejects(fs.stat(last.cwd),{code:'ENOENT'});
  }
  assert.equal(runs.length,4);
});
test('拒绝错误、截断、错误输出路径或无文件的导出，不泄露命令行原文',async t=>{
  let data;
  const file=sample();
  const runs=simulateTool(t,()=>data);
  for(data of [
    {out:'导出完成: ./workbook.xlsx'},
    {out:'导出完成: ../PRIVATE.xlsx',file},
    {out:'PRIVATE\n导出完成: ./workbook.xlsx',file},
    {out:JSON.stringify(success({partial:true})),file},
    {out:JSON.stringify({status:'FAILED',reason:'PRIVATE'}),file},
    {out:JSON.stringify({outputPath:'./PRIVATE.xlsx'}),file},
    {out:'导出完成: ./workbook.xlsx',file:'bad'},
    {code:3,err:JSON.stringify({error:{category:'permission',message:'PRIVATE'}}),file}
  ]){
    await assert.rejects(download(),e=>e instanceof IntakeError&&!e.message.includes('PRIVATE'));
    await assert.rejects(fs.stat(runs.at(-1).cwd),{code:'ENOENT'});
  }
});
test('本机读取和清理短暂被占用时仅重试本机操作，整份表格只导出一次',async t=>{
  const file=sample();
  const runs=simulateTool(t,()=>({file,out:'导出完成: ./workbook.xlsx'}));
  const read=fs.readFile,remove=fs.rm;
  let attempts=0,cleanups=0;
  t.mock.method(fs,'readFile',async(path,...args)=>{
    if(path===join(runs[0].cwd,'workbook.xlsx')&&attempts++===0)throw Object.assign(Error('PRIVATE'),{code:'EBUSY'});
    return read(path,...args);
  });
  t.mock.method(fs,'rm',async(path,...args)=>{
    if(path===runs[0].cwd&&cleanups++===0)throw Object.assign(Error('PRIVATE'),{code:'EPERM'});
    return remove(path,...args);
  });
  syncBuiltinESMExports();
  assert.deepEqual((await download()).bytes,file);
  assert.equal(runs.length,1);
  assert.equal(attempts,2);assert.equal(cleanups,2);
  await assert.rejects(fs.stat(runs[0].cwd),{code:'ENOENT'});
});
test('单张工作表的目录只用平台标识，拒绝重复、异常或不完整的选择',()=>{
  const rows=[{sheetId:'tabA',sheetName:'样衣'},{sheetId:'tabB',name:'款号'}];
  for(const r of [success({sheets:rows}),{success:true,result:rows},{data:{result:{sheets:rows}}}]){
    assert.deepEqual(dingSheets(r).map(s=>s.title),['样衣','款号']);
  }
  for(const patch of [{hasMore:true},{truncated:true},{returnedCount:3},{sheets:[]},{sheets:[rows[0],rows[0]]},
    {sheets:[{sheetId:'--param',name:'忽略'}]},{sheets:[{name:'没有编号'}]}])
    assert.throws(()=>dingSheets(success({sheets:rows,...patch})));
});
test('选中单表后只能用本轮短期选项确认，不能串表、扩大范围或重放',async t=>{
  const {list,cmd,driver,root}=await desktop(t,'team8');
  let calls=0,requested;
  driver.dingSheets=async()=>dingSheets(success({sheets:[{sheetId:'private_tab1',name:'设计'},{sheetId:'private_tab2',name:'样衣'}]}));
  driver.dingWorkbook=async(item,signal,key)=>{
    assert.equal(item.key,files[0].nodeId);
    calls++;requested=key;
    return {ext:'csv',bytes:Buffer.from('款号,颜色,尺码\r\n00127,蓝,M\r\n')};
  };
  const before=await readdir(root);
  const p=await cmd('choose',{id:list.files[0].id});
  assert.ok(p.single);
  const selected=await cmd('sheetList',{id:p.id});
  assert.equal(selected.sheets.length,2);
  assert.doesNotMatch(JSON.stringify(selected),/private_tab/);
  const confirm=(id,sheet)=>cmd('confirm',{id,sheet,download:false});
  assert.ok((await confirm(p.id)).error);
  assert.ok((await confirm(selected.id)).error);
  assert.ok((await confirm(selected.id,'private_tab2')).error);
  const whole=await cmd('whole',{id:selected.id});
  assert.ok(!whole.sheets);
  assert.ok((await confirm(whole.id,selected.sheets[1].id)).error);
  const current=await cmd('sheetList',{id:whole.id});
  assert.ok((await confirm(current.id,selected.sheets[1].id)).error);
  assert.equal(calls,0);
  const result=await confirm(current.id,current.sheets[1].id);
  assert.equal(calls,1);assert.equal(requested,'private_tab2');
  assert.equal(result.state,'workbook',result.error);
  assert.equal(result.view.sheets[0].count,1);
  assert.match(result.title,/样衣/);
  assert.ok((await confirm(current.id,current.sheets[1].id)).error);
  assert.deepEqual(await readdir(root),before);
});
test('单表模式只读显示值，保留前导零，超限不降级，不写临时工作簿',async t=>{
  const csv='款号,颜色,尺码\r\n00127,蓝,M\r\n';
  let data={out:csv};
  const runs=simulateTool(t,()=>data);
  const result=await download('DemoFile','Tab12');
  assert.equal(result.ext,'csv');assert.equal(result.bytes.toString('utf8'),csv);
  assert.deepEqual(runs[0].args,['sheet','export-csv','--node','DemoFile','--sheet-id','Tab12','--value-render-option','formatted_value','--profile',profile]);
  assert.equal(runs[0].cwd,undefined);
  data={code:3,out:csv,err:'PRIVATE'};
  await assert.rejects(download('DemoFile','Tab12'),e=>e instanceof IntakeError&&!e.message.includes('PRIVATE'));
  data={code:0,out:'{"error":{"message":"PRIVATE"}}'};
  await assert.rejects(download('DemoFile','Tab12'),/未返回可核对/);
  await assert.rejects(download('DemoFile','--other'));
  assert.equal(runs.length,3);
});

function sparseBook({extra=false,valid=false}={}){
  const book=XLSX.utils.book_new(),add=(rows,title)=>XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),title);
  add([['PRIVATE_SINGLE']],'单格');
  if(extra){
    add([],'空白');add([['款号',null,'颜色']],'只有表头');
    add([['款号'],['PRIVATE_HIDDEN']],'隐藏');
    XLSX.utils.book_set_sheet_visibility(book,3,XLSX.utils.consts.SHEET_HIDDEN);
  }
  if(valid)add([['款号','颜色','尺码'],['A0001','蓝','M']],'可用');
  return {ext:'xlsx',bytes:Buffer.from(XLSX.write(book,{type:'buffer',bookType:'xlsx',bookSST:true}))};
}
for(const department of ['team8','team7'])test('钉钉 '+department+' 单格工作簿只报数量，留在原文件，补齐后需重新确认',async t=>{
  const {list,cmd,driver,root,act}=await desktop(t,department);
  const before=await readdir(root),valid=driver.dingWorkbook;
  let reads=0;
  driver.dingWorkbook=async()=>{reads++;return sparseBook()};
  const p=await cmd('choose',{id:list.files[0].id});
  const confirm=id=>cmd('confirm',{id,download:false});
  const r=await confirm(p.id);
  assert.equal(r.state,'file',r.error);
  assert.deepEqual(r.missing,{sheets:1,rows:1,cells:1,design:department==='team8'});
  assert.doesNotMatch(JSON.stringify(r),/PRIVATE_SINGLE/);
  assert.notEqual(r.id,p.id);assert.ok((await confirm(p.id)).error);
  assert.equal(reads,1);
  const current=await act('state');
  assert.equal(current.state,'picking');assert.ok(!current.preparation.active);
  assert.deepEqual(await readdir(root),before);
  driver.dingWorkbook=valid;
  assert.equal((await confirm(r.id)).state,'workbook');
  assert.deepEqual(await readdir(root),before);
});
test('钉钉统计无明细的可见工作表，隐藏行值不返回，有可用子表就正常核对',async t=>{
  const {list,cmd,driver}=await desktop(t,'team8');
  driver.dingWorkbook=async()=>sparseBook({extra:true});
  const p=await cmd('choose',{id:list.files[0].id});
  const confirm=id=>cmd('confirm',{id,download:false});
  const r=await confirm(p.id);
  assert.deepEqual(r.missing,{sheets:3,rows:2,cells:3,design:true});
  assert.doesNotMatch(JSON.stringify(r),/PRIVATE/);
  driver.dingWorkbook=async()=>sparseBook({extra:true,valid:true});
  const ready=await confirm(r.id);
  assert.equal(ready.state,'workbook',ready.error);
  assert.equal(ready.view.sheets.length,1);
  assert.equal(ready.view.sheets[0].count,1);assert.ok(!ready.missing);
});
test('钉钉单表缺明细保留所选工作表，不重放旧确认或自动扩大到整份',async t=>{
  const {list,cmd,driver,root}=await desktop(t,'team8');
  const before=await readdir(root),keys=[];
  driver.dingSheets=async()=>dingSheets(success({sheets:[{sheetId:'private_tab1',name:'第一张'},{sheetId:'private_tab2',name:'第二张'}]}));
  driver.dingWorkbook=async(item,signal,key)=>{
    keys.push(key);
    return {ext:'csv',bytes:Buffer.from(keys.length===1?'PRIVATE_SINGLE\r\n':'款号,颜色,尺码\r\n00127,蓝,M\r\n')};
  };
  const p=await cmd('choose',{id:list.files[0].id});
  const s=await cmd('sheetList',{id:p.id});
  const sheet=s.sheets[1].id,confirm=id=>cmd('confirm',{id,sheet,download:false});
  const r=await confirm(s.id);
  assert.equal(r.state,'file',r.error);
  assert.deepEqual(r.missing,{sheets:1,rows:1,cells:1,design:true,selected:sheet});
  assert.doesNotMatch(JSON.stringify(r),/PRIVATE_SINGLE|private_tab/);
  assert.ok((await confirm(s.id)).error);assert.ok((await cmd('confirm',{id:r.id,download:false})).error);
  assert.deepEqual(keys,['private_tab2']);
  const result=await confirm(r.id);
  assert.equal(result.state,'workbook',result.error);
  assert.deepEqual(keys,['private_tab2','private_tab2']);
  assert.deepEqual(await readdir(root),before);
});
test('钉钉损坏的工作簿仍报错，不误报读取成功',async t=>{
  const {list,cmd,driver}=await desktop(t,'team8');
  driver.dingWorkbook=async()=>({ext:'xlsx',bytes:Buffer.from('PRIVATE_CORRUPT')});
  const p=await cmd('choose',{id:list.files[0].id});
  const r=await cmd('confirm',{id:p.id,download:false});
  assert.ok(r.error);assert.ok(!r.missing);assert.doesNotMatch(JSON.stringify(r),/PRIVATE/);
});

for(const permanent of [false,true])test('钉钉临时文件占用超过三秒，'+(permanent?'超时仍阻止预览':'释放后可继续且不重复导出'),async t=>{
  const file=sample(),waits=[];
  const runs=simulateTool(t,()=>({file,out:'导出完成: ./workbook.xlsx'}));
  const remove=fs.rm;
  let attempts=0;
  t.mock.method(timers,'setTimeout',async ms=>{waits.push(ms)});
  t.mock.method(fs,'rm',async(path,...args)=>{
    if(path===runs[0]?.cwd&&(++attempts<=7||permanent))throw Object.assign(Error('PRIVATE'),{code:'EBUSY'});
    return remove(path,...args);
  });
  syncBuiltinESMExports();
  try{
    if(permanent){
      await assert.rejects(download(),e=>e instanceof IntakeError&&/清理钉钉临时副本失败/.test(e.message)&&!e.message.includes('PRIVATE'));
      assert.equal(waits.length,20);
      assert.equal(waits.reduce((n,ms)=>n+ms,0),33100);
    }else{
      assert.deepEqual((await download()).bytes,file);
      assert.deepEqual(waits,[100,200,400,800,1600,2000,2000]);
      await assert.rejects(fs.stat(runs[0].cwd),{code:'ENOENT'});
    }
    assert.equal(runs.length,1);
  }finally{
    for(const {cwd} of runs)await remove(cwd,{recursive:true,force:true});
  }
});
