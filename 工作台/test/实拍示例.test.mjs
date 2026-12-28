import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import {studio,unzip} from '../node.mjs';
import {inspectErpFile,prepareErpFile} from '../../数据准备/erp-file.mjs';
import {createPreparation} from '../../数据准备/prep-service.mjs';
import {digest} from '../../数据准备/office-values.mjs';

const file=name=>readFileSync(new URL('../示例/实拍/'+name,import.meta.url));
const sources=JSON.parse(file('照片来源.json'));
const codes=['JK-26001','JK-26002','JK-26003','JK-26004'];
const hashes=code=>sources.styles[code].images.map(pic=>pic.sha256);
const clock=()=>Date.UTC(2026,11,25,4);

test('示例表只含清单中的 17 张 AI 生成款图，离线五视图和原件逐一对应',async()=>{
  assert.equal(sources.source,'AI 生成');
  assert.ok(sources.tool);
  const rights=JSON.parse(file('../../../数据准备/标准.json')).exampleImageRights;
  const photos=Object.values(sources.styles).flatMap(s=>s.images);
  assert.equal(photos.length,17);
  const catalog=new Map(photos.map(p=>[p.sha256,p.id]));
  assert.equal(catalog.size,17);
  assert.equal(new Set(catalog.values()).size,17);
  assert.deepEqual(rights.uses,['内部预览','本机识别']);
  for(const [sha,location] of Object.entries(rights.files)){
    const [archive,path]=location.split('#');
    assert.equal(digest(unzip(file('../'+archive))[path]),sha,location);
  }
  for(const sha of hashes('JK001'))assert.ok(Object.hasOwn(rights.files,sha));
  const seen=new Set();
  for(const name of ['01_聚水潭商品档案.xlsx','02_设计原表.xlsx','03_款号台账.xlsx','04_示例款图.xlsx']){
    for(const [path,bytes] of Object.entries(unzip(file(name)))){
      if(path.endsWith('.rels'))assert.doesNotMatch(Buffer.from(bytes).toString(),/TargetMode="External"/);
      if(!path.startsWith('xl/media/'))continue;
      const hash=digest(bytes);
      assert.ok(catalog.has(hash));
      assert.ok(Buffer.from(bytes).subarray(0,3).equals(Buffer.from([255,216,255])));
      assert.ok(Buffer.from(unzip(file(name))['xl/drawings/drawing1.xml']).includes('AI 生成 · '+catalog.get(hash)+'"'));
      seen.add(hash);
    }
  }
  assert.equal(seen.size,17);
  const name='04_示例款图.xlsx';
  const parts=await studio.loadBatch([{name,bytes:file(name)}]);
  const {result}=await studio.organize(parts,studio.defaults(parts),{scope:'测试',day:'2026-12-25',rules:[],edits:{}});
  const pictures=result.photos.items;
  assert.ok(pictures.every(p=>p.款号==='JK001'));
  assert.deepEqual(pictures.map(p=>p.SHA256),hashes('JK001'));
  assert.deepEqual(pictures.map(p=>p.图片类型),['平铺图','模特上身多视角','模特上身多视角','设计细节图','设计细节图']);
});

test('聚水潭格式的演示表自动识别 4 款 12 个 SKU，36 个图片位置按款复用',async()=>{
  const erp=await inspectErpFile('local','xlsx',file('01_聚水潭商品档案.xlsx'),clock);
  const v=prepareErpFile(erp,undefined,clock);
  assert.equal(erp.provider,'jst');
  assert.deepEqual([v.read,v.kept,v.held],[12,12,0]);
  assert.deepEqual([v.pictures.bound,v.pictures.unique,v.pictures.styles,v.pictures.skus],[36,12,4,12]);
  for(const [i,code] of codes.entries()){
    for(const size of ['S','M','L']){
      const sku='JK0'+(i+1)+'-'+size;
      const photos=erp.result.photos.filter(p=>p.sku===sku);
      assert.deepEqual(photos.map(p=>p.hash),hashes(code));
      assert.ok(photos.every(p=>p.style===code));
    }
  }
});

test('设计表按唯一 SKU 匹配乱序台账，逐款验证正背面与经理接收范围',async t=>{
  const parent=await realpath(tmpdir()),root=await mkdtemp(join(parent,'ofz-public-photos-'));
  const api=await createPreparation({root,clock,launch:async()=>assert.fail('示例不应启动外部应用')});
  t.after(async()=>{
    await api.close();
    assert.equal(dirname(root),parent);
    assert.match(basename(root),/^ofz-public-photos-\w+$/);
    await rm(root,{recursive:true,force:true});
  });
  let work;
  const call=async(type,values={})=>{
    const r=await api.run({type,...(work&&{id:work.id,rev:work.rev}),...values},{root:join(root,'结果')});
    if(r.work)work=r.work;
    return r;
  };
  await call('designStart');
  const original=await api.file('xlsx',file('02_设计原表.xlsx'));
  const {delivery}=await call('submit',{id:original.id,index:0,confirm:true,pictures:true});
  await call('designOpen',{id:delivery.designId});
  assert.equal(work.counts.noCode,4);
  const plan=await api.designFile('match-xlsx',file('03_款号台账.xlsx'));
  assert.deepEqual([plan.ready,plan.blocked,plan.checkable],[4,0,0]);
  assert.deepEqual(plan.rows.map(r=>r.to),codes.map(c=>'款号 '+c));
  await call('designLink',{preview:plan.id,choices:[],sameBrand:true,confirm:true});
  const {rows}=await call('designTrace');
  for(const [i,r] of rows.entries()){
    assert.deepEqual(r.images.map(p=>p.kind),['original','ledger']);
    for(const [j,pic] of r.images.entries()){
      const {url}=await call('designPicture',{image:pic.id});
      assert.equal(digest(Buffer.from(url.split(',')[1],'base64')),hashes(codes[i])[j]);
    }
  }
  const selected=work.people.filter(p=>['小禾','小岚'].includes(p.name)).map(p=>p.id);
  await call('designAssign',{selected,routes:[]});
  assert.deepEqual(Object.fromEntries(work.tasks.map(t=>[t.name,t.total])),{小禾:2,小岚:1,设计经理:1});
});
