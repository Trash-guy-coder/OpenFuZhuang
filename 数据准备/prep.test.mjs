// 仅使用临时目录、虚构资料和模拟平台，绝不加载本机账号或个人看板。
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,realpath,rm,mkdir,readdir,rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,basename,dirname} from 'node:path';
import {XLSX,studio} from '../工作台/node.mjs';
import {recommend,roles,definition,checkReceipt,ticket,checkTicket,key,receipt,progress} from './prep-model.mjs';
import {card} from './prep-card.mjs';
import {createPreparation} from './prep-service.mjs';
import {previewFile,fileLimit} from './prep-file.mjs';
import {choiceFixture} from './office-archive-fixture.mjs';
import {createOffice} from './office-service.mjs';

const modes={channels:['shop'],origins:['design','outsource']};
const profile=(assignments=recommend(modes.channels,modes.origins))=>({...modes,id:'',name:'测试工作室',assignments});
const csv=Buffer.from('款号,SKU编码,颜色,尺码\nA001,A0001,蓝色,M\nA001,A0002,蓝色,L');
const fresh=t=>receipt(t,'local','2026-12-24',{standardRows:2,basicRows:0,ok:2,hold:0,skip:0,dupe:0},2,0,0,
  t.report==='DStyle'?{total:2,done:2,existing:2,pending:0,noCode:0}:undefined);
const taskFor=(report='B02')=>({team:roles.find(r=>r.choices.some(c=>c.id===report)).team,report,id:key()});
const clock=()=>Date.UTC(2026,11,23,17);
async function temporary(t){
  const base=await realpath(tmpdir());
  const root=await realpath(await mkdtemp(join(base,'ofz-prep-')));
  t.after(async()=>{
    assert.equal(dirname(root),base);assert.match(basename(root),/^ofz-prep-[a-zA-Z0-9]+$/);
    await rm(root,{recursive:true,force:true});
  });
  return root;
}
async function prepare(t,opts={}){
  const root=opts.root||await temporary(t),opened=[];
  const dest=opts.destination||{root:join(root,'保存')};
  const api=await createPreparation({root,clock,launch:async p=>{opened.push(p)},...opts});
  t.after(()=>api.close());
  const run=(type,data={})=>api.run({type,...data},dest);
  const config=async(p=profile(),routes=[])=>run('configure',{profile:p,rev:(await run('board')).board.rev,routes});
  return {root,opened,api,dest,run,config};
}
const task=(board,team='team7')=>board.company.tasks.find(t=>t.team===team);
const loadTicket=html=>JSON.parse(Buffer.from(html.match(/name="ofz-task" content="([^"]+)"/)[1],'base64url').toString());
async function submit({api,run},board,team='team7',bytes=csv){
  await run('start',{rev:board.rev,id:task(board,team).id});
  const v=await api.file('csv',bytes);
  return run('submit',{id:v.id,index:0,confirm:true});
}

test('按经营方式推荐起步任务，15 个岗位可单独选择，财务和人事只走本机',()=>{
  const rolesOf=(c,m)=>recommend(c,m).map(a=>a.report);
  assert.equal(roles.length,15);
  assert.deepEqual(rolesOf(modes.channels,modes.origins),['B02','DStyle','T01','S02.order','Q02','M01','E01','C01']);
  assert.deepEqual(rolesOf(['order'],['factory']),['B02','T01','S02.order','Q01','M01']);
  assert.deepEqual(rolesOf(['live'],['source']),['B02','S01','M01','L01','C01']);
  assert.ok(rolesOf(['store','overseas'],['source']).includes('O01'));
  for(const c of [[],['shop','shop'],['bad']])assert.throws(()=>recommend(c,['design']));
  for(const r of roles)for(const spec of r.choices){
    assert.equal(definition(r.team,spec.id).spec,spec);
    assert.ok(spec.question&&spec.check&&(spec.fields.length||spec.oneOf.length));
    if(spec.id!=='DStyle'&&studio.catalog[spec.id].zone!=='common')assert.ok(spec.restricted&&spec.localOnly);
    const t=taskFor(spec.id),html=card(t).html;
    assert.deepEqual(checkTicket(loadTicket(html)),ticket(t));
    assert.doesNotMatch(html,/<script|<form|\shref=|https?:/i);
  }
});
test('归档、符合标准和人工验收分开计数，空表、缺表、基础清洗及其他资料不能冒充完成',()=>{
  const t=taskFor(),r=fresh(t);
  assert.equal(progress({}).status,'new');assert.equal(progress({started:true}).status,'working');
  assert.equal(progress({result:r}).status,'confirm');
  assert.equal(progress({result:r,trace:true,answer:true}).status,'done');
  for(const delta of [{target:0},{issues:1},{missing:1},{ok:1,target:1,held:1},{ok:1,target:1,skip:1},
    {standard:1,basic:1,ok:1,target:1},{read:0,standard:0,target:0,ok:0}]){
    const result=checkReceipt({...r,...delta},t);
    const p=progress({result,trace:true,answer:true});
    assert.ok(p.problems.length);assert.equal(p.status,'review');assert.equal(p.passed,false);
  }
  for(const delta of [{day:'2026-02-30'},{ok:999},{id:key()},{target:3},{dupe:-1},{held:0.1},{read:3},
    {origin:'unknown'},{url:'private'},{owner:'代称'},{batch:'bad'}])assert.throws(()=>checkReceipt({...r,...delta},t));
});
test('部门任务单在授权目录中按岗位各投一份，路径绑定岗位、负责人和版本，不记录收件路径',async t=>{
  const root=await temporary(t),a=join(root,'收件甲'),b=join(root,'收件乙');
  await mkdir(a);await mkdir(b);
  const locations=[null,a,b],asked=[];
  const p=profile();p.assignments[0].owner='甲组';p.assignments[1].owner='乙组';
  const {run,config,opened}=await prepare(t,{root,selectFolder:async(_root,_signal,role)=>{asked.push(role);return locations.shift()}});
  const choose=i=>run('chooseRoute',{...p.assignments[i],rev:''});
  assert.equal((await choose(0)).cancelled,true);
  const routes=[];
  for(const i of [0,1])routes.push({team:p.assignments[i].team,id:(await choose(i)).id});
  assert.deepEqual(asked,['商品企划与运营','商品企划与运营','设计开发']);
  await assert.rejects(config(p,[{...routes[0],path:b}]));
  const wrong=structuredClone(p);wrong.assignments[0].owner='另一组';
  await assert.rejects(config(wrong,routes),/投递位置/);
  assert.deepEqual(await readdir(a),[]);
  await rename(b,join(root,'失效'));
  const result=await config(p,routes),{board,dispatch,routing}=result;
  assert.deepEqual(routing,{placed:['商品企划与运营'],failed:['设计开发']});
  assert.equal((await readdir(dispatch)).length,8);
  const files=await readdir(a);
  assert.equal(files.length,1);
  const html=await readFile(join(a,files[0]),'utf8');
  assert.deepEqual(loadTicket(html),ticket(task(board)));
  assert.doesNotMatch(html,/测试工作室|甲组|乙组|收件/);
  assert.doesNotMatch(await readFile(join(root,'AI准备.local.json'),'utf8'),/收件甲|收件乙/);
  await run('openCards');assert.deepEqual(opened,[dispatch]);
  await assert.rejects(run('openCards',{path:b}));
  await assert.rejects(config({...p,id:board.company.id},routes));
  const r=await run('export',{rev:board.rev});
  assert.notEqual(r.dispatch,dispatch);assert.equal(r.board.rev,board.rev);
  assert.deepEqual(await readdir(a),files);
});
test('本机预览只呈现字段名和计数，过期、取消、伪造工作表或缺少本人确认均不落盘',async t=>{
  let now=clock();
  const {run,config,api,dest}=await prepare(t,{clock:()=>now});
  await assert.rejects(api.file('csv',csv));
  const {board}=await config();await run('start',{rev:board.rev,id:task(board).id});
  const v=await api.file('csv',csv);
  assert.doesNotMatch(JSON.stringify(v),/A0001|蓝色|测试工作室/);
  assert.deepEqual(v.sheets[0].fields,['款号','SKU编码','颜色','尺码']);
  const o={id:v.id,index:0,confirm:true};
  for(const bad of [{index:1},{id:key()},{path:dest.root},{confirm:false}])await assert.rejects(run('submit',{...o,...bad}));
  now+=10*60*1000;
  await assert.rejects(run('submit',o),/失效/);
  const f=await api.file('csv',csv);
  await run('discard');await assert.rejects(run('submit',{...o,id:f.id}));
  assert.equal((await readdir(dest.root)).length,1);
});
test('原表拒绝混品牌、敏感列、重复表头和歧义列，允许标题行，不能夹带未知扩展名',async()=>{
  const t=taskFor();
  const inspect=async str=>(await previewFile(t,'csv',Buffer.from(str),clock)).view.sheets[0];
  assert.equal((await inspect('本周资料\n'+csv)).header,2);
  for(const name of ['电话','客户姓名','订单号','App Secret','access_token']){
    const f=await inspect('款号,SKU编码,颜色,尺码,'+name+'\nA001,A0001,蓝色,M,示例');
    assert.match(f.why,/移除|敏感/);
  }
  for(const name of ['品牌','品牌代码','Brand Code'])assert.match((await inspect('款号,SKU编码,颜色,尺码,'+name+'\nA001,A0001,蓝色,M,甲\nA002,A0002,蓝色,M,乙')).why,/多个品牌/);
  assert.ok((await inspect('款号,SKU编码,颜色,尺码,颜色\nA001,A0001,蓝色,M,蓝')).why);
  assert.ok((await inspect(csv+'\n'+csv)).why);
  await assert.rejects(previewFile(t,'html',csv,clock));
  await assert.rejects(previewFile(t,'xlsx',Buffer.alloc(fileLimit+1),clock));
});


test('多工作表必须确认具体一张，登记后可重启再开，篡改批次凭据即停止打开',async t=>{
  const w=await prepare(t),{root,run,config,api}=w;
  const {board}=await config();
  const id=task(board).id;
  const book=XLSX.utils.book_new();
  const headers=['款号','SKU编码','颜色','尺码'];
  for(const [i,rows] of [[1,[['A001','A0001','蓝色','M']]],[2,[['B001','B0001','绿','M'],['B001','B0002','绿','S']]]])
    XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([headers,...rows]),'虚构表名'+i);
  await run('start',{rev:board.rev,id});
  const v=await api.file('xlsx',Buffer.from(XLSX.write(book,{type:'buffer',bookType:'xlsx'})));
  assert.equal(v.sheets.length,2);
  assert.doesNotMatch(JSON.stringify(v),/虚构表名|A0001|B0002/);
  await assert.rejects(run('submit',{id:v.id,confirm:true}));
  const o={id:v.id,index:1,confirm:true};
  const p=await run('submit',o);
  await assert.rejects(run('submit',o));
  const {recorded,folder,receipt:r}=p.delivery;
  assert.equal(recorded,true);assert.equal(r.target,2);assert.equal(r.day,'2026-12-24');
  assert.equal(task(p.board).status,'confirm');assert.equal(p.board.company.totals.passed,0);
  assert.equal(JSON.parse(await readFile(join(folder,'本批完成.json'),'utf8')).source.sheet,2);
  const data=await readFile(join(root,'AI准备.local.json'),'utf8');
  assert.doesNotMatch(data,/虚构表名|A0001|B0002|蓝色|SKU编码/);
  assert.doesNotMatch(JSON.stringify(r),/xlsx|虚构表名|A0001|B0002|蓝色|保存|任务_|测试工作室/);
  const args={id,batch:r.batch,trace:true,answer:true,rev:p.board.rev};
  await assert.rejects(run('review',{...args,trace:false}));
  await assert.rejects(run('review',{...args,batch:key()}));
  const approved=await run('review',args);
  assert.equal(task(approved.board).passed,true);
  const w2=await prepare(t,{root});
  assert.equal(task((await w2.run('board')).board).passed,true);
  await w2.run('openResult',{id,batch:r.batch});assert.deepEqual(w2.opened,[folder]);
  await writeFile(join(folder,'本批完成.json'),'{}');
  await assert.rejects(w2.run('openResult',{id,batch:r.batch}));
  assert.deepEqual(w2.opened,[folder]);
  const reset=await submit(w2,approved.board);
  assert.equal(task(reset.board).status,'confirm');assert.equal(reset.board.company.totals.trace,0);
  await assert.rejects(w2.run('openResult',{id,batch:r.batch}));
});
test('岗位分工变更保留同一任务的进度，停用项暂停统计，另建企业不复用任务或计数',async t=>{
  const w=await prepare(t),{run,config}=w;
  const init=await config(),p=await submit(w,init.board);
  const first=p.board.company,id=task(p.board).id;
  const update={...profile(),id:first.id};update.assignments[0].owner='商品组';
  const revised=await config(update);
  assert.equal(task(revised.board).owner,'商品组');
  assert.equal(task(revised.board).result.batch,p.delivery.receipt.batch);
  const small=await config({...update,assignments:update.assignments.slice(1)});
  assert.equal(small.board.company.totals.archived,0);
  await assert.rejects(run('start',{file:ticket(task(p.board))}));
  assert.equal(task((await config(update)).board).id,id);
  const next=await config({...profile(),name:'第二品牌'});
  assert.notEqual(task(next.board).id,id);assert.equal(next.board.company.totals.archived,0);
  await assert.rejects(run('start',{file:ticket(task(p.board))}),/切换/);
  await assert.rejects(run('collect',{rev:next.board.rev,receipts:[p.delivery.receipt]}));
  const prev=await run('switch',{id:first.id,rev:next.board.rev});
  assert.equal(task(prev.board).result.batch,p.delivery.receipt.batch);
  assert.equal(prev.dispatch,null);
});
test('异地仅生成无原表的计数回执，不把任务写进其他企业；重复、伪造、错岗或多选混入异常整批拒收',async t=>{
  const boss=await prepare(t),guest=await prepare(t);
  const {board}=await boss.config();
  const original=task(board),other=task(board,'team8');
  const {html}=await boss.run('card',{id:original.id});
  const file=loadTicket(html);
  await assert.rejects(guest.run('start',{file:{...file,url:'invalid'}}));
  assert.ok((await guest.run('start',{file})).active.guest);
  const v=await guest.api.file('csv',csv);
  const p=await guest.run('submit',{id:v.id,index:0,confirm:true});
  assert.equal(p.delivery.guest,true);assert.equal(p.delivery.recorded,false);
  assert.deepEqual(await readdir(guest.root),['保存']);
  const r=p.delivery.receipt,otherReceipt=fresh(other);
  const receive=(receipts,rev=board.rev)=>boss.run('collect',{rev,receipts});
  for(const list of [[r,r],[r,{...otherReceipt,ok:10}],[{...r,raw:'内部'}],[{...r,team:other.team}],[r,{...otherReceipt,id:key()}]])
    await assert.rejects(receive(list));
  assert.equal((await boss.run('board')).board.rev,board.rev);
  const accepted=await receive([r,otherReceipt]);
  assert.equal(accepted.board.company.totals.confirm,2);assert.equal(accepted.board.company.totals.passed,0);
  assert.equal(task(accepted.board).hasFolder,false);assert.equal(task(accepted.board).external,true);
  await assert.rejects(receive([r],accepted.board.rev),/已经登记/);
  const second=await receive([fresh(original)],accepted.board.rev);
  await assert.rejects(receive([r],second.board.rev),/已经登记/);
  await assert.rejects(boss.run('openResult',{id:original.id,batch:r.batch}));
});
test('两个窗口同时交回同一任务只有一个记入，晚到的回执保留供负责人核对',async t=>{
  const a=await prepare(t),p=await a.config(),id=task(p.board).id;
  const started=await a.run('start',{rev:p.board.rev,id});
  const b=await prepare(t,{root:a.root});
  await b.run('start',{rev:started.board.rev,id});
  const results=await Promise.all([a,b].map(async w=>{
    const f=await w.api.file('csv',csv);
    return w.run('submit',{id:f.id,index:0,confirm:true});
  }));
  const good=results.filter(r=>r.delivery.recorded),late=results.filter(r=>!r.delivery.recorded);
  assert.equal(good.length,1);assert.equal(late.length,1);
  assert.match(late[0].delivery.warning,/保留回执/);
  assert.equal(task((await a.run('board')).board).result.batch,good[0].delivery.receipt.batch);
  for(const r of results)assert.ok((await readdir(r.delivery.folder)).includes('业务资料.xlsx'));
  await assert.rejects(a.run('collect',{rev:p.board.rev,receipts:[fresh(task(p.board))]}));
});
test('配置拒绝非目录、密钥样式代称、联系人和越权字段，损坏的看板不覆盖',async t=>{
  const w=await prepare(t),{config,root}=w;
  for(const name of ['https://example.invalid','cli_example','13800001234','<script>','sk-demo'])
    await assert.rejects(config({...profile(),name}));
  const p=profile();
  await assert.rejects(config({...p,assignments:[p.assignments[0],p.assignments[0]]}));
  await assert.rejects(config({...p,secret:'no'}));
  await assert.rejects(config({...p,assignments:[{...p.assignments[0],owner:'13800001234'}]}));
  const raw='{"format":"unexpected"}';
  const path=join(root,'AI准备.local.json');
  await writeFile(path,raw);
  const bad=await prepare(t,{root});
  assert.ok(bad.api.brief().unavailable);
  await assert.rejects(bad.run('board'),/异常/);
  await assert.rejects(w.run('configure',{profile:p,rev:''}));
  assert.equal(await readFile(path,'utf8'),raw);
  const absent=await prepare(t,{destination:{root:join(root,'未选中'),custom:true}});
  await assert.rejects(absent.config());assert.deepEqual(await readdir(absent.root),[]);
});
test('本机财务和人事只交付各自受限分区，回执不夹带业务内容',async t=>{
  const w=await prepare(t);
  const cases=[
    ['M03','主体代号,渠道,期间,款号,版次,统计口径\nA,直营,2026-11,X12,V1,净销售','财务受限.xlsx'],
    ['X01','岗位,任务,版次,动作,接手岗\n库管,盘点,V1,复核,仓储','人事行政受限.xlsx']
  ];
  const assignments=cases.map(([report])=>({team:taskFor(report).team,report,owner:''}));
  let {board}=await w.config(profile(assignments));
  assert.deepEqual(w.api.brief().company.tasks,[]);
  for(const [report,data,file] of cases){
    const team=taskFor(report).team;
    await assert.rejects(w.api.acceptQuick({department:team,assignment:{rev:board.rev,id:task(board,team).id}}));
    const res=await submit(w,board,team,Buffer.from(data));
    board=res.board;
    assert.deepEqual((await readdir(res.delivery.folder)).sort(),[file,'本批完成.json'].sort());
    assert.throws(()=>checkReceipt({...res.delivery.receipt,origin:'feishu'},task(board,team)));
    assert.doesNotMatch(JSON.stringify(res.delivery.receipt),/盘点|净销售|X12|直营|库管/);
  }
});

async function site(t,desktop=true){
  const root=await temporary(t),{driver,calls}=choiceFixture();
  const service=await createOffice({driver,desktop,full:true,autoLaunch:false,root,launch:async()=>{},sendConsent:async()=>true,openWecom:async()=>true});
  t.after(()=>service.close());
  const u=new URL(service.address);
  const post=(path,body,headers={})=>fetch(u.origin+path,{method:'POST',body,headers:{origin:u.origin,'x-office-session':u.hash.slice(1),'content-type':'application/octet-stream',...headers}});
  const act=async(action,data={})=>(await post('/local',JSON.stringify({action,...data}),{'content-type':'application/json'})).json();
  const prep=(type,data={})=>act('prep',{command:{type,...data}});
  const wait=async state=>{
    for(let i=0;i<180;i++){
      const r=await act('state');
      if(r.state===state)return r;
      assert.notEqual(r.state,'error',r.hint);
      await new Promise(f=>setTimeout(f,15));
    }
    assert.fail('没有到达 '+state);
  };
  return {root,service,act,prep,post,wait,calls};
}
test('本机原表入口仅供桌面有效会话，校验来源、票据、文件类型和当前任务，MCP 状态不暴露企业',async t=>{
  const minimal=await site(t,false);
  assert.equal((await minimal.act('init')).preparation,undefined);
  assert.ok((await minimal.prep('board')).error);
  assert.equal((await minimal.post('/prep-file/csv',csv)).status,403);
  const {act,prep,post,service}=await site(t);
  assert.equal((await act('init')).preparation.company,null);
  assert.ok((await prep('configure',{profile:profile(),rev:'',path:'invalid'})).error);
  const {board}=await prep('configure',{profile:profile(),rev:''});
  assert.equal((await post('/prep-file/csv',csv)).status,400);
  await prep('start',{rev:board.rev,id:task(board).id});
  for(const h of [{origin:'https://example.invalid'},{'x-office-session':'invalid'},{'content-type':'text/plain'},{'sec-fetch-site':'cross-site'}])
    assert.equal((await post('/prep-file/csv',csv,h)).status,403);
  assert.equal((await post('/prep-file/exe',csv)).status,403);
  assert.equal((await post('/local',Buffer.alloc(66000),{'content-type':'application/json'})).status,413);
  const body=await (await post('/prep-file/csv',csv)).json();
  assert.equal(body.sheets[0].count,2);
  const result=await prep('submit',{id:body.id,index:0,confirm:true});
  assert.equal(result.delivery.recorded,true);
  assert.doesNotMatch(JSON.stringify(service.status()),/测试工作室|preparation|A001|A0001|AI准备|任务_|保存位置/);
});
for(const source of ['feishu','dingtalk','wecom'])test(source+' 模拟平台先选部门再选表，整份文件读取后只将匹配类型计入看板，不自动验收',async t=>{
  const {act,prep,wait,service,calls}=await site(t);
  const {board}=await prep('configure',{profile:profile(),rev:''});
  const assignment={id:task(board).id,rev:board.rev};
  await act(source==='feishu'?'connectFeishuUser':'connect',{source});await wait('idle');
  assert.ok((await act('pickDepartment',{department:'team8',assignment})).error);
  const r=await act('pickDepartment',{department:'team7',assignment});
  assert.ok(r.picker?.id);
  const pane=(action,data={})=>act('picker',{id:r.picker.id,command:{action,...data}});
  const list=await pane('list',{mode:'recent'});
  const found=await pane('choose',{id:list.files[0].id});
  assert.equal(found.tables.length,3);assert.ok(!calls.some(c=>c[1]==='records'));
  assert.ok((await prep('leave')).error);
  await pane('confirm',{id:found.id,download:false});
  const done=await wait('done');
  const d=done.preparation.delivery;
  assert.equal(d.recorded,true);assert.equal(d.receipt.origin,source);
  assert.equal(d.receipt.read,6);assert.equal(d.receipt.basic,2);assert.equal(d.receipt.target,1);
  assert.equal(d.receipt.dupe,3);assert.equal(d.receipt.standard,4);
  const p=await prep('board');
  assert.equal(task(p.board).status,'review');
  assert.equal(p.board.company.totals.passed,0);
  assert.ok((await prep('review',{rev:p.board.rev,id:assignment.id,batch:d.receipt.batch,trace:true,answer:true})).error);
  assert.doesNotMatch(JSON.stringify(d.receipt),/商品档案|测试工作室|demoFile|A001|SKU|table_id|http/);
  assert.doesNotMatch(JSON.stringify(service.status()),/测试工作室|A001|preparation|reportCounts|ofz-receipt/);
  await prep('leave');
  const reset=await act('state');
  assert.equal(reset.state,'idle');assert.equal(reset.summary,undefined);
  assert.equal(reset.preparation.delivery,undefined);
});

test('运行中的窗口和来源不明的锁均不打断，异常退出后可重新保存',async t=>{
  const w=await prepare(t),lock=join(w.root,'.ofz-board.lock');
  await mkdir(lock);
  const marker=join(lock,process.pid+'_'+key());
  await writeFile(marker,'');
  await assert.rejects(w.config(),/另一个窗口/);
  assert.equal((await readdir(lock)).length,1);
  const unknown=join(lock,'不明文件');
  await rename(marker,unknown);
  await assert.rejects(w.config(),/另一个窗口/);
  assert.equal(await readFile(unknown,'utf8'),'');
  const {execFileSync}=await import('node:child_process');
  const pid=Number(execFileSync(process.execPath,['-e','process.stdout.write(String(process.pid))'],{encoding:'utf8',windowsHide:true}));
  assert.ok(pid>0);
  await rename(unknown,join(lock,pid+'_'+key()));
  assert.equal((await w.config()).board.company.tasks.length,8);
  assert.ok(!(await readdir(w.root)).some(n=>n.startsWith('.ofz-board')));
});

test('v1 看板原样备份后升级，保留本机结果、验收、旧卡和去重记录，重开不再备份',async t=>{
  const w=await prepare(t),path=join(w.root,'AI准备.local.json');
  const submitted=await submit(w,(await w.config()).board);
  const {receipt:r,folder}=submitted.delivery;
  const old=loadTicket((await w.run('card',{id:r.id})).html);
  await w.run('review',{rev:submitted.board.rev,id:r.id,batch:r.batch,trace:true,answer:true});
  const v1=JSON.parse(await readFile(path,'utf8'));
  v1.format='ofz-board/1';
  for(const g of v1.groups){delete g.history;delete g.schedule}
  const bytes=Buffer.from(JSON.stringify(v1,null,2)+'\r\n');
  await writeFile(path,bytes);
  const {run,opened}=await prepare(t,{root:w.root});
  const backups=async()=>(await readdir(w.root)).filter(n=>/^AI准备\.local\.v1-.+\.bak$/.test(n));
  assert.equal((await backups()).length,1);
  assert.deepEqual(await readFile(join(w.root,(await backups())[0])),bytes);
  const upgraded=JSON.parse(await readFile(path,'utf8'));
  assert.equal(upgraded.format,'ofz-board/2');
  assert.deepEqual(upgraded.groups[0].tasks,v1.groups[0].tasks);
  assert.equal((await run('start',{file:old})).active.guest,false);
  const {board}=await run('board');
  assert.equal(task(board).passed,true);
  await run('openResult',{id:r.id,batch:r.batch});
  assert.deepEqual(opened,[folder]);
  await assert.rejects(run('collect',{rev:board.rev,receipts:[r]}),/已经登记/);
  const next=fresh(old);
  const updated=await run('collect',{rev:board.rev,receipts:[next]});
  assert.equal(task(updated.board).passed,false);
  assert.deepEqual(task(updated.board).submissions,[{trace:true,answer:true,external:false,result:r}]);
  await prepare(t,{root:w.root});assert.equal((await backups()).length,1);
});
test('周、月、波段逐轮独立，过期任务与旧回执整批拦截，比较仅涵盖同岗同表已交回的待核行',async t=>{
  const w=await prepare(t),{run}=w;
  const first=(await w.config()).board,old=task(first),r={...fresh(old),held:1,ok:1,target:1};
  const second=fresh(task(first,'team8'));
  let {board}=await run('collect',{rev:first.rev,receipts:[r,second]});
  ({board}=await run('review',{rev:board.rev,id:second.id,batch:second.batch,trace:true,answer:true}));
  const next=(cycle,due,rev=board.rev)=>run('nextRound',{cycle,due,rev});
  for(const [cycle,day] of [['weekly','2026-12-30'],['week',''],['month','2026-02-29']])
    await assert.rejects(next(cycle,day),/截止日/);
  await assert.rejects(next('week','2026-12-30',first.rev));
  ({board}=await next('week','2026-12-30'));
  assert.equal(board.company.number,2);
  assert.equal(board.company.totals.new,8);
  assert.equal(board.company.compare.matched,0);
  assert.notEqual(task(board).id,old.id);
  assert.match((await run('card',{id:task(board).id})).html,/第 2 轮 · 按周 · 截止 2026-12-30/);
  await assert.rejects(run('start',{file:ticket(old)}),/归档轮次/);
  await assert.rejects(run('review',{rev:board.rev,id:second.id,batch:second.batch,trace:false,answer:false}));
  const nr=fresh(task(board));
  await assert.rejects(run('collect',{rev:board.rev,receipts:[nr,second]}),/归档轮次/);
  ({board}=await run('collect',{rev:board.rev,receipts:[nr]}));
  assert.deepEqual(board.company.compare,{matched:1,now:0,before:1});
  await assert.rejects(run('collect',{rev:board.rev,receipts:[nr]}),/已经登记/);
  ({board}=await next('month','2027-01-31'));
  ({board}=await next('wave','2027-03-15'));
  const again=await prepare(t,{root:w.root});
  assert.equal((await again.run('board')).board.company.number,4);
  const detail=number=>again.run('history',{number,rev:board.rev});
  const one=(await detail(1)).round;
  assert.equal(one.tasks.find(t=>t.id===second.id).passed,true);
  assert.deepEqual(one.tasks.find(t=>t.id===old.id).result,r);
  assert.deepEqual((await detail(2)).round.tasks[0].result,nr);
  assert.equal((await detail(3)).round.schedule.cycle,'month');
  await assert.rejects(detail(4));
});
