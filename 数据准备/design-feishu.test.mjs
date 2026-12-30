// 只使用虚构表格、模拟官方工具和独立临时目录。不会查找或连接实际账号。
import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {dirname,basename,join} from 'node:path';
import {mkdtemp,realpath,rm,readFile,readdir,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {choiceFixture} from './office-archive-fixture.mjs';
import {createPreparation} from './prep-service.mjs';
import {digest} from './office-values.mjs';
import {designRows,makeDesignData} from './design-model.mjs';
import {feishuScope,keyHash} from './design-identifiers.mjs';
import {cloudLocator,previewCloudLedger} from './design-ledger.mjs';
import {key} from './prep-model.mjs';
import {createPicker} from './office-picker.mjs';
import {receiveArchive} from './office-archive.mjs';
import {ledgerPicker,readFeishuLedger} from './design-feishu.mjs';
import {previewArchive,restoreSource,recoverDirectSource} from './design-archive.mjs';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const input='品牌,款名,品类,SKU,颜色\n甲,晴,衬衣,001,藏蓝\n甲,春,裙子,,\n甲,秋,外套,,';
async function setup(t,options={}){
  const p=await realpath(tmpdir()),root=await realpath(await mkdtemp(join(p,'ofz-cloud17-')));
  t.after(async()=>{
    assert.equal(dirname(root),p);assert.match(basename(root),/^ofz-cloud17-\w+$/);
    await rm(root,{recursive:true,force:true});
  });
  const f=choiceFixture(),{driver,fields,rows,calls}=f;
  fields.push(['款名',1],['品类',3],['品牌',1]);
  const row=(code,name,category,sku)=>[code,sku?'藏蓝':'',sku,['不能转标'],[{file_token:'fakeToken'+code,name:'款图.png'}],null,null,null,null,null,null,null,name,category,'甲'];
  rows[0]=[row('A01','晴','衬衣','001'),row('B02','春','裙子',''),row('C03','其他','其他','')];
  driver.asset=async(t,file)=>{calls.push(['feishu','asset',file]);return png};
  let w,session,now=Date.now();
  const api=await createPreparation({root,clock:()=>now,launch:async()=>{},getDriver:()=>driver,...options});
  t.after(()=>api.close());
  const call=async(type,args={})=>{
    const v=await api.run({type,...args},{root:join(root,'output')});
    if(v.work)w=v.work;
    if(v.cloud)session=v.cloud.token;
    return v;
  };
  const act=(type,args)=>call(type,{id:w.id,rev:w.rev,...args});
  const cloud=(action,args)=>act('designCloud'+action,{session,...args});
  const wait=async()=>{
    for(let i=0;i<300;i++){
      const r=await cloud('State');
      if(!['connecting','reading'].includes(r.cloud.state))return r;
      await delay(5);
    }
    assert.fail('等待飞书响应超时');
  };
  const pick=async(action,params={})=>{
    let v=(await cloud('Pick',{command:{action,...params}})).picker;
    for(let i=0;i<300&&v.state==='loading';i++){await delay(5);v=(await cloud('Pick',{command:{action:'state'}})).picker}
    assert.notEqual(v.state,'loading');return v;
  };
  const connect=async()=>{await act('designCloudStart');return (await wait()).cloud};
  const choose=async(mode='recent')=>{
    assert.equal((await connect()).state,'picking');
    const list=await pick('list',{mode});
    assert.ok(!JSON.stringify(list).includes('demoFile'));
    return pick('choose',{id:list.files[0].id});
  };
  const confirm=async(m,{download=true,sheets=[1,2,3]}={})=>{
    assert.equal((await pick('confirm',{id:m.id,sheets,download})).state,'reading');
    return wait();
  };
  const photo=image=>act('designPicture',{image:image.id});
  const link=(v,choices=[])=>act('designLink',{preview:v.id,sameBrand:true,confirm:true,choices});
  await call('designStart');
  const v=await api.file('csv',Buffer.from(input));
  const accepted=await call('submit',{id:v.id,index:0,confirm:true});
  await call('designOpen',{id:accepted.delivery.designId});
  return {...f,api,root,act,call,cloud,wait,pick,choose,connect,confirm,photo,link,work:()=>w,tick:n=>now+=n};
}
test('本机旧进度 → 选飞书台账 → 只读必要字段 → 看图匹配 → 合并 → 本机打标',async t=>{
  const h=await setup(t),scope=await h.choose('mine');
  assert.equal(scope.state,'confirm');assert.equal(scope.tables.length,3);
  assert.equal(scope.ledger,true);assert.equal(scope.download,true);
  assert.deepEqual(scope.tables[0].photos,['款式图片']);
  assert.equal(h.calls.some(c=>['asset','records'].includes(c[1])),false);
  const {cloud,preview:v}=await h.confirm(scope);
  assert.equal(cloud.state,'ready',cloud.hint);
  assert.deepEqual([v.sheets,v.read,v.ready,v.checkable,v.blocked],[3,9,1,1,1]);
  assert.deepEqual([v.cloud.pictures,v.cloud.missing],[1,0]);
  assert.equal(v.rows[0].via,cloudLocator(1,1));
  assert.equal(v.rows[0].compare[0].kind,'ledger');
  assert.equal(v.rows[1].manual,true);
  assert.equal(v.rows[2].choice,undefined);
  assert.doesNotMatch(JSON.stringify(v),/file_token|fakeToken|demoFile|rec0|tblFile|私有|不能转标|https:|base64|附件\//);
  const queries=h.calls.filter(c=>c[1]==='records');
  assert.equal(queries.length,3);
  for(const [, ,args] of queries)assert.deepEqual(JSON.parse(args.at(-1)),{
    field_names:['款号','颜色','SKU',...(args[2].includes('tblFile1')?[]:['尺码']),'款名','品类','品牌','款式图片'],automatic_fields:false});
  assert.deepEqual(h.calls.filter(c=>c[1]==='asset').map(c=>c[2].row),['rec0','rec1']);
  const pic=v.rows[0].compare[0];
  assert.equal((await h.photo(pic)).url,'data:image/png;base64,'+png.toString('base64'));
  assert.deepEqual((await h.link(v)).linked,{applied:1,manual:0,cleared:0});
  assert.equal(h.work().pictureRows,1);
  await assert.rejects(h.photo(pic));
  const id=h.work().id;
  await h.call('designClose');await h.call('designOpen',{id});
  const {rows}=await h.act('designTrace');
  assert.equal(rows[0].images.length,1);assert.ok(!rows[1].images&&rows[1].pending);
  const b=await h.act('designAssign',{selected:[],routes:[]});
  const task=b.work.tasks[0].id,assigned=await h.act('designRows',{task});
  assert.equal(assigned.rows.length,1);
  assert.equal(assigned.rows[0].images.length,1);
  assert.deepEqual(assigned.rows[0].labels,[]);
  assert.equal((await h.photo(assigned.rows[0].images[0])).url,'data:image/png;base64,'+png.toString('base64'));
  const out=await h.act('designSave',{task,updates:[{id:assigned.rows[0].id,labels:['基础款','结构款']}]});
  assert.equal(out.work.counts.done,1);assert.equal(out.work.pictureRows,1);
  assert.doesNotMatch(await readFile(join(h.root,'设计分工',id+'.local.json'),'utf8'),/fakeToken|base64|demoFile|rec0|tblFile/);
});

test('首次授权只转交经核对的飞书地址，旧会话过期，登录续期由本人选择',async t=>{
  const launch=[],access=[];
  const h=await setup(t,{promptLogin:async(s,url)=>{launch.push([s,url]);return true},onAuthorized:async()=>access.push(1)});
  const link='https://accounts.feishu.cn/oauth/v1/device/verify?user_code=TEST-ONLY';
  let release,permission=false;
  const replied=new Promise(r=>{release=r});
  h.driver.connect=async(s,signal,notify,qr,personal,renew)=>{
    assert.equal(s,'feishu');assert.equal(personal,true);
    if(renew){permission=true;return true}
    await notify('https://invalid.example/verify?user_code=FAKE');await notify(link);await notify(link);
    await replied;return true;
  };
  h.driver.capabilities=()=>({table:true,directory:true,media:false,browse:permission});
  const login=await h.connect();
  assert.equal(login.state,'grant');assert.equal(login.opened,true);
  assert.deepEqual(launch,[['feishu',link]]);
  assert.equal(h.calls.length,0);
  release();await delay(0);const {cloud}=await h.wait();
  assert.equal(cloud.state,'more');assert.ok(!cloud.link);
  assert.equal(access.length,1);
  await assert.rejects(h.pick('list',{mode:'recent'}));
  await h.cloud('Renew');
  const fresh=(await h.wait()).cloud;
  assert.equal(fresh.state,'picking');assert.equal(fresh.media,false);
  await assert.rejects(h.cloud('State',{session:login.token}));
  await h.cloud('Cancel');await assert.rejects(h.cloud('State'));
  assert.equal(h.calls.length,0);
});
test('未授权素材时只核对编号，不能从浏览器强行传入图片令牌或额外字段',async t=>{
  const h=await setup(t);
  const caps=h.driver.capabilities;
  h.driver.capabilities=()=>({...caps(),media:false});
  const scope=await h.choose();
  assert.equal(scope.download,false);assert.equal(scope.noMedia,true);
  const approve={id:scope.id,download:false,sheets:[2]};
  for(const extra of [{download:true},{sheets:[2,2]},{sheets:[0]},{sheets:[]},{sheets:['2']},{id:key()},
    {address:'https://example.test'}, {columns:['手机']},{file_token:'fakeToken'}]){
    await assert.rejects(h.pick('confirm',{...approve,...extra}));
  }
  assert.ok(h.calls.every(c=>c[1]!=='records'));
  const {preview:v}=await h.confirm(scope,approve);
  assert.equal(v.read,3);assert.equal(v.cloud.omitted,2);assert.equal(v.cloud.download,false);
  assert.equal(v.ready,1);assert.equal(v.checkable,1);assert.ok(v.rows.every(r=>!r.compare));
  assert.ok(h.calls.every(c=>c[1]!=='asset'));
  const reads=h.calls.filter(c=>c[1]==='records');
  assert.equal(reads.length,1);assert.ok(reads[0][2][2].includes('tblFile1'));
  assert.ok(!JSON.parse(reads[0][2].at(-1)).field_names.includes('款式图片'));
  await h.link(v,[v.rows[1].choice]);assert.equal(h.work().pictureRows,0);
});
test('已授权不切换窗口，去飞书只按本人点击；搜索、列表翻页与重选不读记录',async t=>{
  let opens=0;
  const h=await setup(t,{openFeishu:async()=>{opens++;return true},promptLogin:async()=>{opens++;return true}});
  const c=await h.connect();
  assert.ok(c.canOpen&&c.state==='picking'&&opens===0);
  const list=await h.pick('list',{mode:'recent'});
  assert.equal(list.more,true);assert.equal(list.files.length,1);
  await assert.rejects(h.cloud('Open',{url:'https://example.test'}));
  await h.cloud('Open');assert.equal(opens,1);
  const more=await h.pick('more');assert.equal(more.files.length,2);
  await h.pick('list',{mode:'updated'});
  assert.ok((await h.pick('choose',{id:list.files[0].id})).error);
  const scope=await h.pick('choose',{id:'updated1'});
  assert.equal(scope.state,'confirm');
  assert.equal((await h.pick('back')).state,'list');
  await assert.rejects(h.pick('confirm',{id:scope.id,sheets:[1],download:true}));
  assert.ok(h.calls.every(c=>!['records','asset'].includes(c[1])));
  await h.cloud('Cancel');assert.equal(h.work().counts.noCode,3);
});
test('取消、超时、重选和跨批次均不能继续读候选图或合并，未保存原件',async t=>{
  const h=await setup(t);
  for(const op of ['cancel','expire','another','close']){
    const {preview:v}=await h.confirm(await h.choose());
    const ref=v.rows[0].compare[0],w=h.work(),id=w.id;
    assert.ok((await h.photo(ref)).url);
    await assert.rejects(h.act('designPicture',{image:ref.id,path:'附件/无效.png'}));
    await assert.rejects(h.act('designPicture',{image:key()}));
    await assert.rejects(h.act('designPicture',{image:ref.id,rev:key()}));
    if(op==='cancel')await h.act('designCancelLedger');
    if(op==='expire')h.tick(11*60000);
    if(op==='another')await h.connect();
    if(op==='close')await h.call('designClose');
    await assert.rejects(h.photo(ref));await assert.rejects(h.link(v));
    assert.equal((await h.call('designOpen',{id})).work.counts.noCode,3);
    assert.ok(!(await readdir(join(h.root,'设计分工'))).some(f=>f.startsWith('配图_')));
  }
});
test('下载候选款图中途返回，取消在途读取、原分工不变，无台账文件残留',async t=>{
  const h=await setup(t),scope=await h.choose();
  let active,ended=false;
  h.driver.asset=async(t,f,dir,signal)=>{
    active=signal;
    return new Promise((ok,fail)=>signal.addEventListener('abort',()=>{ended=true;fail(Error('cancelled'))},{once:true}));
  };
  assert.equal((await h.pick('confirm',{id:scope.id,sheets:[1],download:true})).state,'reading');
  for(let i=0;i<100&&!active;i++)await delay(5);
  assert.ok(active);
  await h.cloud('Cancel');
  assert.ok(ended&&active.aborted);
  await assert.rejects(h.cloud('State'));
  assert.equal(h.work().counts.noCode,3);
  assert.ok(!(await readdir(join(h.root,'设计分工'))).some(f=>f.startsWith('配图_')));
});

test('同一飞书子表补款号后用原记录匹配。跨子表、跨文件、冲突 SKU、同名都不自动认款',()=>{
  const t={source:'feishu',where:{app:'demoOriginal',table:'tblMain'}},scope=feishuScope(t);
  const data=[['品牌','款名','品类','SKU'],['甲','原名','上衣','S1'],['甲','待核','裙子','S2']].map((c,i)=>({c,n:i+1}));
  const original=designRows({id:'F01S01',sheet:1,data},0,{online:[{id:'recA',order:1,tableScope:scope},{id:'recB',order:2,tableScope:scope}]});
  const j={id:key(),rev:key(),data:makeDesignData([original])};
  function checkSheet(s){
    const data=[['品牌','款号','款名','品类','SKU'],['甲','A','原名','上衣',''],['甲','B','待核','裙子','S8']].map((c,i)=>({c,n:i+1}));
    return previewCloudLedger(j,[{id:'F01S03',sheet:3,scope:s,records:['recA','recB'].map(keyHash),data}],digest('test'),Date.now);
  }
  const plan=checkSheet(scope);
  assert.equal(plan.view.ready,1);assert.equal(plan.view.blocked,1);
  const [a,b]=plan.view.rows;
  assert.equal(a.to,'款号 A');assert.match(a.basis,/同一飞书子表/);
  assert.ok(plan.choices.get(a.choice).position);
  assert.match(b.why,/冲突/);
  for(const where of [{app:t.where.app,table:'tblOther'},{app:'otherApp',table:t.where.table}]){
    const next=checkSheet(feishuScope({...t,where})).view;
    assert.equal(next.ready,0);assert.equal(next.rows[0].manual,true);
    assert.doesNotMatch(JSON.stringify(next),/tblMain|demoOriginal|recA|recB/);
  }
});
test('没有可用编号列的子表不读，含重名编号列的子表不读，目录变化后不再读取',async t=>{
  const h=await setup(t),read=h.driver.read;
  h.driver.read=async(s,a,...rest)=>{
    const value=await read(s,a,...rest);
    if(a[1]==='GET'&&a[2].includes('tblFile1'))value.data.items.push({field_name:'正式款号',field_id:'fld999',type:1});
    if(a[1]==='GET'&&a[2].includes('tblFile2'))value.data.items=value.data.items.filter(f=>f.field_name!=='款号');
    return value;
  };
  const scope=await h.choose();
  assert.match(scope.tables[1].problem,/重复/);assert.match(scope.tables[2].problem,/没有款号/);
  for(const sheets of [[2],[3],[1,3]])await assert.rejects(h.pick('confirm',{id:scope.id,sheets,download:true}));
  const dir=h.driver.directory;
  h.driver.directory=async f=>{const r=await dir(f);r.data.tables[0].name='改名';return r};
  const stopped=await h.confirm(scope,{sheets:[1]});
  assert.equal(stopped.cloud.state,'error');assert.ok(!stopped.preview);
  assert.ok(h.calls.every(c=>c[1]!=='records'));
});
test('品牌不符、表头或分页异常、返回未选列、矛盾字段均不部分放行，不请求图片',async t=>{
  const h=await setup(t),read=h.driver.read;
  for(const scenario of ['brand','pages','fields','extra','ambiguous']){
    h.driver.read=read;
    const scope=await h.choose();
    h.driver.read=async(s,a,...rest)=>{
      const v=await read(s,a,...rest);
      if(a[1]==='GET'&&scenario==='fields')v.data.items[0].type=2;
      if(a[1]==='POST'){
        const f=v.data.items[0].fields;
        if(scenario==='brand')f.品牌='乙';
        if(scenario==='pages')v.data.has_more=true;
        if(scenario==='extra')f.手机='禁止传入';
        if(scenario==='ambiguous')f.款号=['A','B'];
      }
      return v;
    };
    const r=await h.confirm(scope,{sheets:[1]});
    assert.equal(r.cloud.state,'error',scenario);
    assert.ok(!r.preview);assert.doesNotMatch(JSON.stringify(r),/禁止传入|demoFile|fakeToken/);
    assert.equal(h.work().counts.noCode,3);
  }
  assert.ok(h.calls.every(c=>c[1]!=='asset'));
});
test('素材失败不妨碍可靠编号，普通链接、非图附件与非款图列均不下载',async t=>{
  const h=await setup(t),attempts=[];
  h.fields.push(['报价合同',17],['设计人',11],['原图链接',15],['吊牌价',2],['客户图',17]);
  for(const r of h.rows[0])r.push([{file_token:'blocked',name:'款图.png'}],{open_id:'hidden'},'https://example.test/file',99,[{file_token:'blocked2'}]);
  h.rows[0][0][4].push({file_token:'doc1',name:'说明.pdf'},{file_token:'doc2',name:'链接.svg'},
    {file_token:'bad1',name:'误填.png'}, {name:'无效.png',url:'https://example.test/file'});
  h.driver.asset=async(t,f)=>{
    attempts.push(f.token);
    if(f.token==='bad1')return Buffer.from('<svg></svg>');
    throw Error('neverReturnDetails');
  };
  const scope=await h.choose(),r=await h.confirm(scope,{sheets:[1]});
  assert.deepEqual(attempts,['fakeTokenA01','bad1','fakeTokenB02']);
  assert.doesNotMatch(JSON.stringify([scope,r]),/其他图|报价合同|客户图|设计人|原图链接|neverReturnDetails|https:|hidden/);
  assert.equal(r.preview.cloud.pictures,0);assert.equal(r.preview.cloud.missing,4);
  assert.equal(r.preview.ready,1);assert.equal((await h.link(r.preview)).linked.applied,1);
  assert.equal(h.work().pictureRows,0);
});
test('合并仅保留采纳图，文件被替换不显示，旧请求与个人打标表无法取得图片',async t=>{
  const h=await setup(t),other=Buffer.concat([png,Buffer.from('two')]);
  h.driver.asset=async(t,f)=>f.row==='rec0'?png:other;
  const {preview:v}=await h.confirm(await h.choose(),{sheets:[1]});
  assert.equal(v.cloud.pictures,2);
  await h.link(v);
  const id=h.work().id,dir=join(h.root,'设计分工','配图_'+id,'附件');
  assert.deepEqual(await readdir(dir),[digest(png)+'.png']);
  const a=await h.act('designAssign',{selected:[],routes:[]}),task=a.work.tasks[0];
  const p=JSON.parse(await readFile(join(h.root,'设计分工',id+'.local.json'),'utf8')).job;
  const file=await readFile(join(p.folder,'设计打标',p.dispatch,task.file));
  const inbox=await h.api.designFile('inbox',file);
  assert.ok(inbox.rows.every(r=>!r.images));
  const img=(await h.act('designRows',{task:task.id})).rows[0].images[0];
  await writeFile(join(dir,digest(png)+'.png'),Buffer.alloc(png.length));
  await assert.rejects(h.photo(img),/无法显示/);
  assert.equal(h.work().counts.total,1);
});

// 获得的是测试工具的服务端计划。只允许在名单中选择，不能由浏览器提供文件地址。
async function chooseMock(driver,{ledger,source='feishu',teamId='team8'}={}){
  let result;
  const picker=createPicker({driver,ledger,source,teamId,reset:()=>{},onRead:(plan,approval)=>{result={plan,approval}}});
  const go=(action,extra)=>picker.action({action,...extra});
  const list=await go('list',{mode:source==='dingtalk'?'documents':'recent'}),scope=await go('choose',{id:list.files[0].id});
  return {scope,close:()=>picker.close(),async approve(o){
    await go('confirm',{id:scope.id,download:false,...o});return result;
  }};
}
test('同文件显式原记录关联可匹配。不读取参考款，不跟随目标记录，也不把外表同号当证据',async t=>{
  const h=await setup(t),scope=feishuScope({source:'feishu',where:{app:'demoFile',table:'tblFile2'}});
  const j={id:key(),rev:key(),data:makeDesignData([designRows({id:'F03S01',sheet:3,data:[
    {n:1,c:['款名','品类','品牌']},{n:2,c:['原稿','外套','甲']}]},0,{online:[{id:'recSource',order:1,tableScope:scope}]})])};
  const read=h.driver.read;
  h.fields.push(['原设计记录',18],['参考款',18]);
  h.rows[0][0].push([{record_ids:['recSource'],table_id:'tblFile2'}],{record_ids:['recSource']});
  for(const target of ['tblFile2','tblOther']){
    h.driver.read=async(s,a,...rest)=>{
      const r=await read(s,a,...rest);
      if(a[1]==='GET')for(const f of r.data.items)if(f.type===18)f.property={table_id:target};
      return r;
    };
    const picker=await chooseMock(h.driver,{ledger:ledgerPicker(j)});
    assert.equal(picker.scope.tables[0].fields.includes('原设计记录'),target==='tblFile2');
    assert.ok(!picker.scope.tables[0].fields.includes('参考款'));
    const {plan,approval}=await picker.approve({sheets:[1]});
    const result=await readFeishuLedger(j,plan,approval,h.driver,{root:h.root,signal:new AbortController().signal});
    assert.equal(result.view.ready,target==='tblFile2'?1:0);
    if(result.view.ready)assert.equal(result.view.rows[0].basis,'台账关联原设计记录');
    assert.doesNotMatch(JSON.stringify(result.view),/tblFile|recSource|demoFile/);
    picker.close();
  }
  assert.ok(h.calls.filter(c=>c[1]==='records').every(c=>c[2][2].includes('tblFile0')));
});
test('新设计批次默认可仅同步款图，三平台均不取其他附件，按原行校验并可接回老批次',async t=>{
  const h=await setup(t);
  for(const [index,source] of ['feishu','dingtalk','wecom'].entries()){
    const {driver,rows,fields}=choiceFixture(),requests=[];
    fields.push(['工艺文档',17,'attachment','image']);
    const attachment=({feishu:{file_token:'bookToken',name:'附件.png'},dingtalk:{resourceId:'bookId',name:'附件.png'},
      wecom:{imageUrl:'https://wx.qpic.cn/test?key=private',title:'附件.png'}})[source];
    for(const row of rows[index])row.push([attachment]);
    driver.asset=async(t,file)=>{requests.push(file);return png};
    const picker=await chooseMock(driver,{source});
    assert.ok(picker.scope.design&&picker.scope.designPictures);
    await assert.rejects(picker.approve({download:true,picturesOnly:true}));
    const {plan,approval}=await picker.approve({picturesOnly:true});
    const result=await receiveArchive(plan,approval,driver,{root:h.root,signal:new AbortController().signal});
    assert.equal(requests.length,6);
    assert.ok(requests.every(r=>r.field==='fld4'));
    assert.equal(result.summary.files,1);
    assert.equal(result.summary.indexOnly,6);assert.equal(result.summary.pending,0);
    assert.ok(result.summary.picturesOnly);
    const preview=await previewArchive(result.folder,Date.now);
    assert.equal(preview.view.read,6);
    const job={standalone:true,sourceKey:digest(JSON.stringify([preview.stamp,'archive'])),data:structuredClone(result.design)};
    assert.ok(job.data.rows.every(r=>r.keys.pictures.length===1));
    for(const r of job.data.rows){delete r.keys.pictures;delete r.keys.tableScope}
    const direct={...structuredClone(job),folder:result.folder,proof:result.proof};
    await recoverDirectSource(direct);
    assert.ok(direct.data.rows.every(r=>r.keys.pictures?.length===1));
    const wrong={...structuredClone(job),folder:result.folder,proof:{folder:{sha:digest('other')}}};
    await recoverDirectSource(wrong);
    assert.ok(wrong.data.rows.every(r=>!r.keys.pictures));
    await restoreSource(job,preview);
    assert.ok(job.data.rows.every(r=>r.keys.pictures.length===1));
    assert.equal(job.photoSource,result.folder);
    await assert.rejects(restoreSource({...job,sourceKey:digest('other')},preview));
    picker.close();
  }
});
test('非设计部门不开放单独款图权限，设计部不选择时不取原件',async t=>{
  const h=await setup(t),nongarment=await chooseMock(h.driver,{teamId:'team1'});
  assert.ok(!nongarment.scope.designPictures);
  await assert.rejects(nongarment.approve({picturesOnly:true}));
  nongarment.close();
  const picker=await chooseMock(h.driver);
  const {plan,approval}=await picker.approve({});
  const result=await receiveArchive(plan,approval,h.driver,{root:h.root,signal:new AbortController().signal});
  assert.equal(result.summary.files,0);assert.ok(!result.summary.download);
  assert.ok(h.calls.every(c=>c[1]!=='asset'));
  picker.close();
});

test('飞书台账两页 101 行跨页核对，不用读取顺序推断编号，忽略多值款名品类，仅取末页真实候选图',async t=>{
  const h=await setup(t),read=h.driver.read;
  h.rows[0]=Array.from({length:101},(_,n)=>{
    const r=structuredClone(h.rows[0][0]);
    r[0]=n===100?'LAST':'X'+n;r[2]=n===100?'001':'UX-'+n;
    r[4][0].file_token='picture'+n;
    r[12]=n===100?[{type:'text',text:'不同'},{type:'text',text:'款名'}]:'普通';
    r[13]=n===100?['春季','上衣']:'上衣';
    return r;
  });
  h.rows[0][7][12]={text:'不使用',link:'https://example.test/hidden'};
  h.driver.read=async(s,a,...rest)=>{
    const v=await read(s,a,...rest);
    if(a[1]==='POST'){
      const cursor=JSON.parse(a[a.indexOf('--params')+1]).page_token;
      if(cursor)assert.equal(cursor,'next-test-page');
      v.data={total:101,has_more:!cursor,items:cursor?v.data.items.slice(100):v.data.items.slice(0,100),...(!cursor?{page_token:'next-test-page'}:{})};
    }
    return v;
  };
  const {preview:v}=await h.confirm(await h.choose(),{sheets:[1]});
  assert.equal(v.read,101);assert.equal(v.cloud.omittedCells,2);assert.equal(v.ready,1);
  assert.equal(v.rows[0].to,'款号 LAST');assert.equal(v.rows[0].via,cloudLocator(1,101));
  assert.equal(h.calls.filter(x=>x[1]==='records').length,2);
  assert.deepEqual(h.calls.filter(x=>x[1]==='asset').map(x=>x[2].row),['rec100']);
  assert.doesNotMatch(JSON.stringify(v),/hidden|next-test-page|rec100|picture100/);
});
test('同名异款不放行，不下载无从确定的候选图，编号明确的行仍可合并',async t=>{
  const h=await setup(t),copy=structuredClone(h.rows[0][1]);
  copy[0]='NEW';h.rows[0].push(copy);
  const {preview:v}=await h.confirm(await h.choose(),{sheets:[1]});
  assert.equal(v.ready,1);assert.equal(v.checkable,0);assert.equal(v.blocked,2);
  assert.match(v.rows[1].why,/冲突/);
  assert.deepEqual(h.calls.filter(x=>x[1]==='asset').map(x=>x[2].row),['rec0']);
  await h.link(v);assert.equal(h.work().counts.total,1);
});
