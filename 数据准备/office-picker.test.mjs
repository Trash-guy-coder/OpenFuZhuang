import {createPicker} from './office-picker.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir,realpath,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createOffice} from './office-service.mjs';
import {choiceFixture} from './office-archive-fixture.mjs';
import {searchArgs,searchPage,wikiArgs,wikiBase} from './feishu-choose.mjs';
import {listCommand,listPage,pickerTabs,dingProfile,selectedReader} from './office-choose.mjs';
import {departments,department,cleanDepartment,checkBrands} from './office-department.mjs';
import {studio,XLSX} from '../工作台/node.mjs';
async function temp(t){
  const root=await realpath(await mkdtemp(join(tmpdir(),'ofz-choose-')));
  t.after(()=>rm(root,{force:true,recursive:true}));
  return root;
}
function local(address){
  const u=new URL(address);
  return async(action,data={})=>{
    const res=await fetch(u.origin+'/local',{method:'POST',headers:{'content-type':'application/json',origin:u.origin,'x-office-session':u.hash.slice(1)},
      body:JSON.stringify({action,...data})});
    return res.json();
  };
}
async function setup(t,full=true,clock=Date.now){
  const {calls,driver}=choiceFixture();
  const root=await temp(t);
  const opened=[];
  const service=await createOffice({full,root,driver,clock,autoLaunch:false,
    openWecom:async()=>{opened.push('wecom');return true},
    sendConsent:async()=>{opened.push('consent');return true},
    launch:async()=>{opened.push('window')}});
  t.after(()=>service.close());
  const act=local(service.address);
  const wait=async state=>{
    for(let i=0;i<150;i++){
      const r=await act('state');
      if(r.state===state)return r;
      await new Promise(done=>setTimeout(done,15));
    }
    assert.fail('没有到达 '+state);
  };
  const start=async(source='feishu')=>{
    await act(source==='feishu'?'connectFeishuUser':'connect',{source});await wait('idle');
    const r=await act('pickDepartment',{department:'team7'});
    assert.match(r.picker.id,/^[a-f0-9]{32}$/);
    assert.equal(r.picker.source,source);
    assert.equal(r.picker.address,undefined);
    return (action,data={})=>act('picker',{id:r.picker.id,command:{action,...data}});
  };
  return {root,act,wait,start,driver,calls,service,opened};
}
test('选表只在本页使用，凭据限定本次选择，冒用外部地址、旧选项和主页面动作均被拒绝',async t=>{
  const {start,act,calls,opened,service}=await setup(t);
  const pane=await start();
  const {picker}=await act('state');
  assert.equal((await act('init')).picker.id,picker.id);
  assert.equal(service.status().picker,undefined);
  for(const id of [null,'',picker.id+'err','http://127.0.0.1:5555',service.address]){
    assert.ok((await act('picker',{id,command:{action:'list',mode:'recent'}})).error);
  }
  assert.ok((await pane('close')).error);
  assert.ok((await pane('openWecom')).error);
  assert.ok((await act('picker',{id:picker.id,command:{action:'list',mode:'recent'},url:'https://example.test'})).error);
  assert.ok((await act('report')).error);
  assert.equal(calls.length,0);assert.deepEqual(opened,[]);
});
test('搜索只用多维表格类型和当前用户，剥离摘要、所有者、跟踪信息与非表格链接',()=>{
  for(const mode of ['recent','mine','updated']){
    const args=searchArgs(mode);
    assert.deepEqual(args.slice(0,6),['drive','+search','--as','user','--doc-types','bitable']);
    assert.ok(args.includes('--only-title'));
  }
  assert.throws(()=>searchArgs('other'));assert.throws(()=>searchArgs('mine','--raw'));
  const item={title_highlighted:'<h>样衣</h>进度',content_highlighted:'hidden',result_meta:{doc_types:'BITABLE',url:'https://demo.feishu.cn/base/Test123?token=hidden',owner:'hidden'}};
  const results=[item,item,{...item,result_meta:{url:'https://example.org/base/Fake'}},{...item,result_meta:{url:'https://demo.feishu.cn/docx/docdemo'}},
    {...item,result_meta:{doc_types:'BITABLE',url:'https://demo.feishu.cn/wiki/WikiDemo'}}];
  const p=searchPage({identity:'user',data:{results,has_more:true,page_token:'next'}});
  assert.equal(p.entries.length,2);assert.equal(p.entries[0].title,'样衣进度');assert.equal(p.next,'next');
  assert.doesNotMatch(JSON.stringify(p),/hidden|example.org/);
  assert.throws(()=>searchPage({identity:'bot',data:{results}}));
  assert.throws(()=>searchPage({data:{results,has_more:true}}));
  assert.equal(wikiArgs('WikiDemo')[1],'GET');
  const node={node_token:'WikiDemo',obj_type:'bitable',obj_token:'RealBase'};
  assert.equal(wikiBase({data:{node}},'WikiDemo'),'RealBase');
  assert.throws(()=>wikiBase({data:{node}},'OtherNode'));
  assert.throws(()=>wikiBase({data:{node:{...node,obj_type:'docx'}}},'WikiDemo'));
});
test('只有已连接的飞书桌面入口能选表，助手与旧权限不扩大读取',async t=>{
  const {act,calls}=await setup(t,false);
  assert.ok(!(await act('init')).departments);
  assert.ok((await act('pickDepartment',{department:'team7'})).error);
  const d=await setup(t);
  assert.equal((await d.act('init')).departments.length,15);
  assert.ok((await d.act('pickDepartment',{department:'team7'})).error);
  await d.act('connectFeishuUser',{source:'feishu'});await d.wait('idle');
  d.driver.capabilities=()=>({table:true,directory:true});
  assert.ok((await d.act('pickDepartment',{department:'team7'})).error);
  assert.ok((await d.act('pickDepartment',{department:'unknown'})).error);
  assert.equal(d.calls.length+calls.length,0);
});
test('选中的文件只核对表头，确认后一次读全并用商品规则清洗，窗口不能提交任意文件编号或重放',async t=>{
  const {start,calls,act,root,wait,service}=await setup(t);
  const pane=await start();
  assert.equal(calls.length,0);
  const list=await pane('list',{mode:'recent'});
  assert.equal(list.files.length,1);
  assert.doesNotMatch(JSON.stringify(list),/demoFile|nextPage|https:/);
  assert.ok((await pane('choose',{id:'notKnown'})).error);
  assert.ok((await pane('choose',{id:list.files[0].id,base:'other'})).error);
  const found=await pane('choose',{id:list.files[0].id});
  assert.equal(found.tables.length,3);
  assert.ok(calls.every(c=>!['file','records'].includes(c[1])));
  assert.ok((await act('archiveRead',{approval:{id:found.id}})).error);
  assert.ok((await pane('confirm',{id:'old',download:false})).error);
  assert.ok((await pane('confirm',{id:found.id,download:false,maps:[]})).error);
  assert.deepEqual(await readdir(root),[]);
  await pane('confirm',{id:found.id,download:false});
  assert.ok((await pane('confirm',{id:found.id,download:false})).error);
  const r=await wait('done'),c=r.summary.cleaning;
  assert.equal(c.team,'商品企划与运营');
  assert.equal(c.standardRows,4);assert.equal(c.basicRows,2);assert.equal(c.dupe,3);
  assert.equal(c.ok+c.hold+c.dupe+c.skip,c.standardRows);
  assert.equal(calls.filter(c=>c[1]==='records').length,3);
  assert.ok(!calls.some(c=>c[1]==='file'));
  const book=XLSX.read(await readFile(join(r.folder,'部门清洗','业务资料.xlsx')),{type:'buffer'});
  assert.ok(book.Sheets.逐行核对);
  const index=JSON.parse(await readFile(join(r.folder,'资料库.json'),'utf8'));
  assert.match(index.scope,/^Local_[A-P]{16}$/);
  assert.equal(index.tables[0].cleaning.report,'B02');
  assert.doesNotMatch(JSON.stringify(service.status()),/demoFile|A001|商品档案|table_id|选表地址/);
});
test('换部门后旧会话失效，知识库只核对选中的表，返回列表不读取记录',async t=>{
  const {start,act,calls}=await setup(t);
  const pane=await start();
  const list=await pane('list',{mode:'mine'});
  assert.equal(calls.length,1);
  const preview=await pane('choose',{id:list.files[0].id});
  assert.equal(calls.filter(c=>c[1]==='wiki').length,1);
  await pane('back');
  assert.ok((await pane('confirm',{id:preview.id,download:false})).error);
  await act('cancelPicker');
  assert.ok((await pane('state')).error);
  assert.ok(!calls.some(c=>c[1]==='records'));
  const next=await act('pickDepartment',{department:'team8'});
  assert.equal(next.picker.team,'设计开发');
});
test('不同品牌拒绝按同名款号跨表合并',()=>{
  const fields=[{name:'品牌',type:'text'}];
  const rows=['甲','乙'].map(品牌=>({values:{品牌}}));
  assert.throws(()=>checkBrands([{fields,rows}]),/多个品牌/);
});
test('项目的 13 个部门和两个专项全部按自己的标准搭配，结果按资料分区',async t=>{
  assert.equal(departments.filter(d=>!d.special).length,13);
  assert.equal(departments.filter(d=>d.special).length,2);
  for(const d of departments){
    const root=await temp(t);
    const spec=studio.catalog[department(d.id).ids[0]];
    const names=[...spec.req,...spec.either.slice(0,1)];
    const table={title:'部门示例',number:1,fields:names.map(name=>({name,type:'text'})),
      rows:[{order:1,values:Object.fromEntries(names.map(k=>[k,'示例'])),issues:[]}]};
    const r=await cleanDepartment(root,[table],'Local_test',d.id);
    assert.equal(r.summary.matched,1,d.name);
    assert.equal(table.cleaning.report,spec.id,d.name);
    assert.deepEqual(r.summary.files,[studio.zoneNames[spec.zone]+'.xlsx']);
  }
});
test('三平台已授权连接和点部门均不打开客户端或小窗，只有使用者点企微入口才能打开一次客户端',async t=>{
  for(const source of ['feishu','dingtalk','wecom']){
    const {start,opened,calls}=await setup(t);
    const p=await start(source);
    assert.ok((await p('openWecom')).error);
    const list=await p('list',{mode:source==='dingtalk'?'documents':'recent'});
    assert.deepEqual(opened,[]);
    assert.ok((await p('openWecom',{url:'other'})).error);
    if(source==='wecom'){
      assert.ok((await p('openWecom')).watching);
      assert.deepEqual(opened,['wecom']);
      await p('choose',{id:list.files[0].id});
      assert.ok((await p('openWecom')).error);
      assert.deepEqual(opened,['wecom']);
    }else assert.ok((await p('openWecom')).error);
    assert.ok(!calls.some(c=>c[1]==='records'));
  }
});
test('每个部门都有预设检索词，指令仅允许已知的只读列表和分页',()=>{
  for(const d of departments){
    for(const s of ['dingtalk','wecom']){
      const tabs=pickerTabs(s,d.name);
      assert.ok(tabs.length>=3);
      assert.equal(tabs[0].mode,s==='dingtalk'?'documents':'recent');
      for(const t of tabs){
        if(t.mode==='documents'){
          assert.throws(()=>listCommand(s,d.name,'recent'));
          assert.throws(()=>listCommand(s,d.name,t.mode));continue;
        }
        const a=listCommand(s,d.name,t.mode,'Next/1==');
        if(s==='dingtalk'){
          assert.deepEqual(a.slice(0,3),['aitable','base','search']);
          assert.equal(a[a.indexOf('--cursor')+1],'Next/1==');
          assert.equal(a[a.indexOf('--query')+1],t.title);
        }else{
          const body=JSON.parse(a.at(-1));
          assert.equal(body.cursor,'Next/1==');
          if(t.mode==='recent')assert.equal(body.scope,'recent_files');
          else{
            assert.deepEqual(body.doc_types,['smartsheet']);
            assert.equal(body.search_scope,'title');
            assert.deepEqual(body.keywords,t.mode==='updated'?[]:[t.title]);
          }
        }
      }
      assert.throws(()=>listCommand(s,d.name,'mine'));
      assert.throws(()=>listCommand(s,d.name,'--profile'));
      assert.throws(()=>listCommand(s,d.name,'recent','@file'));
      assert.throws(()=>listCommand(s,d.name,'recent','--secret'));
    }
  }
  assert.deepEqual(JSON.parse(listCommand('wecom','设计开发','newest').at(-1)),{scope:'recent_files',limit:1});
  assert.throws(()=>listCommand('feishu','设计开发','recent'));
});
test('钉钉空页保留下一页，企微仅接收智能表格文档 ID，排除链接、文件夹和摘要',()=>{
  const result={bases:[],hasMore:true,nextCursor:'NextDD',returnedCount:0};
  assert.equal(listPage('dingtalk','search',{data:{result}}).next,'NextDD');
  const sample={baseId:'test-1',baseName:' 开发\u202e计划\n',url:'https://example.com/hidden',creator:'hidden'};
  const page=listPage('dingtalk','search',{data:{bases:[sample,sample,{...sample,baseId:'--other'}]},pagination:{hasMore:false}});
  assert.equal(page.entries.length,1);
  assert.equal(page.entries[0].title,'开发计划');
  assert.equal(page.entries[0].key,'test-1');
  assert.doesNotMatch(JSON.stringify(page),/hidden/);
  const rec={type:'smartsheet',id:'hidden',docid:'Doc_123',file_name:'样衣',creator_userid:'hidden',path:'hidden'};
  const wecom=listPage('wecom','recent',{errcode:0,files:[rec,{...rec,type:'sheet'},{...rec,docid:''},{...rec,type:'file'}],files_count:4});
  assert.equal(wecom.entries.length,1);
  assert.equal(wecom.entries[0].key,'Doc_123');
  const doc=listPage('wecom','updated',{docs:[{doc_name:'款式',docid:'DemoTable',doc_type:'smartsheet',text_highlight:['hidden']},
    {doc_name:'文件',docid:'File_1',doc_type:'doc'}]});
  assert.equal(doc.entries.length,1);
  assert.doesNotMatch(JSON.stringify({wecom,doc}),/hidden|File_1/);
  for(const change of [{hasMore:false},{nextCursor:''},{nextCursor:'error-v1:xx'},{returnedCount:4},{success:false},{partial:true},{truncated:true},{code:403}])
    assert.throws(()=>listPage('dingtalk','search',{result:{...result,...change}}));
  assert.throws(()=>listPage('wecom','recent',{errcode:851003,files:[rec]}));
  assert.throws(()=>listPage('wecom','recent',{files:[rec],has_more:true}));
});
test('钉钉账号切换或企微绑定失效，均在查询文件列表前终止',async()=>{
  const receipt={authenticated:true,corpId:'DemoOrg',userId:'DemoUser'};
  let lists=0;
  const reader=selectedReader(async(source,args)=>{
    if(args[0]!=='auth')lists++;
    return source==='wecom'?'unauthorized':{...receipt,corpId:'AnotherOrg'};
  },dingProfile(receipt));
  await assert.rejects(reader('dingtalk','设计开发','documents',''),/切换/);
  await assert.rejects(reader('wecom','设计开发','recent',''),/断开/);
  assert.equal(lists,0);
});
for(const source of ['dingtalk','wecom'])test(source+' 部门选表只用返回的档案，确认后才读所有子表及清洗并核对交付',async t=>{
  const {act,start,wait,calls,service,root}=await setup(t);
  const pane=await start(source);
  assert.equal((await pane('state')).source,source);
  assert.equal((await act('state')).picker.source,source);
  assert.ok((await pane('list',{mode:'mine'})).error);
  assert.ok((await pane('list',{mode:'recent',source:'feishu'})).error);
  assert.equal(calls.length,0);
  const list=await pane('list',{mode:source==='dingtalk'?'documents':'recent'});
  assert.equal(list.files.length,1);
  assert.equal(list.files[0].title,'商品档案');
  assert.doesNotMatch(JSON.stringify(list),/demoBase|demoDoc|cursorWW|cursorDD|不可见/);
  const more=await pane('more');
  assert.equal(more.files.length,2);
  const topics=await pane('list',{mode:'topic0'});
  assert.ok((await pane('choose',{id:more.files[1].id})).error);
  const preview=await pane('choose',{id:topics.files[0].id});
  assert.equal(preview.tables.length,3);
  assert.equal(preview.ignored,source==='wecom'?1:0);
  assert.ok(calls.every(c=>['list','directory','header'].includes(c[1])&&c[0]===source));
  assert.deepEqual(await readdir(root),[]);
  assert.ok((await pane('confirm',{id:preview.id,source:'feishu',download:true})).error);
  assert.equal((await pane('confirm',{id:preview.id,download:false})).state,'reading');
  assert.ok((await pane('confirm',{id:preview.id,download:false})).error);
  const r=await wait('done');
  const out=JSON.parse(await readFile(join(r.folder,'资料库.json'),'utf8'));
  assert.equal(out.summary.file.found,3);
  assert.equal(out.summary.read,6);
  assert.equal(out.summary.cleaning.standardRows,4);
  assert.equal(out.summary.cleaning.basicRows,2);
  assert.equal(out.summary.cleaning.dupe,3);
  assert.equal(out.summary.cleaning.ok,1);
  assert.ok(out.tables.every(x=>x.source===source&&x.rows.length===2));
  assert.ok(calls.every(c=>c[0]===source&&c[1]!=='file'));
  assert.doesNotMatch(JSON.stringify(service.status()),/demoBase|demoDoc|A001|商品档案|cursorWW|cursorDD/);
});
test('从钉钉切到企微，旧列表、文件选项及确认都不可用',async t=>{
  const {start,act,calls}=await setup(t);
  const old=await start('dingtalk'),dlist=await old('list',{mode:'documents'});
  const first=await old('choose',{id:dlist.files[0].id});
  assert.ok((await act('connect',{source:'wecom'})).error);
  await act('cancelPicker');
  const next=await start('wecom');
  assert.ok((await old('state')).error);
  await next('list',{mode:'recent'});
  assert.ok((await next('choose',{id:dlist.files[0].id})).error);
  assert.ok((await next('confirm',{id:first.id,download:false})).error);
  assert.ok(!calls.some(c=>c[1]==='records'));
});
test('企微最近一项变更后置顶，最多等待一分钟，未点选不请求子表与记录',async t=>{
  let now=100;
  const {start,calls}=await setup(t,true,()=>now);
  const pane=await start('wecom');
  const seen=await pane('list',{mode:'recent'});
  assert.ok(seen.watching);
  await pane('newest');
  assert.equal(calls.length,1);
  now+=7000;
  const r=await pane('newest');
  assert.ok(!r.watching&&r.files[0].fresh&&r.files[0].title==='新打开的款式表');
  await pane('newest');
  assert.equal(calls.length,2);
  await pane('list',{mode:'recent'});
  now+=61000;
  const expired=await pane('newest');
  assert.equal(expired.watching,false);
  assert.equal(calls.length,3);
  assert.ok(calls.every(c=>c[1]==='list'));
});

test('钉钉 dws 成功数组、空页和下一页可解析，仍拒绝冲突、部分失败和非表格数据',()=>{
  const mock={_mock:true,_tool:'list_bases',success:true,result:[]};
  assert.deepEqual(listPage('dingtalk','search',mock),{entries:[],next:'',omitted:0});
  const row={baseId:'demo_1',baseName:'设计样衣'};
  assert.equal(listPage('dingtalk','search',{success:true,data:{result:[row]}}).entries[0].key,'demo_1');
  assert.equal(listPage('dingtalk','search',{...mock,nextCursor:'NEXT',hasMore:true}).next,'NEXT');
  for(const o of [{success:false},{partial:true},{warning:'warn'},{bases:[row]},{returnedCount:1},{data:[]},{result:null}])
    assert.throws(()=>listPage('dingtalk','search',{...mock,...o}));
  assert.throws(()=>listPage('wecom','recent',mock));
});
// 只复用返回结构。名称、编号和模拟业务数据均为测试专用。
const dwsSuccess=data=>({data,error:{},meta:{},status:'success',success:true,summary:'测试摘要'});
test('钉钉明确成功时，空错误对象不遮挡快捷查询、搜索或下一页',()=>{
  const row={baseId:'demoBase1',baseName:'虚构样衣表'};
  const reply=dwsSuccess({bases:[row],hasMore:false,returnedCount:1});
  for(const mode of ['topic0','search']){
    const result=listPage('dingtalk',mode,reply);
    assert.equal(result.entries.length,1);
    assert.equal(result.entries[0].title,row.baseName);
    assert.equal(result.omitted,0);
    assert.equal(result.next,'');
  }
  assert.deepEqual(reply.error,{});
  assert.equal(listPage('dingtalk','search',dwsSuccess({bases:[],hasMore:true,nextCursor:'page2',returnedCount:0})).next,'page2');
  for(const patch of [{error:{message:'PRIVATE'}},{error:[]},{status:'failed'},{success:false},{warning:'PRIVATE'},
    {status:undefined},{success:undefined},{partial:true},{complete:false},{code:403},{ok:false},{truncated:true},
    {data:{...reply.data,error:{code:403}}}]){
    assert.throws(()=>listPage('dingtalk','search',{...reply,...patch}),e=>e.message.includes('不完整')&&!e.message.includes('PRIVATE'));
  }
  assert.throws(()=>listPage('wecom','recent',dwsSuccess({files:[]})));
  assert.throws(()=>listPage('dingtalk','search',dwsSuccess({bases:[row],hasMore:true})),/分页/);
  assert.throws(()=>listPage('dingtalk','search',dwsSuccess({bases:[row],returnedCount:2})),/数量/);
  assert.throws(()=>listPage('dingtalk','search',dwsSuccess({unknown:[row]})),/格式/);
});
test('钉钉空错误对象贯穿模拟列表、目录、字段与记录，选表后仍须确认才能读记录',async t=>{
  const {driver,start,wait,calls}=await setup(t);
  const {directory,read}=driver;
  driver.listOfficeFiles=selectedReader(async(s,args)=>args[0]==='auth'?{authenticated:true}:
    args[1]==='space'?dwsSuccess({wikiSpaces:[{workspaceId:'demoSpace'}],hasMore:false}):
    dwsSuccess({nodes:[{nodeId:'demoBase_1',name:'虚构样衣表',nodeType:'file',extension:'able'}],hasMore:false,returnedCount:1}));
  driver.directory=async(...args)=>dwsSuccess((await directory(...args)).data);
  driver.read=async(...args)=>dwsSuccess(await read(...args));
  const pane=await start('dingtalk');
  const list=await pane('list',{mode:'documents'});
  assert.equal(list.files.length,1);
  assert.equal(calls.length,0);
  const preview=await pane('choose',{id:list.files[0].id});
  assert.equal(preview.tables.length,3);
  assert.ok(calls.every(c=>['directory','header'].includes(c[1])));
  assert.equal((await pane('confirm',{id:preview.id,download:false})).state,'reading');
  assert.equal((await wait('done')).summary.read,6);
});
test('钉钉按表名搜索只使用主动提交的词，文档列表失败仍可查找，翻页不串词',async()=>{
  const calls=[];
  const driver={listOfficeFiles:selectedReader(async(source,args)=>{
    if(args[0]==='auth')return {authenticated:true,corpId:'Demo',userId:'Me'};
    calls.push(args);
    if(args[2]==='list')return {success:false};
    return {success:true,result:[{baseId:'id'+calls.length,baseName:'样衣'}],nextCursor:args.includes('--cursor')?'':'next'};
  },'Demo:Me')};
  const p=createPicker({driver,source:'dingtalk',teamId:'team8',reset(){}});
  await assert.rejects(p.action({action:'list',mode:'documents'}));
  for(const q of ['--flag','@file','http://x','a\nb','',{},'表'.repeat(65)])
    await assert.rejects(p.action({action:'search',query:q}));
  assert.throws(()=>listCommand('wecom','设计开发','search','','款式'));
  const first=await p.action({action:'search',query:' 样衣 2026 '});
  assert.equal(first.files.length,1);assert.equal(first.more,true);
  assert.equal(JSON.stringify(first).includes('2026'),false);
  const second=await p.action({action:'more'});
  assert.equal(second.files.length,2);assert.equal(second.more,false);
  assert.deepEqual(calls[2],['aitable','base','search','--query','样衣 2026','--cursor','next','--format','json']);
  assert.equal(calls.length,3);
});
