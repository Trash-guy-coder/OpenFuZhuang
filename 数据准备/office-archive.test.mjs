import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,readFile,readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {XLSX} from '../工作台/node.mjs';
import {verifiedTarget} from './office-batch.mjs';
import {archiveFixture,sources} from './office-archive-fixture.mjs';
import {planArchive,showArchive,receiveArchive} from './office-archive.mjs';
import {assetCommand,documentCommand,wecomFile} from './office-assets.mjs';
import {cleanURL,attachmentType} from './office-values.mjs';
import {readOnlyFeishu} from './feishu-readonly.mjs';
import {createOffice} from './office-service.mjs';
const connected=new Set(sources);
async function prep(t,change=()=>{}){
  const root=await realpath(await mkdtemp(join(tmpdir(),'ofz-assets-')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const fixture=archiveFixture();change(fixture);
  const {input,driver}=fixture;
  const plan=await planArchive(input,driver,connected);
  const view=showArchive(plan);
  const approval={id:plan.id,confirm:true,download:true,maps:view.tables.map(x=>({columns:x.fields.map((_,i)=>i),keys:x.keys}))};
  const run=(a={},opts={})=>receiveArchive(plan,{...approval,...a},driver,{root,...opts});
  return {...fixture,run,approval,view,plan,root};
}
test('三平台正文、标签、款色、链接、公式、附件，按内容去重并核对落盘文件',async t=>{
  const {calls,view,run}=await prep(t);
  assert.deepEqual(calls.map(a=>a[1]),['header','header','header']);
  assert.equal(view.tables[3].address,'https://demo.feishu.cn/docx/demoDocs');
  for(const item of view.tables.slice(0,3)){
    assert.equal(item.excluded,3);
    assert.deepEqual(item.keys,[0,1,2]);
    assert.deepEqual(item.fields.slice(3,6).map(f=>f.type),['tag','file','url']);
  }
  const out=await run();
  const {summary:s,folder}=out;
  assert.deepEqual([s.read,s.documents,s.attachments,s.files,s.reused,s.pending,s.held,s.links,s.tags],[3,3,3,1,2,0,0,3,6]);
  assert.equal(await verifiedTarget(out,'folder'),folder);
  const book=await verifiedTarget(out,'workbook');
  const wb=XLSX.read(await readFile(book),{type:'buffer'});
  assert.ok(wb.Sheets.附件&&wb.Sheets.标签&&wb.Sheets.链接);
  const cell=wb.Sheets['原表1_飞书'].K2;
  assert.equal(cell.v,'=1+1');assert.equal(cell.f,undefined);
  const json=await readFile(join(folder,'资料库.json'),'utf8');
  assert.doesNotMatch(json,/fakeToken|fakeResource|notSaved|hidden|private|qpic|负责人|手机|未知列/);
  const {tables}=JSON.parse(json);
  assert.deepEqual(tables[0].rows[0].values.样衣件数,[0]);
  assert.equal(tables[0].rows[0].links[0].url,'https://example.test/?id=001');
  for(const table of tables.slice(0,3))assert.deepEqual(table.rows[0].assets[0].keys,['A001','藏蓝','001']);
  for(const table of tables.slice(3))assert.equal(await readFile(join(folder,table.document.path),'utf8'),'示例工艺说明\nhttps://example.test/?id=A');
  assert.equal((await readdir(join(folder,'附件'))).length,1);
  assert.equal(calls.filter(a=>a[1]==='file').length,3);
  await writeFile(book,'changed');
  await assert.rejects(verifiedTarget(out,'workbook'));
});
test('只索引不下载，勾选范围之外的列不进入请求或资料库',async t=>{
  const {run,approval,calls}=await prep(t,({input})=>input.tables.splice(3));
  for(const a of approval.maps)a.columns=a.columns.filter(n=>n!==7);
  const out=await run({download:false});
  assert.equal(out.summary.attachments,3);assert.equal(out.summary.files,0);
  assert.ok(!calls.some(a=>['file','doc'].includes(a[1])));
  assert.doesNotMatch(JSON.stringify(calls),/说明|fld7|负责人|手机/);
  assert.doesNotMatch(await readFile(join(out.folder,'资料库.json'),'utf8'),/说明|fakeToken|fakeResource/);
  assert.ok(!(await readdir(out.folder)).includes('附件'));
});
test('失效确认、重复列、变更表头、未连接和越界地址均在读记录前拒绝',async t=>{
  const {input,run,approval,calls,fields,driver,root}=await prep(t);
  await assert.rejects(planArchive(input,driver,new Set()));
  for(const address of ['https://demo.feishu.cn.example.test/docx/TestA','https://demo.feishu.cn/docx/TestA?token=x',new URL('/docx/TestA','file:/').href]){
    await assert.rejects(planArchive({...input,tables:[{...input.tables[3],address}]},driver,connected));
  }
  await assert.rejects(run({confirm:false}));
  await assert.rejects(run({id:'old'}));
  await assert.rejects(run({},{clock:()=>Number.MAX_SAFE_INTEGER}));
  const maps=structuredClone(approval.maps);maps[0].keys=[0,0,1];await assert.rejects(run({maps}));
  fields[0][0]='其它列';await assert.rejects(run());
  assert.ok(calls.every(c=>c[1]==='header'));
  assert.deepEqual(await readdir(root),[]);
});
test('单个附件失败仍保留索引。部分授权不尝试下载或假装已取到正文',async t=>{
  const {input,driver,run,calls}=await prep(t,f=>{
    f.input.tables.splice(3);f.driver.capabilities=()=>({table:true,media:false,document:false});
    const prev=f.driver.asset;f.driver.asset=async(t,...args)=>{if(t.source==='dingtalk')throw Error('hidden');return prev(t,...args)};
  });
  const out=await run();
  assert.equal(out.summary.files,1);assert.equal(out.summary.pending,2);assert.equal(out.summary.held,2);
  assert.ok(!calls.some(a=>a[0]==='feishu'&&a[1]==='file'));
  assert.doesNotMatch(await readFile(join(out.folder,'资料库.json'),'utf8'),/hidden/);
  await assert.rejects(planArchive({...input,tables:[archiveFixture().input.tables[3]]},driver,connected),/文档阅读权限/);
});
test('下载中断不发布半批，已生成的临时文件清理',async t=>{
  const {driver,run,root}=await prep(t);
  const ac=new AbortController(),prev=driver.asset;
  driver.asset=async(t,file)=>{if(file)ac.abort();return prev(t,file)};
  await assert.rejects(run({},{signal:ac.signal}),{name:'AbortError'});
  assert.deepEqual(await readdir(root),[]);
});
test('同 SKU 冲突保持未匹配，关联记录只在选中范围解析，私密内容遮蔽',async t=>{
  const {run}=await prep(t,({rows,fields})=>{
    rows[1][0][0]='B002';rows[0][0][7]='phone: 13800138000';
    fields.push(['关联样衣',18,'association','reference']);
    rows[0][0][11]={table_id:'tblDemo',record_ids:['rec0','recMissing']};
  });
  const out=await run();
  const json=await readFile(join(out.folder,'资料库.json'),'utf8');
  const {tables}=JSON.parse(json);
  assert.doesNotMatch(json,/13800138000/);
  assert.equal(tables[2].rows[0].keys[0],'');
  assert.deepEqual(tables[0].rows[0].relations[0].matches,[[1,1],null]);
  assert.equal(out.summary.relations,2);assert.equal(out.summary.status,'review');
});
test('附件仅允许明确来源，链接剔除临时参数，禁止单元格控制命令和输出位置',async t=>{
  const {plan:{tables}}=await prep(t);
  const file={row:'recDemo',field:'fldDemo',token:'fileDemo'};
  assert.equal(assetCommand(tables[0],file)[1],'+record-download-attachment');
  assert.ok(assetCommand(tables[1],file).includes('--resource-id'));
  assert.equal(assetCommand(tables[2],{...file,token:'*ss*ABC_2'})[2],'download');
  for(const table of tables.slice(0,3))assert.throws(()=>assetCommand(table,{...file,token:'--overwrite'}));
  assert.ok(documentCommand(tables[3]).includes('GET'));
  assert.equal(documentCommand(tables[4])[1],'read');assert.equal(documentCommand(tables[5])[2],'get');
  assert.equal(wecomFile('https://wx.qpic.cn/test',true),true);
  for(const url of ['https://wx.qpic.cn.evil.test/','http://wx.qpic.cn','https://127.0.0.1','https://user@wx.qpic.cn']){
    assert.equal(wecomFile(url,true),false);assert.equal(wecomFile(url),false);
  }
  assert.equal(cleanURL('javascript:alert(1)'),'');
  assert.equal(cleanURL('https://example.test/?token=hidden&sku=123#key'),'https://example.test/?sku=123');
  assert.equal(attachmentType(Buffer.from('abc'),'../../evil.exe'),'.bin');
});
test('桌面只读核验本人实际能力，严格模式继续拒绝额外权限，换号立即停止',async()=>{
  const user={available:true,openId:'demo',scope:'base:field:read base:record:retrieve docs:document.media:download base:record:update offline_access'};
  const client=readOnlyFeishu({env:{},loginUser:async()=>assert.fail(),call:async args=>{
    assert.deepEqual(args.slice(0,2),['auth','status']);
    return {brand:'feishu',appId:'demo_app',identity:'user',verified:true,identities:{user}};
  }});
  await assert.rejects(client.connectUser(undefined,()=>{}),/超出/);
  assert.equal(await client.connectUser(undefined,()=>{},true),true);
  assert.deepEqual(client.capabilities(),{table:true,media:true,document:false,broader:true});
  await assert.rejects(client.readAsset('document',()=>assert.fail()),/权限/);
  assert.equal(await client.readAsset('media',async()=>true),true);
  user.openId='other';
  await assert.rejects(client.readAsset('media',()=>assert.fail()),/账号/);
});
test('部分权限可直接使用，只有本人补充确认后才启用文档，旧模式无法发起补充',async()=>{
  let attempts=0;
  const user={available:true,openId:'demo',scope:'base:field:read base:record:retrieve'};
  const client=readOnlyFeishu({env:{},loginUser:async(signal,link,full)=>{
    assert.equal(full,true);attempts++;user.scope+=' docs:document.media:download docx:document:readonly offline_access';
  },call:async()=>({brand:'feishu',appId:'demo_app',identity:'user',verified:true,identities:{user}})});
  await assert.rejects(client.connectUser(undefined,()=>{},false,true));
  await client.connectUser(undefined,()=>{},true);
  assert.equal(attempts,0);assert.equal(client.capabilities().document,false);
  await client.connectUser(undefined,()=>{},true,true);
  assert.equal(attempts,1);assert.equal(client.capabilities().document,true);
  assert.equal(await client.readAsset('document',async()=>'示例'),'示例');
});
test('钉钉关联、查找、附件中的链接和企微子表引用保留来源且只匹配本批',async t=>{
  const {run,calls}=await prep(t,({input,fields,rows,driver})=>{
    input.tables=input.tables.slice(1,3);
    fields.push(['工艺关联',18,'bidirectionalLink','reference'],['工艺标签',1,'text','text'],['查找值',19,'filterUp','lookup']);
    rows[1][0][4]=[{name:'链接',isLink:true,url:'https://example.test/article',resourceId:'notAFile'}];
    rows[1][0].length=rows[2][0].length=11;
    rows[1][0].push({linkedRecordIds:['rec0']},'明线',{value:0});
    rows[2][0].push([{record_id:'rec0'}],'明线',0);
    const read=driver.read;
    driver.read=async(s,args)=>{
      const data=await read(s,args);
      if(data.fields&&s==='wecom')data.fields[11].property_reference={sub_title:'样衣',sub_id:'demoId'};
      if(data.fields&&s==='dingtalk')data.fields[11].config={linkedTableId:'demoTable'};
      return data;
    };
  });
  const out=await run();
  const {tables}=JSON.parse(await readFile(join(out.folder,'资料库.json'),'utf8'));
  for(const [i,tbl] of tables.entries()){
    assert.deepEqual(tbl.rows[0].relations[0].matches,[[i+1,1]]);
    assert.equal(tbl.rows[0].values.查找值,0);
    assert.ok(tbl.rows[0].tags.some(x=>x.label==='明线'));
  }
  assert.equal(out.summary.links,3);
  assert.equal(calls.filter(c=>c[1]==='file').length,1);
});
test('MCP 的本机页无法扩大读取，桌面确认不可跨模式或重复使用，状态仅返回汇总',async t=>{
  const {input,driver,root,calls}=await prep(t,({input})=>input.tables.splice(1));
  calls.length=0;
  for(const full of [false,true]){
    const service=await createOffice({driver,root,full,autoLaunch:false});
    t.after(()=>service.close());
    const u=new URL(service.address);
    const act=async(action,args={})=>{
      const response=await fetch(u.origin+'/local',{method:'POST',headers:{origin:u.origin,'content-type':'application/json',
        'x-office-session':u.hash.slice(1)},body:JSON.stringify({action,...args})});
      return response.json();
    };
    const wait=async expected=>{
      for(let n=0;n<150;n++){
        const r=await act('state');
        if(r.state===expected)return r;
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      assert.fail('状态未到达 '+expected);
    };
    if(!full){
      assert.ok((await act('archiveHeaders',{input})).error);
      assert.ok((await act('renewFeishuUser',{source:'feishu'})).error);
      assert.equal(calls.length,0);continue;
    }
    await act('archiveHeaders',{input});await wait('error');
    assert.equal(calls.length,0);
    await act('connectFeishuUser',{source:'feishu'});await wait('idle');
    await act('archiveHeaders',{input});
    const {preview}=await wait('ready');
    const approval={id:preview.id,confirm:true,download:false,maps:[{columns:[0],keys:[0,-1,-1]}]};
    assert.ok((await act('read',{approval})).error);
    await act('archiveRead',{approval});await wait('done');
    assert.ok((await act('archiveRead',{approval})).error);
    assert.equal(calls.filter(c=>c[1]==='records').length,1);
    assert.doesNotMatch(JSON.stringify(service.status()),/TestA|A001|原款|款号|folder|demo\.feishu/);
  }
});
