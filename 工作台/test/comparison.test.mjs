import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {studio as s,unzip,sha} from '../node.mjs';
const file=path=>({name:path.split('/').at(-1),bytes:readFileSync(new URL('../示例/'+path,import.meta.url))});
const csv=str=>({name:'来自ERP.csv',bytes:Buffer.from(str)});
const photos=Object.values(unzip(file('分开交图示例/原图.zip').bytes));
const png=(name,no=0)=>({name:name+'.png',bytes:photos[no]});
const opts={scope:'测试',day:'2026-12-21',rules:[],edits:{}};
async function prepare(files,opt={}){
  const parts=await s.loadBatch(files),plans=s.defaults(parts);
  const job=await s.organize(parts,plans,{...opts,...opt});
  const view=s.comparison(parts,plans,job,opt.book);
  const rows=(active,ids=[active])=>view.page({mode:'rows',active,rows:ids});
  return {parts,plans,job,view,rows,r:job.result};
}
test('逐表、逐行和交付显示同五张照片，匿名预览不改变业务数据和原图索引',async()=>{
  const {parts,plans,view,r,rows}=await prepare([file('合图与多视角案例.xlsx')]);
  const before=JSON.stringify(r);
  const sheet=s.comparison(parts,plans).page({mode:'sheet',part:'F01S01'}),detail=rows('F01S01-2');
  assert.equal(sheet.manifest.line,2);assert.equal(sheet.manifest.style,'JK001');
  const images=sheet.manifest.groups[0].pics;
  assert.equal(images.length,5);assert.deepEqual(images.map(p=>p.field),[1,2,3,4,5]);
  const from=await Promise.all(images.map(async p=>sha(new Uint8Array(await (await sheet.preview(p.key)).arrayBuffer()))));
  assert.deepEqual(from.sort(),r.photos.items.map(p=>p.SHA256).sort());
  assert.equal(detail.keys.length,5);
  assert.equal(detail.manifest.covers[0].key,detail.manifest.groups[0].pics[0].key);
  assert.deepEqual(view.page({mode:'card',card:0}).manifest.groups,detail.manifest.groups);
  await assert.rejects(()=>detail.preview('photos/000001-1.png'),/切换/);
  assert.equal(JSON.stringify(r),before);
  assert.doesNotMatch(JSON.stringify(sheet.manifest),/\.png|asset|\.xlsx|blob:|base64/);
  const zip=unzip(await s.bundle(r,'common'));
  assert.ok(!Object.keys(zip).some(k=>k.startsWith('photos/')||/预览/.test(k)));
});
test('三表联查给待核行按 SKU 提示，折叠行、评审、验货共享封面，未配款不继承上一行图片',async()=>{
  const {r,rows}=await prepare([file('三表练习.xlsx')]);
  const held=r.rows.find(x=>x.status==='hold');
  const first=rows(held.id,r.rows.slice(1,11).map(x=>x.id));
  assert.equal(held.link,undefined);assert.equal(held.values.可复架量,'5');
  assert.equal(first.manifest.why,'按 SKU 参考');assert.equal(first.manifest.pending,true);
  assert.equal(first.manifest.covers.length,8);assert.equal(new Set(first.manifest.covers.map(c=>c.key)).size,1);
  assert.equal(first.keys.length,5);assert.equal(first.manifest.style,'00127');
  assert.equal(rows('F01S02-2').manifest.style,'00127');
  assert.equal(rows('F01S03-2').manifest.style,'00127');
  assert.equal(rows('F01S02-4').keys.length,0);
  assert.equal(rows('F01S02-5').keys.length,0);
  assert.equal(rows('F01S03-3',['F01S02-4']).manifest.groups.length,0);
  assert.equal(r.stats.hold,1);
});
test('有同一行的商品主图时只给原图，不以标题相似或上下行款号代替来源',async()=>{
  const {rows,r,view}=await prepare([file('跨批练习/02_验货与商品日报.xlsx')]);
  const page=rows('F01S01-3');
  assert.equal(page.manifest.groups[0].raw,true);
  assert.equal(page.manifest.groups[0].pics[0].label,'商品主图');
  assert.equal(page.manifest.style,'');
  assert.equal(rows('F01S01-2').keys.length,0);assert.equal(r.photos,undefined);
  assert.equal(view.page({mode:'sheet',part:'F01S01'}).manifest.line,3);
  assert.equal(r.binding.bound,0);
});
test('原图 ZIP、款号清单、同一行的文件名和 SKU 命名都能预览。按页限十条、单款限六张',async()=>{
  const parts=await s.loadBatch([csv('款号,SKU编码,颜色,尺码,正面平铺图\n00017,SK01,蓝,M,a.png\n00017,SK02,白,S,\n00018,SK03,红,L,'),
    png('a'),png('SK03_上身侧面',1)]);
  const plans=s.defaults(parts),comp=s.comparison(parts,plans);
  const sample=pos=>comp.page({mode:'sheet',part:'F01S01',pos}).manifest;
  assert.equal(sample(0).style,'00017');assert.equal(sample(0).total,2);
  assert.equal(sample(1).style,'00018');assert.equal(sample(1).groups[0].pics[0].view,'模特上身侧面');
  const job=await s.organize(parts,plans,opts);
  assert.equal(job.result.photos.stats.photos,2);
  assert.match(job.result.photos.items[1].位置,/按 SKU/);
  const many=await prepare([csv('款号\n'+Array(15).fill('X').join('\n')),...photos.map((_,i)=>png('X_模特上身多视角'+(i+1),i))]);
  const p=many.rows('F01S01-2',many.r.rows.map(r=>r.id));
  assert.equal(p.manifest.covers.length,10);assert.equal(p.keys.length,6);
});
test('同名 SKU 与不同款冲突、敏感行、未勾选表、财务、隔离、排除状态均不能借预览显示其他款图',async()=>{
  const c=await prepare([csv('款号,SKU编码,颜色,尺码\nA,B,蓝,M\nB,SK2,红,L'),png('B_平铺正面')]);
  assert.equal(c.r.photos.stats.photos,0);assert.match(c.r.photos.issues[0].问题,/冲突/);
  assert.equal(c.view.page({mode:'sheet',part:'F01S01'}).keys.length,0);
  const {r,rows,parts,plans,job}=await prepare([file('三表练习.xlsx')]);
  const row=r.rows[0],saved={...row};
  for(const change of [{frozen:true},{skip:true},{zone:'finance'},{redacted:true},{upstream:true},{blocked:true},{unbound:'待核'}]){
    r.rows[0]={...saved,...change};
    const p=s.comparison(parts,plans,job).page({mode:'rows',active:row.id,rows:[row.id]});
    if(change.blocked||change.unbound){
      assert.equal(p.manifest.groups.length,1);
      assert.ok(p.manifest.groups[0].raw);
      assert.equal(p.manifest.style,'');
    }else assert.equal(p.keys.length,0);
  }
  r.rows[0]=row;
  for(const bad of [{use:false},{table:'M03'},{table:'X01'},{table:'A03'}]){
    const pl={...plans,F01S01:{...plans.F01S01,...bad}};
    assert.equal(s.comparison(parts,pl).page({mode:'sheet',part:'F01S01'}).keys.length,0);
  }
  const privateSheet=await prepare([csv('款号,主图\n13800001234,私图.png'),png('私图')]);
  assert.equal(privateSheet.view.page({mode:'sheet',part:'F01S01'}).keys.length,0);
  assert.equal(rows(row.id).manifest.style,'00127');
});
test('已配款的业务行可显示本品牌库里的预览。没有预览时告知缺少缩略图，不导出库内图片',async()=>{
  const base=await prepare([file('三表练习.xlsx')]);
  const start=s.registry.empty(opts.scope);
  const book=s.registry.stage(start,s.registry.buildEvent(start,base.r,base.parts,base.plans));
  const b=await prepare([csv('仓代号,检验批,SKU编码,实退量,实检量,可复架量\nW,X,00127002,8,8,7')],{book});
  assert.match(b.rows('F01S01-2').manifest.hint,/未保存缩略图/);
  book.cards.get('00127').images[0].feature={thumb:Buffer.from(photos[0]).toString('base64')};
  const p=b.rows('F01S01-2');
  assert.equal(p.manifest.library,true);assert.equal(p.keys.length,1);
  assert.equal((await p.preview(p.keys[0])).size,photos[0].length);
  assert.equal(b.r.photos,undefined);
  assert.doesNotMatch(JSON.stringify(p.manifest),/thumb|base64/);
  assert.doesNotMatch(JSON.stringify(b.r),/thumb|base64|预览/);
});

// 生成的普通商品图不在公开示例授权名单内。
async function productTable(header='商品主图'){
  const {sampleImage}=await import('../../数据准备/示例/七家ERP多图虚构导出.mjs');
  const {createReviewWorkbook}=await import('../xlsx-output.js');
  const {fflate}=await import('../node.mjs');
  const w=createReviewWorkbook(fflate);
  const images=[sampleImage(0,0),sampleImage(1,0)];
  w.sheet('测试',[['款号',header],['K17',''],['K18',''],['K19','']],[],[],false,[],
    images.map((image,i)=>({row:i+2,column:2,image})));
  return {file:{name:'本机商品.xlsx',bytes:Buffer.from(w.finish())},images};
}
test('本地内嵌图在核对和工作台打标时可对照，不授予独立页、识别或相册权限',async()=>{
  for(const header of ['商品主图','正面平铺图']){
    const {file:book,images}=await productTable(header);
    const {r,view,job,rows,parts,plans}=await prepare([book]);
    const before=JSON.stringify(r);
    const a=rows('F01S01-2',['F01S01-2','F01S01-3','F01S01-4']);
    assert.equal(a.manifest.covers.length,2);assert.equal(a.manifest.groups[0].raw,true);
    assert.equal(rows('F01S01-4').keys.length,0);
    const raw=s.comparison(parts,plans).page({mode:'sheet',part:'F01S01',pos:1});
    const digest=async(p,key)=>sha(new Uint8Array(await (await p.preview(key,true)).arrayBuffer()));
    assert.equal(await digest(raw,raw.keys[0]),await sha(images[1].bytes));
    for(const [i,p] of a.manifest.covers.entries()){
      assert.equal(await digest(a,p.key),await sha(images[i].bytes));
      assert.equal(await a.canSuggest(p.key),false);
    }
    const card=view.page({mode:'tags',card:0});
    assert.ok(card.keys.length);
    await assert.rejects(()=>card.preview(card.keys[0]),/预览/);
    const local=await view.reviewPage({mode:'tags',card:0});
    assert.equal(await digest(local,local.keys[0]),await sha(images[0].bytes));
    assert.equal(await local.canSuggest(local.keys[0]),false);
    if(header==='正面平铺图'){
      assert.equal(r.photos.stats.rightsPending,2);
      await assert.rejects(()=>job.preview(r.photos.items[0].路径),/预览/);
    }else assert.equal(r.photos.stats.photos,0);
    assert.equal(JSON.stringify(r),before);
  }
});
test('已有逐图授权时尊重许可，不可通过原表预览绕过过期、冲突或只许训练的凭据',async()=>{
  const {file:book,images}=await productTable();
  const hash=await sha(images[0].bytes);
  const auth='素材代号,授权版次,文件版本,授权依据,用途,权限范围,到期日,款号,图片摘要\n';
  const grant=(use,day='2099-01-01')=>'A1,V1,V1,C1,'+use+','+use+','+day+',K17,'+hash;
  for(const row of [grant('训练'),grant('内部预览','2020-01-01'),grant('内部预览')+'\n'+grant('训练')]){
    const {parts,plans,rows,view}=await prepare([book,csv(auth+row)]);
    const tags=await view.reviewPage({mode:'tags',card:0});
    await assert.rejects(()=>tags.preview(tags.keys[0]),/预览/);
    assert.deepEqual(await view.tagImages(0),{images:[],note:'预览授权待核'});
    for(const p of [s.comparison(parts,plans).page({mode:'sheet',part:'F01S01'}),rows('F01S01-2')]){
      assert.ok(p.keys.length);
      await assert.rejects(()=>p.preview(p.keys[0]),/预览/);
    }
  }
});
test('仅工作台缺列预览允许继续，缺少 SKU 的行全部待核，边界错误依然拦截',async()=>{
  const parts=await s.loadBatch([csv('款号,商品ID,颜色,尺码\n001,123456,蓝,M\n002,345678,黑,S')]);
  const plans=s.defaults(parts),p=plans.F01S01;
  assert.equal(p.table,'B02');
  assert.deepEqual(s.describe(parts[0],p).missing,['SKU编码']);
  assert.throws(()=>s.clean(parts,plans,opts),/待选 · SKU编码/);
  const inspect={...opts,reviewMissing:true};
  const r=s.clean(parts,plans,inspect);
  assert.equal(r.stats.hold,2);assert.equal(r.stats.ok,0);assert.equal(r.cards.length,0);
  assert.ok(r.rows.every(x=>!x.values.SKU编码&&x.errors.some(e=>e.includes('缺少 SKU编码'))));
  assert.deepEqual(r.rows.map(x=>x.values.款号),['001','002']);
  for(const changes of [{confirm:true},{map:{...p.map,颜色:0}},{table:''},{amb:['SKU编码']}]){
    const plan={...p,...changes};
    assert.deepEqual(s.describe(parts[0],plan).missing,[]);
    assert.throws(()=>s.clean(parts,{F01S01:plan},inspect));
  }
  assert.deepEqual(s.missingForReview({...parts[0],locked:'B02'},p),[]);
  assert.deepEqual(s.missingForReview(parts[0],{...p,table:'M03'},['待选 · 净收入']),[]);
});

test('同款自动归并后仍按原行显示各自的商品长标题，不进入业务结果或规则',async()=>{
  const a='轻薄外套 · '+ '长标题'.repeat(36),b='另一件红色外套';
  const parts=await s.loadBatch([csv('款号,商品标题,商品名称,商品主图\nS01,'+a+',短名,\nS01,'+b+',短名,\nS02,,无标题,')]);
  const plans=s.defaults(parts);
  plans.F01S01=s.auto(parts[0],0,'D05');
  const result=s.clean(parts,plans,opts),before=JSON.stringify(result);
  assert.deepEqual(result.rows.map(r=>r.status),['ok','dupe','ok']);
  assert.equal(result.stats.hold,0);
  assert.equal(result.rows[1].duplicateOf,'F01S01-2');
  assert.equal(result.cards.length,2);
  const titles=s.reviewTitles(parts,plans,result.rows);
  assert.deepEqual([...titles],[['F01S01-2',a],['F01S01-3',b]]);
  assert.equal(JSON.stringify(result),before);
  assert.ok(!JSON.stringify(await s.recipe(parts,plans,opts)).includes(a));
  for(const change of [{frozen:true},{skip:true},{upstream:true},{redacted:true},{zone:'finance'}]){
    assert.equal(s.reviewTitles(parts,plans,[{...result.rows[0],...change}]).size,0);
  }
});
test('缺 SKU 时能按商品名称对照，不展示公式、联系方式、链接或重名标题',async()=>{
  const parts=await s.loadBatch([csv('款号,商品名称,颜色,尺码\nK1,测试上衣,白,S\nK2,13800001234,黑,L\nK3,=1+2,蓝,S\nK4,https://example.invalid,紫,M')]);
  const plans=s.defaults(parts);plans.F01S01=s.auto(parts[0],0,'B02');
  const result=s.clean(parts,plans,{...opts,reviewMissing:true});
  assert.deepEqual([...s.reviewTitles(parts,plans,result.rows)],[['F01S01-2','测试上衣']]);
  const other=await s.loadBatch([csv('款号,商品标题,商品标题,主图\nK1,左,右,')]);
  const p=s.defaults(other);p.F01S01=s.auto(other[0],0,'D05');
  assert.equal(s.reviewTitles(other,p,s.clean(other,p,opts).rows).size,0);
});

test('同一品牌的款图按确认款号合并，商品、价格和上架渠道不同仍保留两张图及各自行号',async()=>{
  const {images}=await productTable();
  const {createReviewWorkbook}=await import('../xlsx-output.js');
  const {fflate}=await import('../node.mjs');
  const w=createReviewWorkbook(fflate);
  w.sheet('商品',[['款号','商品ID','商品名称','价格','月销量','品牌','主图'],
    ['001','A1','红衣','29','100','虚构',''],['001','A2','蓝衣','49','50','虚构',''],
    ['01','A1','另一款','19','10','虚构',''],['','B2','未确认','30','1','虚构','']],[],[],false,[],
    images.map((image,i)=>({row:i+2,column:7,image})));
  const parts=await s.loadBatch([{name:'模拟.xlsx',bytes:Buffer.from(w.finish())}]);
  const plans={F01S01:s.auto(parts[0],0,'D05')};
  const job=await s.organize(parts,plans,opts),r=job.result;
  assert.deepEqual(r.rows.map(x=>x.status),['ok','dupe','ok','hold']);
  assert.deepEqual(r.cards.map(c=>c.款号),['001','01']);
  assert.ok(!r.cards[0].款名);
  assert.deepEqual(r.rows[0].values,{款号:'001'});
  assert.equal(r.rows[1].duplicateOf,r.rows[0].id);
  assert.equal(job.queue.size,2);
  assert.deepEqual([...job.queue.values()].map(x=>x.style),['001','001']);
  const view=s.comparison(parts,plans,job);
  for(const [i,record] of r.rows.slice(0,2).entries()){
    const page=view.page({mode:'rows',active:record.id,rows:[record.id]});
    const bytes=new Uint8Array(await (await page.preview(page.keys[0])).arrayBuffer());
    assert.equal(await sha(bytes),await sha(images[i].bytes));
  }
  const revised=s.clean(parts,plans,{...opts,edits:{'F01S01-3':{reason:'已核对原表',set:{款号:'003'}}}});
  assert.equal(revised.stats.dupe,0);assert.equal(revised.cards.length,3);
});
test('款图归并不混品牌、不合并 SKU 明细，也不放行同 SKU 冲突',async()=>{
  const mixed=await s.loadBatch([csv('款号,品牌,商品主图\n001,甲,\n001,乙,')]);
  assert.throws(()=>s.clean(mixed,{F01S01:s.auto(mixed[0],0,'D05')},opts),/多个品牌/);
  const parts=await s.loadBatch([csv('款号,SKU编码,颜色,尺码\n001,SK1,蓝,M\n001,SK2,红,M\n002,SK3,红,M\n002,SK3,黑,M')]);
  const r=s.clean(parts,s.defaults(parts),opts);
  assert.deepEqual(r.rows.map(x=>x.status),['ok','ok','hold','hold']);
  assert.equal(r.cards.length,1);assert.equal(r.cards[0].色码.length,2);
});

test('同款内嵌图按内容去重，保留不同图、原行和分页，切换款号不借图',async()=>{
  const {sampleImage}=await import('../../数据准备/示例/七家ERP多图虚构导出.mjs');
  const {createReviewWorkbook}=await import('../xlsx-output.js');
  const {fflate}=await import('../node.mjs');
  const w=createReviewWorkbook(fflate),images=[0,0,1,2,3,4,5,6,7,8].map(i=>sampleImage(i%4,Math.floor(i/4)));
  w.sheet('商品',[['款号','商品主图'],...images.map((_,i)=>[i===9?'':'0'+(i===8?'1':'01'),'']),['K','']],[],[],false,[],
    images.map((image,i)=>({row:i+2,column:2,image})));
  const {view,r}=await prepare([{name:'同款.xlsx',bytes:Buffer.from(w.finish())}]);
  const old=JSON.stringify(r);
  const request={mode:'tags',card:0};
  assert.equal(await view.reviewPage(request,()=>true),undefined);
  const first=await view.reviewPage(request),last=await view.reviewPage({...request,offset:6});
  const g=first.manifest.groups[0];
  assert.equal(g.total,7);assert.equal(g.duplicates,1);assert.equal(g.pics[0].count,2);
  assert.equal(g.pics.length,6);assert.equal(last.keys.length,1);
  const bytes=async p=>sha(new Uint8Array(await (await p.preview(p.keys[0])).arrayBuffer()));
  assert.equal(await bytes(first),await sha(images[0].bytes));
  assert.equal(await bytes(last),await sha(images[7].bytes));
  const other=await view.reviewPage({mode:'tags',card:1});
  assert.equal(other.keys.length,1);assert.equal(await bytes(other),await sha(images[8].bytes));
  const single=await view.reviewPage({mode:'rows',active:r.rows[8].id,rows:[r.rows[8].id]});
  assert.equal(single.manifest.groups[0].name,'原表图片');
  assert.equal((await view.reviewPage({mode:'tags',card:2})).keys.length,0);
  const own=await view.reviewPage({mode:'rows',active:r.rows[3].id,rows:[r.rows[3].id]});
  assert.equal(own.manifest.groups[0].pics[0].here,true);
  assert.equal(await bytes(own),await sha(images[3].bytes));
  assert.equal(JSON.stringify(r),old);
});
test('设计分工按确认款号归并，离职、冲突和空值归经理，不取创建人、不写入交付',async()=>{
  const parts=await s.loadBatch([csv('款号,设计师,创建人,在职状态,商品主图\n001,主设甲,旁人,在职,\n001,主设甲,旁人,在职,\n01,主设乙,旁人,离职,\nB,主设甲,旁人,在职,\nB,主设丙,旁人,在职,\nC,,旁人,,\nD,13812345678,旁人,在职,\n,主设戊,旁人,在职,')]);
  const plans={F01S01:s.auto(parts[0],0,'D05')},r=(await s.organize(parts,plans,opts)).result;
  const {assignments:a}=s.designerIndex(r,parts,plans);
  assert.equal(a.size,5);assert.equal(a.get('001').owner,'主设甲');
  assert.match(a.get('01').reason,/离职/);assert.match(a.get('B').reason,/多位/);
  assert.match(a.get('C').reason,/未填写/);assert.ok(a.get('D').reason);
  assert.doesNotMatch(JSON.stringify([r,[...a]]),/旁人|13812345678|主设戊/);
  assert.doesNotMatch(JSON.stringify(r),/主设甲|主设乙|主设丙/);
});
test('设计分工允许补充对照和在职名单，款号按文本精确对应，空名单、错表被拦截',async()=>{
  const {r,parts,plans}=await prepare([csv('款号,商品主图\n001,\n1,\nK,')]);
  const extra=await s.loadBatch([csv('款号,主设\n001,甲\n1,乙\nK,甲\nM,乙'),csv('在职设计师\n乙')]);
  const out=s.designerIndex(r,parts,plans,extra);
  assert.equal(out.matched,3);assert.equal(out.other,1);assert.equal(out.assignments.get('1').owner,'乙');
  assert.equal(out.assignments.get('001').reason,'不在在职名单');
  for(const t of ['款号,创建人\n001,甲','款号,设计师\n0001,甲','在职设计师\n--','款号,设计师,主设\n001,甲,乙']){
    const wrong=await s.loadBatch([csv(t)]);
    assert.throws(()=>s.designerIndex(r,parts,plans,wrong));
  }
});
test('回收标签仅接收本批任务，一处冲突则不覆盖任何已标结果',async()=>{
  const {r}=await prepare([csv('款号,商品主图\n001,\n002,')]);
  const keys=[['001','id1'],['002','id2']];
  const read=async raw=>s.loadBatch([csv('款号,商品标题,分配说明,款式角色,款式标签,任务校验\n'+raw)]);
  const first=await read('001,模拟上衣,,动销款,基础款、结构款,id1');
  const {edits,count}=s.designerReturn(r,first,keys);
  assert.equal(count,1);assert.deepEqual(edits.get('001').features,['基础款','结构款']);
  const tags=s.tags.file(r,edits);
  assert.equal(s.designerReturn(r,first,keys,tags).count,0);
  for(const raw of ['001,,,引流款,,id2','001,,,引流款,,id1','002,,,引流款,未知,id2','002,,,引流款,,id2\n002,,,引流款,,id2']){
    const wrong=await read(raw);
    assert.throws(()=>s.designerReturn(r,wrong,keys,tags));
    assert.equal(edits.size,1);
  }
});

test('按人带图表从 F 列嵌入去重款图，超过六张分页，旧表及带图表均可收回',async()=>{
  const {sampleImage}=await import('../../数据准备/示例/七家ERP多图虚构导出.mjs');
  const {createReviewWorkbook}=await import('../xlsx-output.js');
  const {fflate}=await import('../node.mjs');
  const w=createReviewWorkbook(fflate);
  const pics=[0,0,1,2,3,4,5,6,7,8].map(i=>sampleImage(i%4,Math.floor(i/4)));
  w.sheet('商品',[['款号','商品主图'],...pics.map((_,i)=>[i===9?'002':'001','']),['003','']],[],[],false,[],
    pics.map((image,i)=>({row:i+2,column:2,image})));
  const {view,r}=await prepare([{name:'主图.xlsx',bytes:Buffer.from(w.finish())}]);
  const images=await view.tagImages(0),missing=await view.tagImages(2);
  assert.equal(images.images.length,8);
  assert.equal(missing.note,'暂无图片');
  const rows=[['款号','商品标题','分配说明','款式角色','款式标签','任务校验'],
    ['001','模拟','分配','利润款','基础款、结构款','b1'],['003','无图','分配','','','b3']];
  const book=createReviewWorkbook(fflate);
  book.tagSheet(rows,[22,40,21,15,28,10],[images,missing],true);
  const bytes=book.finish(),contents=unzip(bytes);
  const media=Object.keys(contents).filter(k=>k.startsWith('xl/media/'));
  assert.equal(media.length,8);
  assert.deepEqual(await Promise.all(media.map(k=>sha(contents[k]))),await Promise.all(pics.slice(1,-1).map(p=>sha(p.bytes))));
  const drawing=new TextDecoder().decode(contents['xl/drawings/drawing1.xml']);
  assert.equal((drawing.match(/<xdr:oneCellAnchor>/g)||[]).length,6);
  assert.match(drawing,/<xdr:col>5<\/xdr:col>/);
  assert.match(drawing,/<xdr:row>1<\/xdr:row>/);
  const tables=await s.loadBatch([{name:'打标任务.xlsx',bytes}]);
  assert.equal(tables.length,2);
  assert.equal(tables[0].pics.length,6);assert.equal(tables[1].pics.length,2);
  assert.equal(tables[0].data[2].c[5],'暂无图片');
  const keys=[['001','b1'],['003','b3']];
  const got=s.designerReturn(r,tables,keys);
  assert.equal(got.count,1);
  assert.deepEqual(got.edits.get('001'),{role:'利润款',features:['基础款','结构款']});
  assert.throws(()=>s.designerReturn(r,[tables[1]],keys));
  tables[0].data[1].c[11]='b3';
  assert.throws(()=>s.designerReturn(r,tables,keys));
});
test('同一文件跨款共用时，缩略图缓存不能沿用别款的预览许可',async()=>{
  const {file,images}=await productTable();
  const {createReviewWorkbook}=await import('../xlsx-output.js');
  const {fflate}=await import('../node.mjs');
  const w=createReviewWorkbook(fflate);
  w.sheet('商品',[['款号','商品主图'],['K17',''],['K18','']],[],[],false,[],[2,3].map(row=>({row,column:2,image:images[0]})));
  const grant='素材代号,授权版次,文件版本,授权依据,用途,权限范围,到期日,款号,图片摘要\nA1,V1,V1,C1,内部预览,内部预览,2099-01-01,K17,'+await sha(images[0].bytes);
  const {view}=await prepare([{name:file.name,bytes:Buffer.from(w.finish())},csv(grant)]);
  const cache=new Map();
  assert.equal((await view.tagImages(0,cache)).images.length,1);
  assert.deepEqual(await view.tagImages(1,cache),{images:[],note:'预览授权待核'});
});

test('分人网页一起收回，重复交回不增加款数，换批、转交、错标和冲突整次拒绝',async()=>{
  const {r}=await prepare([csv('款号,商品主图\n001,\n002,')]);
  const keys=['001','002'].map((code,i)=>[code,JSON.stringify([r.tagProof,i?'设计经理':'甲',code])]);
  const a={format:'ofz-designer-reply/1',owner:'甲',proof:r.tagProof,changes:[{style:'001',features:['基础款','图案款'],role:'利润款'}]};
  const b={...a,owner:'设计经理',changes:[{style:'002',features:[],role:'引流款'}]};
  const one=s.designerReturn(r,[],keys,null,[a]);
  assert.equal(one.count,1);
  const prior=s.tags.file(r,one.edits);
  const two=s.designerReturn(r,[],keys,prior,[a,b]);
  assert.equal(two.count,1);
  assert.equal(two.edits.get('002').role,'引流款');
  assert.deepEqual(two.edits.get('001').features,['基础款','图案款']);
  assert.equal(s.designerReturn(r,[],keys,s.tags.file(r,two.edits),[a,b]).count,0);
  const altered=values=>({...a,changes:[{...a.changes[0],...values}]});
  for(const bad of [b,{...a,owner:'设计经理'},{...a,proof:'其他批次'},{...a,changes:[]},
    altered({role:'动销款'}),altered({role:''}),altered({features:['未知']}),altered({features:['基础款','基础款']})]){
    assert.throws(()=>s.designerReturn(r,[],keys,prior,[b,bad]));
    assert.deepEqual(prior,s.tags.file(r,one.edits));
  }
});
test('网页只补缺项，保留原表角色与既有特征，待核特征可人工确认或明确留空',async()=>{
  const {r}=await prepare([csv('款号,商品主图\n001,\n002,')]);
  const [c,d]=r.cards;
  Object.assign(c,{款式角色:'动销款',特征待核:true,款式特征:['图案款']});
  delete c.补标原因;
  d.款式特征=['结构款'];
  const keys=[c,d].map(c=>[c.款号,JSON.stringify([r.tagProof,'甲',c.款号])]);
  const submit=(card,role,features,extra={})=>s.designerReturn(r,[],keys,null,[{format:'ofz-designer-reply/1',owner:'甲',proof:r.tagProof,
    changes:[{style:card.款号,role,features,...extra}]}]);
  assert.throws(()=>submit(c,'利润款',['基础款']));
  assert.throws(()=>submit(c,'动销款',[]));
  assert.throws(()=>submit(d,'利润款',['基础款']));
  assert.equal(submit(c,'动销款',['基础款']).edits.get(c.款号).resolved,true);
  assert.equal(submit(c,'动销款',[],{empty:true}).edits.get(c.款号).empty,true);
  assert.equal(submit(d,'利润款',['结构款']).edits.get(d.款号).role,'利润款');
});
