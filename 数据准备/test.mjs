import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createKit} from './core.js';
import {readReviews} from './feishu.mjs';

const file=name=>fileURLToPath(new URL(name,import.meta.url));
const read=name=>readFile(file(name),'utf8');
const db=JSON.parse(await read('标准.json'));
const kit=createKit(db);
const config=JSON.parse(await read('示例/批次.json'));
const sku=kit.parse(await read('示例/商品色码.csv'));
const reviews=kit.parse(await read('示例/飞书评审.csv'));
const prep=(opts={})=>kit.run({...config,sku,reviews,...opts});
const fields=JSON.parse(await read('飞书批次示例.json')).feishu.fields;
const env={FEISHU_BASE_URL:'https://example.feishu.cn/base/FakeBase2026?table=tblExample&view=vewSample',FEISHU_APP_ID:'cli_fixture',FEISHU_APP_SECRET:'fake-credential-for-test'};
const auth={code:0,access_token:'fake-token-for-test',scope:'base:record:retrieve'};
const record=(id,other={})=>({record_id:id,fields:{款号:[{type:'text',text:'00127'}],稿版:'V1',过稿时间:Date.parse('2026-09-01T06:00:00Z'),过稿结果:'通过',评审理由:'领口合适',...other}});
function mock(...requests){
  const seen=[];
  return Object.assign(async (url,opts)=>{
    seen.push([url,opts]);
    const next=requests.shift();
    return {ok:true,json:async()=>next};
  },{seen});
}
const page=(items,has_more=false,page_token='')=>({code:0,data:{items,has_more,page_token}});

test('53 类资料分为 54 项，字段和参考资料可回查',()=>{
  assert.equal(new Set(db.sources.map(s=>s.id)).size,54);
  assert.equal(new Set(db.sources.map(s=>s.id.split('.')[0])).size,53);
  for(const s of db.sources){
    for(const k of [...s.required,...s.optional])assert.ok(db.fields[k]?.type,s.id+': '+k);
    for(const r of s.refs) assert.match(db.references[r][1],/^https:\/\//);
    if(s.paths)for(const p of db.profiles)assert.ok(s.paths[p.id]);
    assert.equal(new Set([...s.required,...s.optional]).size,s.required.length+s.optional.length);
  }
});
test('同批重跑一致，色码与评审不相乘，未成款和待核不丢',()=>{
  const out=prep();
  assert.deepEqual(out,prep());
  assert.deepEqual(out.manifest.stats.B02,{read:5,kept:4,duplicates:1,held:0});
  assert.deepEqual(out.cards,[{款号:'00127',SKU编码:['00127001','00127002','00127003','00127004'],评审记录:[2,3]}]);
  assert.equal(out.tables.D01[3].原因,null);
  assert.deepEqual(out.development,[4]);assert.deepEqual(out.unmatched,[5]);
  assert.equal(out.tables.D01[2].结果,'不通过');
  assert.deepEqual(out.tables.B02[3].来源,[{line:5},{line:6}]);
});
test('保留长编号和前导零，旺店通按规格码对齐，禁止错选软件',()=>{
  const rows=kit.parse('货品编号\t商家编码\t颜色\t尺码\r\n00127\t00001234567890123456789\t黑色\tXL\r\n');
  const r=prep({profile:'wdt',sku:rows});
  assert.equal(r.cards[0].SKU编码[0],'00001234567890123456789');
  assert.throws(()=>prep({profile:'jst',sku:rows}),/白名单/);
  assert.equal(prep({profile:'generic',sku:[['款号','SKU编码','颜色','尺码'],sku[1]]}).cards.length,1);
  assert.equal(prep({sku:[['i_id','sku_id','颜色','尺码'],sku[1]]}).cards.length,1);
});
test('带换行、逗号和转义引号，支持 GBK 与 UTF-8，错误引号停止',()=>{
  assert.deepEqual(kit.parse('\uFEFF列一,列二\r\n"甲,乙","他说""收肩""\n合身"'),[['列一','列二'],['甲,乙','他说"收肩"\n合身']]);
  assert.equal(kit.decode(Uint8Array.from([0xbf,0xee,0xba,0xc5])),'款号');
  assert.throws(()=>kit.parse('a,b\n"x,y'),/闭合/);
});
test('冲突主键整组待核，不拿最后一条覆盖',()=>{
  const r=prep({sku:[...sku,['00127','00127001','蓝色','M']],reviews:[...reviews,[...reviews[1].slice(0,5),'相反的理由']]});
  assert.equal(r.manifest.stats.B02.held,2);assert.equal(r.manifest.stats.D01.held,2);
  assert.deepEqual(r.cards[0].评审记录,[3]);
  assert.equal(r.tables.B02.length,3);
});
test('空号、未知决定、错误日期、晚到记录与科学记数编号不猜',()=>{
  const bad=[reviews[0],['','','V1','2026-08-01','过',''],['','D2','V1','2026-08-02','再议',''],['','D2','V2','2026-02-30','过',''],['','D2','V3','2026-10-02','过','']];
  const r=prep({sku:[sku[0],['00127','1.27E+17','黑','S']],reviews:bad});
  assert.equal(r.manifest.stats.B02.held,1);
  assert.equal(r.manifest.stats.D01.held,4);
  assert.equal(r.manifest.status,'缺有效记录');
  assert.throws(()=>prep({asOf:'2026-02-30T12:00:00+08:00'}),/截止/);
});
test('映射后的原结果和未说明原因分开留存，同日无时间与有时间保留原精度',()=>{
  const r=prep({reviews:[['款号','版次','评审日期','结果'],['00127','V1','2026/8/5','过'],['00127','V2','2026/8/6 9:00','不过']]});
  assert.deepEqual(r.tables.D01.map(x=>[x.评审时间,x.结果,x.原结果,x.原因]),[['2026-08-05','通过','过',null],['2026-08-06 09:00:00','不通过','不过',null]]);
});
test('额外列、同义列冲突、敏感文本和公式均停止，不回显原文',()=>{
  assert.throws(()=>prep({sku:[[...sku[0],'收货人'],sku[1]]}),/白名单/);
  assert.throws(()=>prep({reviews:[[...reviews[0],'结果'],reviews[1]]}),/同一字段/);
  for(const value of ['手机号 13900000000','=HYPERLINK("x")','https://example.invalid/id','成本价 319','x@example.invalid']){
    assert.throws(()=>prep({reviews:[reviews[0],[...reviews[1].slice(0,5),value]]}),e=>!e.message.includes(value)&&/整批/.test(e.message));
  }
});
test('飞书模拟两页，只查询白名单和指定视图，时间换算 UTC+8，无密钥或链接入包',async()=>{
  const fetcher=mock(auth,page([record('rec1')],true,'next'),page([record('rec2',{稿版:'V2'})]));
  const results=await readReviews(db,kit,fields,env,fetcher), out=prep(results);
  assert.equal(fetcher.seen.length,3);
  assert.equal(fetcher.seen[0][1].body.get('scope'),'base:record:retrieve');
  assert.equal(new URL(fetcher.seen[0][0]).hostname,'accounts.feishu.cn');
  assert.equal(new URL(fetcher.seen[2][0]).searchParams.get('page_token'),'next');
  for(const [url,opts] of fetcher.seen.slice(1)){
    assert.equal(opts.redirect,'error');
    assert.match(url,/^https:\/\/open\.feishu\.cn\/open-apis\/bitable\/v1\/apps\/FakeBase2026\/tables\/tblExample\/records\/search\?/);
    assert.deepEqual(JSON.parse(opts.body),{view_id:'vewSample',field_names:Object.values(fields),automatic_fields:false});
    assert.equal(opts.headers.Authorization,'Bearer '+auth.access_token);
  }
  assert.equal(out.tables.D01[0].评审时间,'2026-09-01 14:00:00');
  assert.equal(out.tables.D01[1].来源[0].record,'rec2');
  for(const val of [...Object.values(env),auth.access_token,'FakeBase2026'])assert.ok(!JSON.stringify(out).includes(val));
});
test('权限不足、业务码错误、分页重复或中断、返回多余列时整批失败',async()=>{
  for(const f of [
    mock({...auth,scope:'other'}),mock(auth,{code:99991663,msg:env.FEISHU_APP_SECRET}),
    mock(auth,page([record('rec1')],true,'p'),page([record('rec1')])),
    mock(auth,page([record('rec1')],true,'p'),page([record('rec2')],true,'p')),
    mock(auth,page([record('rec1')],true,'')),
    mock(auth,page([record('rec1',{电话:'X'})])),
    mock(auth,page([record('rec1',{款号:127})])),
    mock(auth,page([record('rec1',{款号:[{type:'url',link:'x'}]})]))
  ])await assert.rejects(()=>readReviews(db,kit,fields,env,f),e=>!e.message.includes(env.FEISHU_APP_SECRET));
});
test('未核链接与敏感映射在发请求前拒绝',async()=>{
  const spy=mock();
  for(const x of ['https://badfeishu.cn/base/a?table=tblT&view=vewV','https://x.feishu.cn/wiki/a','https://x.feishu.cn/base/a?table=tblT','http://x.feishu.cn/base/a?table=tblT&view=vewV']){
    await assert.rejects(()=>readReviews(db,kit,fields,{...env,FEISHU_BASE_URL:x},spy));
  }
  await assert.rejects(()=>readReviews(db,kit,{...fields,原因:'客户联系电话'},env,spy));
  assert.equal(spy.seen.length,0);
});
test('命令行输出待查、合格和失败三种状态，不覆盖前一批',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'galaxy-test-'));
  const run=(fileName,target)=>spawnSync(process.execPath,[file('run.mjs'),fileName,target],{encoding:'utf8'});
  try{
    const a=join(dir,'a.json'), b=join(dir,'b.json'),batch=join(dir,'batch.json');
    assert.equal(run(file('示例/批次.json'),a).status,2);
    const previous=await readFile(a,'utf8');
    assert.equal(JSON.parse(previous).manifest.sha256.B02.length,64);
    assert.equal(run(file('示例/批次.json'),a).status,1);assert.equal(await readFile(a,'utf8'),previous);
    await writeFile(batch,JSON.stringify(config));
    await writeFile(join(dir,config.sku),sku.map(row=>row.join(',')).join('\n'));
    await writeFile(join(dir,config.reviews),reviews.slice(0,4).map(row=>row.join(',')).join('\n'));
    assert.equal(run(batch,b).status,0);
    assert.equal(JSON.parse(await readFile(b,'utf8')).manifest.matched,2);
  } finally {
    if(dirnameSafe(dir))await rm(dir,{recursive:true,force:true});
  }
});
function dirnameSafe(dir){return dir.startsWith(join(tmpdir(),'galaxy-test-')) && /^galaxy-test-[a-zA-Z0-9]+$/.test(dir.split(/[\\/]/).at(-1))}

test('18 位普通 SKU 原样保留，文本里的疑似身份号和核价金额拦下',()=>{
  const id='000123456789012345';
  assert.equal(prep({sku:[sku[0],['00127',id,'杏','L']]}).cards[0].SKU编码[0],id);
  for(const v of ['核价 75 元','11000019900101123X','工厂报价￥120']) {
    assert.throws(()=>prep({reviews:[reviews[0],[...reviews[1].slice(0,5),v]]}),/整批/);
  }
});
test('飞书收件人列不能映射为评审内容',async()=>{
  const spy=mock();
  await assert.rejects(()=>readReviews(db,kit,{...fields,原因:'收件人'},env,spy));
  assert.equal(spy.seen.length,0);
});
