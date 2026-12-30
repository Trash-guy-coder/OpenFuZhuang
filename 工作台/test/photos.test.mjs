import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync,crc32} from 'node:zlib';
import {makeImageCheck} from '../image-check.js';
import {studio as st,loadBatch,defaults,workbook,unzip,sha,fflate} from '../node.mjs';

const options={day:'2026-10-31',scope:'SAMPLE'};
const file=(name,bytes)=>({name,bytes:typeof bytes==='string'?Buffer.from(bytes):bytes});
const csv=body=>file('表.csv',body);
const sku='款号,SKU编码,颜色,尺码\n';
const fullSet=['正面平铺图','背面平铺图','设计细节图','模特上身正面','模特上身背面'];
const four='款号,平铺图正面,平铺图反面,模特上身正面图,设计细节图\n';
const hex=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b};
const chunk=(type,data)=>{const b=Buffer.concat([Buffer.from(type),data]);return Buffer.concat([hex(data.length),b,hex(crc32(b))])};
const png=n=>Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.concat([hex(1),hex(1),Buffer.from([8,2,0,0,0])])),chunk('IDAT',deflateSync(Buffer.from([0,n,24,119]))),chunk('IEND',Buffer.alloc(0))]);
const prepare=async(...files)=>{
  const p=await loadBatch(files);
  return st.organize(p,defaults(p),options);
};
test('浏览器短时读图或解码失败自动重试，永久失败、坏图和换图仍不得交付',async()=>{
  const checker=makeImageCheck(st,{sha},st);
  const good=png(17);
  let reads=0,decodes=0,closed=0;
  const file={size:good.length,read:async()=>{
    if(!reads++)throw new DOMException('synthetic','NotReadableError');
    return good;
  }};
  const prior=globalThis.createImageBitmap;
  globalThis.createImageBitmap=async()=>{
    if(!decodes++)throw new DOMException('synthetic','InvalidStateError');
    return {close(){closed++}};
  };
  try{
    const [a,b]=await Promise.all([checker.inspect(file),checker.inspect(file)]);
    assert.equal(a.hash,await sha(good));assert.equal(b,a);assert.equal(closed,1);
    assert.equal(reads,2);assert.equal(decodes,2);
    file.read=async()=>png(44);
    await assert.rejects(checker.checked({asset:file,meta:a}),/已改变/);
    let count=0;
    const broken=await checker.inspect({size:good.length,read:async()=>{count++;throw new DOMException('synthetic','NotReadableError')}});
    assert.equal(count,3);assert.match(broken.problem,/读取未完成/);
    assert.equal(broken.hash,undefined);
    const damaged=await checker.inspect({size:good.length,read:async()=>new Uint8Array(good.length)});
    assert.ok(damaged.problem);assert.equal(damaged.hash,undefined);assert.equal(decodes,2);
  }finally{
    if(prior)globalThis.createImageBitmap=prior;else delete globalThis.createImageBitmap;
  }
});
test('旧版五图按新类别排序交付，旧四列不会错移到细节图',async()=>{
  assert.deepEqual(st.views.slice(0,5),fullSet);
  const known=fullSet.map((v,i)=>file('K09_'+v+'.png',png(i+42)));
  const {result:r,volume}=await prepare(csv('款号\nK09'),...known.reverse());
  assert.deepEqual(r.photos.items.map(x=>x.角度),[0,1,3,4,2].map(i=>fullSet[i]));
  assert.equal(r.photos.stats.ready,1);
  const media=unzip(await volume(1));
  for(const x of r.photos.items){
    const i=fullSet.indexOf(x.角度);
    assert(x.路径.endsWith('-'+(i+1)+'.png'));
    assert.equal(await sha(media[x.路径]),await sha(png(i+42)));
  }
  assert.equal(JSON.parse(new TextDecoder().decode(media['款式图片索引.json'])).格式,'galaxy-style-photos/3');
  const z=unzip(await st.bundle(r,'common'));
  const schema=JSON.parse(new TextDecoder().decode(z['款式图片.schema.json']));
  assert.deepEqual(schema.properties.角度.enum,st.views);
  assert(new RegExp(schema.properties.路径.pattern).test(r.photos.items[4].路径));
  const old='款号,平铺正面,平铺反面,模特上身正面,模特上身图反面图\nK09,a.png,b.png,c.png,d.png';
  const legacy=await prepare(csv(old),...['a','b','c','d'].map((k,i)=>file(k+'.png',png(i))));
  assert.deepEqual(legacy.result.photos.items.map(x=>x.角度),[fullSet[0],fullSet[1],fullSet[3],fullSet[4]]);
});
test('直接读取 v0.5.0 导出的四图列规则和选图进度，原模特背面留在第五格',async()=>{
  // 由本地存档的 v0.5.0 源码针对下列虚构文件生成。修改旧定义不得让此测试静默通过。
  const recipe={"format":"galaxy-mapping/1","standard":"0.3.0","scope":"SAMPLE","columns":[{"table":"D05","fingerprint":"2b353746b45e5ad08474c47e78b38887b5f91623b45a06a0660de38eb46aa3ff","map":{"款号":0},"photos":{"1":"平铺正面","2":"平铺反面","3":"模特上身正面","4":"模特上身反面"}}],"rules":[]};
  const progress={"format":"galaxy-review/1","standard":"0.3.0","scope":"SAMPLE","day":"2026-10-31","zone":"common","proof":"9538856a1da884bf1aab6f61577f4a3a3b777b73ec114fb2c98b2fea04c5ad99","edits":{},"rules":[],"photos":[{"group":"c1bd6f2e8448e61648f52f2ffac0df9aa39ec47d7b5c7e22a22aef759a50ef2f","hash":"7f56913f002115efee5ad1ed3c1cc69ac2d9db1ca0642c6c7469ab5b535acc2d"}]};
  const p=await loadBatch([csv('款号,平铺正面,平铺反面,模特上身正面,模特上身反面\nK02,,,,d.png'),file('d.png',png(51)),file('K02_模特上身反面.png',png(52))]);
  const {plans}=await st.applyRecipe(p,defaults(p),recipe,options.scope);
  assert.deepEqual(Object.values(plans.F01S01.photos),[fullSet[0],fullSet[1],fullSet[3],fullSet[4]]);
  const opts={...options,edits:{},rules:[]},a=await st.organize(p,plans,opts);
  const restored=await st.restore(a.result,opts,progress);
  const b=await st.organize(p,plans,{...opts,...restored});
  assert.deepEqual(b.result.photos.items.map(x=>[x.角度,x.SHA256]),[['模特上身背面',progress.photos[0].hash]]);
  assert.match(b.result.photos.items[0].路径,/-5\.png$/);
  plans.F01S01.photos[4]='设计细节图';
  const c=await st.organize(p,plans,opts);
  await assert.rejects(st.restore(c.result,opts,progress),/列对应已变化/);
});
test('单独的设计细节图可以交付，正反面别名、分目录和不同设计细节并存',async()=>{
  for(const x of ['设计细节图','细节特写','工艺细节图','设计局部图','款式细节','细节图','detail','design_detail']){
    assert.equal(st.viewFor(x),'设计细节图',x);
  }
  assert.equal(st.viewFor('模特上身反面'),'模特上身背面');
  assert.equal(st.viewFor('背面平铺图'),'背面平铺图');
  assert.equal(st.viewFor('工艺描述'),'');
  const p=await prepare(csv('款号\nK01\nK02'),file('K01/细节图.png',png(1)),file('设计细节图/K02.png',png(2)),file('K02_设计细节图.png',png(3)));
  assert.equal(p.result.photos.stats.ready,2);assert.equal(p.result.photos.stats.review,0);
  assert.equal(p.result.photos.items[0].角度,'设计细节图');assert.equal(p.result.photos.decisions.length,0);assert.equal(p.result.photos.items.length,3);
});
test('大工作簿支持按片读取，保留款号前导零，非图片工作表无需配图',async()=>{
  const raw=workbook({'商品':[sku.trim().split(','),['0001','AB','黑','M']]});
  const data=unzip(raw);
  data['xl/media/unused.bin']=new Uint8Array(13*1024**2);
  const bytes=fflate.zipSync(data,{level:0});
  const blob=new Blob([bytes]);
  blob.arrayBuffer=()=>{throw Error('不允许把整份工作簿读入内存')};
  const parts=await loadBatch([{name:'含图.xlsx',blob}]);
  const r=st.clean(parts,defaults(parts),options);
  assert.equal(r.cards[0].款号,'0001');assert.equal(parts[0].hash,await sha(bytes));
});
test('仅交款号与任意一张图片即可，只填其中四种也能与色码分离，原图可按索引逐字节取回',async()=>{
  const files=['平铺正面','平铺反面','模特上身正面','设计细节图'].map((v,i)=>file('001_'+v+'.png',png(i)));
  const {result,volume}=await prepare(csv(four+'001,,,,\nA-02,,,,detail.png'),csv(sku+'001,sku1,黑,M\n001,sku2,白,L'),...files,file('detail.png',png(8)));
  assert.equal(result.stats.ok,4);
  assert.deepEqual(result.cards.map(c=>[c.款号,c.图片.length]).sort(),[['001',4],['A-02',1]]);
  assert.equal(result.photos.stats.ready,2);assert.equal(result.photos.stats.missing,0);
  assert.equal(result.photos.items.find(i=>i.款号==='A-02').角度,'设计细节图');
  const media=unzip(await volume(1));
  for(const photo of result.photos.items)assert.equal(await sha(media[photo.路径]),photo.SHA256);
  const tables=unzip(await st.bundle(result,'common'));
  assert.equal(Object.keys(tables).some(k=>/\.png$/.test(k)),false);
  assert.equal(Buffer.from(tables['款式图片.jsonl']).toString().trim().split('\n').length,5);
});
test('同图重复可折叠，同款同角度冲突不覆盖。缺图不阻塞其他业务资料',async()=>{
  const {result}=await prepare(csv(sku+'AB,001,黑,M\nAB,002,红,L\nab,003,红,L\nA,004,黑,L'),
    file('AB_平铺正面.png',png(1)),file('AB_平铺正面.png',png(1)),
    file('ab_正面平铺图.png',png(2)),file('ab_平铺正面图.png',png(3)));
  assert.equal(result.stats.ok,4);
  assert.equal(result.photos.items.length,1);assert.equal(result.photos.stats.missing,1);
  assert.equal(result.photos.stats.review,1);assert.equal(result.photos.stats.ready,1);
  assert.equal(result.photos.items[0].款号,'AB');
  assert.equal(result.photos.items[0].位置,'F01S01-2 · P1');
  assert.equal(result.photos.issues.find(x=>x.款号==='A').位置,'F01S01-5');
});

test('WPS 按 DISPIMG 与 cellimages 关系定位，不把归档顺序、坏引用或外链当款号',async()=>{
  const body=four.trim().split(',');
  const formula=id=>({t:'str',f:'_xlfn.DISPIMG("'+id+'",1)',v:'=DISPIMG("'+id+'",1)'});
  const zip=unzip(workbook({款图:[body,['008',formula('idB'),formula('idA')],['007',formula('missing')],['006',formula('outside')]]}));
  const xml=s=>Buffer.from(s);
  zip['xl/cellimages.xml']=xml('<etc:cellImages>'+['idA','idB','outside'].map((name,i)=>'<etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr name="'+name+'"/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rid'+i+'"/></xdr:blipFill></xdr:pic></etc:cellImage>').join('')+'</etc:cellImages>');
  zip['xl/_rels/cellimages.xml.rels']=xml('<Relationships><Relationship Id="rid0" Target="media/a.png"/><Relationship Id="rid1" Target="/xl/media/b.png"/><Relationship Id="rid2" TargetMode="External" Target="https://invalid.example/secret.png"/></Relationships>');
  zip['xl/media/a.png']=png(1);zip['xl/media/b.png']=png(2);zip['xl/media/c.png']=png(5);
  const {result:r}=await prepare(file('WPS.xlsx',fflate.zipSync(zip)));
  assert.equal(r.photos.stats.ready,1);assert.equal(r.photos.stats.review,2);
  assert.equal(r.photos.items.length,2);
  assert.equal(r.photos.items[0].SHA256,await sha(png(2)));
  assert.equal(r.photos.items[1].SHA256,await sha(png(1)));
  assert.equal(r.photos.items[1].位置,'F01S01-2 · C 列');
  assert.equal(r.photos.items[1].来源,'WPS 单元格图');
  assert.doesNotMatch(JSON.stringify(r),/secret|invalid\.example|DISPIMG|outside/);
});
test('GBK 兼容的常规图片 ZIP、相对路径、按角度分文件夹、只有款号的图片整批指定',async()=>{
  const images=fflate.zipSync({'001/平铺图反面.png':png(21),'模特上身正面/002.png':png(22),'upload/003.png':png(23),'upload/cat.png':png(24),'说明.txt':Buffer.from('ignore')});
  const p=await loadBatch([csv(four+'001,,,,\n002,,,,\n003,,,,\n004,,,upload/cat.png,'),file('照片.zip',images)]);
  const {result:r}=await st.organize(p,defaults(p),options);
  assert.equal(r.photos.stats.ready,3);assert.equal(r.photos.stats.review,1);
  const {result:after}=await st.organize(p,defaults(p),{...options,bareView:'平铺正面'});
  assert.equal(after.photos.stats.ready,4);assert.equal(after.photos.stats.ignored,1);
  assert.deepEqual(after.photos.items.map(i=>i.角度),['背面平铺图','模特上身正面','正面平铺图','模特上身正面']);
  const cp936=fflate.zipSync({'A_12345678.png':png(46)},{level:0});
  const before=Buffer.from('A_12345678.png'),afterGBK=Buffer.from('415fc6bdc6ccd5fdc3e62e706e67','hex');
  const b=Buffer.from(cp936);
  for(let pos=b.indexOf(before);pos!==-1;pos=b.indexOf(before))afterGBK.copy(b,pos);
  const {result}=await prepare(csv('款号\nA'),file('旧压缩包.zip',b));
  assert.equal(result.photos.items[0].角度,'正面平铺图');
});
test('冲突必须选图，选图进度只记录摘要，照片被替换时不重放，输出不夹带落选图片',async()=>{
  const select=async n=>loadBatch([csv(sku+'衣款907,001,黑,M'),file('衣款907_平铺正面.png',png(3)),file('衣款907_平铺正面.png',png(n))]);
  const parts=await select(4),plans=defaults(parts);
  const {result:r}=await st.organize(parts,plans,options);
  const d=r.photos.decisions[0];
  assert.equal(r.photos.items.length,0);
  const opts={...options,edits:{},rules:[],photoChoices:[{style:d.style,view:d.view,hash:d.candidates[1].hash}]};
  const job=await st.organize(parts,plans,opts);
  assert.equal(job.result.photos.items[0].SHA256,await sha(png(4)));assert.equal(job.result.photos.stats.confirmed,1);
  const pkg=unzip(await job.volume(1));
  assert.equal(Object.keys(pkg).length,2);
  const progress=await st.checkpoint(job.result,opts,'common');
  assert.doesNotMatch(JSON.stringify(progress),/衣款907|\.png/);
  const blank={...options,rules:[],edits:{}};
  const resume=await st.restore(r,blank,progress);
  assert.deepEqual(resume.photoChoices,opts.photoChoices);
  const changed=await st.organize(await select(5),plans,blank);
  await assert.rejects(()=>st.restore(changed.result,blank,progress),/图片候选/);
});
test('图片定位冲突、损坏、跨款复用、越界路径、外部链接和待核行均不混入交付',async()=>{
  const {result:r}=await prepare(csv(four+'001,,,https://invalid.example/private.png,\n002,003_平铺正面.png,,,\n004,不对.png,,,\n005,,图.png,,图.png\n13800000000,,,,\n007,../xx.png,,,\n009,,,,'),
    file('003_平铺正面.png',png(51)),file('不对.png','hello'),file('图.png',png(55)),file('13800000000_平铺正面.png',png(56)),
    file('007_平铺反面.png',png(57)),file('009_设计细节图.png',png(57)));
  assert.equal(r.stats.hold,1);assert.equal(r.photos.stats.photos,0);
  assert.equal(r.photos.stats.review,6);assert.equal(r.photos.stats.unmatched,1);
  assert.doesNotMatch(JSON.stringify(r),/13800000000|invalid\.example|private\.png|图\.png|xx\.png/);
  const zip=unzip(await st.bundle(r,'common'));
  assert.doesNotMatch(Object.values(zip).map(b=>Buffer.from(b).toString()).join(''),/13800000000|private\.png|不对\.png/);
  await assert.rejects(()=>loadBatch([csv('款号\nX'),file('包.zip',fflate.zipSync({'../X_平铺正面.png':png(1)}))]),/不安全路径/);
});
test('同款多行仅一行配图，重复业务行不因图片不同被全组阻塞，列规则保留角度且不泄漏文件名',async()=>{
  const body='款号,SKU编码,颜色,尺码,主图,成本价\nA,001,黑,L,raw-001.png,22.4\nA,001,黑,L,,22.4';
  const parts=await loadBatch([csv(body),file('raw-001.png',png(6))]),pl=defaults(parts);
  pl.F01S01.photos={4:'模特上身正面'};
  const {result:r}=await st.organize(parts,pl,options);
  assert.equal(r.stats.dupe,1);assert.equal(r.photos.stats.photos,1);
  const recipe=await st.recipe(parts,pl,options);
  assert.doesNotMatch(JSON.stringify(recipe),/raw-001/);
  const replay=await st.applyRecipe(parts,defaults(parts),recipe,options.scope);
  assert.deepEqual(replay.plans.F01S01.photos,pl.F01S01.photos);
  pl.F01S01.photos={0:'平铺正面'};assert.throws(()=>st.clean(parts,pl,options),/重复用于/);
  pl.F01S01.photos={5:'平铺正面'};assert.throws(()=>st.clean(parts,pl,options),/图片对应规则无效/);
});
test('业务原图与财务完全分开，受限表不可单独取图，选图后的源文件变化拒绝交付',async()=>{
  const financial=csv('主体代号,渠道,期间,款号,版次,统计口径,净收入,成本,渠道费\nA,天猫,9月,0109,01,结算,546,84.10,10');
  const image=file('0109_平铺反面.png',png(17));
  await assert.rejects(()=>prepare(financial,image),/色码表/);
  const parts=await loadBatch([csv('款号\n0109'),financial]);
  const more=await st.loadBatch([image],parts);
  assert.equal(parts.media.loose.length,0);
  const job=await st.organize(more,defaults(more),options);
  const restricted=unzip(await st.bundle(job.result,'finance'));
  assert.ok(!Object.keys(restricted).some(n=>n.includes('图片')));
  assert.equal(JSON.parse(Buffer.from(restricted['批次.json'])).photos,undefined);
  assert.equal(job.result.photos.items.length,1);
  more.media.loose[0].read=async()=>png(18);
  await assert.rejects(()=>job.volume(1),/原图已改变/);
});
test('分片 CSV 不拆跨块引号与 UTF-8 字符，超过原上限的有效 12 万行仍保留行号',async()=>{
  const header='款号,版次,评审时间,结果,原因\n',row=i=>'A'+i+',V1,2026-02-01,过,"'+('春季款式'.repeat(7))+'\n版型确认"';
  const body=header+Array.from({length:120000},(_,i)=>row(i)).join('\r\n');
  const b=Buffer.from(body);assert.ok(b.length>12*1024**2);
  const parts=await loadBatch([file('多行.csv',b)]);
  assert.equal(parts[0].data.length,120001);
  assert.equal(parts[0].data.at(-1).n,240000);
  assert.equal(parts[0].data.at(-1).c[4],'春季款式'.repeat(7)+'\n版型确认');
  await assert.rejects(()=>loadBatch([csv(body+'\n'+row(120001))]),/120000|12 万/);
});

test('超限只报错，不读取超大文件或泄露其原名。输入报表与每张原图各自受限',async()=>{
  const invalid=size=>({size,slice(){throw Error('不该发起读取')},arrayBuffer(){throw Error('不该发起读取')}});
  await assert.rejects(()=>st.loadBatch([{name:'大表.xlsx',blob:invalid(st.limits.bytes+1)}]),/8 GiB/);
  const {result:r}=await prepare(csv('款号\nAB'),{name:'AB_平铺正面.png',blob:invalid(st.limits.image+1)});
  assert.equal(r.photos.stats.review,1);assert.match(r.photos.issues[0].问题,/32 MiB/);
  assert.equal(r.photos.stats.photos,0);
  const raw=png(10);
  raw.writeUInt32BE(20000,16);
  const {result}=await prepare(csv('款号\nAB'),file('AB_平铺反面.png',raw));
  assert.match(result.photos.issues[0].问题,/分辨率过高/);
});
test('文件名恰好是本批另一款的款号时回查，不自动附在错误款式',async()=>{
  const {result}=await prepare(csv('款号,平铺正面\nA001,B001.png\nB001,'),file('B001.png',png(72)));
  assert.equal(result.photos.items.length,0);
  assert.equal(result.photos.stats.review,1);assert.equal(result.photos.stats.missing,1);
  assert.equal(result.photos.issues.find(x=>x.款号==='A001').问题,'图片命名与表中款号或类型不一致，请确认');
});
test('练习表和分开交图示例按款得到相同图片，来源完整且集中在业务区',async()=>{
  const {localFile}=await import('../local-file.mjs');
  const {fileURLToPath}=await import('node:url');
  const read=name=>localFile(fileURLToPath(new URL('../示例/'+name,import.meta.url)));
  const {result:a}=await prepare(await read('款图练习.xlsx'));
  const {result:b}=await prepare(await read('分开交图示例/商品色码.xlsx'),await read('分开交图示例/原图.zip'));
  const refs=r=>r.photos.items.map(i=>[i.款号,i.角度,i.SHA256]);
  assert.deepEqual(refs(a),refs(b));
  assert.equal(a.photos.stats.ready,2);
  assert.deepEqual(b.cards.map(c=>[c.款号,c.色码.length,c.图片.length]),[['00127',2,5],['00082',2,1]]);
  assert.ok(b.photos.items.every(i=>/^F01S01-\d · Z01-\d/.test(i.位置)));
  const zip=unzip(await st.bundle(b,'common'));
  const schema=JSON.parse(Buffer.from(zip['款式图片.schema.json']));
  assert.deepEqual(schema.required,Object.keys(b.photos.items[0]));
  assert.deepEqual(schema.properties.角度.enum,st.views);
});
test('XLSX 核对表自身可回读，中文和换行符不丢，前导零与转义序列不改变',async()=>{
  const report='款号,版次,评审时间,结果,原因\n0012,A,2026-02-01,过,"面料 <柔软> & 原样保留 _x0041_\n复审通过"';
  const p=await loadBatch([csv(report)]);
  const a=st.clean(p,defaults(p),options);
  const bytes=st.excel(a,'common');
  const back=await loadBatch([file('核对.xlsx',bytes)]);
  const target=back.find(t=>t.sheetLabel==='D01');
  assert.ok(target);
  const r=st.clean([target],defaults([target]),options);
  assert.deepEqual(r.rows[0].values,a.rows[0].values);
});
