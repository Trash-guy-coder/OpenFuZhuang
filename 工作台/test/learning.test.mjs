import test from 'node:test';
import assert from 'node:assert/strict';
import {studio as s,unzip,workbook,sha} from '../node.mjs';
import {makeUnderstanding} from '../understand.js';
import {db} from '../node.mjs';
import {makeVision} from '../vision.js';
import {readFileSync} from 'node:fs';
import {mkdtemp,writeFile,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {run} from '../批量.mjs';
const data=t=>({name:'模拟.csv',bytes:Buffer.from(t)});
const file=async text=>(await s.loadBatch([data(text)]))[0];
const book0=()=>s.registry.empty('银杏');
const opts=(book,extra={})=>({scope:'银杏',book,day:'2026-12-20',edits:{},rules:[],...extra});
const master='款号,SKU编码,颜色,尺码,款名\n00127,SK01,松绿,M,云雾条纹翻领衬衫\n00127,SK02,松绿,L,云雾条纹翻领衬衫\n00082,SK03,陶红,M,茱萸阔腿长裤';
const nonstd='品款代字,单件货码,销售规格,推广宝贝名\n00127,SK01,松绿 / M,云雾条纹翻领衬衫';
const stock='仓代号,检验批,SKU编码,实退量,实检量,可复架量,商品标题,颜色,尺码\nW,01,SK01,5,5,3,云雾条纹翻领衬衫,松绿,M\nW,02,ERP99,3,3,2,新款云雾条纹翻领衬衫,松绿,L';
const cross='来源,店铺,来源编号,款号,生效日,失效日\n电商罗盘,S1,535,00127,2026-08-01,2026-09-01\n电商罗盘,S1,535,00082,2026-09-01,';
const daily='店铺,日期,商品ID,成交件数,成交金额(元),商品标题\nS1,20260831,535,12,123.40,旧款\nS1,20260901,535,13,124.50,新款\nS1,20260901,999,2,15.00,茱萸阔腿长裤';
const review='款号,版次,评审时间,结果,未过原因,通过原因\n00127,V1,20260805,未过,领口太紧,\n00127,V2,20260815,通过,,领口合适';
const finance='主体代号,渠道,期间,款号,版次,统计口径,净收入,成本,渠道费\nPrivateCompany,天猫,2026-09,00127,1,结算,380,165,45';
const links=(r,style,extra={})=>({[r.id]:{style,evidence:s.linker.descriptor(r),remember:false,from:'',to:'',...extra}});
async function batch(book,texts,extra={}){
  const parts=await s.loadBatch(texts.map((t,i)=>({...data(t),name:'模拟'+i+'.csv'})));
  const plans=s.defaults(parts);
  const r=s.clean(parts,plans,opts(book,extra));
  const event=choice=>s.registry.buildEvent(book,r,parts,plans,new Map(),choice);
  return {r,parts,plans,event,commit:choice=>s.registry.stage(book,event(choice)),styles:r.rows.map(v=>v.link?.款号||null)};
}
async function first(){return (await batch(book0(),[master])).commit()}
const parse=x=>new TextDecoder().decode(x);
const jsonl=x=>parse(x).split('\n').filter(Boolean).map(JSON.parse);

test('首次陌生列和合并规格必须先确认，下次同品牌原表可直接复用',async()=>{
  const p=await file(nonstd),m=await s.understand(p);
  assert.equal(m.table,'B02');assert.equal(m.confirm,true);
  assert.deepEqual(m.map,{款号:0,SKU编码:1,款名:3,颜色:4,尺码:5});
  assert.throws(()=>s.clean([p],{[p.id]:m},opts()),/请确认/);
  delete m.confirm;const pl={[p.id]:m},r=s.clean([p],pl,opts());
  assert.equal(r.rows[0].values.款号,'00127');assert.equal(r.rows[0].values.颜色,'松绿');
  assert.equal(r.sources[0].ignored,0);assert.equal(r.sources[0].split.原列,3);
  const book=s.registry.stage(book0(),s.registry.buildEvent(book0(),r,[p],pl));
  const p2=await file(nonstd.replace('SK01','SK88')),m2=await s.understand(p2,book.rules);
  assert.equal(m2.origin,'库内规则');assert(!m2.confirm);assert.deepEqual(m2.map,m.map);
  const p3=await file(nonstd.replace('品款代字,单件货码','单件货码,品款代字'));
  assert.notEqual((await s.understand(p3,book.rules)).origin,'库内规则');
});
test('按颜色尺码标签和国内号型拆分，拒绝多义、单件数量、个人信息',()=>{
  for(const [t,pair]of [
    ['颜色分类：牛仔蓝；尺码：M',['牛仔蓝','M']],['XL _ 粉紫',['粉紫','XL']],
    ['藏青/165/88A',['藏青','165/88A']],['浅米色 2XL',['浅米色','2XL']],
    ['尺码:175/96A 颜色:军绿',['军绿','175/96A']],['粉色 / 均码',['粉色','均码']],
    ['颜色:红色;尺码:M;款型:短款',null],['黑白/S/XL',null],['M L',null],['2件套/XL',null],
    ['13900001234/M',null],['2件 36',null],['M/1盒',null],['蓝/蓝',null]
  ])assert.deepEqual(s.splitSpec(t),pair,t);
});
test('混合规格优先使用已有独立列，少数异常原行回查，不推测缺失色码',async()=>{
  const p=await file(nonstd+'\n00127,SK04,深蓝|L,翻领衬衫\n00082,SK03,未知,裤装');
  const m=await s.understand(p);delete m.confirm;
  const r=s.clean([p],{[p.id]:m},opts());
  assert.equal(r.stats.ok,2);assert.equal(r.stats.hold,1);assert.equal(r.rows[2].values.尺码,null);
  const pre=await file('款号,SKU编码,销售规格,颜色,尺码\nA1,S1,白色/M,黑色,L');
  const exact=await s.understand(pre);assert.equal(pre.derived,undefined);assert.equal(exact.map.颜色,3);
});
test('图片和非标准色码同表优先识别色码，单独货号需人确认',async()=>{
  for(const [title,vals] of [['规格编码,销售规格','S1,黑 / M'],['规格编码,颜色,尺码','S1,黑,M']]){
    const p=await file('款式号,'+title+',平铺正面\n00127,'+vals+',');const m=await s.understand(p);
    assert.equal(m.table,'B02');assert.equal(m.map.SKU编码,1);assert.equal(m.confirm,true);
    assert.equal(Object.values(m.photos)[0],'正面平铺图');
  }
  const narrow=await file('货号\nC01');assert.equal((await s.understand(narrow)).confirm,true);
  assert(!(await s.understand(await file('款号\nC01'))).confirm);
});
test('日期、评审结论和库存表非标准字段与单位正确分离',async()=>{
  const p=await file('大货款号,稿次,过会日期,审核结论,审核反馈\nAA,1,2026-09-01,通过,版型合适');
  const m=await s.understand(p);
  assert.equal(m.table,'D01');assert.deepEqual(m.map,{款号:0,版次:1,评审时间:2,结果:3,原因:4});
  const q=await file('货主编号,库房标识,单件货码,盘存时点,仓内存量,单位\nB,W,SKU02,2026-09-01 09:01:00,21,件');
  const n=await s.understand(q);
  assert.equal(n.table,'M01');assert.deepEqual(n.map,{货主代号:0,仓代号:1,SKU编码:2,快照时间:3,库存量:4,单位:5});
});
test('模型不可用时只给特征建议，敏感列不参与模型和规则记忆',async()=>{
  const seen=[];
  const ll=makeUnderstanding(db,s,{language:async labels=>{seen.push(...labels);throw Error('未能载入模型')}});
  const p=await file('款号,单件货码,颜色,尺码,买家电话,成本价,备注\n001,SK1,白,M,13900001234,88,不用');
  const plan=await ll.understand(p);
  assert.equal(plan.aiUnavailable,true);assert.equal(plan.confirm,true);assert.deepEqual(seen,['单件货码']);
  delete plan.confirm;
  assert.equal(s.remember(p,plan),null);
  const r=s.clean([p],{[p.id]:plan},opts());
  assert(!JSON.stringify(r).includes('13900001234'));assert.equal(r.sources[0].ignored,3);
  const fin=await file(finance);assert.equal((await ll.understand(fin)).table,'M03');
  assert.deepEqual(seen,['单件货码']);
});
test('金额和件数不由语义模型猜测，同列冲突需手选',async()=>{
  const [p]=await s.loadBatch([{name:'订单.xlsx',bytes:workbook({商品:[['款号','SKU编码','颜色','尺码','尺码名称'],['K1','S1','米','M','L']]})}]);
  const m=await s.understand(p);assert(!Object.hasOwn(m.map,'尺码'));assert(s.verify(p,m).some(v=>v.includes('尺码')));
  assert(s.conflict('件数','支付笔数',s.catalog['sycm-M02']));
  assert(s.conflict('金额','成交金额(万元)',s.catalog['compass-M02']));
  assert.equal(s.remember(await file(finance),s.auto(await file(finance))),null);
});
test('主表不算配款率，完全没有业务行时比率为空',async()=>{
  const b=await batch(book0(),[master,finance]);
  assert.equal(b.r.binding.eligible,0);assert.equal(b.r.binding.rate,null);assert.equal(b.r.binding.masters,3);
  assert.equal(b.event().meta.stats.restricted,1);assert.equal(b.commit().rows.size,3);
});
test('标题、规格和视觉候选可以联合排序，弱证据绝不自动入款',async()=>{
  const book=await first(),b=await batch(book,[stock]);
  assert.deepEqual(b.styles,['00127',null]);assert.equal(b.r.binding.rate,50);
  const row=b.r.rows[1],hints=s.linker.hints(b.parts,b.plans,b.r,s.splitSpec);
  const cand=s.linker.candidates(b.r.rows,book).suggest(row,hints.get(row.id),[{style:'00127',score:90}]);
  assert.equal(cand[0].style,'00127');assert.deepEqual(cand[0].proof,['标题相似','颜色、尺码同一行','图片相似 90']);
  assert(!row.link);assert(row.unbound);
  const z=unzip(await s.bundle(b.r,'common'));
  assert.equal(JSON.parse(parse(z['配款统计.json'])).unbound,1);
  assert.match(parse(z['未配款清单.csv']),/ERP99/);
  assert(!parse(z['标准记录.jsonl']).includes('新款云雾'));
});
test('未挂款先保留，后到商品表回填历史，不改变上一版本',async()=>{
  const before=(await batch(book0(),[stock])).commit();
  assert.equal(before.binding.unbound,2);
  const next=(await batch(before,[master])).commit();
  assert.equal(next.binding.bound,1);assert.equal(before.binding.bound,0);
  assert.equal(next.cards.get('00127').tables.C03,1);
  assert.equal(s.registry.detail(next,{mode:'unbound'}).count,1);
  assert.equal(s.registry.detail(next,{style:'00127'}).rows.filter(x=>x.sha.length===64).length,3);
});
test('同店换款按生效日含首不含尾，跨店、跨平台不串款',async()=>{
  const book=(await batch(book0(),[master,cross,review])).commit();
  const b=await batch(book,[daily,daily.replaceAll('S1','S2'),daily.replaceAll('成交','支付')]);
  assert.deepEqual(b.styles,['00127','00082',null,null,null,null,null,null,null]);
  assert.equal(b.r.binding.rate,22.2);assert.equal(book.cards.get('00127').tables.D01,2);
  const archive=unzip(s.registry.exportBook(book));
  assert.equal(jsonl(archive['款式档案.jsonl']).length,2);
  assert.equal(jsonl(archive['有效记录.jsonl']).length,7);
  assert.match(parse(archive['有效记录.jsonl']),/领口太紧/);
});
test('同批修订旧失效日、加入新归属和当天交易时按本批完整区间核对',async()=>{
  const book=(await batch(book0(),[master,cross.split('\n').slice(0,2).join('\n').replace('2026-09-01','')])).commit();
  const b=await batch(book,[cross,daily]);
  assert.deepEqual(b.styles.slice(-3),['00127','00082',null]);
  assert.equal(b.event().pending,1);
  const settled=b.commit({'F01S01-2':'new'});
  assert.equal(settled.cards.get('00082').tables['compass-M02'],1);
  assert.throws(()=>b.commit({retain:true}),/重叠/);
});
test('人工确认记住 SKU 对照，证据变化、冲突和跨品牌必须停止',async()=>{
  const book=await first(),row=(await batch(book,[stock])).r.rows[1];
  const decisions=links(row,'00127',{remember:true});
  const b=await batch(book,[stock],{links:decisions}),next=b.commit();
  assert.equal(next.aliases.size,1);assert.equal(b.r.binding.manual,1);
  assert.deepEqual((await batch(next,[stock.replace('02,ERP99','03,ERP99')])).styles,['00127','00127']);
  await assert.rejects(batch(book,[stock.replace('ERP99','ERP77')],{links:decisions}),/源编号已变/);
  await assert.rejects(batch(book,[stock],{scope:'乙'}),/品牌代号/);
  const clash=await batch(next,['款号,SKU编码,颜色,尺码\n00082,ERP99,白,L']);
  assert.throws(()=>clash.commit(),/SKU/);
});
test('商品代号记忆限来源、店铺和有效期，非法日期和过期记录不准用',async()=>{
  const book=await first(),row=(await batch(book,[daily])).r.rows[2];
  const yes={remember:true,from:'2026-09-01',to:'2026-10-01'};
  for(const to of ['','2026-09-01','2026-09-31'])await assert.rejects(batch(book,[daily],{links:links(row,'00082',{...yes,to})}),/有效期/);
  const next=(await batch(book,[daily],{links:links(row,'00082',yes)})).commit();
  const later=daily.split('\n')[0]+'\nS1,20260930,999,2,15.00,红\nS1,20261001,999,1,10.00,红\nS2,20260930,999,1,10.00,红';
  assert.deepEqual((await batch(next,[later])).styles,['00082',null,null]);
});
test('同一业务键重放、新内容、同 SKU 换款分别去重、复核、阻止覆盖',async()=>{
  const book=await first(),dup=await batch(book,[master]);
  assert.equal(dup.event().changed,false);assert.equal(dup.event().meta.stats.same,3);
  const update=await batch(book,[master.replace('松绿','霜绿')]);
  assert.equal(update.event().pending,1);assert.throws(()=>update.commit(),/冲突/);
  assert.equal(update.event({retain:true}).changed,false);
  assert.equal(update.commit({'F01S01-2':'new'}).cards.get('00127').skus[0].values.颜色,'霜绿');
  const diff=await batch(book,[master.replace('00127','00082')]);
  assert(diff.event().conflicts[0].stop);assert.throws(()=>diff.event({'F01S01-2':'new'}),/归属冲突/);
});
test('同稿同日跨批只有日期与具体时刻不能重复累计',async()=>{
  const book=(await batch(book0(),[master,review])).commit();
  const b=await batch(book,[review.replace('20260805','2026-08-05 09:00:00')]);
  assert.equal(b.event().pending,1);assert.equal(b.event().conflicts[0].stop,true);
  assert.throws(()=>b.commit(),/冲突/);assert.equal(book.cards.get('00127').tables.D01,2);
});
test('库规则和累计导出只含普通资料，忽略客户列和受限文档',async()=>{
  const b=await batch(book0(),[master.replaceAll('款名','买家电话'),finance]);
  const next=b.commit();assert.equal(next.events[0].sources.length,1);
  assert.equal(next.rules.size,0);assert.equal(next.rows.size,3);
  const z=unzip(s.registry.exportBook(next));
  assert(!Object.values(z).map(parse).join('').match(/PrivateCompany|买家电话|茱萸阔腿|165\.00/));
  const f=unzip(await s.bundle(b.r,'finance'));
  assert(!f['配款统计.json']);assert(!f['未配款清单.csv']);
});
test('未配行中的敏感标题不能被用来找款，人工进度绑定文件和库版本',async()=>{
  const book=await first(),txt=stock.replace('新款云雾条纹翻领衬衫','收件人13900001234');
  const b=await batch(book,[txt]),row=b.r.rows[1];
  assert(!s.linker.hints(b.parts,b.plans,b.r,s.splitSpec).get(row.id).title);
  const x=opts(book,{links:links(row,'00127')});
  const r=s.clean(b.parts,b.plans,x);r.libraryRevision='r1';
  const saved=await s.checkpoint(r,x,'common');b.r.libraryRevision='r1';
  const applied=await s.restore(b.r,opts(book),saved);assert.deepEqual(applied.links,x.links);
  await assert.rejects(s.restore({...b.r,libraryRevision:'r2'},opts(book),saved),/库版本/);
  await assert.rejects(s.restore((await batch(book,[stock])).r,opts(book),saved),/源文件/);
  assert(!JSON.stringify(saved).includes('13900001234'));
});
test('图片手选进度核对原图摘要，换图不得复用，且同图不得跨角度入库',async()=>{
  const images=unzip(readFileSync(new URL('../示例/分开交图示例/原图.zip',import.meta.url)));
  const [a,b]=Object.values(images).filter(x=>x.length>200);
  const get=img=>s.loadBatch([data('款号\n00127'),{name:'DSC10.png',bytes:img}]);
  const p=await get(a),pl=s.defaults(p),book=book0(),q=await s.organize(p,pl,opts(book));
  const id=[...q.queue.keys()][0],x=opts(book,{attach:{[id]:{style:'00127',view:'正面平铺图',hash:await sha(a)}}});
  const {result:r}=await s.organize(p,pl,x);
  const saved=await s.checkpoint(r,x,'common');
  const manual=await s.restore(q.result,opts(book),saved);
  assert.deepEqual(manual.attach,x.attach);
  const changed=await get(b);await assert.rejects(s.organize(changed,pl,opts(book,manual)),/待配图原件已改变/);
  const next=s.registry.stage(book,s.registry.buildEvent(book,r,p,pl));
  const again=await s.organize(p,pl,opts(next,{attach:{[id]:{...x.attach[id],view:'背面平铺图'}}}));
  assert(s.registry.buildEvent(next,again.result,p,pl).conflicts[0].stop);
});
test('图片向量的候选按款去重，原图字节相同与视觉相近区分显示',()=>{
  const vision=makeVision(null,s,null);
  const feature=n=>({vec:Buffer.from([128+n,128,128]).toString('base64'),pixels:Buffer.alloc(300,n).toString('base64'),thumb:'img'});
  const refs=new Map([['a1',{style:'A',hash:'a1',feature:feature(40)}],['a2',{style:'A',hash:'a2',feature:feature(44)}],['b1',{style:'B',hash:'b1',feature:feature(45)}]]);
  const hits=vision.nearest({hash:'a1'},feature(40),refs);
  assert.equal(hits.length,2);assert(hits[0].exact);assert.equal(hits[0].score,100);
  assert(hits[1].score<100&&!hits[1].exact);
});
test('库内手工补配新建单批，保留原表定位，扩展同号须明确选择',async()=>{
  const old=(await batch(await first(),[stock.replace('SK01','ERP99')])).commit();
  assert.equal(old.binding.unbound,2);
  const row=[...old.rows.values()].find(x=>x.unbound);
  for(const remember of [true,false]){
    const e=s.registry.resolveEvent(old,row,links(row,'00127',{remember})[row.id]);
    const next=s.registry.stage(old,e);
    assert.equal(next.events.at(-1).confirmedFor,row.id);
    assert.equal(next.rows.size,old.rows.size);assert.equal(old.binding.unbound,2);
    assert.equal(next.binding.unbound,remember?0:1);
    const detail=s.registry.detail(next,{style:'00127'});
    assert.equal(detail.rows.find(x=>x.chosen).sha,old.events.at(-1).sources[0].sha256);
    assert.throws(()=>s.registry.resolveEvent(next,row,{}),/已更改/);
    assert.throws(()=>s.registry.resolveEvent(old,row,links(row,'别家款')[row.id]),/目标款号/);
  }
});
test('旧四图位置和老索引重放后只补一张设计细节，款式档案按三类排列，原角度保留',async()=>{
  const original=await first();
  const files=Object.entries(unzip(readFileSync(new URL('../示例/分开交图示例/原图.zip',import.meta.url))))
    .filter(([name])=>name.startsWith('00127_')).map(([name,bytes])=>({name,bytes}));
  const legacy=['平铺正面','平铺反面','模特上身正面','模特上身反面'];
  const prior=await s.loadBatch(files.filter(f=>!f.name.includes('设计细节图')),[],{book:original});
  const {result:r}=await s.organize(prior,{},opts(original));
  const event=s.registry.buildEvent(original,r,prior,{});
  event.photos=event.photos.map((p,i)=>({...p,view:legacy[i],feature:{model:'clip-b32-q8/1',vec:'A'.repeat(684),pixels:'A'.repeat(400),thumb:'AA==',view:i}}));
  const before=s.registry.stage(original,event);
  assert.deepEqual(before.cards.get('00127').images.map(x=>[x.view,x.feature.view]),[0,1,3,4].map(i=>[s.views[i],i]));
  const fresh=await s.loadBatch(files.filter(f=>f.name.includes('设计细节图')),[],{book:before});
  const {result:a}=await s.organize(fresh,{},opts(before));
  const change=s.registry.buildEvent(before,a,fresh,{}),after=s.registry.stage(before,change);
  assert.equal(change.meta.stats.images,1);assert.equal(after.rows.size,before.rows.size);
  assert.deepEqual(after.cards.get('00127').images.map(x=>x.view),[0,1,3,4,2].map(i=>s.views[i]));
  assert.deepEqual(after.cards.get('00127').images.filter(x=>x.feature).map(x=>x.hash),before.cards.get('00127').images.map(x=>x.hash));
  assert.equal(s.registry.buildEvent(after,a,fresh,{}).changed,false);
});
test('只补图按已开库原款匹配，既不生成空业务行也不将未知图片名当新款',async()=>{
  const book=await first();
  const zip={name:'原图.zip',bytes:readFileSync(new URL('../示例/分开交图示例/原图.zip',import.meta.url))};
  await assert.rejects(s.loadBatch([zip]),/含款号/);
  const p=await s.loadBatch([zip],[],{book});assert.equal(p.length,0);
  const {result:r}=await s.organize(p,{},opts(book));
  assert.equal(r.stats.read,0);assert.equal(r.photos.stats.styles,2);assert.equal(r.photos.items.length,6);
  const e=s.registry.buildEvent(book,r,p,{}),next=s.registry.stage(book,e);
  assert.equal(e.meta.stats.newRows,0);assert.equal(e.meta.sources.length,0);assert.equal(next.rows.size,3);
  assert.equal(next.cards.get('00082').images.length,1);assert.equal(next.cards.get('00127').images.length,5);
  const z=unzip(await s.bundle(r,'common'));
  assert.equal(z['标准记录.jsonl'].length,0);assert(!z['datapackage.json']);
  const unknown=await s.loadBatch([{name:'TM999_平铺正面.png',bytes:Object.values(unzip(zip.bytes))[0]}],[],{book});
  const q=await s.organize(unknown,{},opts(book));
  assert.equal(q.result.photos.stats.unmatched,1);assert.equal(q.result.photos.stats.styles,0);
  assert(!s.registry.buildEvent(book,q.result,unknown,{}).changed);assert.equal(q.queue.size,1);
  await assert.rejects(s.organize(p,{},opts(book0())),/报表|品牌库|工作表/);
  await assert.rejects(s.organize(p,{},opts(book,{scope:'其他品牌'})),/品牌代号/);
});
test('已确认规格拆分规则在命令行可复用，未配款只在明确要求时影响退出码',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'galaxy-rules-'));
  try{
    const p=await s.loadBatch([data(nonstd),data(stock)]),pl=s.defaults(p);
    pl[p[0].id]=await s.understand(p[0]);delete pl[p[0].id].confirm;
    const recipe=await s.recipe(p,pl,opts());
    for(const [n,t] of [['主.csv',nonstd],['验.csv',stock],['规则.json',JSON.stringify(recipe)]])await writeFile(join(folder,n),t);
    for(const strict of [true,false]){
      const out=join(folder,String(strict));
      const result=await run(['--scope','银杏','--day','2026-12-20','--rules',join(folder,'规则.json'),'--out',out,
        ...(strict?['--require-bound']:[]),join(folder,'主.csv'),join(folder,'验.csv')]);
      assert.equal(result.code,strict?2:0);assert.match(result.message,/已配款 1 \/ 2/);
      assert.equal(JSON.parse(await readFile(join(out,'完成.json'),'utf8')).binding.rate,50);
    }
  }finally{await rm(folder,{recursive:true,force:true})}
});
