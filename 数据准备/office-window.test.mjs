import test from 'node:test';
import assert from 'node:assert/strict';
import {launchDesktop,desktopInstance} from './office-window.mjs';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,readFile,readdir,realpath,rm,writeFile} from 'node:fs/promises';
import {join,dirname,basename} from 'node:path';
import {tmpdir} from 'node:os';

test('Windows 连点快捷方式排队置前同一工作台，结束后能重新启动',{skip:process.platform!=='win32'},async t=>{
  const id=randomUUID(),primary=await desktopInstance(id);
  t.after(()=>primary?.release());
  let focused=0;
  assert.ok(primary);
  assert.equal(await desktopInstance(id),null);
  primary.bind(()=>{focused++});
  assert.equal(focused,1);
  assert.equal(await desktopInstance(id),null);
  assert.equal(focused,2);
  primary.release();
  const next=await desktopInstance(id);assert.ok(next);next.release();
});

async function setup({missing=false,early=false,fail=false,onLaunchError}={}){
  const seen=[],hooks={};
  const control=await launchDesktop({
    instance:{bind(fn){hooks.reopen=fn},release(){}},
    async createOffice(config){
      Object.assign(hooks,config);
      return {address:'local',status:()=>({state:'idle'}),close:()=>seen.push('closed')};
    },
    schedule(fn){hooks.late=fn;return {}},
    onLaunchError,onReady:()=>seen.push('visible'),
    async start(address,{onExit}){
      assert.equal(address,'local');hooks.exit=onExit;
      if(missing)return;
      seen.push('independent');
      if(early)onExit(1);
      return {activate:restore=>seen.push(restore?'restore':'focus')};
    },
    async openLocal(address){
      assert.equal(address,'local');seen.push('default');
      if(fail)throw Error();
    }
  });
  return {seen,hooks,control};
}
test('首帧慢或被遮挡只唤起当前窗口，收到可见回执后不重复拉起',async()=>{
  const {seen,hooks,control}=await setup();
  hooks.late();hooks.onVisible();hooks.late();hooks.onVisible();
  await hooks.onAuthorized();
  hooks.exit(1);control.close();hooks.late();
  assert.deepEqual(seen,['independent','focus','visible','restore','closed']);
});
test('再次启动时恢复原最小化窗口，关掉本批后不再置前',async()=>{
  const {seen,hooks,control}=await setup();
  hooks.onVisible();await hooks.reopen();control.close();await hooks.reopen();
  assert.deepEqual(seen,['independent','visible','restore','closed']);
});
test('用户关掉加载中的窗口不会被重新打开，退出后也不会切前台',async()=>{
  for(const [code,signal] of [[0,null],[null,'SIGTERM']]){
    const {seen,hooks}=await setup();
    hooks.exit(code,signal);hooks.late();await hooks.onAuthorized();
    assert.deepEqual(seen,['independent','closed']);
  }
});
test('结束本批后，迟到的可见回执或退出事件不会切换窗口或再开一页',async()=>{
  const {seen,hooks,control}=await setup();
  hooks.onClosed();hooks.late();hooks.onVisible();await hooks.onAuthorized();hooks.exit(1);control.close();
  assert.deepEqual(seen,['independent']);
});
test('独立窗口无法启动或显示前崩溃，只回退一次，默认浏览器也失败时关闭服务',async()=>{
  for(const opts of [{missing:true},{early:true},{}]){
    const {seen,hooks}=await setup(opts);
    hooks.exit(1);hooks.exit(1);hooks.late?.();await hooks.onAuthorized();
    assert.deepEqual(seen,opts.missing?['default']:['independent','default']);
  }
  await assert.rejects(setup({missing:true,fail:true}));
});

test('默认浏览器同步或延后失败均能诊断，服务只关闭一次',async()=>{
  await assert.rejects(setup({missing:true,fail:true}),{code:'OFZ_BROWSER'});
  const failures=[];
  const {seen,hooks,control}=await setup({fail:true,onLaunchError:e=>failures.push(e.code)});
  hooks.exit(1);hooks.exit(1);
  await new Promise(resolve=>setImmediate(resolve));
  control.close();
  assert.deepEqual(failures,['OFZ_BROWSER']);
  assert.deepEqual(seen,['independent','default','closed']);
});

// 启动入口在隔离的临时应用目录运行，不读取个人看板，也不唤起真实浏览器。
async function sandbox(t){
  const base=await realpath(tmpdir()),root=await mkdtemp(join(base,'ofz-start-'));
  t.after(async()=>{
    assert.equal(dirname(root),base);
    assert.match(basename(root),/^ofz-start-\w{6}$/);
    assert.equal(await realpath(root),root);
    await rm(root,{recursive:true,maxRetries:3});
  });
  const home=join(root,'PrivateUser'),temp=join(home,'temp'),app=join(root,'虚构工作室 & 样表');
  await mkdir(temp,{recursive:true});await mkdir(app);
  const env={TEMP:temp,TMP:temp,TMPDIR:temp,USERPROFILE:home,HOME:home};
  for(const k of ['SystemRoot','WINDIR','ComSpec'])if(process.env[k])env[k]=process.env[k];
  const run=(exe,args,extra={})=>spawnSync(exe,args,{cwd:app,env:{...env,...extra},windowsHide:true,
    input:'\n',encoding:'utf8',timeout:15000});
  async function verify(result,reason,hint,dir=temp){
    assert.ifError(result.error);
    assert.equal(result.status,1);
    const output=result.stdout+result.stderr;
    assert.match(output,hint);
    const files=(await readdir(dir)).filter(name=>/^OpenFuZhuang-start-[a-f0-9]+\.txt$/.test(name));
    assert.equal(files.length,1);
    const log=await readFile(join(dir,files[0]),'utf8');
    assert.ok(log.includes(reason));
    assert.doesNotMatch(output+log,/PrivateUser|SECRET_VALUE|secret\.csv|业务原文|\b[A-Za-z]:[\\/]|https?:\/\/127|ofz-start-|Error:|node:internal/);
    assert.ok(!log.includes(root)&&!log.includes(home));
    assert.doesNotMatch(log,/https?:|[\\/]/);
    assert.ok(log.length<300);
  }
  return {app,run,verify,home,temp};
}
for(const [reason,hint,code] of [
  ['NODE_TOO_OLD',/版本过低/],['MISSING_FILES',/全部解压/],
  ['PERMISSION',/权限/,'EACCES'],['DISK_FULL',/空间/,'ENOSPC'],
  ['BROWSER',/默认浏览器/,'OFZ_BROWSER'],['UNKNOWN',/启动未完成/,'SECRET_VALUE']
]){
  test('启动诊断仅保留固定分类与修复提示 · '+reason,async t=>{
    const {app,run,verify,home,temp}=await sandbox(t);
    await copyFile(new URL('../start-office.mjs',import.meta.url),join(app,'start-office.mjs'));
    if(code){
      const dir=join(app,'数据准备');await mkdir(dir);
      await writeFile(join(dir,'office-window.mjs'),
        "export async function desktopInstance(){return {release(){}}}\n"+
        "export async function launchDesktop(){throw Object.assign(Error('业务原文 SECRET_VALUE '+process.cwd()+'/secret.csv'),{code:'"+code+"'})}");
      await writeFile(join(dir,'office-service.mjs'),'export const createOffice=null,openLocal=null;');
    }
    const args=reason==='NODE_TOO_OLD'?['--input-type=module','-e',
      "Object.defineProperty(process.versions,'node',{value:'18.0.0'});await import('./start-office.mjs')"]:['start-office.mjs'];
    const unavailable=join(temp,'no-such-folder'),fallback=reason==='PERMISSION';
    const result=run(process.execPath,args,fallback?{TEMP:unavailable,TMP:unavailable,TMPDIR:unavailable}:{});
    await verify(result,reason,hint,fallback?home:temp);
  });
}
if(process.platform==='win32')for(const source of [true,false]){
  test('Windows 启动器在 Node 执行前写入脱敏诊断 · '+(source?'缺 Node':'缺应用目录'),async t=>{
    const {app,run,verify}=await sandbox(t);
    await copyFile(new URL('../openfuzhuang.cmd',import.meta.url),join(app,'openfuzhuang.cmd'));
    if(source)await writeFile(join(app,'start-office.mjs'),'');
    const result=run(process.env.ComSpec,['/d','/c','.\\openfuzhuang.cmd'],{PATH:join(process.env.SystemRoot,'System32')});
    await verify(result,source?'NODE_MISSING':'MISSING_FILES',source?/未找到 Node.js/:/全部解压/);
  });
}
