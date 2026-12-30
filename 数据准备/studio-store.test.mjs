import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {studio as s,vaultFor} from '../工作台/node.mjs';
import {studioShelf} from './studio-store.mjs';
import {choiceFixture} from './office-archive-fixture.mjs';
import {createOffice} from './office-service.mjs';

async function temp(t){
  const root=await mkdtemp(join(tmpdir(),'ofz-shelf-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return root;
}
function packet(h,pages=[]){
  const data=Buffer.from(JSON.stringify(h)),len=Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  return Buffer.concat([len,data,...pages]);
}
function backend(root){
  return {
    read:(store,key)=>studioShelf(root,packet({op:'read',store,key})),
    commit:(scope,expected,next,puts=[],deletes=[])=>studioShelf(root,packet({
      op:'commit',scope,expected,next,puts:puts.map(([k,v])=>[k,v.length]),deletes
    },puts.map(([,v])=>v)))
  };
}
test('桌面常驻库跨会话重开、加密备份、撤销和删除，拒绝旧版本和截断页',async t=>{
  const root=await temp(t),store=backend(root),v=vaultFor(store);
  const pass='合成演练-Desktop-12',scope='青禾',lib=await v.create(scope,pass);
  const parts=await s.loadBatch([{name:'临时表.csv',bytes:Buffer.from('款号,SKU编码,颜色,尺码,款名\n00127,SK01,松绿,M,云雾条纹翻领衬衫')}]);
  const plans=s.defaults(parts);
  const event=s.registry.buildEvent(lib.book,s.clean(parts,plans,{scope,day:'2026-12-18',book:lib.book}),parts,plans);
  const saved=await v.save(lib,event);
  const next=vaultFor(backend(root));
  await assert.rejects(v.save(lib,event),/其他窗口/);
  await assert.rejects(next.unlock(scope,pass+'x'),/口令/);
  const copy=await next.unlock(scope,pass);
  assert.equal(copy.book.events.length,1);
  const bytes=await readFile(join(root,'款式库','styles.sqlite'));
  for(const term of [pass,'云雾条纹翻领衬衫','SK01'])assert.ok(!bytes.includes(Buffer.from(term)));
  const backup=await v.backup(saved);
  await assert.rejects(next.restore(backup,pass),/同名/);
  const v2=vaultFor(backend(await temp(t))),restored=await v2.restore(backup,pass);
  assert.equal(restored.book.events.length,1);
  const m=saved.meta;
  await assert.rejects(store.commit(scope,m.rev,null,[],['other-brand']));
  await assert.rejects(store.commit(scope,m.rev,{...m,rev:lib.meta.rev,log:[...m.log,{uid:lib.meta.rev,pages:1}]},[]));
  await assert.rejects(store.commit(scope,m.rev,{...m,secret:pass}));
  assert.equal((await v.unlock(scope,pass)).book.events.length,1);
  const empty=await next.undo(copy,copy.book.events.at(-1).id);
  assert.equal(empty.book.events.length,0);
  await next.remove(empty,scope);
  assert.deepEqual(await next.listing(),[]);
});
test('工作台只能在本机桌面会话内嵌，款式库接口拒绝无凭据、跨来源、未打开和外部路径',async t=>{
  const {driver}=choiceFixture(),root=await temp(t);
  const service=await createOffice({driver,root,full:true,desktop:true,autoLaunch:false,launch:async()=>assert.fail()});
  t.after(()=>service.close());
  const url=new URL(service.address),origin=url.origin;
  const request=(path,body,extra={})=>fetch(origin+path,{method:'POST',headers:{'x-office-session':url.hash.slice(1),origin,
    'Content-Type':typeof body==='string'?'application/json':'application/octet-stream',...extra},body});
  const data=packet({op:'read',store:'meta',key:null});
  assert.equal((await request('/studio-shelf',data)).status,403);
  const state=await (await request('/local','{"action":"init"}')).json();
  if(!state.offlineStudio)return;
  assert.ok((await (await request('/local','{"action":"openStudio"}')).json()).embedded);
  assert.equal((await fetch(origin+'/studio')).status,403);
  assert.equal((await request('/studio-shelf',data,{'x-office-session':'bad'})).status,403);
  assert.equal((await request('/studio-shelf',data,{origin:'https://example.invalid'})).status,403);
  assert.equal((await request('/studio-shelf',packet({op:'read',store:'meta',key:null,path:'../bad'}))).status,400);
  assert.deepEqual(await (await request('/studio-shelf',data)).json(),{value:[]});
});
