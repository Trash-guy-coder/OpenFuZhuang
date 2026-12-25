// 三平台均使用模拟驱动。没有真实账号、网络平台调用或办公消息。
import test from 'node:test';
import assert from 'node:assert/strict';
import {join,basename,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,realpath,rm,readFile,writeFile,readdir,lstat} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
import {createPreparation} from './prep-service.mjs';
import {createOffice} from './office-service.mjs';
import {choiceFixture} from './office-archive-fixture.mjs';
import {form,mockDelivery} from './design-delivery-fixture.mjs';
import {recipients,acknowledged,senderScopes} from './design-platform.mjs';
import {localDriver} from './office-cli.mjs';
import {syncBuiltinESMExports} from 'node:module';
import {PassThrough} from 'node:stream';
import {EventEmitter} from 'node:events';
import childProcess from 'node:child_process';
import {readTask,taskBook} from './design-workbooks.mjs';
import {key} from './prep-model.mjs';
import {manager} from './design-model.mjs';

const sources=['feishu','dingtalk','wecom'];
const profile=name=>({id:'',name,channels:['shop'],origins:['design'],assignments:[{team:'team8',report:'DStyle',owner:''}]});
const privateText=/hidden@example|ou_actor|ou_qing|staff_qing|ding_qing|peer_qing|media_example|internal bot|corpA|delivery_dt|om_fake|group_qing/;
async function fresh(t){
  const dir=await realpath(tmpdir()),root=await realpath(await mkdtemp(join(dir,'ofz-msg15-')));
  t.after(async()=>{
    assert.equal(dirname(root),dir);assert.match(basename(root),/^ofz-msg15-\w+$/);
    await rm(root,{recursive:true,force:true,maxRetries:3});
  });return root;
}
async function setup(t,opts={}){
  const mock=opts.mock||mockDelivery(opts),root=opts.root||await fresh(t);
  let work,now=Date.now(),path;
  const api=await createPreparation({clock:()=>now,root,launch:async f=>{path=f},getMessenger:()=>mock.api});
  t.after(()=>api.close());
  const run=async(type,params={})=>{
    const res=await api.run({type,...params},{root:join(root,'本机')});
    if(res.work)work=res.work;return res;
  };
  const act=(type,params={})=>run(type,{id:work.id,rev:work.rev,...params});
  if(opts.batch)await run('designOpen',{id:opts.batch});
  else{
    if(opts.company){
      const {board}=await run('configure',{profile:profile('演练甲'),rev:''});
      await run('start',{id:board.company.tasks[0].id,rev:board.rev});
    }else await run('designStart');
    const f=await api.file('csv',opts.form||form);
    const {delivery}=await run('submit',{index:0,confirm:true,id:f.id});
    await run('designOpen',{id:delivery.designId});
    await act('designAssign',{selected:work.people.slice(0,2).map(p=>p.id),routes:[]});
  }
  const tasks=()=>work.tasks.filter(t=>t.owner!==manager&&!t.delivery).map(t=>t.id);
  const match=(source='feishu',ids=tasks())=>act('designRecipients',{source,tasks:ids,lookup:true});
  const plan=v=>({source:v.source,preview:v.id,choices:v.rows.map(r=>({task:r.task,choice:r.choices[0].id})),confirm:true});
  const send=v=>act('designSend',plan(v));
  return {api,act,run,root,match,send,plan,mock,add:n=>{now+=n},tasks,get work(){return work},get path(){return path}};
}
for(const source of sources)test(source+' 桌面选择后仅核对，确认才发送。每人仅本人一份，经理表与隐私保留，状态跨重启',async t=>{
  const a=await setup(t),{mock}=a;
  const {preview:p}=await a.match(source);
  assert.equal(a.work.canSend,true);
  assert.equal(mock.sent.length,0);assert.equal(mock.files.length,0);
  assert.deepEqual(p.rows.map(r=>r.choices.length),[1,1]);
  assert.doesNotMatch(JSON.stringify(p),privateText);
  assert.doesNotMatch(JSON.stringify(p),/未参与|J01|T01/);
  assert.deepEqual(mock.directory,source==='wecom'?[]:['小青','阿禾']);
  const output=await a.send(p);
  assert.deepEqual(output.dispatchResult.results.map(r=>r.state),['accepted','accepted']);
  assert.equal(mock.files.length,2);
  assert.deepEqual(mock.sent.map(x=>x.task.styles.map(s=>s.style)),[['J01'],['P01']]);
  assert.deepEqual(mock.sent.map(x=>x.dst),['qing','ahe'].map(v=>({feishu:'ou_',dingtalk:'ding_',wecom:'peer_'})[source]+v));
  assert.ok(mock.sent.every(x=>x.task.styles[0].id));
  assert.doesNotMatch(JSON.stringify(output),privateText);
  for(const f of mock.files)await assert.rejects(lstat(f.cwd),{code:'ENOENT'});
  for(const [,op,args] of mock.calls){
    if(op==='im +messages-send'||op==='chat +messages-send'){
      assert.equal(args[args.indexOf('--as')+1],'user');assert.ok(args.includes('--idempotency-key'));
      assert.equal(args.includes('--yes'),source==='dingtalk');
      assert.ok(!args.includes('--chat-id')&&!args.includes('--text')&&!args.includes('--group'));
    }
    if(op==='contact +search-user'&&source==='feishu')assert.ok(args.includes('--exclude-external-users'));
    if(source==='dingtalk'&&op!=='auth status')assert.equal(args[args.indexOf('--profile')+1],'corpA:0001');
    assert.ok(!['chat list','chat history','message list','chat +chat-messages'].includes(op));
  }
  assert.equal(output.work.counts.pending,4);
  assert.ok(!output.work.tasks.at(-1).delivery);
  await assert.rejects(a.send(p));
  const b=await setup(t,{root:a.root,batch:a.work.id,mock});
  assert.equal(b.work.tasks[0].delivery.state,'accepted');
  await assert.rejects(b.match(source,[b.work.tasks[0].id]));
  await assert.rejects(b.match(source,[b.work.tasks.at(-1).id]));
  assert.equal(mock.sent.length,2);
  const contents=await readFile(join(a.root,'设计分工',a.work.id+'.local.json'),'utf8');
  assert.doesNotMatch(contents,privateText);
  assert.equal((await readdir(join(a.root,'设计分工'))).length,1);
  const f=await readTask(mock.files[0].bytes);f.styles[0].labels=['结构款'];
  const item=await b.api.designFile('return',taskBook(f.batch,f.task,f.styles));
  const merged=await b.act('designAccept',{selections:[item.id]});
  assert.equal(merged.work.counts.pending,3);assert.equal(merged.work.tasks[0].done,1);
});
test('同名不同部门需明确选择，身份不可区分、群聊、外部用户、停用账号、模糊匹配都排除',async t=>{
  const a=await setup(t);a.mock.members.push({key:'duplicate',name:'小青',detail:'第三组'});
  const {preview:p}=await a.match('feishu',[a.tasks()[0]]);
  assert.deepEqual(p.rows[0].choices.map(c=>c.detail),['设计一组','第三组']);
  const o=a.plan(p);o.choices[0].choice=p.rows[0].choices[1].id;
  await a.act('designSend',o);assert.equal(a.mock.sent[0].dst,'ou_duplicate');
  const raw={localized_name:'同事',open_id:'ou_test'};
  const bad=[{is_cross_tenant:true},{is_activated:false},{disabled:true},{open_id:'oc_group'},{localized_name:'同事同名'},{deleted:true}];
  assert.equal(recipients('feishu',{ok:true,data:{users:bad.map(v=>({...raw,...v}))}},'同事').matches.length,0);
  assert.equal(recipients('feishu',{users:[raw,{...raw,open_id:'ou_other'}]},'同事').ambiguous,true);
  assert.throws(()=>recipients('feishu',{users:[raw],has_more:true},'同事'));
  assert.equal(recipients('wecom',{errcode:0,sessions:[{chat_type:'group',chat_name:'同事',chat_id:'group_abc'}]},'同事').matches.length,0);
  assert.equal(recipients('wecom',{errcode:0,sessions:[{chat_type:'single',chat_name:'同事(Emma)',chat_id:'person_abc'}]},'同事').matches.length,1);
  assert.throws(()=>recipients('dingtalk',{success:false,data:{users:[]}},'同事'));
  assert.equal(recipients('dingtalk',{users:[{userId:'000123',name:'同事'}]},'同事').matches[0].value,'000123');
  assert.equal(recipients('dingtalk',{users:[{openDingTalkId:'$:ding$278=',name:'同事'}]},'同事').matches[0].value,'$:ding$278=');
});
test('拒绝越权发经理表、跨任务换人、伪造路径或平台、缺少确认和预览重放',async t=>{
  const a=await setup(t);
  const ids=a.tasks();
  await assert.rejects(a.match('dingtalk',[a.work.tasks[2].id]));
  await assert.rejects(a.match('dingtalk',[...ids,ids[0]]));
  await assert.rejects(a.match('other'));
  await assert.rejects(a.act('designRecipients',{lookup:false,source:'dingtalk',tasks:ids}));
  for(const modify of [
    p=>{p.confirm=false},p=>{delete p.confirm},p=>{p.source='dingtalk'},p=>{p.preview=key()},
    p=>{p.choices[0].task=ids[1]},p=>{p.choices[0].choice=p.choices[1].choice},
    p=>{p.choices[0].id='not-real'},p=>{p.choices.push(p.choices[0])},
    p=>{p.choices=[]},p=>{p.path='file.xlsx'},p=>{p.choices[0].content='unexpected'}
  ]){
    const {preview:v}=await a.match(),params=a.plan(v);modify(params);
    await assert.rejects(a.act('designSend',params));
    assert.equal(a.mock.files.length,0);
  }
  const {preview:v}=await a.match();a.add(5*60*1000);await assert.rejects(a.send(v));
  const {preview:w}=await a.match();await a.act('designCancelSend');await assert.rejects(a.send(w));
  const {preview:x}=await a.match();await a.act('designAssign',{selected:[],routes:[]});await assert.rejects(a.send(x));
  assert.equal(a.mock.sent.length,0);
});

for(const source of sources)test(source+' 补充授权由本人触发，结束前不找人，不发文件。确认前换号或同名换人停止',async t=>{
  const a=await setup(t,{logged:false}),m=a.mock;
  const {login}=await a.match(source);
  assert.equal(login.state,'required');assert.equal(m.directory.length,0);
  await assert.rejects(a.act('designSendLogin',{login:login.id,consent:false}));
  assert.equal(m.calls.some(([,op])=>op==='authorize'),false);
  const pending=await a.act('designSendLogin',{login:login.id,consent:true});
  assert.equal(pending.login.state,'busy');
  await assert.rejects(a.act('designSendLogin',{login:login.id,consent:true}));
  for(let n=0;n<30;n++){
    const out=await a.act('designLoginStatus',{login:login.id});
    if(out.login.state==='ready')break;
    await pause(10);
  }
  assert.equal((await a.act('designLoginStatus',{login:login.id})).login.state,'ready');
  assert.deepEqual(m.directory,[]);assert.deepEqual(m.files,[]);
  const first=[a.tasks()[0]];
  const {preview}=await a.match(source,first);
  m.state.account='B';
  const rejected=await a.send(preview);
  assert.equal(rejected.dispatchResult.results[0].state,'changed');
  const p=await a.match(source,first);
  m.members[0].key='another';
  const changed=await a.send(p.preview);
  assert.equal(changed.dispatchResult.results[0].state,'changed');
  assert.deepEqual(m.files,[]);assert.deepEqual(m.sent,[]);
});
test('取消授权不保留预览。网络身份检查失败时不泄露内部错误或原始账号',async t=>{
  const a=await setup(t,{logged:false,delay:80});
  const {login}=await a.match('wecom');
  await a.act('designSendLogin',{login:login.id,consent:true});await a.act('designCancelSend');
  await pause(100);
  await assert.rejects(a.act('designLoginStatus',{login:login.id}));
  assert.equal(a.mock.state.logged,false);
  a.mock.state.rejectOp='auth status';
  await assert.rejects(a.match('feishu'),err=>!privateText.test(err.message)&&/身份/.test(err.message));
  a.mock.state.enabled=false;
  await assert.rejects(a.match('dingtalk'),/未安装|未启用/);
  assert.equal(a.mock.files.length,0);
});
test('消息回执不明确不自动补发，应用重启仍只允许其余任务，跨平台互不混发',async t=>{
  const a=await setup(t,{ack:'error'}),m=a.mock;
  const [one,two]=a.tasks();
  const {preview}=await a.match('dingtalk',[one]);
  const sent=await a.send(preview);assert.equal(sent.dispatchResult.results[0].state,'unknown');
  assert.equal(m.sent.length,1);
  const b=await setup(t,{root:a.root,batch:a.work.id,mock:m});
  await assert.rejects(b.match('feishu',[one]));
  m.state.ack='ok';
  const p=await b.match('wecom',[two]);
  await b.send(p.preview);
  assert.deepEqual(m.sent.map(v=>[v.source,v.dst]),[['dingtalk','ding_qing'],['wecom','peer_ahe']]);
  assert.equal(b.work.tasks[0].delivery.state,'unknown');
  assert.equal(b.work.tasks[1].delivery.state,'accepted');
  assert.equal(b.work.counts.done,1);
});
test('企微只上传素材未发出消息时不能计为受理，身份改变不发送，群聊与不可联系的人不上传',async t=>{
  const a=await setup(t,{switchOnUpload:true});
  const [one]=a.tasks();
  const {preview:v}=await a.match('wecom',[one]);
  const out=await a.send(v);
  assert.equal(a.mock.files.length,1);assert.equal(a.mock.sent.length,0);
  assert.equal(out.dispatchResult.results[0].state,'blocked');
  a.mock.members.shift();
  const retry=await a.match('wecom',[one]);
  assert.equal(retry.preview.rows[0].choices.length,0);
  assert.equal(retry.preview.rows[0].issue,'absent');
  await assert.rejects(a.act('designSend',{preview:retry.preview.id,choices:[{task:one,choice:key()}],source:'wecom',confirm:true}));
  assert.equal(a.mock.files.length,1);
});
test('钉钉只有任务号时仅查询发送状态，不再发消息。三平台明确成功与未知结果严格区分',async t=>{
  const a=await setup(t,{ack:'pending'});
  const {preview}=await a.match('dingtalk',[a.tasks()[0]]);
  const result=await a.send(preview);
  assert.equal(result.work.tasks[0].delivery.state,'accepted');
  assert.equal(a.mock.sent.length,1);
  assert.equal(a.mock.calls.filter(([,op])=>op==='chat message').length,1);
  for(const s of sources)for(const r of [{},{ok:false},{error:'blocked'},{errcode:300},{success:false},{data:{status:'failed'}},{partial:true}]){
    assert.equal(acknowledged(s,r),false);
  }
  assert.equal(acknowledged('feishu',{ok:true,identity:'bot',data:{message_id:'om_demo'}}),false);
  assert.equal(acknowledged('dingtalk',{success:true,data:{deliveryStatus:'unknown',messageId:'fake'}}),false);
  assert.equal(acknowledged('wecom',{errcode:0,success:false}),false);
});
test('两窗口同时确认只能发一次，分工被重置、文件已更改时不提交',async t=>{
  const a=await setup(t),m=a.mock;
  const b=await setup(t,{root:a.root,batch:a.work.id,mock:m});
  const [one,two]=a.tasks();
  const x=await a.match('feishu',[one]),y=await b.match('feishu',[one]);
  m.state.onSend=async()=>pause(50);
  await Promise.allSettled([a.send(x.preview),b.send(y.preview)]);
  assert.equal(m.sent.length,1);
  const c=await setup(t,{root:a.root,batch:a.work.id,mock:m});
  const z=await c.match('dingtalk',[two]);
  await c.act('designLaunch',{kind:'task',task:two});
  await writeFile(c.path,'文件发生变化');
  const denied=await c.send(z.preview);
  assert.equal(denied.dispatchResult.results[0].state,'stale');
  assert.equal(m.files.length,1);
  const newer=await setup(t,{root:a.root,batch:a.work.id,mock:m});
  const v=await newer.match('dingtalk',[two]);
  await c.act('designAssign',{selected:[],routes:[]});
  await assert.rejects(newer.send(v.preview));assert.equal(m.files.length,1);
});
test('非桌面会话、伪造票据和跨来源请求均无分发权限，外部进度不含收件人',async t=>{
  const mock=mockDelivery();
  for(const desktop of [false,true]){
    const {driver}=choiceFixture();driver.messenger=mock.api;
    const root=await fresh(t),svc=await createOffice({driver,root,full:true,desktop,autoLaunch:false,launch:async()=>{}});
    t.after(()=>svc.close());const u=new URL(svc.address);
    const command={type:'designRecipients',source:'feishu',tasks:[key()],id:key(),rev:key(),lookup:true};
    const call=(origin,ticket)=>fetch(u.origin+'/local',{method:'POST',headers:{'content-type':'application/json','x-office-session':ticket,origin},
      body:JSON.stringify({action:'prep',command})});
    assert.equal((await call('https://example.invalid',u.hash.slice(1))).status,403);
    assert.equal((await call(u.origin,'incorrect')).status,403);
    assert.ok((await (await call(u.origin,u.hash.slice(1))).json()).error);
    assert.doesNotMatch(JSON.stringify(svc.status()),/delivery|design|收件人|小青/);svc.close();
  }
  assert.deepEqual(mock.calls,[]);
});

test('看板企业更换或新批次替代后，旧窗口不能继续查询同事或分发',async t=>{
  for(const mode of ['company','batch']){
    const a=await setup(t,{company:true});
    const {preview}=await a.match();
    const b=await setup(t,{root:a.root,batch:a.work.id,mock:a.mock});
    const {board}=await b.run('board');
    if(mode==='company')await b.run('configure',{profile:profile('演练乙'),rev:board.rev});
    else{
      await b.run('start',{id:board.company.tasks[0].id,rev:board.rev});
      const f=await b.api.file('csv',form);
      const {delivery}=await b.run('submit',{index:0,confirm:true,id:f.id});
      assert.notEqual(delivery.designId,a.work.id);assert.equal(delivery.recorded,true);
    }
    const n=a.mock.calls.length;
    await assert.rejects(a.send(preview),/当前企业或设计任务已更换/);
    await assert.rejects(a.match(),/当前企业或设计任务已更换/);
    assert.equal(a.mock.calls.length,n);assert.equal(a.mock.sent.length,0);
  }
});
test('同批确认发送多人时，第一份发送后切换企业会停止剩余投递',async t=>{
  const a=await setup(t,{company:true}),{preview}=await a.match('dingtalk');
  const b=await setup(t,{root:a.root,batch:a.work.id,mock:a.mock});
  const {board}=await b.run('board');
  a.mock.state.onSend=()=>b.run('configure',{profile:profile('演练乙'),rev:board.rev});
  const out=await a.send(preview);
  assert.deepEqual(out.dispatchResult.results.map(v=>v.state),['accepted','changed']);
  assert.equal(a.mock.sent.length,1);
});
test('已打部分标签时只保留本人原分工和最新进度，回收后可接着完成',async t=>{
  const a=await setup(t,{form:Buffer.concat([form,Buffer.from('J02,小青,立领风衣,,蓝\n')])});
  const first=a.work.tasks[0].id;
  await a.act('designLaunch',{kind:'task',task:first});
  const file=await readTask(await readFile(a.path));
  file.styles[0].labels=['基础款'];
  const item=await a.api.designFile('return',taskBook(file.batch,file.task,file.styles));
  await a.act('designAccept',{selections:[item.id]});
  const {preview}=await a.match('feishu',[first]);await a.send(preview);
  const sent=await readTask(a.mock.sent[0].bytes);
  assert.deepEqual(sent.styles.map(s=>[s.style,s.labels]),[['J01',['基础款']],['J02',[]]]);
  sent.styles[1].labels=['结构款','图案款'];
  const done=await a.api.designFile('return',taskBook(sent.batch,sent.task,sent.styles,true));
  const out=await a.act('designAccept',{selections:[done.id]});
  assert.equal(out.work.tasks[0].done,2);
});

test('用空的测试路径和内存管道验证桌面连接。普通入口、只读身份和取数授权不能调用发送授权',async t=>{
  const root=await fresh(t);
  const file=join(root,process.platform==='win32'?'lark-cli.exe':'lark-cli');
  await writeFile(file,'',{flag:'wx',mode:0o700});
  const env={OFZ_LARK_CLI:file},signal=new AbortController().signal;
  const calls=[],links=[];
  const link='https://accounts.feishu.cn/oauth/v1/device/verify?user_code=TEST-ONLY';
  const child=t.mock.method(childProcess,'spawn',(path,args,options)=>{
    const p=new EventEmitter();
    p.stdout=new PassThrough();p.stderr=new PassThrough();p.kill=()=>{};
    calls.push({path,args,options});
    queueMicrotask(()=>{
      const reply=args[1]==='login'?{event:'device_authorization',verification_uri_complete:link,user_code:'TEST-ONLY'}:
        {brand:'feishu',appId:'synthetic',identity:'user',verified:true,identities:{user:{
          available:true,openId:'ou_synthetic',scope:['base:field:read','base:record:retrieve','offline_access']}}};
      p.stdout.end(JSON.stringify(reply)+'\n');p.stderr.end();p.emit('close',0);
    });
    return p;
  });
  syncBuiltinESMExports();
  try{
    for(const flags of [{},{full:true},{desktop:true}])assert.equal((await localDriver(env,flags)).messenger,undefined);
    for(const key of ['OFZ_FEISHU_READONLY_APP','OFZ_FEISHU_USER_OAUTH']){
      const d=await localDriver({...env,[key]:'1'},{full:true,desktop:true});
      await assert.rejects(d.messenger.probe('feishu',signal));
      await assert.rejects(d.messenger.login('feishu',signal,()=>{}));
    }
    assert.equal(calls.length,0);
    const d=await localDriver(env,{full:true,desktop:true});
    assert.equal((await d.messenger.probe('feishu',signal)).login,true);
    assert.equal(calls.length,1);assert.deepEqual(calls[0].args,['auth','status','--json']);
    await d.messenger.login('feishu',signal,u=>links.push(u));
    assert.deepEqual(calls[1].args,['auth','login','--scope',senderScopes.join(' '),'--json']);
    assert.deepEqual(links,[link]);assert.equal(calls.length,2);
    for(const c of calls){
      assert.equal(c.path,file);assert.equal(c.options.shell,false);assert.equal(c.options.windowsHide,true);
      for(const k of ['FEISHU_APP_SECRET','FEISHU_APP_ID','NODE_OPTIONS','NODE_PATH','OFZ_FEISHU_READONLY_APP'])assert.ok(!Object.hasOwn(c.options.env,k));
    }
  }finally{child.mock.restore();syncBuiltinESMExports()}
});
