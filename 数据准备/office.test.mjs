import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,readdir,realpath,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {connect} from 'node:net';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {protocol} from '../办公取数.mjs';
import {authLink,platforms,executable,runProcess,connectProvider,wecomPixels} from './office-cli.mjs';
import {consentArgs} from './office-connect.mjs';
import {locate,suggest,headers,fetchApproved,reports,identify} from './office-records.mjs';
import {deliver,prepare,collectBatch,checkPlan,exercise,demoBatch,previous,receive,remember,changeType,verifiedTarget} from './office-batch.mjs';
import {createOffice,validatePreset} from './office-service.mjs';
import {unzip} from '../工作台/node.mjs';
import {samples} from './生成试读表.mjs';
import {runAgent} from '../工作台/agent.mjs';

async function area(t){
  const dir=await mkdtemp(join(tmpdir(),'ofz-mcp-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  // 交付服务返回真实路径。Windows 的 TEMP 可能经过盘符联接。
  return realpath(dir);
}
const answer=plan=>({confirm:true,id:plan.id,remember:false,maps:plan.tables.map(t=>t.proposed)});
const recCall=args=>args[0]==='api'?args[1]==='POST':args[0]==='aitable'?args[1]==='record':args[1]==='records';
const fixture=(transform=()=>{})=>{
  const {driver,input}=exercise(),calls=[];
  return {input,calls,driver:{read:async(source,args,signal)=>{
    calls.push({source,args,record:recCall(args)});
    const obj=await driver.read(source,args,signal);
    return transform(obj,source,recCall(args),args)??obj;
  },providers:()=>({}),login:async()=>true}};
};
test('选定三家同品牌，先看列名，再按白名单分页并保留前导零和评审原话',async()=>{
  const {input,calls,driver}=fixture();
  const plan=await prepare(input,driver);
  assert.equal(calls.length,3);
  assert.ok(calls.every(c=>!c.record));
  assert.equal(plan.tables[1].proposed.原因,'评审理由');
  const data=await collectBatch(plan,answer(plan),driver);
  assert.deepEqual(data.map(x=>[x.run.read,x.run.kept,x.run.held]),[[2,2,0],[2,2,0],[2,1,1]]);
  assert.equal(data[0].rows[0].款号,'00127');
  assert.equal(data[1].rows[0].原因,'袖口太宽');
  assert.ok(data[2].held[0].原因.includes('实检'));
  const [post,more,ding,wx]=calls.filter(c=>c.record).map(c=>c.args);
  assert.equal(post[2],'/open-apis/bitable/v1/apps/example/tables/tblA/records/search');
  assert.equal(post[post.indexOf('--as')+1],'user');
  assert.deepEqual(JSON.parse(post.at(-1)),{view_id:'vewA',field_names:['款号','SKU编码','颜色','尺码'],automatic_fields:false});
  assert.deepEqual(JSON.parse(more[more.indexOf('--params')+1]),{page_size:100,page_token:'page2'});
  assert.deepEqual(ding.slice(0,3),['aitable','record','query']);
  assert.equal(ding[ding.indexOf('--field-ids')+1],'f1,f2,f3,f0,f4');
  assert.deepEqual(wx.slice(0,3),['smartsheet','records','list']);
  assert.deepEqual(JSON.parse(wx.at(-1)).field_titles,['仓代号','检验批','SKU编码','实退量','实检量','可复架量']);
  assert.equal(Object.hasOwn(JSON.parse(wx.at(-1)),'key_type'),false);
});
test('演练直接交给原清洗器，三表核对和独立结果目录',async t=>{
  const root=await area(t);
  const first=await demoBatch({root}),second=await demoBatch({root});
  assert.notEqual(first.folder,second.folder);
  const {summary:s}=first;
  assert.deepEqual([s.demo,s.read,s.kept,s.held,s.folded,s.skipped,s.bound,s.unbound,s.roles],[true,6,5,1,0,0,3,0,1]);
  const {format,inputs,...receipt}=JSON.parse(await readFile(join(first.folder,'本批完成.json')));
  assert.deepEqual(receipt,s);
  assert.equal(format,'ofz-office/1');
  assert.equal(inputs.length,3);
  const zip=unzip(await readFile(join(first.folder,'整理结果','common.zip')));
  const book=await verifiedTarget(first,'workbook');
  assert.deepEqual(await readFile(book),Buffer.from(zip['核对与标准表.xlsx']));
  assert.equal(await verifiedTarget(first,'tags'),join(first.folder,'整理结果','款式打标.html'));
  assert.equal(await verifiedTarget(first,'folder'),first.folder);
  assert.equal(first.review.total,1);
  assert.match(first.review.items[0].issue,/实退、实检和可复架量不符/);
  assert.match(first.review.items[0].action,/可复架量不能大于实检量/);
  await assert.rejects(verifiedTarget(first,'__proto__'),/核对/);
  const changed=await readFile(book);
  changed[0]^=1;await writeFile(book,changed);
  await assert.rejects(verifiedTarget(first,'workbook'),/内容发生变化/);
  assert.equal(await previous(root),null);
  assert.ok(!(await readdir(root)).some(f=>f.startsWith('.')));
});
test('办公目录只带回核对原件和原截止日。兼容旧批次，拒绝改行、换日和混入其他表',async t=>{
  const root=await area(t),{folder}=await demoBatch({root});
  const invoke=(...flags)=>runAgent(['--input',folder,'--no-model',...flags]);
  await writeFile(join(folder,'无关报表.csv'),'不允许误读');
  await writeFile(join(folder,'配置.json'),'绝不能读取');
  const {report:r}=await invoke();
  assert.equal(r.daySource,'office');assert.equal(r.day,'2026-09-30');
  assert.equal(r.scopeSource,'upstream');assert.equal(r.scope,'DEMO');
  assert.equal(r.office.demo,true);assert.equal(r.office.legacy,false);
  assert.equal(r.sheets.length,3);assert.equal(r.stats.read,6);assert.equal(r.binding.bound,3);
  assert.equal(r.reviewGroups.items[0].first,'F03S01-2');
  assert.equal(r.reviewGroups.items[0].count,1);
  await assert.rejects(invoke('--day','2026-08-30'),/截止日/);
  await assert.rejects(invoke('--scope','Another'),/品牌代号不一致/);
  await assert.rejects(invoke(join(root,'无关.csv')),/单独/);
  const marker=join(folder,'本批完成.json'),sheet=join(folder,'01_feishu_B02_核对.json');
  const original=await readFile(sheet,'utf8');
  await writeFile(sheet,original.replace('00127','00456'));
  await assert.rejects(invoke(),/完整或内容已经改变/);
  await writeFile(sheet,original);
  const {inputs,format,...legacy}=JSON.parse(await readFile(marker));
  await writeFile(marker,JSON.stringify(legacy));
  assert.equal((await invoke()).report.office.legacy,true);
  legacy.sheets[0].source='wecom';
  await writeFile(marker,JSON.stringify(legacy));
  await assert.rejects(invoke(),/完整或内容已经改变/);
  await rm(marker);
  await assert.rejects(invoke(),/请选择一份完整/);
});
test('不能注入命令、附加令牌、重复子表或加入受限分区',()=>{
  const {input}=exercise(),f=input.tables[0],d=input.tables[1],w=input.tables[2];
  for(const bad of [{...input,token:'no'},{...input,scope:'../'},{...input,tables:[]},
    {...input,tables:[f,{...f,address:f.address.replace('vewA','vewB')}]},
    {...input,tables:Array(9).fill(f)}])assert.throws(()=>checkPlan(bad));
  for(const item of [{...w,args:['send']},{...f,token:'no'},{...w,source:'__proto__'},{...w,source:['wecom']},
    {...f,address:'https://notfeishu.cn/base/D?view=vewA&table=tblA'},{...f,address:f.address+'&token=x'},
    {...w,address:'https://doc.weixin.qq.com.invalid/smartsheet/s3_a'},{...w,address:'https://doc.weixin.qq.com/doc/x'},
    {...d,address:'--version'},{...d,sheet:'sheet;send'},{...d,address:'https://alidocs.dingtalk.com/i/nodes/B?tableId=different'},
    ...['X01','L03','M03','chat','files','C05','F01','A03'].map(report=>({...w,report}))])assert.throws(()=>locate(item));
  assert.equal(reports.length,23);
  assert.equal(locate({...w,address:'https://doc.weixin.qq.com/smartsheet/s3_demo?tab=a'}).where.docid,'s3_demo');
  assert.equal(locate({...d,address:'https://alidocs.dingtalk.com/i/nodes/DemoBase?tableId=DemoSheet'}).where.base,'DemoBase');
});
test('不猜货号，歧义或重名列不代选，敏感字段和记录元信息不出现在数据内',async()=>{
  const {driver,input}=fixture((r,s,record)=>{
    if(s==='feishu'&&!record)r.data.items.push({field_name:'手机',field_id:'secret'},{field_name:'附件',field_id:'att'},{field_name:'员工',field_id:'emp'},{field_name:'自定义',field_id:'u',type:11});
    if(s==='wecom'&&record)r.records[0].creator_name='DONT-KEEP';
  });
  const plan=await prepare(input,driver);
  assert.equal(plan.tables[0].fields.length,4);
  const data=await collectBatch(plan,answer(plan),driver);
  assert.doesNotMatch(JSON.stringify(data),/DONT-KEEP|creator_name/);
  for(const group of [['货号'],['款号','ERP款号']])assert.equal(suggest('B02',group.map(name=>({name}))).款号,undefined);
  const m=fixture((r,s,record)=>{if(s==='feishu'&&!record)r.data.items.push({field_name:'款号',field_id:'dup'})});
  await assert.rejects(prepare(m.input,m.driver),/重名/);
});
test('授权必须对应本次全部表和选中列，过期、额外列、缺列不读取任何记录',async()=>{
  const {input,driver,calls}=fixture();
  const p=await prepare(input,driver,{clock:()=>0});
  for(const mutate of [a=>{a.confirm=false},a=>{a.id='XX'},a=>{a.maps.pop()},a=>{a.maps[1]={}},a=>{a.extra='bad'},
    a=>{a.maps[2].仓代号='虚构'},a=>{a.maps[2].仓代号='手机号'},a=>{a.maps[2].仓代号='SKU编码'}]){
    const a=structuredClone(answer(p));mutate(a);
    await assert.rejects(collectBatch(p,a,driver,{clock:()=>5}));
  }
  await assert.rejects(collectBatch(p,answer(p),driver,{clock:()=>p.expiry}),/过期/);
  assert.ok(calls.every(c=>!c.record));
});
test('确认后字段被替换、平台给了额外列、危险单元格或认证异常，全批不交付',async t=>{
  const root=await area(t);
  for(const apply of [
    (r,s,rec)=>{if(s==='dingtalk'&&!rec)r.data.fields[0].fieldId='changed'},
    (r,s,rec)=>{if(s==='dingtalk'&&rec)r.data.records[0].cells.未批准='X'},
    (r,s,rec)=>{if(s==='wecom'&&rec)r.records[0].values.SKU编码=127001},
    (r,s,rec)=>{if(s==='dingtalk'&&rec)r.data.records[0].cells.f4='=2+2'},
    (r,s,rec)=>{if(s==='wecom'&&rec)r.errcode=40003},
    (r,s,rec)=>{if(s==='dingtalk'&&rec)r.outcome='partial_success'},
    (r,s,rec)=>{if(s==='feishu'&&rec)r.identity='bot'},
    (r,s,rec)=>{if(s==='wecom'&&rec)r.records[0].values.SKU编码=[{text:'AA',link:'https://example.invalid'}]}
  ]){
    const {input,driver}=fixture();
    const plan=await prepare(input,driver);
    await assert.rejects(receive(plan,answer(plan),fixture(apply).driver,{root}));
  }
  assert.deepEqual(await readdir(root),[]);
});
test('三方分页断点异常、游标重复、行号撞号、缺记录与总数变化均停止',async()=>{
  for(const apply of [
    (r,s)=>{if(s==='feishu'){r.data.has_more=true;r.data.page_token='page2'}},
    (r,s)=>{if(s==='feishu')r.data.items[0].record_id='same'},
    (r,s)=>{if(s==='feishu')delete r.data.has_more},
    (r,s)=>{if(s==='feishu')r.data.total=3},
    (r,s)=>{if(s==='dingtalk')r.data.hasMore=true},
    (r,s)=>{if(s==='dingtalk')r.data.records=[]},
    (r,s)=>{if(s==='wecom'){r.has_more=true;r.next_cursor=''}},
    (r,s)=>{if(s==='wecom')r.records[1].record_id=r.records[0].record_id},
    (r,s)=>{if(s==='wecom')r.total=7},
    (r,s)=>{if(s==='wecom')delete r.records}
  ]){
    const {input,driver}=fixture((r,s,record)=>{if(record)apply(r,s)});
    const plan=await prepare(input,driver);
    await assert.rejects(collectBatch(plan,answer(plan),driver));
  }
});
test('钉钉空末页和企微多页读取，固定字段投影与游标',async()=>{
  const {input,driver,calls}=fixture((r,s,record,a)=>{
    if(!record)return;
    if(s==='dingtalk'){
      if(a.includes('--cursor'))r.data.records=[];
      else r.data.nextCursor='page2';
    }
    if(s==='wecom'){
      if(JSON.parse(a.at(-1)).cursor)r.records.shift();
      else{r.records.pop();r.has_more=true;r.next_cursor='another'}
    }
  });
  const p=await prepare(input,driver),approved=answer(p);
  delete approved.maps[1].原因;
  const data=await collectBatch(p,approved,driver);
  assert.equal(data[1].run.read,2);
  assert.equal(data[2].run.read,2);
  assert.equal(data[1].rows[0].原因,undefined);
  assert.deepEqual(calls.filter(c=>c.source==='dingtalk'&&c.record).map(c=>c.args[c.args.indexOf('--field-ids')+1]),['f1,f2,f3,f0','f1,f2,f3,f0']);
  assert.ok(calls.some(c=>c.args.at(-1).includes('another')));
});

test('钉钉按已验证的单选类型取名称，不能把人员对象当成单选',async()=>{
  for(const type of ['singleSelect','text']){
    const {input,driver}=fixture((r,s,rec)=>{
      if(s!=='dingtalk')return;
      if(rec)r.data.records[0].cells.f3={id:'opt',name:'通过'};
      else r.data.fields[3].type=type;
    });
    const plan=await prepare(input,driver);
    const done=collectBatch(plan,answer(plan),driver);
    if(type==='singleSelect')assert.equal((await done)[1].rows[0].结果,'通过');
    else await assert.rejects(done,/复合单元格/);
  }
});
test('按批选择记住范围，只存规范化定位和列对应，没有数据、授权码或历史决定',async t=>{
  const root=await area(t);
  const {driver,input}=fixture();
  input.tables[0].address+='&from=ignored';
  const plan=await prepare(input,driver);
  assert.equal(await previous(root),null);
  const result=await receive(plan,{...answer(plan),remember:true},driver,{root});
  assert.equal(result.remembered,true);
  const prev=await previous(root);
  assert.equal(prev.maps[1].原因,'评审理由');
  assert.equal(prev.tables.length,3);
  assert.doesNotMatch(JSON.stringify(prev),/ignored|00127|confirm|袖口|token|授权码/);
  await remember(root,null);
  assert.equal(await previous(root),null);
});
test('固定官方登录和本机原生程序，拒绝混用无关的链接、脚本或平台参数',async()=>{
  assert.ok(authLink('feishu','click https://accounts.feishu.cn/oauth/device?user_code=DEMO'));
  assert.ok(authLink('wecom','扫码 https://work.weixin.qq.com/ai/qc/gen?scode=DEMO'));
  for(const str of ['http://work.weixin.qq.com/ai/qc/gen?scode=no','https://evil.invalid/login?code=n',
    'https://work.weixin.qq.com.evil.invalid/ai/qc/gen?scode=no','https://work.weixin.qq.com/other?scode=no'])assert.equal(authLink('wecom',str),'');
  assert.equal(await executable('wecom',{PATH:'',OFZ_WECOM_CLI:process.execPath}),null);
  assert.equal(await executable('dingtalk',{PATH:'',OFZ_DWS_CLI:'./dws.cmd'}),null);
  await assert.rejects(executable('__proto__'));
  assert.equal(platforms.feishu.login,undefined,'飞书连接不得触发通用智能体授权');
  assert.deepEqual(platforms.dingtalk.login,['auth','login','--no-browser']);
  assert.deepEqual(platforms.wecom.login,['auth','init','--noninteractive','--no-browser']);
});
async function web(t,driver=fixture().driver,onVisible,sendConsent){
  const root=await area(t),opened=[];
  const session=await createOffice({root,driver,onVisible,sendConsent,autoLaunch:false,launch:async p=>{opened.push(p)}});
  t.after(()=>session.close());
  const u=new URL(session.address);
  const call=(body,headers={})=>fetch(u.origin+'/local',{method:'POST',body:JSON.stringify(body),
    headers:{'content-type':'application/json',origin:u.origin,'x-office-session':u.hash.slice(1),...headers}});
  const action=async(action,rest={})=>await (await call({action,...rest})).json();
  async function wait(state){
    for(let i=0;i<120;i++){
      const r=await action('state');
      if(r.state===state)return r;
      if(r.state==='error')throw Error(r.hint);
      await delay(20);
    }
    assert.fail(state+' 超时');
  }
  return {session,call,action,wait,u,root,opened};
}
test('连接页显示回执只通知本机启动器一次，不触发登录或读取',async t=>{
  let count=0;
  const {session,call,action,opened}=await web(t,undefined,()=>count++);
  const initial=session.status();
  assert.equal((await call({action:'visible'},{'x-office-session':'bogus'})).status,403);
  assert.equal((await call({action:'visible',source:'feishu'})).status,400);
  assert.equal(count,0);
  assert.deepEqual(await action('visible'),{ok:true});
  assert.deepEqual(await action('visible'),{ok:true});
  assert.equal(count,1);
  assert.deepEqual(session.status(),initial);
  assert.deepEqual(opened,[]);
});
test('会话片段不进入 HTML、地址参数或 MCP 回执，拒绝跨站提交与任意调用',async t=>{
  const {u,call,session}=await web(t);
  const res=await fetch(u.origin);
  assert.equal(res.status,200);
  assert.match(res.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.equal((await res.text()).includes(u.hash.slice(1)),false);
  assert.ok(!JSON.stringify(session.status()).includes(u.hash.slice(1)));
  for(const extra of [{'x-office-session':'bogus'},{origin:'https://example.invalid'},{'sec-fetch-site':'cross-site'},{'content-type':'text/plain'}]){
    assert.equal((await call({action:'demo'},extra)).status,403);
  }
  assert.equal((await call({action:'read',approval:{confirm:true}})).status,400);
  assert.equal((await call({action:'state',cmd:'arbitrary'})).status,400);
  assert.equal((await call({action:'arbitrary'})).status,400);
  assert.equal((await call({action:'login',source:'constructor'})).status,400);
  assert.equal((await call({a:'x'.repeat(65537)})).status,413);
  assert.equal(session.status().state,'idle');
});
test('飞书和钉钉只接受各自平台及本机回调，授权地址完整编码成单个参数',()=>{
  const feishu='https://accounts.feishu.cn/open-apis/authen/v1/authorize?client_id=cli_example&response_type=code&redirect_uri='+
    encodeURIComponent('http://127.0.0.1:17562/oauth/feishu')+'&state=sample&code_challenge=test&code_challenge_method=S256';
  const ding='https://login.dingtalk.com/oauth2/auth?client_id=test&response_type=code&redirect_uri='+
    encodeURIComponent('http://127.0.0.1:54321/callback')+'&scope=openid+test&prompt=consent';
  assert.deepEqual(consentArgs('feishu',feishu),['--','--open-url=feishu://applink/client/web_url/open?mode=window&url='+encodeURIComponent(feishu)]);
  assert.deepEqual(consentArgs('dingtalk',ding),['dingtalk://dingtalkclient/page/link?url='+encodeURIComponent(ding)+'&pc_slide=true']);
  for(const [source,url,wrong] of [['feishu',feishu,ding],['dingtalk',ding,feishu]]){
    for(const bad of [wrong,url.replace('127.0.0.1','example.org'),url.replace('https:','http:'),url+'&redirect_uri=x',url+'&client_secret=bad',
      url+'#test',url.replace('https://','https://a@'),url.replace('?','/other?'),url+' --new-window',url.replace('code&','token&')])
      assert.equal(consentArgs(source,bad),undefined);
  }
  assert.equal(consentArgs('feishu',feishu.replace('S256','plain')),undefined);
  assert.equal(consentArgs('dingtalk',ding.replace('54321','99999')),undefined);
  assert.equal(consentArgs('wecom',ding),undefined);
});
test('官方工具分块输出的企业微信扫码图仅转成像素，不保留终端文字或写图片',async()=>{
  const grid=Array.from({length:29},()=>Array(29).fill(0));
  for(const [x,y] of [[4,4],[4,18],[18,4]]){
    for(let i=0;i<7;i++)for(let j=0;j<7;j++)grid[y+i][x+j]=Number(Math.max(Math.abs(i-3),Math.abs(j-3))!==2);
  }
  const block=[];
  for(let i=0;i<29;i+=2)block.push(grid[i].map((v,j)=>' ▀▄█'[v+2*(grid[i+1]?.[j]??0)]).join(''));
  const rows=grid.map(row=>row.join(''));
  assert.deepEqual(wecomPixels(block),rows);
  assert.equal(wecomPixels(block.slice(1)),undefined);
  assert.equal(wecomPixels(block.map(r=>r.replaceAll('█',' '))),undefined);
  const script="const out="+JSON.stringify('扫码\nhttps://work.weixin.qq.com/ai/qc/gen?scode=TEST\n'+block.join('\r\n')+'\r\n等待确认\n')+
    ";process.stdout.write(out.slice(0,124));setTimeout(()=>process.stdout.write(out.slice(124)),15)";
  const links=[],received=[];
  assert.equal(await runProcess(process.execPath,['-e',script],{login:true,source:'wecom',onQr:q=>received.push(q),onLink:u=>links.push(u)}),true);
  assert.equal(links.length,1);
  assert.deepEqual(received,[rows]);
});
test('只向客户端转交一次，打开客户端不表示成功，打不开也不另开浏览器',async t=>{
  const url='https://login.dingtalk.com/oauth2/auth?client_id=test&response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A54321%2Fcallback';
  const {driver}=fixture();
  const sent=[];
  let finish;
  driver.connect=async(s,signal,link)=>{
    await link(url.replace('127.0.0.1','example.org'));
    await link(url);await link(url);
    return new Promise(resolve=>finish=resolve);
  };
  const {action,opened,session}=await web(t,driver,undefined,async(s,target)=>{sent.push([s,target]);return sent.length===1});
  for(const mode of ['client','manual']){
    await action('connect',{source:'dingtalk'});
    const r=await action('state');
    assert.equal(r.handoff,mode);
    assert.equal(r.state,'login');assert.deepEqual(r.connected,[]);
    assert.deepEqual(opened,[]);
    assert.doesNotMatch(JSON.stringify(session.status()),/redirect_uri|authUrl/);
    await action('cancelLogin');finish(true);
    assert.equal((await action('state')).authUrl,'');
  }
  assert.deepEqual(sent,[['dingtalk',url],['dingtalk',url]]);
});
test('仅飞书个人入口可申请本人授权，没有设备链接时不能伪造授权结果',async t=>{
  const {driver}=fixture(),sent=[];
  const link='https://accounts.feishu.cn/oauth/v1/device/verify?user_code=TEST-DEMO';
  let mode='oauth',finish;
  driver.providers=()=>({feishu:{mode}});
  driver.connect=async(s,signal,notify,qr,personal)=>{
    assert.equal(personal,true);
    await notify(link);
    return new Promise(r=>finish=r);
  };
  const {action,session,call}=await web(t,driver,undefined,async(s,url)=>{sent.push([s,url]);return true});
  const request={action:'connectFeishuUser',source:'feishu'};
  assert.equal((await call(request)).status,400);
  mode='personal';
  assert.equal((await call({...request,source:'dingtalk'})).status,400);
  assert.equal((await call({...request,url:link})).status,400);
  assert.equal((await call(request)).status,200);
  const waiting=await action('state');
  assert.equal(waiting.handoff,'client');assert.equal(waiting.state,'login');
  assert.deepEqual(sent,[['feishu',link]]);
  assert.doesNotMatch(JSON.stringify(session.status()),/TEST-DEMO|user_code/);
  await action('cancelLogin');finish(true);
  assert.deepEqual((await action('state')).connected,[]);
});
test('企业微信扫码像素只在本机等待时可见，取消后迟到的回调失效',async t=>{
  const {driver}=fixture();
  const qr=Array(29).fill('0'.repeat(29));
  let late,done;
  driver.connect=async(s,signal,link,show)=>{
    late=show;show(qr);link('https://work.weixin.qq.com/ai/qc/gen?scode=EXAMPLE');
    return new Promise(resolve=>done=resolve);
  };
  const {action,session}=await web(t,driver);
  await action('connect',{source:'wecom'});
  const state=await action('state');
  assert.deepEqual(state.qr,qr);assert.equal(state.authUrl,'');
  assert.equal(session.status().qr,undefined);
  await action('cancelLogin');late(qr);done(true);
  assert.equal((await action('state')).qr,undefined);
});
test('钉钉确认登录后才继续，企业微信已有绑定不重复申请',async()=>{
  const seen=[];
  const desktop=async s=>{seen.push('open '+s);return true};
  const feishu={verify:async()=>{seen.push('consent');return true}};
  const call=async(s,args)=>{
    seen.push(s+' '+args.join(' '));
    if(s==='wecom')return 'authorized';
    return {authenticated:true};
  };
  for(const s of ['feishu','dingtalk','wecom'])assert.equal(await connectProvider(s,{desktop,call,feishu}),true);
  assert.deepEqual(seen,['consent','dingtalk auth status --readonly --format json','wecom auth show --status']);
  await assert.rejects(connectProvider('dingtalk',{desktop,call:async()=>({authenticated:false})}),/尚未确认/);
  const calls=[];
  await assert.rejects(connectProvider('wecom',{desktop,call:async(s,args)=>{
    calls.push(args.join(' '));return 'unauthorized';
  }}),/尚未完成/);
  assert.deepEqual(calls,['auth show --status','auth init --noninteractive --no-browser','auth show --status']);
  await assert.rejects(connectProvider('other',{desktop,call}),/未支持/);
});
test('首次连接只打开官方授权请求，已有授权直接进入原页面，取消后不再请求授权',async()=>{
  const calls=[];
  let signed=false;
  const call=async(s,args,o)=>{
    calls.push(args[1]);
    if(args[1]==='status')return {authenticated:signed};
    assert.deepEqual(args,['auth','login','--no-browser']);
    o.onLink('official');signed=true;return true;
  };
  const onLink=url=>calls.push(url);
  assert.ok(await connectProvider('dingtalk',{call,onLink}));
  assert.ok(await connectProvider('dingtalk',{call,onLink}));
  assert.deepEqual(calls,['status','login','official','status','status']);
  const cancel=new AbortController();
  await assert.rejects(connectProvider('dingtalk',{signal:cancel.signal,call:async()=>{
    cancel.abort();return {authenticated:false};
  }}),{name:'AbortError'});
  const checks=[];
  const feishu={connectUser:async(_signal,notify)=>{
    checks.push('check');
    if(checks.length===1)notify('authorize');
    return true;
  }};
  for(let i=0;i<2;i++)assert.ok(await connectProvider('feishu',{personal:true,feishu,onLink:a=>checks.push(a)}));
  assert.deepEqual(checks,['check','authorize','check']);
});
test('取消登录作废本轮授权页，迟到回执不能接通另一平台，启动和授权都不读表',async t=>{
  const {driver,calls}=fixture();
  let finish,old;
  driver.connect=async(s,signal,link)=>{
    if(s==='wecom'){
      old=signal;link('https://work.weixin.qq.com/ai/qc/gen?scode=EXAMPLE');
      return new Promise(resolve=>finish=resolve);
    }
    link('https://work.weixin.qq.com/ai/qc/gen?scode=EXAMPLE');
    return true;
  };
  const {session,action,call,wait}=await web(t,driver);
  assert.deepEqual((await action('init')).connected,[]);
  assert.equal((await call({action:'demo'})).status,400);
  assert.equal((await call({action:'connect',source:'wecom',url:'bad'})).status,400);
  await action('connect',{source:'wecom'});
  assert.match((await action('state')).authUrl,/EXAMPLE/);
  assert.doesNotMatch(JSON.stringify(session.status()),/EXAMPLE|https|authUrl/);
  assert.equal((await action('cancelLogin')).authUrl,'');
  assert.ok(old.aborted);
  await action('connect',{source:'dingtalk'});
  finish(true);
  const state=await wait('idle');
  assert.deepEqual(state.connected,['dingtalk']);
  assert.equal(state.authUrl,'');
  assert.equal(state.selected,'dingtalk');
  assert.equal(calls.length,0);
});
test('本机页面确认与整批交付，旧确认不能重复读取，助手只见汇总',async t=>{
  const {driver,calls,input}=fixture(),{session,action,wait,call,root,opened}=await web(t,driver);
  assert.equal((await call({action:'workbook'})).status,400);
  await action('headers',{input});
  const a=await wait('ready');
  assert.ok(calls.every(c=>!c.record));
  const approval={id:a.preview.id,maps:a.preview.tables.map(t=>t.proposed),confirm:true,remember:false};
  await action('read',{approval});
  const final=await wait('done');
  assert.equal(final.summary.bound,3);
  assert.equal(final.summary.held,1);
  assert.match(final.review.items[0].issue,/可复架量/);
  assert.equal(final.hasTags,true);
  for(const name of ['workbook','tags','folder'])assert.deepEqual(await action(name),{opened:true});
  assert.deepEqual(opened,[join(final.folder,'核对与标准表.xlsx'),join(final.folder,'整理结果','款式打标.html'),final.folder]);
  assert.equal((await call({action:'tags',path:'x'})).status,400);
  await writeFile(opened[1],'仅模拟被替换的页面');
  assert.equal((await call({action:'tags'})).status,400);
  assert.equal(opened.length,3);
  assert.ok(final.folder.startsWith(root));
  assert.equal((await call({action:'read',approval})).status,400);
  const outside=JSON.stringify(session.status());
  assert.doesNotMatch(outside,/reviewGroups|可复架量|首条|issue|\.xlsx|\.html|proof|核对与标准表/);
  assert.doesNotMatch(outside,/https|127\.0\.0|DEMO|DemoBase|s3_demo|袖口|00127|vewA|评审理由|appSecret|folder|user_code/);
  assert.equal((await readdir(root)).length,1);
});
test('取消会中断后续分页，不输出部分批次，也不能由 MCP 直接传入授权',async t=>{
  const {input,driver,calls}=fixture();
  const read=driver.read;
  driver.read=async(s,a,signal)=>{
    if(recCall(a))await delay(20000,null,{signal});
    return read(s,a,signal);
  };
  const {session,action,wait,root}=await web(t,driver);
  await action('headers',{input});
  const {preview:p}=await wait('ready');
  await action('read',{approval:{id:p.id,maps:p.tables.map(t=>t.proposed),confirm:true,remember:false}});
  await wait('reading');
  session.close();
  await delay(40);
  assert.equal(session.status().state,'cancelled');
  assert.ok(calls.every(x=>!x.record));
  assert.deepEqual(await readdir(root),[]);
});
test('MCP 两类握手和工具白名单，不能传原始地址、令牌或本机确认',async()=>{
  let opened=0,closed=false;
  const id='a'.repeat(32);
  const server=protocol(async()=>{opened++;return {status:()=>({session:id,state:closed?'cancelled':'idle'}),close:()=>{closed=true}}});
  const msg=(method,params)=>server.dispatch({jsonrpc:'2.0',id:1,method,params});
  assert.equal((await msg('tools/list')).error.code,-32002);
  const meta={'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientInfo':{name:'test',version:'1'},'io.modelcontextprotocol/clientCapabilities':{}};
  const recent=await msg('server/discover',{_meta:meta});
  assert.equal(recent.result.resultType,'complete');
  assert.ok(recent.result.supportedVersions.includes('2026-07-28'));
  assert.equal((await msg('tools/list',{_meta:meta})).result.tools.length,3);
  assert.equal((await msg('tools/list',{_meta:{'io.modelcontextprotocol/protocolVersion':'3000-01-01'}})).error.code,-32022);
  assert.equal((await msg('initialize',{protocolVersion:'2025-06-18'})).result.protocolVersion,'2025-06-18');
  await server.dispatch({jsonrpc:'2.0',method:'notifications/initialized'});
  assert.deepEqual((await msg('tools/list')).result.tools.map(t=>t.name),['office_read','office_status','office_cancel']);
  const call=(name,args)=>msg('tools/call',{name,arguments:args});
  for(const args of [{token:'abc'},{path:'file'},{confirm:true},{tables:[{report:'B02',source:'feishu',address:'https://example.invalid'}]},{tables:[{report:'M03',source:'wecom'}]}]){
    assert.equal((await call('office_read',args)).error.code,-32602);
  }
  assert.equal(opened,0);
  const status=async(...args)=>JSON.parse((await call(...args)).result.content[0].text);
  assert.equal((await status('office_read',{tables:[{source:'dingtalk',report:'D01'}]})).session,id);
  await status('office_read',{});assert.equal(opened,1);
  assert.equal((await status('office_status',{session:id})).state,'idle');
  assert.equal((await call('office_cancel',{session:'b'.repeat(32)})).error.code,-32602);
  assert.equal((await status('office_cancel',{session:id})).state,'cancelled');
  server.exit();
});

test('工具探测与 MCP 配置只使用本机路径，不读取账号或令牌',()=>{
  const entry=fileURLToPath(new URL('../办公取数.mjs',import.meta.url));
  const run=opt=>JSON.parse(execFileSync(process.execPath,[entry,opt],{
    env:{...process.env,OFZ_LARK_CLI:'./test',OFZ_DWS_CLI:'./test',OFZ_WECOM_CLI:'./test'},
    encoding:'utf8',windowsHide:true
  }));
  const check=run('--check');
  assert.equal(check.loginChecked,false);
  assert.deepEqual(check.installed,{feishu:false,dingtalk:false,wecom:false});
  assert.deepEqual(run('--config'),{mcpServers:{openfuzhuang:{command:process.execPath,args:[entry,'--mcp']}}});
});
test('原生子进程不带助手密钥，不把平台报错和长编号带回对话',async()=>{
  const old=process.env.OFZ_FAKE_TOKEN;
  process.env.OFZ_FAKE_TOKEN='test_key';
  try{
    const invoke=js=>runProcess(process.execPath,['-e',js],{source:'feishu'});
    assert.deepEqual(await invoke("console.log(JSON.stringify({filtered:!process.env.OFZ_FAKE_TOKEN}))"),{filtered:true});
    for(const script of ["console.error('DONT-PASS');process.exit(7)","console.log('DONT-PASS')","console.log('{\"value\":9007199254740993}')"]){
      await assert.rejects(invoke(script),e=>e.message.includes('平台未完成读取')&&!e.message.includes('DONT-PASS'));
    }
  }finally{if(old===undefined)delete process.env.OFZ_FAKE_TOKEN;else process.env.OFZ_FAKE_TOKEN=old}
});
test('按本机工作台词典认列，个人字段、公式、利润和嵌套失败状态均会拦下',async()=>{
  const names=['主款号','商家 SKU 编码','原色名称','Size','货号'];
  assert.deepEqual(suggest('B02',names.map(name=>({name}))),{款号:'主款号',SKU编码:'商家 SKU 编码',颜色:'原色名称',尺码:'Size'});
  const {driver,input}=fixture((r,s,rec)=>{
    if(s==='wecom'&&!rec)for(const [field_title,field_type] of [['取件人','FIELD_TYPE_USER'],['运算','formula'],['Email','text'],['底价','number'],['access_key','text']]){
      r.fields.push({field_id:'field'+r.fields.length,field_type,field_title});
    }
  });
  const plan=await prepare(input,driver);
  assert.equal(plan.tables[2].fields.length,6);
  for(const fail of [
    (r,s,rec)=>{if(s==='dingtalk'&&rec)r.data.truncated=true},
    (r,s,rec)=>{if(s==='feishu'&&rec)r.data.code=401},
    (r,s,rec)=>{if(s==='wecom'&&rec)r.warning='数据未完整返回'},
    (r,s,rec)=>{if(s==='dingtalk'&&rec)r.data.records[1].cells.f4='用户地址：无法外发'}
  ])await assert.rejects(collectBatch(plan,answer(plan),fixture(fail).driver));
});
test('23 类办公表使用同一列字典，逐一覆盖必需列和可选列',async()=>{
  assert.equal(reports.length,23);
  const {input}=exercise();
  for(const s of reports){
    const t=locate({...input.tables[0],report:s.id});
    const names=[...s.required,...s.optional];
    const fields=await headers(t,{read:async()=>({code:0,data:{has_more:false,items:names.map((field_name,n)=>({field_name,field_id:'fld'+n,type:1}))}})});
    assert.deepEqual(fields.map(f=>f.name),names,s.id);
    const map=suggest(s.id,fields);
    assert.deepEqual(Object.keys(map),names,s.id);
    assert.equal(identify(fields).report,s.id);
    assert.equal(identify([...s.required,...s.oneOf.slice(0,1)].map(name=>({name}))).report,s.id);
  }
});
test('只预选平台，三表自动识别。缺编号、歧义或多个完整类型均需业务选择',async()=>{
  assert.deepEqual(validatePreset([{source:'feishu'},{source:'wecom',report:'auto'}]),
    [{source:'feishu',report:'auto'},{source:'wecom',report:'auto'}]);
  const {driver,input,calls}=fixture();
  input.tables.forEach(t=>delete t.report);
  const plan=await prepare(input,driver);
  assert.deepEqual(plan.tables.map(t=>t.report),['B02','D01','C03']);
  assert.ok(plan.tables.every(t=>t.automatic));
  assert.ok(calls.every(c=>!c.record));
  const guess=(...names)=>identify(names.map(name=>({name})));
  assert.equal(guess('货号','SKU编码','颜色','尺码').report,'auto');
  assert.equal(guess('款号','SKU编码','颜色','色名','颜色','尺码').report,'auto');
  assert.equal(guess('版次','评审时间','结果').report,'auto');
  assert.equal(guess('开发号','版次','评审时间','结果').report,'D01');
  const two=guess('款号','SKU编码','颜色','尺码','稿版','过稿时间','评审结果');
  assert.equal(two.report,'auto');
  assert.deepEqual(two.candidates.map(c=>c.report),['B02','D01']);
  assert.deepEqual(two.proposed,{});
  assert.equal(guess('店铺','产品名称').candidates.length,0);
});
test('已填商品角色和多选特征直接带入款卡。空、冲突与未知角色只留一次待核，不把未知原文写回',async t=>{
  const root=await area(t);
  for(const roles of [['引流','引流款'],['引流款','利润款'],['待定',''],['自定词待核实','自定词待核实']]){
    const {driver,input}=fixture((o,s,data)=>{
      if(s!=='feishu')return;
      if(!data)o.data.items.push({field_name:'商品角色',field_id:'rr',type:3},{field_name:'款式特征（多选）',field_id:'ff',type:4});
      else Object.assign(o.data.items[0].fields,{商品角色:roles[Number(!o.data.has_more)],'款式特征（多选）':['质感款','结构款']});
    });
    input.tables[0].report='auto';
    const plan=await prepare(input,driver);
    assert.equal(plan.tables[0].proposed.款式角色,'商品角色');
    assert.equal(plan.tables[0].proposed.款式特征,'款式特征（多选）');
    const delivered=await receive(plan,answer(plan),driver,{root,day:'2026-09-30'});
    const data=await readFile(join(delivered.folder,'01_feishu_B02_核对.json'),'utf8');
    assert.doesNotMatch(data,/自定词待核实/);
    const zip=unzip(await readFile(join(delivered.folder,'整理结果','common.zip')));
    const card=JSON.parse(Buffer.from(zip['款式证据.jsonl']).toString('utf8').trim());
    assert.deepEqual(card.款式特征,['质感款','结构款']);
    if(roles[0]==='引流'){
      assert.equal(delivered.summary.roles,0);assert.equal(card.款式角色,'引流款');
      assert.equal(card.角色来源,'原表');assert.equal(delivered.proof.tags,undefined);
    }else{
      assert.equal(delivered.summary.roles,1);
      assert.equal(card.款式角色,null);
      assert.equal(card.补标原因,roles[0]==='引流款'?'同款角色冲突':roles[0]==='待定'?'原表角色为空':'原表角色无法识别');
    }
  }
});
test('两列评审保留单一原话，不把矛盾的评审当成品牌意见',async t=>{
  const root=await area(t);
  for(const mode of ['exact','both','wrong']){
    const {driver,input}=fixture((o,s,data)=>{
      if(s!=='dingtalk')return;
      if(!data){
        o.data.fields[4].name='不过原因';
        o.data.fields.push({name:'通过理由',fieldId:'yes',type:'text'});
      }else{
        const [a,b]=o.data.records;
        if(mode==='both')a.cells.yes='同时写入两列';
        b.cells.f4=mode==='wrong'?'未通过一列有内容':'';
        b.cells.yes=mode==='wrong'?'':'袖口已收窄';
      }
    });
    const plan=await prepare(input,driver),m=plan.tables[1].proposed;
    assert.equal(m.通过原因,'通过理由');assert.equal(m.未过原因,'不过原因');assert.equal(m.原因,undefined);
    const result=await receive(plan,answer(plan),driver,{root,day:'2026-09-30'});
    const part=JSON.parse(await readFile(join(result.folder,'02_dingtalk_D01_核对.json'),'utf8'));
    if(mode==='exact')assert.deepEqual(part.rows.map(r=>r.原因),['袖口太宽','袖口已收窄']);
    else{
      assert.equal(part.run.held,1);
      const expected=mode==='both'?'通过和未过原因同时有值':'评审结论与原因所在列不一致';
      assert.equal(part.held[0].原因,expected);
      assert.ok(result.review.items.some(g=>g.issue.endsWith(expected)));
      assert.doesNotMatch(JSON.stringify(part),/同时写入两列|未通过一列有内容/);
    }
  }
});
test('待选类型阻断整批，改选不重读表头也不延长时限，旧确认作废',async()=>{
  const {input,driver,calls}=fixture((o,s,data)=>{
    if(!data&&s==='feishu')o.data.items.push(...['稿版','过稿时间','评审结果'].map((field_name,i)=>({field_name,field_id:'f'+i,type:1})));
  });
  input.tables[0].report='auto';
  const plan=await prepare(input,driver);
  const change={id:plan.id,index:0,report:'B02'};
  assert.equal(plan.tables[0].report,'auto');
  const a=answer(plan);
  a.maps[0]=suggest('B02',plan.tables[0].fields);
  await assert.rejects(collectBatch(plan,a,driver),/确定每张表/);
  for(const item of [{report:'M03'},{report:'auto'},{index:'0'},{id:'stale'},{index:-1},{keys:[]}]){
    assert.throws(()=>changeType(plan,{...change,...item}));
  }
  assert.throws(()=>changeType(plan,change,()=>plan.expiry),/过期/);
  const fixed=changeType(plan,change);
  assert.notEqual(fixed.id,plan.id);
  assert.equal(fixed.expiry,plan.expiry);
  await assert.rejects(collectBatch(fixed,a,driver),/改变或已过期/);
  assert.equal(calls.length,3);
  assert.ok(calls.every(c=>!c.record));
  assert.equal((await collectBatch(fixed,answer(fixed),driver))[0].run.kept,2);
});
test('沿用时只复用已选且身份未变的字段，改品牌、改视图、同名换列时不会套用',async t=>{
  const root=await area(t),{input,driver}=fixture();
  const first=await prepare(input,driver),maps=answer(first).maps;
  delete maps[1].原因;
  await remember(root,first,maps);
  const history=await previous(root);
  const again=await prepare(input,driver,{history});
  assert.equal(again.tables[1].restored,true);
  assert.equal(again.tables[1].proposed.原因,undefined);
  const changed=fixture((o,s,data)=>{
    if(!data&&s==='feishu')o.data.items[0].field_id='newID';
    if(!data&&s==='dingtalk')o.data.fields[1].type='newKind';
  });
  const drift=await prepare(input,changed.driver,{history});
  assert.deepEqual(drift.tables.map(s=>s.changed),[['款号'],['版次'],[]]);
  assert.equal(drift.tables[0].proposed.款号,undefined);
  await assert.rejects(collectBatch(drift,answer(drift),changed.driver),/缺少/);
  assert.ok(changed.calls.every(c=>!c.record));
  assert.ok((await prepare({...input,scope:'Other'},driver,{history})).tables.every(t=>!t.restored));
  input.tables[0].address=input.tables[0].address.replace('vewA','vewB');
  assert.equal((await prepare(input,driver,{history})).tables[0].restored,undefined);
  delete history.marks;
  assert.equal((await prepare(input,driver,{history})).tables[1].legacy,true);
});
test('改表种接口只接受本次显示的表头。过期确认与任意入参不能改变表格范围',async t=>{
  const {driver,input,calls}=fixture();
  const {action,wait,call}=await web(t,driver);
  await action('headers',{input});
  const {preview:p}=await wait('ready');
  const change={id:p.id,index:0,report:'D01'};
  const updated=await action('type',{change});
  assert.notEqual(updated.preview.id,p.id);
  assert.equal(updated.preview.tables[0].report,'D01');
  assert.equal((await call({action:'type',change})).status,400);
  assert.equal((await call({action:'type',change:{...change,id:updated.preview.id,address:'fake'}})).status,400);
  assert.equal(calls.length,3);
  assert.ok(calls.every(c=>!c.record));
});
test('清洗中断时仅回收本次未完成目录，之前的结果不受影响',async t=>{
  const root=await area(t);
  const old=await demoBatch({root});
  const {input,driver}=fixture(),plan=await prepare(input,driver);
  const data=await collectBatch(plan,answer(plan),driver);
  data[2].run.read++;
  await assert.rejects(deliver(data,{root,demo:true}));
  assert.deepEqual((await readdir(root)).map(x=>join(root,x)),[old.folder]);
});

test('钉钉嵌套分页回执完整读入，保护游标、矛盾页数和未完成标记均停止',async()=>{
  const {driver,input}=fixture((r,s,rec,a)=>{
    if(s!=='dingtalk')return;
    if(!rec)return {ok:true,data:{result:r.data}};
    const tail=a.includes('--cursor');
    return {ok:true,data:{result:{records:[r.data.records[tail?1:0]]},pagination:{totalCount:2,has_more:!tail,next_cursor:tail?'':'second'}}};
  });
  const p=await prepare(input,driver);
  assert.equal((await collectBatch(p,answer(p),driver))[1].rows.length,2);
  for(const bad of [{nextCursor:'error-v1:test'},{pagination:{total_count:3}},{complete:false},{result:{success:false}}]){
    const mock=fixture((r,s,rec)=>{if(s==='dingtalk'&&rec)Object.assign(r.data,bad)});
    await assert.rejects(collectBatch(p,answer(p),mock.driver));
    assert.equal(mock.calls.filter(c=>c.record&&c.source==='dingtalk').length,1);
  }
});

test('浏览器空预连接不阻止会话按时关闭和退出',async t=>{
  const {u,session}=await web(t);
  const conn=connect(Number(u.port),u.hostname);
  t.after(()=>conn.destroy());
  await once(conn,'connect');
  const closed=once(conn,'close',{signal:AbortSignal.timeout(2400)});
  session.close();
  await closed;
  assert.equal(session.status().state,'cancelled');
});

test('三份公开试读表逐字节可重建。三平台跨页回执与直接清洗 Excel 的业务计数一致',async t=>{
  const root=await area(t),{input}=exercise(),files=samples();
  const location=fileURLToPath(new URL('./三表试读/',import.meta.url));
  const examples={};
  for(const [i,example] of files.entries()){
    assert.deepEqual(await readFile(join(location,example.name)),Buffer.from(example.bytes));
    examples[input.tables[i].source]=example.rows;
    input.tables[i].report='auto';
  }
  const pages=[];
  const driver={async read(s,a){
    const [headers,...rows]=examples[s];
    const fields=headers.map((name,j)=>({field_id:'f'+j,field_name:name}));
    const cells=(v,ids=false)=>Object.fromEntries(v.map((x,j)=>[ids?'f'+j:headers[j],x]));
    if(!recCall(a)){
      if(s==='feishu')return {code:0,data:{has_more:false,items:fields}};
      if(s==='dingtalk')return {ok:true,data:{fields:headers.map((name,j)=>({fieldId:'f'+j,name}))}};
      return {errcode:0,has_more:false,fields:headers.map((field_title,j)=>({field_title,field_id:'f'+j}))};
    }
    const start=s==='feishu'?Number(JSON.parse(a[a.indexOf('--params')+1]).page_token||0):
      s==='dingtalk'?a.includes('--cursor')?Number(a.at(-1)):0:Number(JSON.parse(a.at(-1)).cursor||0);
    const data=rows.slice(start,start+100);
    pages.push(data.length);
    if(s==='feishu')return {code:0,data:{has_more:!start,total:101,...(!start?{page_token:'100'}:{}),
      items:data.map((row,i)=>({record_id:'r'+(i+start),fields:cells(row)}))}};
    if(s==='dingtalk')return {ok:true,data:{totalCount:101,nextCursor:start?'':'100',
      records:data.map((row,i)=>({recordId:'r'+(i+start),cells:cells(row,true)}))}};
    return {errcode:0,total:101,has_more:!start,...(!start?{next_cursor:'100'}:{}),
      records:data.map((row,i)=>({record_id:'r'+(i+start),values:cells(row)}))};
  }};
  const plan=await prepare(input,driver);
  assert.equal(pages.length,0);
  const {summary:s,folder}=await receive(plan,answer(plan),driver,{root,day:'2026-09-30'});
  assert.deepEqual(pages,[100,1,100,1,100,1]);
  assert.deepEqual([s.read,s.kept,s.held,s.bound,s.unbound,s.styles,s.rolesImported,s.roles],[303,302,1,201,0,101,100,1]);
  for(const path of [location,folder]){
    const {report:r}=await runAgent(['--input',path,'--day','2026-09-30','--no-model']);
    assert.equal(r.stats.notes,0);
    assert.deepEqual([r.stats.read,r.stats.ok,r.stats.hold,r.binding.bound,r.binding.unbound,r.styleTags.total,r.styleTags.imported,r.styleTags.pending],
      [303,302,1,201,0,101,100,1]);
  }
});
