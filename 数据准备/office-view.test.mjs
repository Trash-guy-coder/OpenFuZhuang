import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,readFile,rm,writeFile,rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {XLSX} from '../工作台/node.mjs';
import {createOffice} from './office-service.mjs';
import {archiveFixture} from './office-archive-fixture.mjs';
import {readOnlyFeishu} from './feishu-readonly.mjs';
import {connectProvider} from './office-cli.mjs';
import {ordinaryLink,viewHtml,readPicture,readDocument,browserFile,loadReport} from './office-view.mjs';
import {enableWebLinks} from './office-index.mjs';
import {digest} from './office-values.mjs';
import {windowArgs} from './office-window.mjs';

async function example(t,{desktop=true,full=true}={}){
  const root=await realpath(await mkdtemp(join(tmpdir(),'ofz-view-test-')));
  const {driver,input,calls}=archiveFixture();
  const launched=[],grants=[],visible=[];
  const service=await createOffice({autoLaunch:false,root,driver,full,desktop,
    onVisible:x=>visible.push(x),onAuthorized:()=>grants.push('return'),
    sendConsent:async s=>{grants.push(s);return true},
    launch:async target=>{launched.push(target)}});
  t.after(async()=>{service.close();await rm(root,{recursive:true,force:true,maxRetries:3})});
  const u=new URL(service.address);
  const act=async(action,params={})=>{
    const res=await fetch(u.origin+'/local',{method:'POST',headers:{origin:u.origin,'content-type':'application/json','x-office-session':u.hash.slice(1)},
      body:JSON.stringify({action,...params})});
    return res.json();
  };
  async function wait(expected){
    for(let i=0;i<175;i++){
      const r=await act('state');
      if(r.state===expected)return r;
      if(r.state==='error')assert.fail(r.hint);
      await delay(12);
    }
    assert.fail('未到达 '+expected);
  }
  const collect=async()=>{
    await act('connectFeishuUser',{source:'feishu'});await wait('idle');
    await act('archiveHeaders',{input:{...input,tables:[input.tables[0],input.tables[3]]}});
    const {preview}=await wait('ready');
    await act('archiveRead',{approval:{confirm:true,download:true,id:preview.id,
      maps:preview.tables.map(x=>({columns:x.fields.map((_,n)=>n),keys:x.keys}))}});
    return wait('done');
  };
  return {root,driver,calls,launched,grants,visible,service,act,wait,collect};
}
test('桌面独立窗口默认最大化并保留标签栏和地址栏，只接受一次性的工作台首页',()=>{
  const page='http://127.0.0.1:51001/#'+'c'.repeat(64);
  for(const edge of [false,true]){
    const args=windowArgs(page,'D:/临时 目录',edge);
    assert.equal(args.at(-1),page);
    assert.ok(args.includes('--start-maximized')&&args.includes('--new-window'));
    assert.ok(args.includes('--user-data-dir=D:/临时 目录')&&args.includes(edge?'--inprivate':'--incognito'));
    assert.ok(!args.some(x=>x.includes('kiosk')||x.includes('fullscreen')||x.startsWith('--app=')));
  }
  for(const x of [page.replace('127.0.0.1','example.test'),page+'#x',page+'?help',page.replace('51001','66666'),page.replace('/#','/path#'),'--arg',null])
    assert.throws(()=>windowArgs(x,'tmp'));
});
test('飞书仅在缺少登录态时交给客户端，已有授权直接进部门，完成后不再抢焦点',async t=>{
  const {act,driver,grants,calls,visible,wait}=await example(t);
  const user={available:false,status:'missing'};
  const verify=readOnlyFeishu({env:{},call:async args=>{
    assert.equal(args[1],'status');
    return {brand:'feishu',appId:'test_app',identity:'user',identities:{user},verified:true};
  },loginUser:async(_s,link)=>{
    await link('https://accounts.feishu.cn/oauth/v1/device/verify?user_code=DEMO-only');
    Object.assign(user,{openId:'demo',available:true,status:'valid',scope:'base:field:read base:record:retrieve base:table:read search:docs:read offline_access'});
  }});
  driver.capabilities=()=>verify.capabilities();
  driver.connect=(source,signal,onLink)=>connectProvider(source,{feishu:verify,signal,onLink,full:true,personal:true});
  assert.equal((await act('init')).desktop,true);
  assert.deepEqual(grants,[]);
  await act('visible',{fullscreen:false});await act('visible',{fullscreen:true});
  assert.deepEqual(visible,[false]);
  for(let i=0;i<2;i++){
    await act('connectFeishuUser',{source:'feishu'});
    const r=await wait('idle');
    assert.equal(r.selected,'feishu');
    assert.ok(r.capabilities.browse&&r.capabilities.table&&r.capabilities.directory);
    assert.deepEqual(grants,['feishu','return']);
    assert.equal(calls.length,0);
  }
});
test('普通网页只对已归档的地址创建超链接，凭据、脚本、本机路径和内网地址保留为非操作文本',()=>{
  const allowed='https://example.test/item?id=007';
  const invalid=['https://user:pass@example.test/','http://127.0.0.1/','http://localhost/','https://node.local/',
    'http://[::1]/','http://10.0.0.1/','https://example.test/?token=private','https://example.test:1234/',
    'javascript:alert(1)',new URL('/C:/a','file:/').href,'data:text/html,test','=SUM(1)','\\\\server\\share','cmd /c foo'];
  assert.ok(invalid.every(s=>ordinaryLink(s)===''));
  const book=XLSX.utils.book_new();
  const items=[allowed,...invalid];
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(items.map(v=>[,,,,,,,,,v])),'链接');
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['链接 '+allowed,'https://example.test/other']]),'原表1_飞书');
  const bytes=XLSX.write(enableWebLinks(book),{bookType:'xlsx',type:'buffer'});
  const copy=XLSX.read(bytes,{type:'buffer'});
  assert.equal(copy.Sheets.链接.J1.l.Target,allowed);
  for(let n=2;n<=items.length;n++)assert.ok(!copy.Sheets.链接['J'+n].l&&!copy.Sheets.链接['J'+n].f);
  assert.equal(copy.Sheets['原表1_飞书'].A1.l.Target,allowed);
  assert.equal(copy.Sheets['原表1_飞书'].B1.l,undefined);
});
test('本机索引完全离线，原表文本不会成为脚本，网页地址和附件按本批序号或文件摘要打开',async t=>{
  const {act,collect,service,launched}=await example(t);
  assert.ok((await act('report')).error);
  assert.ok((await act('web',{index:0})).error);
  const {folder,summary}=await collect();
  assert.ok((await act('report',{file:'资料库.json'})).error);
  assert.ok((await act('picture',{key:'file'})).error);
  const {report}=await act('report');
  assert.equal(report.files.length,1);assert.equal(report.tables.length,2);
  assert.doesNotMatch(JSON.stringify(report),/demoDocs|TestA|fakeToken|notSaved|private|where|secret|folder/);
  assert.doesNotMatch(JSON.stringify(service.status()),/A001|TestA|example\.test|demoDocs|"report"|"folder"/);
  const html=await readFile(join(folder,browserFile),'utf8');
  const marker=JSON.parse(await readFile(join(folder,'本批完成.json'),'utf8'));
  assert.equal(marker.filesIndex[browserFile].sha,digest(html));
  assert.ok(html.includes("connect-src 'none'")&&!html.includes('<script src='));
  const injected=await viewHtml({...report,team:'</script><img onerror=alert(1)>'});
  assert.ok(!injected.includes('</script><img')&&injected.includes('\\u003c/script\\u003e'));
  const b=XLSX.read(await readFile(join(folder,'资料索引.xlsx')),{type:'buffer'});
  assert.equal(b.Sheets.链接.J2.l.Target,'https://example.test/?id=001');
  assert.equal(b.Sheets['原表1_飞书'].I2.l.Target,'https://example.test/?id=001');
  for(const arg of [{index:-1},{index:1},{index:0,url:'https://example.test/'},{index:'0'},{url:new URL('/a','file:/').href}])
    assert.ok((await act('web',arg)).error);
  assert.equal(launched.length,0);
  assert.deepEqual(await act('web',{index:0}),{opened:true});
  assert.deepEqual(launched,['https://example.test/?id=001']);
  const file=report.files[0];
  assert.match((await act('picture',{key:file.key})).src,/^data:image\/png;base64,/);
  assert.ok((await act('picture',{key:file.key,path:'../资料库.json'})).error);
  assert.ok((await act('picture',{key:'../资料库.json'})).error);
  assert.ok((await act('document',{number:1})).error);
  assert.match((await act('document',{number:2})).body,/示例工艺说明/);
  await assert.rejects(readPicture(folder,{...file,path:'../'+file.path}));
  await assert.rejects(readDocument(folder,{doc:'../资料库.json',docHash:'x'}));
  await writeFile(join(folder,file.path),Buffer.alloc(file.size));
  assert.ok((await act('picture',{key:file.key})).error);
  await writeFile(join(folder,report.tables[1].doc),'替换');
  assert.ok((await act('document',{number:2})).error);
  const index={folder,summary,proof:{library:marker.filesIndex['资料库.json']}};
  assert.ok(await loadReport(index));
  await rename(join(folder,'资料库.json'),join(folder,'本批备份.json'));
  assert.ok((await act('report')).error);
  assert.equal(launched.length,1);
});
test('普通网页模式仅提供可点击地址，不代开网址。标准 MCP 不能使用资料预览和选表操作',async t=>{
  for(const full of [true,false]){
    const {act,collect,launched}=await example(t,{desktop:false,full});
    if(full){await collect();assert.ok((await act('report')).report)}
    else assert.ok((await act('report')).error);
    assert.ok((await act('web',{index:0})).error);
    assert.ok((await act('picker',{id:1,command:{action:'state'}})).error);
    assert.equal(launched.length,0);
  }
});
