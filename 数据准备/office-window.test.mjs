import test from 'node:test';
import assert from 'node:assert/strict';
import {launchDesktop,desktopInstance} from './office-window.mjs';
import {randomUUID} from 'node:crypto';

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

async function setup({missing=false,early=false,fail=false}={}){
  const seen=[],hooks={};
  const control=await launchDesktop({
    instance:{bind(fn){hooks.reopen=fn},release(){}},
    async createOffice(config){
      Object.assign(hooks,config);
      return {address:'local',status:()=>({state:'idle'}),close:()=>seen.push('closed')};
    },
    schedule(fn){hooks.late=fn;return {}},
    onReady:()=>seen.push('visible'),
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
