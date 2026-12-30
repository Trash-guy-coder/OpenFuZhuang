// 固定虚构接口，禁止在回归测试中读取个人平台授权、登录或访问真实商品。
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {basename,join,dirname} from 'node:path';
import {lstat,mkdtemp,mkdir,readFile,readdir,realpath,rm,writeFile} from 'node:fs/promises';
import {createOffice} from './office-service.mjs';
import {createErp} from './erp-service.mjs';
import {credentials,erpVendor,erpVault} from './erp-authorization.mjs';
import {batchSuffix} from './prep-model.mjs';
import {collectErpSelection,validate} from './collect.mjs';
import {scopeOf,periodScope,fileScopes} from './erp-scope.mjs';
import {workbook,XLSX} from '../工作台/node.mjs';
import {childEnvironment} from './office-cli.mjs';
const values=['FixtureAlpha','FixtureBeta','FixtureGamma'];
const env=Object.assign({},...['jst','wdt','km'].map(source=>credentials(source,values)));
const noLeak=data=>assert.doesNotMatch(JSON.stringify(data),/Fixture(?:Alpha|Beta|Gamma)|privateWithheld|example\.invalid|cost_price|purchaseUrl/);
const jstReply=ids=>({code:0,data:{has_next:false,data_count:ids.length,datas:ids.map(id=>({
  i_id:'T-01',sku_id:id,properties_value:'颜色:黑;尺码:M',cost_price:'privateWithheld'}))}});
async function temp(t){
  const base=await realpath(tmpdir()),root=await mkdtemp(join(base,'ofz-erp-test-'));
  t.after(async()=>{
    assert.equal(dirname(root),base);assert.equal(await realpath(root),root);
    assert.match(basename(root),/^ofz-erp-test-[a-zA-Z0-9]{6}$/);assert.ok(!(await lstat(root)).isSymbolicLink());
    await rm(root,{recursive:true,maxRetries:3});
  });return root;
}
async function session(t,{desktop=true,...options}={}){
  const root=await temp(t),open=[],requests=[];
  const custom=join(root,'选择的位置');await mkdir(custom);
  const erpOptions={env,interval:0,vault:null,fetcher:async(url,o)=>{
    requests.push({url,method:o.method,redirect:o.redirect,p:Object.fromEntries(o.body)});
    if(url==='https://openapi.jushuitan.com/open/sku/query')
      return Response.json(jstReply(JSON.parse(o.body.get('biz')).sku_ids.split(',')));
    if(url==='https://api.wangdian.cn/openapi2/goods_query.php')
      return Response.json({code:0,total_count:1,goods_list:[{goods_no:o.body.get('goods_no'),spec_list:[
        {spec_no:'SKU007',spec_name:'蓝色/M',lowest_price:'privateWithheld'}]}]});
    if(url==='https://gw.superboss.cc/router')return Response.json({success:true,itemSkus:[
      {skuOuterId:'KM008',itemOuterId:o.body.get('outerId'),propertiesName:'颜色:绿;尺码:M',purchaseUrl:'https://example.invalid'}]});
    throw Error('非预期网络请求');
  },...options};
  const service=await createOffice({driver:{providers:()=>({})},root,desktop,full:true,autoLaunch:false,
    launch:async path=>open.push(path),selectFolder:async()=>custom,erpOptions});
  t.after(()=>service.close());
  const {origin,hash}=new URL(service.address);
  const post=async (path,data,secret=hash.slice(1))=>{
    const binary=Buffer.isBuffer(data);
    const r=await fetch(origin+path,{method:'POST',headers:{origin,'x-office-session':secret,
      'content-type':binary?'application/octet-stream':'application/json'},body:binary?data:JSON.stringify(data)});
    const reply=await r.json();noLeak(reply);
    return reply;
  };
  const action=(action,params={})=>post('/local',{action,...params});
  const erp=(type,source='jst',params={})=>action('erp',{command:{type,...(/^(leave|stop|progress)$/.test(type)?{}:{source}),...params}});
  const prep=(type,params={})=>action('prep',{command:{type,...params}});
  return {erp,prep,root,service,open,custom,post,action,requests};
}
test('离线工作台只接受桌面首页的固定目标，拒绝外部路径及普通取数会话',async t=>{
  const page=fileURLToPath(new URL('../工作台.html',import.meta.url));
  const a=await session(t),web=await session(t,{desktop:false});
  const available=await lstat(page).then(f=>f.isFile(),()=>false)||
    await lstat(new URL('../OpenFuZhuang.html',import.meta.url)).then(f=>f.isFile(),()=>false);
  assert.equal((await a.action('init')).offlineStudio,available);
  assert.equal((await web.action('init')).offlineStudio,undefined);
  assert.ok((await web.action('openStudio')).error);
  for(const data of [{path:'./other.html'},{url:'https://example.org'},{command:{}}])
    assert.ok((await a.action('openStudio',data)).error);
  assert.deepEqual(web.open,[]);assert.deepEqual(a.open,[]);
  const result=await a.action('openStudio');
  if(available){
    assert.deepEqual(result,{opened:true,embedded:true});
    assert.deepEqual(a.open,[]);
    assert.deepEqual(await a.action('studioActive'),{ok:true});
  }else{
    assert.ok(result.error);assert.deepEqual(a.open,[]);
  }
  assert.equal(a.requests.length,0);
});
test('六个平台从本站读取官网原图，按来源清单核对内容，无外部图标请求或任意文件读取',async t=>{
  const entries=['feishu.svg','dingtalk.png','wecom.png','jst.png','wdt.png','km.png'];
  const sources=await readFile(new URL('./platform-icons/来源.md',import.meta.url),'utf8');
  for(const desktop of [true,false]){
    const a=await session(t,{env:{},desktop});
    const base=new URL(a.service.address).origin;
    const html=await (await fetch(base)).text();
    assert.equal((html.match(/<img class="platformLogo" src="platform-icons\//g)||[]).length,3);
    assert.doesNotMatch(html,/<img[^>]*\ssrc=["'](?:https?:)?\/\//i);
    for(const [index,name] of entries.entries()){
      const res=await fetch(base+'/platform-icons/'+name);
      if(!desktop&&index>=3){assert.equal(res.ok,false);continue}
      assert.equal(res.status,200);
      const svg=name.endsWith('.svg');
      assert.equal(res.headers.get('content-type'),svg?'image/svg+xml':'image/png');
      const data=Buffer.from(await res.arrayBuffer());
      if(svg)assert.doesNotMatch(data.toString(),/script|href|onload|foreignobject|doctype|url\s*\(/i);
      else assert.equal(data.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
      const hash=createHash('sha256').update(data).digest('hex');
      assert.ok(sources.split('\n').some(line=>line.includes('(./'+name+')')&&line.includes(hash)));
    }
    for(const path of ['来源.md','secret.png','feishu.svg?other'])assert.equal((await fetch(base+'/platform-icons/'+path)).ok,false);
    assert.equal(a.requests.length,0);
  }
});
test('ERP 仅在本人桌面提供，启动、浏览授权、选范围均不读取商品，拒绝外来路径和跨来源操作',async t=>{
  const a=await session(t,{env:{}});
  const init=await a.action('init');assert.deepEqual(init.erp.map(v=>v.id),['jst','wdt','km']);
  assert.equal(a.requests.length,0);
  assert.ok((await a.post('/local',{action:'erp',command:{type:'connect',source:'jst'}},'bad')).error);
  assert.ok((await a.erp('connect','__proto__')).error);
  assert.equal((await a.erp('connect')).configured,false);
  assert.ok((await a.erp('official','jst',{url:'https://example.invalid'})).error);
  assert.ok((await a.erp('official','wdt')).error);
  assert.equal(a.open.length,0);
  assert.ok((await a.erp('official')).shown);
  assert.equal(a.open[0],erpVendor('jst').official);
  assert.ok((await a.erp('codes','jst',{text:'0001'})).error);
  assert.ok((await a.erp('bind','jst',{values:['x','y\n','z'],remember:false})).error);
  assert.ok((await a.erp('bind','jst',{values,remember:true})).error);
  const bound=await a.erp('bind','jst',{values,remember:false});assert.ok(bound.configured&&!bound.verified);
  const {scopes}=await a.erp('codes','jst',{text:'0001,0001\n0002'});assert.equal(scopes[0].repeated,1);
  assert.ok((await a.erp('export','jst',{preview:scopes[0].id,confirm:false})).error);
  await a.erp('connect','wdt');
  assert.ok((await a.erp('export','wdt',{preview:scopes[0].id,confirm:true})).error);
  await a.erp('connect');
  assert.ok((await a.erp('export','jst',{preview:scopes[0].id,confirm:true})).error);
  assert.equal(a.requests.length,0);noLeak(a.service.status());
  const m=await session(t,{desktop:false});assert.equal((await m.action('init')).erp,undefined);
  assert.ok((await m.erp('connect')).error);assert.ok((await m.post('/prep-file/erp-csv',Buffer.from('SKU\n001'))).error);
  for(const k of Object.keys(env))assert.equal(childEnvironment()[k],undefined);
});
test('三家只读接口、范围确认、清洗和选定目录导出闭环，打不开篡改的结果',async t=>{
  const a=await session(t);
  await a.action('selectFolder');
  for(const source of ['jst','km','wdt']){
    const begin=await a.erp('connect',source);assert.equal(begin.mode,'environment');assert.ok(!begin.verified);
    const {scopes}=await a.erp('codes',source,{text:'0001,0001'});
    const params={preview:scopes[0].id,confirm:true};
    const res=await a.erp('export',source,params);
    assert.ok(res.verified,res.error);assert.equal(res.summary.read,1);
    assert.equal(res.summary.held,source==='wdt'?1:0);
    assert.equal(dirname(res.summary.folder),a.custom);
    assert.ok((await a.erp('export',source,params)).error);
    const req=a.requests.at(-1);
    assert.equal(req.method,'POST');assert.equal(req.redirect,'error');assert.ok(req.p.sign);
    assert.ok(!req.url.includes('Fixture'));
    for(const kind of ['book','folder'])assert.ok((await a.erp('open',source,{kind})).shown);
    const path=a.open.at(-2);assert.equal(a.open.at(-1),res.summary.folder);
    const book=XLSX.read(await readFile(path),{type:'buffer'});
    const table=XLSX.utils.sheet_to_json(book.Sheets.商品色码表,{header:1});
    assert.deepEqual(table[0],['款号','SKU编码','颜色','尺码']);
    if(source==='jst')assert.deepEqual(table[1],['T-01','0001','黑','M']);
    if(source==='km')assert.deepEqual(table[1],['0001','KM008','绿','M']);
    if(source==='wdt'){assert.ok(book.Sheets.待核明细);assert.equal(table.length,1)}
    noLeak(book.Sheets);noLeak(JSON.parse(await readFile(join(res.summary.folder,'商品色码核对.json'))));
    await writeFile(path,'已变化');assert.ok((await a.erp('open',source,{kind:'book'})).error);
  }
  assert.equal(a.requests.length,3);assert.equal((await readdir(a.custom)).length,3);
});
test('编号列按表和列确选，只发选中的编号，忽略空白和重复，跨 20 个 SKU 分页整批核对',async t=>{
  const a=await session(t);await a.erp('connect');
  const list=Array.from({length:21},(_,i)=>String(i+1).padStart(5,'0'));
  const bytes=workbook({第一表:[['商品编码','无关列'],['A','privateWithheld']],
    第二表:[['SKU编码','备注'],...list.map(x=>[x,'privateWithheld']),['00001','privateWithheld'],['','备注']]});
  const {scopes}=await a.post('/prep-file/erp-xlsx',Buffer.from(bytes));
  assert.equal(scopes.length,2);assert.equal(a.requests.length,0);
  assert.deepEqual([scopes[1].count,scopes[1].repeated,scopes[1].blanks],[21,1,1]);
  const r=await a.erp('export','jst',{preview:scopes[1].id,confirm:true});
  assert.equal(r.summary.read,21);assert.equal(a.requests.length,2);
  assert.deepEqual(a.requests.flatMap(x=>JSON.parse(x.p.biz).sku_ids.split(',')),list);
  for(const req of a.requests)assert.ok(!req.p.biz.includes('privateWithheld'));
});
test('按编号跨请求发现不同品牌，三家均停止导出，不泄露品牌名或留下半批',async t=>{
  let times=0;
  const a=await session(t,{fetcher:async(url,{body})=>{
    const brand=++times===1?'privateWithheldA':'privateWithheldB';
    if(body.has('biz')){
      const r=jstReply(JSON.parse(body.get('biz')).sku_ids.split(','));
      for(const item of r.data.datas)item.brand=brand;
      return Response.json(r);
    }
    if(body.has('goods_no'))return Response.json({code:0,total_count:1,goods_list:[{goods_no:body.get('goods_no'),
      brand_name:'重名品牌',brand_no:brand,spec_list:[{spec_no:'S'+times,spec_name:'颜色:蓝;尺码:L'}]}]});
    return Response.json({success:true,itemSkus:[{brand,skuOuterId:'S'+times,itemOuterId:body.get('outerId'),propertiesName:'颜色:蓝;尺码:L'}]});
  }});
  for(const source of ['jst','wdt','km']){
    times=0;await a.erp('connect',source);
    const text=Array.from({length:21},(_,i)=>'ID'+i).join(',');
    const {scopes}=await a.erp('codes',source,{text});
    const r=await a.erp('export',source,{preview:scopes[0].id,confirm:true});
    assert.match(r.error,/多个品牌/);assert.equal(times,2);
    assert.ok(!(await readdir(a.root)).some(f=>f.startsWith('ERP_')||f.startsWith('.未完成')));
  }
});
test('直接选本机设计批次，聚水潭取 SKU，按款查询用已核准款号，不复制设计人',async t=>{
  const a=await session(t);
  await a.prep('designStart');
  const preview=await a.post('/prep-file/csv',Buffer.from('品牌,款号,设计人,SKU编码\n示例,T1,小绿,0001\n示例,T1,小绿,0002'));
  const {delivery}=await a.prep('submit',{id:preview.id,index:0,confirm:true});
  for(const source of ['jst','km','wdt']){
    await a.erp('connect',source);
    const {batches}=await a.erp('batches',source);
    assert.equal(batches[0].id,delivery.designId);
    const r=await a.erp('batch',source,{id:batches[0].id});
    assert.deepEqual(r.scopes[0].sample,source==='jst'?['0001','0002']:['T1']);
    assert.doesNotMatch(JSON.stringify([r,batches]),/小绿/);
  }
  assert.equal(a.requests.length,0);
});
test('自动批次按半字节无损转成字母，覆盖恰好生成手机号形状的旧后缀',()=>{
  const old=Buffer.from('abc'+'13'+'0'.repeat(9)+'de','hex');
  assert.equal(batchSuffix(Buffer.from('0123456789abcdef','hex')),'ABCDEFGHIJKLMNOP');
  assert.equal(batchSuffix(old),'KLMBD'+'A'.repeat(9)+'NO');
  const config={scope:'ERP_'+batchSuffix(old),source:'jst',report:'B02',ids:['T1']};
  assert.doesNotThrow(()=>validate(config));
  assert.throws(()=>validate({...config,scope:'ERP_'+old.toString('hex')}),/企业品牌批次代号/);
  assert.throws(()=>validate({...config,ids:['13800138000']}),/文本编号/);
  assert.doesNotThrow(()=>validate({...config,scope:'ERP_0123456789abcdef'}));
});
test('三家 ERP 时段与编号清单共用纯字母批次，仍须拦截人为传入的手机号',async()=>{
  const clock=()=>Date.parse('2026-12-23T17:23:45Z');
  let calls=0;
  for(const source of ['jst','wdt','km']){
    const period=periodScope(source,7,clock),codes=scopeOf(source,['T1'],'清单');
    for(const batch of [period,codes]){
      assert.match(batch.scope,/^ERP_[A-P]{16}$/);
      assert.match(batch.view.id,/^[a-f0-9]{24}$/);
      await assert.rejects(collectErpSelection({...batch,scope:'ERP_abc13800138000de'},
        {env,clock,signal:new AbortController().signal,fetcher:async()=>{calls++}}),/请选择单个 ERP|企业品牌批次代号/);
    }
    assert.throws(()=>scopeOf(source,['13800138000'],'清单'));
  }
  assert.equal(calls,0);
});
test('多品牌、敏感字段值、超长清单、含公式的编号和编号歧义拒绝自动提交',async()=>{
  for(const bad of [['=1+2'],['1.2E+12'],['13800138000'],['https://example.invalid'],['Bearer010101'],['x\ty'],[{bad:'公式'}],[]])
    assert.throws(()=>scopeOf('jst',bad,'demo'));
  assert.throws(()=>scopeOf('wdt',['x'.repeat(41)],'demo'));
  assert.throws(()=>scopeOf('jst',Array.from({length:501},(_,i)=>String(i)),'demo'));
  for(const text of ['品牌,SKU\nA,X\nB,Y','姓名,电话\n甲,123','SKU,备注\nA,甲\nSKU,B'])
    await assert.rejects(fileScopes('jst','csv',Buffer.from(text)));
});
test('外部报错、缺页和过期均不导出半批，不记住无效绑定',async t=>{
  let now=Date.now(),saved=0,requests=0;
  const a=await session(t,{env:{},vault:{load:async()=>{},save:async()=>{saved++}},clock:()=>now,fetcher:async(url,o)=>{
    if(++requests===2)throw Error('privateWithheld');
    return Response.json(jstReply(JSON.parse(o.body.get('biz')).sku_ids.split(',')));
  }});
  await a.erp('connect');await a.erp('bind','jst',{values,remember:true});
  const text=Array.from({length:26},(_,i)=>'X'+i).join(',');
  async function doIt(expired){
    const {scopes}=await a.erp('codes','jst',{text});
    if(expired)now+=600001;
    return a.erp('export','jst',{preview:scopes[0].id,confirm:true});
  }
  assert.ok((await doIt(true)).error);assert.equal(requests,0);
  assert.ok((await doIt(false)).error);assert.equal(requests,2);assert.equal(saved,0);
  assert.ok(!(await readdir(a.root)).some(f=>f.startsWith('ERP_')||f.startsWith('.未完成')));
  assert.ok((await doIt(false)).verified);assert.equal(saved,1);
});
test('读取中可停止，提交不可重放，跨批次重复 SKU 同时隔离',async t=>{
  const root=await temp(t);let started;const start=new Promise(ok=>{started=ok});
  const service=createErp({env,vault:null,interval:0,fetcher:async(url,{signal})=>new Promise((ok,bad)=>{
    started();signal.addEventListener('abort',()=>bad(Error('cancel')),{once:true});
  })});t.after(()=>service.close());
  const run=(type,args={})=>service.run({type,source:'km',...args},{root});
  await run('connect');const {scopes}=await run('codes',{text:'T1'});
  const params={preview:scopes[0].id,confirm:true},call=run('export',params);
  await start;await assert.rejects(run('export',params),/稍候/);
  assert.equal((await service.run({type:'progress'})).progress.total,1);
  await service.run({type:'stop'});await assert.rejects(call,/停止/);
  await assert.rejects(run('export',params));assert.deepEqual(await readdir(root),[]);
  const a=await session(t);await a.erp('connect','km');
  const q=await a.erp('codes','km',{text:'T1,T2'});
  const r=await a.erp('export','km',{preview:q.scopes[0].id,confirm:true});
  assert.equal(r.summary.kept,0);assert.equal(r.summary.held,2);
});
test('三家按修改时间查询，使用北京时间，确认后才发送，跨页核对总数、品牌和去向',async t=>{
  const log=[],clock=()=>Date.parse('2026-12-23T17:23:45Z');
  const a=await session(t,{clock,fetcher:async(url,{body})=>{
    const p=Object.fromEntries(body);
    const v=p.biz?JSON.parse(p.biz):p;
    const page=v.page_index||Number(v.pageNo)||Number(v.page_no)+1;
    const ids=Array.from({length:page===1?100:1},(_,i)=>'SKU-'+((page-1)*100+i));
    log.push(v);
    if(p.biz){
      const reply=jstReply(ids);reply.data.has_next=page===1;reply.data.data_count=101;reply.data.page_index=page;
      reply.data.datas[0].item_type='原材料';
      return Response.json(reply);
    }
    if(p.method==='item.list.query')return Response.json({success:true,total:101,items:ids.map((id,i)=>({
      outerId:'S'+id,brand:'甲',type:0,activeStatus:1,[i%2?'items':'skus']:[{skuOuterId:id,propertiesName:'颜色:红;尺码:M',brand:'甲'}]}))});
    return Response.json({code:0,...(page===1?{total_count:101}:{}),goods_list:ids.map(id=>({
      goods_no:'G'+id,goods_type:1,brand_name:'乙',brand_no:1,spec_list:[{spec_no:id,spec_name:'尺寸:M;颜色:绿'}]}))});
  }});
  for(const source of ['jst','wdt','km']){
    log.length=0;await a.erp('connect',source);
    assert.ok((await a.erp('period',source,{days:8})).error);
    assert.ok((await a.erp('period',source,{days:1,from:'2020-01-01'})).error);
    const today=await a.erp('period',source,{days:1});
    assert.equal(today.scopes[0].period.from,'2026-12-24 00:00:00');
    const {scopes:[scope]}=await a.erp('period',source,{days:7});
    assert.deepEqual(scope.period,{from:'2026-12-18 00:00:00',to:'2026-12-24 01:23:45'});
    assert.equal(log.length,0);
    const r=await a.erp('export',source,{preview:scope.id,confirm:true});
    assert.ok(r.summary,r.error);assert.equal(log.length,2);
    const range=r.summary.range;
    assert.equal(range.total,101);assert.equal(range.pages,2);assert.equal(range.excluded,source==='jst'?2:0);
    assert.equal(r.summary.kept,range.total-range.excluded);
    for(const p of log){
      assert.equal(p.modified_begin||p.start_time||p.startModified,scope.period.from);
      assert.equal(p.modified_end||p.end_time||p.endModified,scope.period.to);
      assert.ok(!p.sku_ids&&!p.goods_no&&!p.outerId);
      if(source==='km'){assert.equal(p.type,'7');assert.equal(p.whetherReturnPurchase,'0')}
    }
  }
});
test('时段查询遇到混合品牌、页码异常、分页漂移、重复档案或异常时间时不交付，空时段如实返回',async t=>{
  let mode=0;
  const a=await session(t,{fetcher:async(url,{body})=>{
    const {page_index}=JSON.parse(body.get('biz'));
    const items=mode===6?[]:Array.from({length:page_index===1?100:1},(_,i)=>'S'+(page_index===1?i:mode===3?0:101));
    const r=jstReply(items),d=r.data;
    d.page_index=page_index;d.data_count=mode===6?0:101;d.has_next=mode!==6&&page_index===1;
    if(mode===0)d.datas[0].brand='甲',d.datas[1].brand='乙';
    if(mode===1)d.page_index=4;
    if(mode===2&&page_index===2)d.data_count=100;
    if(mode===4)d.datas[0].modified='2010-01-01 00:00:00';
    if(mode===5)d.has_next=false;
    return Response.json(r);
  }});
  await a.erp('connect');
  for(mode=0;mode<=6;mode++){
    const {scopes}=await a.erp('period','jst',{days:7});
    const r=await a.erp('export','jst',{preview:scopes[0].id,confirm:true});
    if(mode===6)assert.ok(r.empty&&!r.summary);else assert.ok(r.error,'mode '+mode);
    assert.ok(!(await readdir(a.root)).some(f=>f.startsWith('ERP_')||f.startsWith('.未完成')));
  }
});
test('Windows 仅显式记住并加密保存，跨平台错用密文被拒绝，本机解绑不影响其他授权',{skip:process.platform!=='win32'},async t=>{
  const base=await temp(t),vault=erpVault(base),signal=new AbortController().signal;
  const path=id=>join(base,'OpenFuZhuang','ERP',id+'.local.dpapi');
  // 单个字段到达长度上限时，跨多次管道读取也必须完整往返。
  const record=credentials('jst',[values[0],values[1],values[2].padEnd(8192,'x')]);
  await vault.save('jst',record,signal);
  const bytes=await readFile(path('jst'));assert.ok(values.every(v=>!bytes.includes(v)));
  assert.deepEqual(await vault.load('jst',signal),record);await writeFile(path('km'),bytes);
  await assert.rejects(vault.load('km',signal));
  const a=await session(t,{env:{},vault});
  assert.equal((await a.erp('connect')).mode,'windows');
  assert.ok((await a.erp('forget','jst',{confirm:false})).error);
  await a.erp('forget','jst',{confirm:true});assert.equal(await vault.load('jst',signal),undefined);
  assert.deepEqual(await readFile(path('km')),bytes);
});
