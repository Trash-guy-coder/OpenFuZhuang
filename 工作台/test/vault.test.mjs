import test from 'node:test';
import assert from 'node:assert/strict';
import {studio as s,vaultFor} from '../node.mjs';
import {readFileSync} from 'node:fs';
// 浏览器 IndexedDB 事务另由跨批验收覆盖。此处只模拟读写和版本比较，实际使用 WebCrypto、压缩和序列化。
function setup(){
  const meta=new Map(),pages=new Map();
  const store={fail:false,
    async read(t,k){const a=t==='meta'?meta:pages;return structuredClone(k===null?[...a.values()]:a.get(k))},
    async commit(k,expected,n,puts=[],deletes=[]){
      if((meta.get(k)?.rev||null)!==expected)throw Error('旧版本');
      if(this.fail)throw Error('存储空间不足');
      if(n)meta.set(k,structuredClone(n));else meta.delete(k);
      for(const [id,v] of puts){assert(!pages.has(id));pages.set(id,v.slice())}
      for(const id of deletes)pages.delete(id);
    }};
  return {meta,pages,store,v:vaultFor(store)};
}
const pw='模拟口令-LongOnly',scope='银杏',master='款号,SKU编码,颜色,尺码,款名\n00127,SK01,松绿,M,云雾条纹翻领衬衫';
const stock='仓代号,检验批,SKU编码,实退量,实检量,可复架量\nW,01,SK01,5,5,3';
test('品牌单独保存已确认的修正样本，按实际原图去重，备份可回放、导出和撤回',async()=>{
  const {v}=setup(),lib=await v.create(scope,pw);
  const input={name:'示例.xlsx',bytes:readFileSync(new URL('../示例/合图与多视角案例.xlsx',import.meta.url))};
  const parts=await s.loadBatch([input]),plans=s.defaults(parts);
  const {result}=await s.organize(parts,plans,{scope,day:'2026-12-21',book:lib.book});
  const c=result.cards[0],edits=new Map(),hint={model:'clip-style/1',features:['基础款'],used:5};
  for(const k of ['7','3'])s.tags.update(c,edits,s.tags.decide(c,s.tags.current(c,edits),hint,k));
  const plan=book=>s.registry.buildEvent(book,s.tags.apply(result,s.tags.file(result,edits)),parts,plans);
  assert.equal(plan(lib.book).marks[0].review,undefined);
  s.tags.update(c,edits,s.tags.decide(c,s.tags.current(c,edits),hint,'confirm'));
  const saved=await v.save(lib,plan(lib.book)),again=plan(saved.book);
  assert.equal(again.marks.length,0);
  const other=setup(),copy=await other.v.restore(await v.backup(saved),pw);
  assert.equal(copy.book.featureReviews.size,1);
  const {unzip,XLSX}=await import('../node.mjs');
  const files=unzip(s.registry.exportBook(copy.book));
  const example=JSON.parse(Buffer.from(files['款式特征复核.jsonl']).toString());
  assert.equal(example.复核结果,'修正');
  assert.deepEqual(example.AI预选特征,['基础款']);
  assert.deepEqual(example.人工确认特征,['基础款','质感款']);
  assert.deepEqual(example.图片摘要,c.图片.map(p=>p.SHA256));
  assert.equal(XLSX.read(files['款式目录.xlsx'],{type:'array'}).Sheets.特征复核.D2.v,'修正');
  const revoked=await other.v.undo(copy,copy.book.events.at(-1).id);
  assert.equal(revoked.book.featureReviews.size,0);
});
async function event(book,txt){
  const p=await s.loadBatch([{name:'临时表.csv',bytes:Buffer.from(txt)}]);
  const plans=s.defaults(p);
  const r=s.clean(p,plans,{scope:book.scope,day:'2026-12-18',book});
  return s.registry.buildEvent(book,r,p,plans);
}
test('只允许唯一品牌代号和有效口令，空库可以完整移机',async()=>{
  const {v}=setup();
  await assert.rejects(v.create(scope,'short'),/口令/);
  const lib=await v.create(scope,pw);
  assert.equal(lib.key.extractable,false);
  await assert.rejects(v.create(scope,pw),/已经存在/);
  const backup=await v.backup(lib);
  const moved=await setup().v.restore(backup,pw);
  assert.equal(moved.book.events.length,0);assert.equal(moved.book.scope,scope);
  await assert.rejects(v.restore(backup,pw),/不允许覆盖/);
});

test('按款保存标签、原表缺列不清空、换活动重新定角色先核实、密封备份和回退保留两类独立来源',async()=>{
  const {v}=setup();
  let lib=await v.create(scope,pw);
  const sheet='款号,款式角色,款式特征\n00127,利润款,基础款、质感款';
  const e=await event(lib.book,sheet);
  assert.equal(e.marks.length,1);
  lib=await v.save(lib,e);
  const x=lib.book.cards.get('00127').labels;
  assert.equal(x.role.value,'利润款');assert.equal(x.features.source,'原表');
  const none=await event(lib.book,'款号\n00127');
  assert.equal(none.marks.length,0);
  const parts=await s.loadBatch([{name:'款号.csv',bytes:Buffer.from('款号\n00127')}]);
  const plans=s.defaults(parts),{result}=await s.organize(parts,plans,{scope,day:'2026-12-21',book:lib.book});
  assert.equal(result.cards[0].款式角色,null);
  const patch=s.tags.file(result,new Map([['00127',{role:'动销款',features:[]}]]));
  const current=s.tags.apply(result,patch);
  const plan=choice=>s.registry.buildEvent(lib.book,current,parts,plans,new Map(),choice);
  const check=plan({});
  assert.equal(check.pending,1);assert.equal(check.conflicts[0].ref,'tag-0');
  assert.equal(plan({retain:true}).marks.length,0);
  lib=await v.save(lib,plan({'tag-0':'new'}));
  const backup=await v.backup(lib);
  const fresh=setup().v;
  const moved=await fresh.restore(backup,pw);
  const label=moved.book.cards.get('00127').labels;
  assert.equal(label.role.value,'动销款');assert.equal(label.role.source,'人工补标');
  assert.deepEqual(label.features.value,['基础款','质感款']);
  assert.notEqual(label.role.batch,label.features.batch);
  const zip=s.registry.exportBook(moved.book);
  const {unzip}=await import('../node.mjs');
  const card=JSON.parse(Buffer.from(unzip(zip)['款式档案.jsonl']).toString());
  assert.equal(card.款式角色,'动销款');assert.deepEqual(card.款式特征,label.features.value);
  const back=await fresh.undo(moved,moved.book.events.at(-1).id);
  assert.deepEqual(back.book.cards.get('00127').labels,x);
});
test('加密保存重开，恢复后历史配款与口令验证，两次回退不污染其他品牌',async()=>{
  const {v,meta,pages}=setup();
  let lib=await v.create(scope,pw);
  lib=await v.save(lib,await event(lib.book,master));
  lib=await v.save(lib,await event(lib.book,stock));
  const data=await v.backup(lib);
  const text=await data.text();assert(!text.includes(pw));assert(!text.includes('云雾条纹翻领衬衫'));
  assert(!JSON.stringify([...meta.values()]).includes('SK01'));
  await assert.rejects(v.unlock(scope,pw+'x'),/口令/);
  let other=await v.create('山茶',pw+'2');other=await v.save(other,await event(other.book,stock));
  assert.equal(other.book.binding.bound,0);
  assert.deepEqual(await v.listing(),[{scope,count:2},{scope:'山茶',count:1}]);
  lib=await v.unlock(scope,pw);assert.equal(lib.book.binding.bound,1);
  await assert.rejects(v.remove(lib,'山茶'),/代号/);
  await v.remove(lib,scope);assert.equal(pages.size,2);
  lib=await v.restore(data,pw);
  assert.equal(lib.book.cards.get('00127').refs.length,2);
  await assert.rejects(v.undo(lib,'B00001'),/最新/);
  lib=await v.undo(lib,'B00002');assert.equal(lib.book.rows.size,1);
  lib=await v.undo(lib,'B00001');assert.equal(lib.book.rows.size,0);assert.equal(pages.size,2);
  assert.equal((await v.unlock('山茶',pw+'2')).book.rows.size,1);
});
test('损坏、缺页、多余尾部或错误口令的备份一律不落库',async()=>{
  const {v,pages}=setup();
  let lib=await v.create(scope,pw);lib=await v.save(lib,await event(lib.book,master));
  const data=await v.backup(lib),m=setup();
  const damaged=new Uint8Array(await data.arrayBuffer());damaged[damaged.length-6]^=1;
  for(const f of [new Blob([damaged]),data.slice(0,-32),new Blob([data,'extra'])])await assert.rejects(m.v.restore(f,pw),/受损/);
  await assert.rejects(m.v.restore(data,'错误的口令-Again'),/口令/);
  assert.equal(m.meta.size,0);assert.equal(m.pages.size,0);
  pages.delete([...pages.keys()].at(-1));
  await assert.rejects(v.backup(lib),/页面缺失/);
  await assert.rejects(v.unlock(scope,pw),/受损/);
});
test('旧窗口提交、回退或删除均不覆盖另一窗口，备份有版本检查',async()=>{
  const {v}=setup();
  const a=await v.create(scope,pw),b=await v.unlock(scope,pw);
  const a1=await v.save(a,await event(a.book,master));
  await assert.rejects(v.save(b,await event(b.book,stock)),/旧版本/);
  await assert.rejects(v.remove(b,scope),/旧版本/);
  await assert.rejects(v.backup(b),/其他页面/);
  await v.save(a1,await event(a1.book,stock));
  await assert.rejects(v.undo(a1,'B00001'),/旧版本/);
  const check=await v.unlock(scope,pw);assert.equal(check.book.events.length,2);assert.equal(check.book.binding.bound,1);
});
test('模拟保存空间耗尽，旧版本与事务前原页保持一致',async()=>{
  const {v,store,pages}=setup();
  let lib=await v.create(scope,pw);lib=await v.save(lib,await event(lib.book,master));
  store.fail=true;
  await assert.rejects(v.save(lib,await event(lib.book,stock)),/空间不足/);
  assert.equal(pages.size,2);assert.equal(lib.book.rows.size,1);
  const reopened=await v.unlock(scope,pw);assert.equal(reopened.meta.rev,lib.meta.rev);
  assert.equal(reopened.book.events.length,1);
});
test('超过单页 1000 条的记录顺序与归属在备份恢复后保持一致',async()=>{
  const {v,pages}=setup();let lib=await v.create(scope,pw);
  const t=['款号,SKU编码,颜色,尺码,款名',...Array.from({length:2101},(_,i)=>['K'+i,'SK'+i,'白','M','衬衫'].join(','))].join('\n');
  lib=await v.save(lib,await event(lib.book,t));assert.equal(pages.size,4);
  const to=await setup().v.restore(await v.backup(lib),pw);
  assert.equal(to.book.rows.size,2101);assert.equal(to.book.cards.size,2101);
  assert.deepEqual([...to.book.rows.keys()],[...lib.book.rows.keys()]);
});
