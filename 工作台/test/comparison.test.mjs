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
