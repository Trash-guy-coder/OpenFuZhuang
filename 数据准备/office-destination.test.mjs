import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,readdir,realpath,rename,rm,symlink,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {createOffice} from './office-service.mjs';
import {choiceFixture} from './office-archive-fixture.mjs';
import {exercise,prepare,receive,rootDir} from './office-batch.mjs';
import {checkDestination,readDestination,changeDestination} from './office-destination.mjs';

async function directories(t){
  const parent=await realpath(tmpdir()),base=await mkdtemp(join(parent,'ofz-destination-'));
  const root=join(base,'设置'),out=join(base,'设计 & 款图'),saved=join(root,'保存位置.local.json');
  t.after(async()=>{
    assert.equal(dirname(base),parent);
    assert.equal(await realpath(base),base);
    await rm(base,{recursive:true,force:true});
  });
  await mkdir(out);
  return {base,root,out,saved};
}
async function launch(t,root,selectFolder,full=true){
  const {calls,driver}=choiceFixture();
  const service=await createOffice({root,full,autoLaunch:false,driver,selectFolder});
  t.after(()=>service.close());
  const u=new URL(service.address);
  const act=async(action,data={})=>{
    const res=await fetch(u.origin+'/local',{method:'POST',headers:{'content-type':'application/json',origin:u.origin,
      'x-office-session':u.hash.slice(1)},body:JSON.stringify({action,...data})});
    return res.json();
  };
  async function wait(state){
    for(let i=0;i<240;i++){
      const r=await act('state');
      if(r.state===state)return r;
      if(r.state==='error')assert.fail(r.hint);
      await new Promise(next=>setTimeout(next,15));
    }
    assert.fail('没有到达 '+state);
  }
  async function preview(){
    await act('connectFeishuUser',{source:'feishu'});await wait('idle');
    const {picker}=await act('pickDepartment',{department:'team8'});
    const pane=(action,data={})=>act('picker',{id:picker.id,command:{action,...data}});
    const list=await pane('list',{mode:'recent'});
    const result=await pane('choose',{id:list.files[0].id});
    assert.equal(result.state,'confirm');
    return {confirm:()=>pane('confirm',{id:result.id,download:true}),current:()=>pane('state'),id:result.id};
  }
  return {service,act,wait,preview,calls};
}
test('桌面只接受系统选择的目录，取消不改路径，重启沿用，恢复默认不移动旧文件',async t=>{
  const {root,out,saved}=await directories(t);
  let n=0;
  const first=await launch(t,root,async path=>{
    assert.equal(path,n?out:root);
    return ++n===1?out:null;
  });
  assert.equal((await first.act('init')).root,root);
  assert.ok((await first.act('selectFolder',{path:out})).error);
  assert.ok((await first.act('resetFolder',{root:out})).error);
  assert.equal(n,0);
  const choice=await first.act('selectFolder');
  assert.deepEqual(choice.saveLocation,{custom:true,unavailable:false,temporary:false});
  assert.equal(choice.root,out);
  const cancel=await first.act('selectFolder');
  assert.ok(cancel.cancelled);
  assert.equal(cancel.root,out);
  assert.deepEqual(JSON.parse(await readFile(saved,'utf8')),{format:'ofz-destination/1',folder:out});
  assert.equal(first.service.status().root,undefined);
  assert.equal(first.service.status().saveLocation,undefined);
  first.service.close();
  const next=await launch(t,root,async()=>null);
  assert.equal((await next.act('init')).root,out);
  await writeFile(join(out,'旧结果.txt'),'旧批次');
  assert.equal((await next.act('resetFolder')).root,root);
  assert.deepEqual(await readDestination(root),{root,custom:false,unavailable:false});
  assert.equal(await readFile(join(out,'旧结果.txt'),'utf8'),'旧批次');
});
test('移动盘失效时保留确认页，重新选择后只在新位置生成整个资料包',async t=>{
  const {root,out,base}=await directories(t);
  const moved=join(base,'第二个位置');
  let location=out;
  const {act,wait,preview,calls,service}=await launch(t,root,async()=>location);
  const sheet=await preview();
  assert.equal((await act('selectFolder')).root,out);
  assert.equal(await realpath(out),out);
  assert.equal(dirname(moved),base);
  await rename(out,moved);
  const blocked=await sheet.confirm();
  assert.ok(blocked.error&&blocked.saveLocation.unavailable);
  assert.equal((await sheet.current()).id,sheet.id);
  assert.equal((await act('state')).state,'picking');
  assert.ok(!calls.some(c=>c[1]==='records'));
  assert.ok((await readDestination(root)).unavailable);
  await assert.rejects(()=>rootDir(out,true));
  await assert.rejects(()=>realpath(out),{code:'ENOENT'});
  location=moved;
  assert.equal((await act('selectFolder')).root,moved);
  assert.equal((await sheet.confirm()).state,'reading');
  const result=await wait('done');
  assert.equal(dirname(result.folder),moved);
  const names=await readdir(result.folder);
  for(const file of ['查看本批资料.html','资料索引.xlsx','资料库.json','附件','部门清洗'])assert.ok(names.includes(file),file);
  assert.deepEqual(await readdir(root),['保存位置.local.json']);
  assert.ok((await act('resetFolder')).error);
  assert.ok(!JSON.stringify(service.status()).includes('第二个位置'));
});
test('选目录期间不接受第二次选择或确认读取，关闭会取消系统对话框并丢弃迟到结果',async t=>{
  const {root,out,saved}=await directories(t);
  let start,finish;
  const entered=new Promise(resolve=>{start=resolve});
  const pending=new Promise(resolve=>{finish=resolve});
  const {act,preview,service}=await launch(t,root,async(_,signal)=>{start(signal);return pending});
  const sheet=await preview();
  const req=act('selectFolder').catch(()=>null);
  const signal=await entered;
  assert.ok((await act('resetFolder')).error);
  assert.ok((await act('selectFolder')).error);
  assert.ok((await sheet.confirm()).error);
  assert.equal((await sheet.current()).id,sheet.id);
  service.close();
  assert.equal(signal.aborted,true);
  finish(out);
  await req;
  await assert.rejects(()=>realpath(saved),{code:'ENOENT'});
  assert.deepEqual(await readdir(out),[]);
});
test('无效偏好不静默回退，不读取网络路径、项目目录、普通文件或目录链接，设置不可写仍能使用本批位置',async t=>{
  const {base,root,out,saved}=await directories(t);
  await mkdir(root);await writeFile(saved,'{}');
  assert.ok((await readDestination(root)).unavailable);
  const ref=join(base,'指向其他位置');
  await symlink(out,ref,process.platform==='win32'?'junction':'dir');
  try{
    for(const path of ['.',process.cwd(),saved,ref,'//server/share','\\\\server\\share',new URL('/abc','file:/').href,'a\nb']){
      await assert.rejects(()=>checkDestination(path),/保存位置不可用/);
    }
  }finally{await unlink(ref)}
  const current={root,custom:false,unavailable:false};
  const next=await changeDestination(saved,current,async()=>out,new AbortController().signal);
  assert.equal(next.root,out);
  assert.equal(next.temporary,true);
  assert.equal(await readFile(saved,'utf8'),'{}');
  const app=await launch(t,root,async()=>null);
  assert.ok((await app.act('init')).saveLocation.unavailable);
  assert.equal((await app.act('resetFolder')).saveLocation.unavailable,false);
});
test('其他读取方式沿用所选目录，选表偏好仍保存在个人设置目录，普通 MCP 不提供更换位置',async t=>{
  const {root,out}=await directories(t);
  const {input,driver}=exercise();
  const plan=await prepare(input,driver);
  const result=await receive(plan,{id:plan.id,maps:plan.tables.map(t=>t.proposed),confirm:true,remember:true},
    driver,{root:out,settingsRoot:root,existingRoot:true});
  assert.equal(dirname(result.folder),out);
  assert.equal(result.remembered,true);
  assert.deepEqual(await readdir(root),['选表范围.local.json']);
  assert.equal((await readdir(out)).length,1);
  const {act}=await launch(t,root,async()=>out,false);
  assert.equal((await act('init')).saveLocation,undefined);
  assert.ok((await act('selectFolder')).error);
});
