import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {studio as s,fflate,sha,unzip} from '../node.mjs';
import {makeWorkspace} from '../session.js';
import {makeVision} from '../vision.js';
const csv=data=>({name:'品牌.csv',bytes:Buffer.from(data)});
const batch={scope:'BRAND',day:'2026-12-20',rules:[],edits:{}};
const examples=Object.values(unzip(readFileSync(new URL('../示例/分开交图示例/原图.zip',import.meta.url))));
const file=(name,i)=>({name:name+'.png',bytes:examples[i]});
const pack=files=>({name:'图片.zip',bytes:fflate.zipSync(Object.fromEntries(files.map(f=>[f.name,f.bytes])))});
const names=['正反面平铺合图','模特上身多视角01','模特上身多视角02','设计细节图01','设计细节图02'];
const images=names.map((v,i)=>file('JK001_'+v,i));
const kinds=['平铺图','模特上身多视角','模特上身多视角','设计细节图','设计细节图'];
async function run(input,extras={}){
  const p=await s.loadBatch(input,[],extras);
  const plans=s.defaults(p),job=await s.organize(p,plans,{...batch,...extras});
  return {...job,parts:p,plans};
}
const load=(pics,extra={})=>run([csv('款号\nJK001'),...pics],extra);
function commit(book,job,choice={}){
  return s.registry.stage(book,s.registry.buildEvent(book,job.result,job.parts,job.plans,new Map(),choice));
}
test('正反合图只保留一份原件，多视角和两张细节均收录，嵌表、文件夹及 ZIP 一致',async()=>{
  const body=csv('款号,'+names.join(',')+'\nJK001,'+images.map(x=>x.name).join(','));
  for(const job of [await load(images),await load([pack(images)]),await run([body,...images])]){
    const {photos:p,cards}=job.result;
    assert.equal(p.stats.ready,1);assert.deepEqual(p.issues,[]);assert.equal(cards[0].图片.length,5);
    assert.deepEqual(p.items.map(x=>x.图片类型),kinds);
    assert.deepEqual(p.items.map(x=>x.序号),[1,1,2,1,2]);
    assert.deepEqual(p.items.map(x=>x.角度),['正反面平铺合图',...kinds.slice(1)]);
    assert.equal(p.decisions.length,0);
    const z=unzip(await job.volume(1)),index=JSON.parse(Buffer.from(z['款式图片索引.json']));
    assert.equal(index.格式,'galaxy-style-photos/3');assert.deepEqual(index.图片类型,[...new Set(kinds)]);
    assert.equal(Object.keys(z).length,6);
    for(const [i,x] of p.items.entries())assert.equal(await sha(z[x.路径]),await sha(examples[i]));
    const out=unzip(await s.bundle(job.result,'common'));
    assert.deepEqual(Buffer.from(out['款式图片.jsonl']).toString().trim().split('\n').map(JSON.parse),p.items);
  }
});
test('合图、分图、模特侧身或不标方向、序号和细节别名均可识别，不将无关列收作图',()=>{
  for(const name of ['正反面平铺合图','正反面平铺图','平铺图（正反面）','正背合图','平铺正背合一','正面平铺图+反面平铺图','平铺图正反合并','flat_front_back'])
    assert.equal(s.viewFor(name),'正反面平铺合图',name);
  for(const name of ['模特上身多视角','上身图_01','模特上身多角度图2','模特图（二）','模特上身图02','模特多视角_3','模特上身多视角 ①'])
    assert.equal(s.viewFor(name),'模特上身多视角',name);
  for(const name of ['模特上身侧面图','模特侧身','模特图侧面','侧面上身图','model_side','模特侧面图2'])
    assert.equal(s.viewFor(name),'模特上身侧面',name);
  for(const name of ['设计细节图01','细节图（2）','设计细节图_一','细节合集','刺绣特写'])
    assert.equal(s.viewFor(name),'设计细节图',name);
  for(const name of ['商品主图','模特姓名','模特身高','模特身材','照片链接','设计细节描述','图2','细节报价'])assert.equal(s.viewFor(name),'',name);
});
test('用旧列名交模特正面加侧面，类别统一，明确角度保留，不补造背面',async()=>{
  const job=await run([csv('款号,平铺正面,平铺反面,模特上身正面,模特上身侧面,细节图\nJK001,a.png,b.png,c.png,d.png,e.png'),
    ...Array.from('abcde',(c,i)=>file(c,i))]);
  const p=job.result.photos;
  assert.equal(p.stats.ready,1);
  assert.deepEqual(p.items.map(x=>x.图片类型),['平铺图','平铺图',...kinds.slice(1,4)]);
  assert.deepEqual(p.items.filter(x=>x.图片类型===kinds[1]).map(x=>x.角度),['模特上身正面','模特上身侧面']);
  assert.equal(p.items.some(x=>x.角度==='模特上身背面'),false);
});
test('不要求正背配对。只给一张合图、仅给侧面、仅给细节均可，支持文件夹、同列多个文件和重复图',async()=>{
  for(const n of ['JK001_正背平铺合图','JK001/模特侧面图','模特上身多视角2/JK001','细节图01/JK001']){
    const {result:r}=await load([pack([file(n,0)])]);assert.equal(r.photos.stats.ready,1,n);assert.equal(r.photos.stats.photos,1);
  }
  const {result:r}=await run([csv('款号,模特上身多视角,设计细节图\nJK001,a.png；b.png,c.png|d.png'),...Array.from('abcd',(n,i)=>file(n,i)),file('JK001_细节图3',2)]);
  assert.equal(r.photos.stats.duplicates,1);assert.equal(r.photos.stats.photos,4);assert.equal(r.photos.stats.ready,1);
});
test('同一张原图挂在冲突类型或跨款时继续拦截。超量不静默丢失',async()=>{
  const {result:r}=await load([images[0],file('JK001_模特上身多视角_2',0)]);
  assert.equal(r.photos.stats.review,1);assert.equal(r.photos.items.length,0);
  const {result:t}=await load([...images,file('JK001_细节图3',5)]);
  assert.equal(t.photos.stats.review,1);assert.match(t.photos.issues[0].问题,/最多.*2 张/);
  assert.deepEqual(t.photos.items.map(x=>x.图片类型),kinds.slice(0,3));
});
const split=[file('JK001_正面平铺图',0),file('JK001_背面平铺图',5),...images.slice(1)];
const models=examples.map((_,i)=>file('JK001_模特上身多视角0'+(i+1),i));
const seventh={name:'JK001_模特上身多视角07.png',bytes:Object.values(unzip(readFileSync(new URL('../示例/多视角/原图.zip',import.meta.url))))[0]};
test('正背分图或合图都能交满六张，允许合图、三张上身和两张细节',async()=>{
  for(const input of [split,[pack(split)]]){
    const j=await load(input),p=j.result.photos;
    assert.deepEqual(p.issues,[]);assert.equal(p.items.length,6);
    assert.deepEqual(p.items.map(x=>x.序号),[1,2,1,2,1,2]);
    assert.equal(Object.keys(unzip(await j.volume(1))).length,7);
    const b=commit(s.registry.empty(batch.scope),j);
    assert.equal(b.photos.size,6);
  }
  const other=await load([...images,file('JK001_上身图03',5)]);
  assert.deepEqual(other.result.photos.issues,[]);
  assert.deepEqual(other.result.photos.items.map(x=>x.序号),[1,1,2,3,1,2]);
  const book=commit(s.registry.empty(batch.scope),await load(split.slice(0,5)));
  const next=commit(book,await run(split.slice(5),{book}));
  assert.equal(next.photos.size,6);
});
test('所有位置都可空，一至六张同类上身图按实际数量归档，空位不生成记录',async()=>{
  const headers=['款号',...models.map((_,i)=>'模特上身多视角 0'+(i+1))];
  for(let n=0;n<=6;n++){
    const pics=models.slice(6-n);
    const row=['JK001',...Array(6-n).fill(''),...pics.map(x=>x.name)];
    const j=await run([csv(headers.join(',')+'\n'+row.join(',')),...pics]);
    assert.equal(j.result.cards[0].款号,'JK001');
    const p=j.result.photos;
    assert.equal(p.stats.review,0);
    assert.equal(p.items.length,n);
    assert.deepEqual(p.items.map(x=>x.序号),pics.map((_,i)=>i+1));
    if(!n){
      assert.equal(p.stats.missing,1);
      assert.match(p.issues[0].问题,/稍后补图/);
      const empty=commit(s.registry.empty(batch.scope),j);
      assert.equal(empty.photos.size,0);
      assert(empty.cards.has('JK001'));
      assert.equal(commit(empty,await run([models[5]],{book:empty})).photos.size,1);
      continue;
    }
    assert.equal(p.stats.ready,1);
    assert.deepEqual(p.issues,[]);
    assert.equal(commit(s.registry.empty(batch.scope),j).photos.size,n);
    const out=unzip(await s.bundle(j.result,'common'));
    const schema=JSON.parse(Buffer.from(out['款式图片.schema.json']));
    assert.equal(schema.properties.序号.maximum,6);
    assert.equal(schema.then.properties.序号.maximum,2);
    assert.deepEqual(Buffer.from(out['款式图片.jsonl']).toString().trim().split('\n').map(JSON.parse),p.items);
  }
});
test('先去重再算上限，第七张不同原图进入待核，不能静默丢弃或截成六张',async()=>{
  const p=(await load([pack([...models,file('JK001_上身图07',0)])])).result.photos;
  assert.equal(p.stats.duplicates,1);
  assert.equal(p.items.length,6);
  const q=(await load([pack([...models,seventh])])).result.photos;
  assert.equal(q.stats.review,1);
  assert.match(q.issues[0].问题,/最多 6 张/);
  assert.equal(q.items.length,0);
});
test('款式库第六张可直接补，第七张须确认替换，重放后仍是六张',async()=>{
  const r=s.registry,base=commit(r.empty(batch.scope),await load(models.slice(0,5)));
  const book=commit(base,await run(models.slice(5),{book:base}));
  assert.equal(book.photos.size,6);
  const j=await run([seventh],{book});
  const propose=choice=>r.buildEvent(book,j.result,j.parts,j.plans,new Map(),choice);
  assert.equal(propose({}).pending,1);
  assert.equal(propose({}).conflicts[0].table,'款图已满 6 张');
  assert.equal(propose({'pic-0':'old'}).changed,false);
  const after=r.stage(book,propose({'pic-0':'new'}));
  assert.equal(after.photos.size,6);
  const hash=await sha(seventh.bytes);
  assert([...after.photos.values()].some(x=>x.hash===hash));
  assert(![...book.photos.values()].some(x=>x.hash===hash));
  const again=await run([seventh],{book:after});
  assert.equal(r.buildEvent(after,again.result,again.parts,again.plans).changed,false);
});
test('满六张后拒绝第七张，入库预览和建索引都只处理本批采用的原图',async()=>{
  const book=commit(s.registry.empty(batch.scope),await load(models));
  const job=await run([models[0],seventh],{book});
  const hash=await sha(seventh.bytes);
  const vision=makeVision({picture:async()=>({})},s,null);
  const desk=makeWorkspace(s.registry,{create:async()=>({book,meta:{rev:1}})},vision,null,null,s);
  await desk.run({type:'libOpen',mode:'create',scope:batch.scope});
  const reads=[];
  desk.pin({...job,sourcePicture:async path=>{
    const p=job.result.photos.items.find(p=>p.路径===path);
    reads.push(p.SHA256);
    return {hash:p.SHA256};
  }},job.parts,job.plans);
  const proposed=await desk.run({type:'libPlan',choice:{}});
  assert.equal(proposed.pending,1);
  const key=proposed.conflicts[0].ref;
  const keep={[key]:'old'},replace={[key]:'new'};
  assert.equal((await desk.run({type:'libPlan',choice:replace})).pendingImages,2);
  assert.equal((await desk.run({type:'libPlan',choice:keep})).pendingImages,1);
  assert.equal((await desk.run({type:'vision',mode:'index',choice:keep})).built,1);
  assert.deepEqual(reads,[await sha(models[0].bytes)]);
  assert.equal((await desk.run({type:'libPlan',choice:keep})).pendingImages,0);
  assert.equal((await desk.run({type:'libPlan',choice:replace})).pendingImages,1);
  assert.equal((await desk.run({type:'vision',mode:'index',choice:replace})).built,1);
  assert.equal(reads.at(-1),hash);
});
test('不同款号独立计数，第一款交满六张不挤占第二款图位',async()=>{
  const j=await run([csv('款号\nJK001\nJK002'),pack([...models,{...seventh,name:'JK002_设计细节图01.png'}])]);
  assert.equal(j.result.photos.stats.ready,2);
  assert.deepEqual(j.result.cards.map(c=>[c.款号,c.图片.length]),[['JK001',6],['JK002',1]]);
  const event=s.registry.buildEvent(s.registry.empty(batch.scope),j.result,j.parts,j.plans);
  assert.equal(event.meta.photoPolicy,3);
  const book=s.registry.stage(s.registry.empty(batch.scope),event);
  assert.equal(book.photos.size,7);
  const released=unzip(await s.registry.exportBook(book));
  const data=Buffer.from(released['款式档案.jsonl']).toString().trim().split('\n').map(JSON.parse);
  assert.deepEqual(data[0].款图.map(p=>p.序号),[1,2,3,4,5,6]);
  assert.deepEqual(data[1].款图.map(p=>p.序号),[1]);
});
test('超出两张细节时直接选一至两张，去重、保存进度、恢复、拒绝篡改',async()=>{
  const source=[...images.slice(3),file('JK001_设计细节图03',5),file('JK001_设计细节图04',3)];
  const original=await load(source),p=original.result.photos;
  assert.equal(p.stats.duplicates,1);assert.equal(p.stats.review,1);
  assert.equal(p.items.length,0);assert.equal(p.decisions[0].limit,2);
  const [one,two,three]=p.decisions[0].candidates.map(x=>x.hash);
  for(const choice of [{hash:two},{hash:three,second:one}]){
    const opts={...batch,photoChoices:[{style:'JK001',view:'设计细节图',...choice}]};
    const job=await load(source,opts),out=job.result.photos;
    assert.equal(out.stats.ready,1);assert.equal(out.stats.confirmed,choice.second?2:1);
    assert.deepEqual(out.items.map(x=>x.SHA256),Object.values(choice));
    const progress=await s.checkpoint(job.result,opts,'common');
    const back=await s.restore(original.result,batch,progress);
    assert.deepEqual(back.photoChoices,opts.photoChoices);
    for(const second of [choice.hash,'bad']){
      const forged=structuredClone(progress);forged.photos[0].second=second;
      await assert.rejects(s.restore(original.result,batch,forged));
    }
  }
});
test('跨批两张细节已满时，只允许确认替换同类图，保留原有平铺图和上身照',async()=>{
  const book=commit(s.registry.empty(batch.scope),await load([images[0],images[1],...images.slice(3)]));
  const j=await run([file('JK001_设计细节图03',5)],{book});
  const propose=choice=>s.registry.buildEvent(book,j.result,j.parts,j.plans,new Map(),choice);
  assert.equal(propose({}).pending,1);
  assert.equal(propose({'pic-0':'old'}).changed,false);
  const after=s.registry.stage(book,propose({'pic-0':'new'}));
  assert.equal(after.photos.size,4);
  assert.deepEqual([...after.photos.values()].map(x=>x.view).sort(),[...book.photos.values()].map(x=>x.view).sort());
});
test('两批新增细节的名额一起计算，确认替换后仍保留两张不同原图',async()=>{
  const b=commit(s.registry.empty(batch.scope),await load([images[0],images[3]]));
  const addition=await run([images[4],file('JK001_设计细节图03',5)],{book:b});
  const propose=decision=>s.registry.buildEvent(b,addition.result,addition.parts,addition.plans,new Map(),decision);
  assert.equal(propose({}).pending,1);
  const retained=s.registry.stage(b,propose({'pic-1':'old'}));
  const adopted=s.registry.stage(b,propose({'pic-1':'new'}));
  for(const [book,indices] of [[retained,[0,3,4]],[adopted,[0,4,5]]]){
    const wanted=await Promise.all(indices.map(i=>sha(examples[i])));
    assert.deepEqual(book.cards.get('JK001').images.map(p=>p.hash).sort(),wanted.sort());
  }
});
test('旧库已有三张细节仍可打开，禁止新增超额细节或通过伪造新批次超出上限',async()=>{
  const r=s.registry,b=r.empty(batch.scope),j=await load(images.slice(3));
  const e=r.buildEvent(b,j.result,j.parts,j.plans);
  e.photos.push({...e.photos[1],hash:await sha(examples[5]),slot:2});
  assert.throws(()=>r.stage(b,e),/设计细节图已满/);
  delete e.meta.photoPolicy;
  const old=r.stage(b,e);
  assert.equal(old.photos.size,3);
  const extra=await run([file('JK001_设计细节图04',2)],{book:old});
  const change=r.buildEvent(old,extra.result,extra.parts,extra.plans);
  assert.equal(change.pending,1);assert(change.conflicts[0].stop);
  assert.equal(change.photos.length,0);
  assert.equal(old.photos.size,3);
});
test('跨批补图和倒序重放按原图认同一款，不覆盖首张模特和细节，累计档案保留类型和序号',async()=>{
  let b=s.registry.empty(batch.scope);
  b=commit(b,await load([images[0],images[1],images[3]],{book:b}));
  b=commit(b,await run([images[2],images[4]],{book:b}));
  const j=await run([[...images].reverse()].flat(),{book:b});
  assert.equal(s.registry.buildEvent(b,j.result,j.parts,j.plans).changed,false);
  assert.equal(b.photos.size,5);
  const archive=unzip(await s.registry.exportBook(b));
  const data=JSON.parse(Buffer.from(archive['款式档案.jsonl']).toString());
  assert.deepEqual(data.款图.map(x=>x.图片类型),kinds);
  assert.deepEqual(data.款图.map(x=>x.序号),[1,1,2,1,2]);
});
test('品牌库第三张细节需要明确选择，选择保留、替换、重放与撤回上一批相互独立',async()=>{
  const r=s.registry,initial=r.empty(batch.scope);
  const j=await load(images),first=r.buildEvent(initial,j.result,j.parts,j.plans),book=r.stage(initial,first);
  const extra=await run([file('JK001_细节图03',5)],{book});
  const build=choice=>r.buildEvent(book,extra.result,extra.parts,extra.plans,new Map(),choice);
  const change=build({});
  assert.equal(change.pending,1);
  assert.equal(change.conflicts[0].table,'设计细节图已满 2 张');
  assert.throws(()=>r.stage(book,change),/冲突/);
  assert.equal(build({'pic-0':'old'}).changed,false);
  const accepted=build({'pic-0':'new'}),next=r.stage(book,accepted);
  assert.equal(next.photos.size,5);assert.equal(book.photos.size,5);
  const hash=await sha(examples[5]);
  assert(![...book.photos.values()].some(x=>x.hash===hash));
  assert([...next.photos.values()].some(x=>x.hash===hash));
  assert(![...next.photos.values()].some(x=>x.hash===accepted.photos[0].drop));
  const replay=events=>{const b=r.empty(batch.scope);for(const event of events)r.replay(b,event);r.rebuild(b);return b};
  assert.deepEqual([...replay([first,accepted]).photos.values()],[...next.photos.values()]);
  assert.deepEqual([...replay([first]).photos.values()],[...book.photos.values()]);
});
test('随包的带图表、同款原图 ZIP 与倒序原图都交付同一组五张，顺序稳定',async()=>{
  const get=name=>({name:name.split('/').pop(),bytes:readFileSync(new URL('../示例/'+name,import.meta.url))});
  const raw=get('多视角/原图.zip'),list=get('多视角/款号清单.csv');
  const singles=Object.entries(unzip(raw.bytes)).map(([name,bytes])=>({name,bytes}));
  const expected=await Promise.all(singles.map(x=>sha(x.bytes)));
  assert.equal(new Set(expected).size,5);
  for(const inputs of [[get('合图与多视角案例.xlsx')],[list,raw],[list,...singles.reverse()]]){
    const j=await run(inputs);
    assert.equal(j.result.photos.stats.ready,1);assert.equal(j.result.photos.stats.review,0);
    assert.deepEqual(j.result.photos.items.map(x=>x.图片类型),kinds);
    assert.deepEqual(j.result.photos.items.map(x=>x.SHA256),expected);
  }
});
