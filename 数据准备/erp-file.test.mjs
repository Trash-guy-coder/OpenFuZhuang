import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,lstat,readdir,realpath,rm,link,rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,basename} from 'node:path';
import {createOffice} from './office-service.mjs';
import {workbook,XLSX,studio as st} from '../工作台/node.mjs';
import {prepareErpFile,inspectErpFile,confirmGoodsColumns} from './erp-file.mjs';
import {erpVendor} from './erp-authorization.mjs';
import {fixtures} from './示例/三家ERP虚构导出.mjs';
import {fixtures as pictured,demoWorkbook,sampleImage} from './示例/七家ERP多图虚构导出.mjs';
import {fflate,unzip} from '../工作台/node.mjs';
import {uploadLimit,reportLimit,reportPartLimit} from './local-workbook.mjs';
import {fileDigest,spoolReport,hashBlob,photoStore,memoryThreshold} from './erp-storage.mjs';
import {digest} from './office-values.mjs';
import {createReviewWorkbook} from '../工作台/xlsx-output.js';

const labels={jst:['款式编码','商品编码','颜色规格'],wdt:['货品编号','商家编码','规格名称'],km:['主商品商家编码','规格商家编码','销售属性']};
const csv=source=>Buffer.from(labels[source].join(',')+',采购价,品牌\nT1,001,颜色:红;尺码:M,privatePrice,商家甲\nT1,002,蓝/L,privatePrice,商家甲');
const valueOnly=x=>assert.doesNotMatch(JSON.stringify(x),/privatePrice|privateItem|商家甲|privateFile|privateName|privateBrand|Authorization|cookieValue/);
async function setup(t,opts={}){
  const base=await realpath(tmpdir()),root=await mkdtemp(join(base,'ofz-localgoods-'));
  t.after(async()=>{
    assert.equal(dirname(root),base);assert.equal(await realpath(root),root);
    assert.match(basename(root),/^ofz-localgoods-\w{6}$/);assert.ok(!(await lstat(root)).isSymbolicLink());
    await rm(root,{recursive:true,maxRetries:3});
  });
  const events=[],calls=[];
  let time=Date.now();
  const service=await createOffice({driver:{providers:()=>({})},root,full:true,desktop:true,autoLaunch:false,
    launch:async p=>events.push(p),onAuthorized:()=>events.push('focus'),clock:()=>time,
    erpOptions:{env:{},vault:null,fetcher:async()=>{calls.push(1);throw Error('offline only')},...opts}});
  t.after(()=>{service.close();assert.deepEqual(calls,[])});
  const {origin,hash}=new URL(service.address);
  const post=async(path,body)=>{
    const binary=Buffer.isBuffer(body);
    const res=await fetch(origin+path,{method:'POST',headers:{origin,'x-office-session':hash.slice(1),
      'content-type':binary?'application/octet-stream':'application/json'},body:binary?body:JSON.stringify(body)});
    const data=await res.json();valueOnly(data);return data;
  };
  const action=(type,source,props={})=>post('/local',{action:'erp',command:{type,...(source?{source}:{}),...props}});
  const upload=(source,bytes,ext='csv')=>post('/prep-file/goods-'+source+'-'+ext,bytes);
  return {root,events,action,upload,post,tick:ms=>{time+=ms}};
}
const confirm=v=>({fileId:v.fileId,preview:v.preview,confirm:true});
test('三家未配置任何 ERP 权限都能直接清洗本机表，保留原行与原规格，已确认批次不重放',async t=>{
  const a=await setup(t);
  for(const src of Object.keys(labels)){
    const act=(type,params={})=>a.action(type,src,params);
    assert.equal((await act('connect')).configured,false);
    assert.ok((await a.upload(src==='km'?'jst':'km',csv(src))).error);
    const view=await a.upload(src,csv(src));
    assert.deepEqual([view.read,view.kept,view.held],[2,1,1]);
    assert.equal(view.reasons[0].count,1);
    assert.equal(view.reasons[0].first,'表 1 · 原行 3');
    assert.match(view.reasons[0].reason,/缺 颜色、尺码/);
    assert.ok((await act('saveFile',{...confirm(view),confirm:false})).error);
    const out=await act('saveFile',confirm(view));
    assert.equal(out.summary?.local,true,out.error);
    assert.ok((await act('saveFile',confirm(view))).error);
    const dir=out.summary.folder,book=XLSX.read(await readFile(join(dir,'商品色码表.xlsx')),{type:'buffer'});
    const table=n=>XLSX.utils.sheet_to_json(book.Sheets[n],{header:1});
    assert.deepEqual(table('商品色码表')[1],['T1','001','红','M']);
    assert.equal(table('待核明细')[1][5],'蓝/L');
    assert.equal(table('待核明细')[1].at(-1),'表 1 · 原行 3');
    assert.equal(table('原行去向').length,3);valueOnly(book.Sheets);
    const path=join(dir,'商品色码核对.json'),data=JSON.parse(await readFile(path,'utf8'));valueOnly(data);
    assert.equal(data.run.mode,'local');assert.equal(data.origin[0].来源位置,'表 1 · 原行 2');
    assert.equal(data.run.read,data.run.kept+data.run.held);
    const reimport=await st.loadBatch([{name:'本次.json',blob:new Blob([JSON.stringify(data)])}]);
    assert.equal(reimport[0].data.length,3);
    await act('open',{kind:'book'});assert.equal(a.events.at(-1),join(dir,'商品色码表.xlsx'));
    await writeFile(path,'changed');assert.ok((await act('open',{kind:'folder'})).error);
    assert.ok((await act('period',{days:1})).error);
  }
});
test('选择旧版 XLS、UTF-16 TSV 或 CSV 时原始文本编号保留前导零，并列出隐藏表数',async t=>{
  const a=await setup(t);
  await a.action('connect','wdt');
  const rows=[['货品编号','商家编码','颜色','尺码'],['T1','0001','红','S']];
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'单品');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'隐藏单品');
  XLSX.utils.book_set_sheet_visibility(wb,1,1);
  const input=[['xls',Buffer.from(XLSX.write(wb,{type:'buffer',bookType:'xls'}))],
    ['xlsx',Buffer.from(XLSX.write(wb,{type:'buffer',bookType:'xlsx'}))],
    ['tsv',Buffer.from('\ufeff'+rows.map(r=>r.join('\t')).join('\r\n'),'utf16le')],
    ['csv',Buffer.from('\ufeff'+rows.map(r=>r.join(',')).join('\r\n'))]];
  for(const [ext,buf] of input){
    const review=await a.upload('wdt',buf,ext);
    assert.equal(review.kept,1,review.error);
    assert.equal(review.ignored,ext.startsWith('xls')?1:0);
    const out=await a.action('saveFile','wdt',confirm(review));
    const data=JSON.parse(await readFile(join(out.summary.folder,'商品色码核对.json'),'utf8'));
    assert.equal(data.rows[0].SKU编码,'0001');
  }
});
test('只解析明确标有属性名的组合规格，不把数字、无标签的黑/M 或冲突规格当作完整色码',async()=>{
  const raw=['款式编码,商品编码,颜色,尺码,颜色规格',
    'T1,S1,,,颜色分类：绛红，尺码：M','T2,S2,,,尺寸: 38 / 颜色 : 蓝',
    'T3,S3,绿,,26','T4,S4,,,黑/M','T5,S5,绿,S,颜色:红;尺码:S'];
  const file=await inspectErpFile('jst','csv',Buffer.from(raw.join('\n')));
  const v=prepareErpFile(file);
  assert.deepEqual([v.read,v.kept,v.held],[5,2,3]);
  assert.deepEqual(file.result.rows.map(x=>[x.颜色,x.尺码]),[['绛红','M'],['蓝','38']]);
  assert.match(file.result.held.at(-1).原因,/不符/);
});
test('大量重复编号每行只记一次待核原因，回读后首行待核依据仍完整',async()=>{
  const bytes=Buffer.from('款号,SKU,颜色,尺码\n'+'T1,X,蓝,L\n'.repeat(120));
  const f=await inspectErpFile('jst','csv',bytes),r=prepareErpFile(f);
  assert.equal(r.held,120);assert.equal(r.reasons.length,1);
  assert.equal(r.reasons[0].count,120);
  const src=await st.loadBatch([{name:'核对.json',blob:new Blob([JSON.stringify(f.result)])}]);
  for(const row of src[0].data.slice(1))assert.deepEqual(row.reasons,['同一业务编号重复，请核对版本和统计口径']);
});
test('工作簿多表默认核对，跨品牌请点选，同 SKU 跨表重复全部待核，旧预览失效且未选择的内容不落盘',async t=>{
  const a=await setup(t),act=(type,params={})=>a.action(type,'jst',params);
  await act('connect');
  const h=['品牌','款号','SKU','颜色','尺码','零售价'];
  const bytes=Buffer.from(workbook({
    一:[['注释'],h,['A','T1','001','蓝','M','privatePrice'],['A','T1','002','白','L','privatePrice']],
    二:[h,['A','T2','001','绿','L','privatePrice']],
    三:[h,['B','privateItem','ZZ','黑','L','privatePrice']],
    私有:[['款号','SKU','颜色','尺码','买家手机号'],['privateItem','ZZ','黑','M','privateName']],
    五:[['独立'],['无关内容']]
  }));
  const all=await a.upload('jst',bytes,'xlsx');
  assert.match(all.problem,/品牌/);assert.equal(all.skipped,1);
  const choose=selected=>act('sheets',{fileId:all.fileId,selected});
  assert.equal((await choose([1,4])).discarded,1);assert.ok((await choose([1,1])).error);
  const first=await choose([1]);assert.equal(first.kept,2);
  const both=await choose([1,2]);assert.equal(both.sheets[0].header,2);
  assert.deepEqual([both.read,both.kept,both.held,both.skipped],[3,1,2,3]);
  assert.ok((await act('saveFile',confirm(first))).error);
  const r=await act('saveFile',confirm(both));assert.ok(r.summary,r.error);
  valueOnly(await readFile(join(r.summary.folder,'商品色码核对.json'),'utf8'));
});
test('不猜模糊货号、条码、同义重复列，拒绝登录凭据、混合品牌和重复表头；色码冲突与数值 SKU 待核',async()=>{
  for(const c of ['货号,条码,颜色,尺码\nT,X,红,S','款号,SKU,SKU编号,尺码\nA,X,Y,M','款号,SKU,尺码,密码\nA,X,S,002',
    '款号,SKU,颜色,尺码\nA,X,蓝,S\n款号,SKU,颜色,尺码\nB,Y,白,M','款号,SKU,颜色,尺码,品牌\nA,X,红,S,A\nB,Y,黄,L,B',
    '款号,SKU,颜色,尺码\nA,X,红,S\n款号,SKU,颜色,尺码']){
    const v=prepareErpFile(await inspectErpFile('jst','csv',Buffer.from(c)));assert.ok(!v.preview&&v.problem,c);
  }
  const file=await inspectErpFile('jst','xlsx',Buffer.from(workbook({表:[['款号','SKU','颜色','尺码','颜色规格'],
    ['T1',120,'红','L',''],['T2','S2','蓝','L','颜色:红;尺码:L']]})));
  const v=prepareErpFile(file);
  assert.equal(v.held,2);assert.match(file.result.held[0].原因,/编号/);assert.match(file.result.held[1].原因,/不符/);
});
test('专用接收目录只读一份写完的导出表，拒绝任意地址，跨来源、取消、文件变化时不会交付',async t=>{
  const a=await setup(t);await a.action('connect','km');
  const act=(type,params={})=>a.action(type,'km',params);
  await writeFile(join(a.root,'privateFile.csv'),csv('km'));
  const box=await act('inbox'),p={id:box.id},poll=()=>act('receive',p);
  assert.equal(dirname(box.folder),a.root);assert.equal((await poll()).waiting,'empty');
  assert.ok((await act('portal',{...p,url:'https://example.invalid'})).error);
  await act('portal',p);assert.equal(a.events[0],erpVendor('km').portal);
  await act('folder',p);assert.equal(a.events[1],box.folder);
  const path=join(box.folder,'privateFile.csv');
  await writeFile(path+'.crdownload','not ready');
  assert.equal((await poll()).waiting,'empty');await writeFile(path,Buffer.from('a'));
  assert.equal((await poll()).waiting,'writing');a.tick(1500);
  await writeFile(path,csv('km'));assert.equal((await poll()).waiting,'writing');
  a.tick(1200);assert.equal((await poll()).waiting,'writing');
  a.tick(1200);const {review}=await poll();assert.equal(review.read,2);assert.equal(a.events.at(-1),'focus');
  assert.ok((await poll()).error);
  await writeFile(path,'changed');
  assert.ok((await act('saveFile',confirm(review))).error);assert.equal(await readFile(path,'utf8'),'changed');
  await act('reset');assert.ok((await act('saveFile',confirm(review))).error);
  const b=await act('inbox');await writeFile(join(b.folder,'first.csv'),csv('km'));await writeFile(join(b.folder,'second.csv'),csv('km'));
  assert.match((await act('receive',{id:b.id})).error,/多份/);
  await a.action('connect','jst');assert.ok((await act('receive',{id:b.id})).error);
  assert.ok(!(await readdir(a.root)).some(n=>n.startsWith('ERP_')));
});
test('拒绝硬链接或替换后的目录，接收和文件预览都有期限，退出后不可复用',async t=>{
  const a=await setup(t),act=(type,params={})=>a.action(type,'wdt',params);
  await act('connect');
  const prev=await a.upload('wdt',csv('wdt'));a.tick(600001);assert.ok((await act('saveFile',confirm(prev))).error);
  const b=await act('inbox'),p={id:b.id};
  await writeFile(join(a.root,'origin.csv'),csv('wdt'));
  await link(join(a.root,'origin.csv'),join(b.folder,'ref.csv'));
  assert.ok((await act('receive',p)).error);
  await rename(b.folder,b.folder+'2');assert.ok((await act('receive',p)).error);
  const next=await act('inbox');a.tick(600001);
  assert.ok((await act('receive',{id:next.id})).error);
  await a.action('leave');assert.ok((await a.upload('wdt',csv('wdt'))).error);
});
test('五模块本机导表不读取已有授权，不能用文件入口新增在线来源或越权上传',async t=>{
  let loads=0;
  const a=await setup(t,{vault:{load:async()=>{loads++;return null}}});
  const cfg=await a.post('/local',{action:'init'});
  assert.deepEqual(cfg.erp.map(p=>p.id),['jst','wdt','km']);
  assert.equal(cfg.imports.length,22);
  for(const p of cfg.imports){
    const v=await a.action('offline',p.id);
    assert.equal(v.source,p.id);
    assert.equal(v.configured,false);
    assert.ok(p.guides.length>0);
    if(p.offline){
      assert.ok((await a.action('official',p.id)).error);
      assert.ok((await a.action('period',p.id,{days:1})).error);
      assert.ok((await a.action('bind',p.id,{values:[],remember:false})).error);
    }
  }
  assert.ok((await a.upload('unknown',csv('km'))).error);
  assert.ok((await a.upload('qinsi',csv('km'),'json')).error);
  assert.ok((await a.action('offline','unknown')).error);
  assert.deepEqual(a.events,[]);
  assert.equal(loads,0);
  await a.action('connect','km');
  assert.equal(loads,1);
});
test('文件流程按当前来源获取空白表，缺账号时须明确确认，失效和重复提交均不落盘',async t=>{
  const a=await setup(t),act=(type,props={})=>a.action(type,'compass',props);
  const sample=Buffer.from('场次ID,开播时间,观看人数,成交金额(元)\nS1,2026-10-16 18:05:00,102,999');
  await act('offline');
  const template=await act('template');
  assert.deepEqual(XLSX.read(Buffer.from(template.workbook,'base64'),{type:'buffer'}).SheetNames,
    ['商品成交日表','直播场报','使用说明']);
  assert.ok((await a.action('template','jd')).error);
  assert.ok((await a.upload('sycm',sample)).error);
  const v=await a.upload('compass',sample);
  assert.deepEqual(v.temporary,['账号代号']);
  const o=confirm(v);
  for(const extra of [{},{temporary:false},{temporary:1},{temporary:true,folder:'elsewhere'}])
    assert.ok((await act('saveFile',{...o,...extra})).error);
  assert.deepEqual(await readdir(a.root),[]);
  const next=await act('sheets',{fileId:v.fileId,selected:[1]});
  assert.notEqual(next.preview,v.preview);
  assert.ok((await act('saveFile',{...o,temporary:true})).error);
  const confirmed={...confirm(next),temporary:true};
  const {summary}=await act('saveFile',confirmed);
  assert.equal(summary.book,'报表清洗结果.xlsx');
  assert.ok((await act('saveFile',confirmed)).error);
  const files=await readdir(summary.folder);
  assert.deepEqual(files.sort(),['报表核对.json','报表清洗结果.xlsx','本批完成.json'].sort());
  const json=join(summary.folder,'报表核对.json');
  const data=JSON.parse(await readFile(json,'utf8'));
  assert.deepEqual(data.run.temporary,['账号代号']);
  assert.equal(data.list[0].values.账号代号,data.run.scope);
  await act('open',{kind:'book'});
  assert.equal(a.events.at(-1),join(summary.folder,summary.book));
  await writeFile(json,'changed');
  assert.ok((await act('open',{kind:'folder'})).error);
  const expired=await a.upload('compass',sample);
  a.tick(600001);
  assert.ok((await act('saveFile',{...confirm(expired),temporary:true})).error);
  assert.equal((await readdir(a.root)).length,1);
});
test('手工点选有歧义的编号仅针对一张子表，选列后旧预览不再交付',async t=>{
  const a=await setup(t),act=(type,props={})=>a.action(type,'other',props);
  await act('offline');
  const file=Buffer.from(workbook({一:[['款号','SKU','颜色','尺码'],['T1','00001','蓝','M']],
    二:[['货号','商品编码','条码','颜色','尺码'],['T2','00002','69299999','红','L']]}));
  const v=await a.upload('other',file,'xlsx');
  assert.deepEqual(v.selected,[1]);
  const o={confirm:true,fileId:v.fileId,sheet:2,style:0,sku:1,selected:[1]};
  assert.ok((await act('columns',{...o,style:2})).error);
  const next=await act('columns',o);
  assert.equal(next.kept,2);
  assert.ok((await act('columns',o)).error);
  assert.ok((await act('saveFile',confirm(v))).error);
  assert.ok((await act('saveFile',{...confirm(next),temporary:true})).error);
  const saved=await act('saveFile',confirm(next));
  const result=JSON.parse(await readFile(join(saved.summary.folder,'商品色码核对.json'),'utf8'));
  assert.equal(result.run.input.sheets[1].confirmed,true);
  assert.equal(result.rows[1].SKU编码,'00002');
  assert.doesNotMatch(JSON.stringify(result),/69299999/);
});
test('新增的报表入口只接收指定目录的稳定文件，受限资料单独标记',async t=>{
  const a=await setup(t),act=(type,props={})=>a.action(type,'qianchuan',props);
  await act('offline');
  const box=await act('inbox'),p={id:box.id};
  assert.ok((await act('portal',{...p,url:'https://example.invalid'})).error);
  await act('portal',p);
  assert.equal(a.events.at(-1),'https://qianchuan.jinritemai.com/');
  const path=join(box.folder,'测试.csv');
  const content='日期,计划ID,素材ID,消耗,归因窗口,账号代号\n2026-10-16,P01,C01,29,7天,Store01';
  await writeFile(path,content);
  const poll=()=>act('receive',p);
  assert.equal((await poll()).waiting,'writing');
  a.tick(1200);
  assert.equal((await poll()).waiting,'writing');
  a.tick(1200);
  const {review}=await poll();
  assert.equal(review.restricted,true);
  const {summary}=await act('saveFile',confirm(review));
  assert.match(basename(summary.folder),/^投放受限_/);
  assert.equal(summary.restricted,true);
  assert.equal(await readFile(path,'utf8'),content);
  await a.action('offline','local');
  const b=await a.action('inbox','local');
  assert.ok((await a.action('portal','local',{id:b.id})).error);
  assert.ok((await a.action('receive','local',p)).error);
});
function envelope(files){
  const header=Buffer.alloc(1+5*files.length);
  header[0]=files.length;
  files.forEach(([type,data],i)=>{
    header[1+i*5]=['xlsx','xls','csv','tsv','zip'].indexOf(type);
    header.writeUInt32BE(data.length,2+i*5);
  });
  return Buffer.concat([header,...files.map(([,bytes])=>bytes)]);
}
function sampleFiles(id){
  const [goods,stock,daily]=Object.entries(fixtures[id]);
  return [['xlsx',Buffer.from(workbook({[goods[0]]:goods[1]}))],
    ['xlsx',Buffer.from(workbook({[stock[0]]:stock[1]}))],
    ['tsv',Buffer.from('\ufeff'+daily[1].map(row=>row.join('\t')).join('\r\n'),'utf16le')]];
}
test('本机三家 ERP · 多文件可重新勾选，预览更新后旧确认作废，逐文件摘要与结果表相符',async t=>{
  const a=await setup(t);
  for(const id of Object.keys(fixtures)){
    const act=(type,params={})=>a.action(type,id,params);
    await act('offline');
    const files=sampleFiles(id);
    const v=await a.upload(id,envelope(files),'batch');
    assert.ok(v.preview,v.error);
    assert.deepEqual(v.sheets.map(x=>[x.sheet,x.fileIndex,x.sourceSheet]),[[1,1,1],[2,2,1],[3,3,1]]);
    assert.ok(v.skuChecks.matched>0);
    const reduced=await act('sheets',{fileId:v.fileId,selected:[2,3]});
    assert.equal(reduced.skuChecks.matched,0);
    assert.ok((await act('saveFile',confirm(v))).error);
    const full=await act('sheets',{fileId:v.fileId,selected:[1,2,3]});
    assert.deepEqual(full.skuChecks,v.skuChecks);
    assert.ok((await act('saveFile',confirm(reduced))).error);
    const out=await act('saveFile',confirm(full));
    assert.equal(out.summary?.local,true,out.error);
    assert.ok((await act('saveFile',confirm(full))).error);
    const result=JSON.parse(await readFile(join(out.summary.folder,'报表核对.json'),'utf8'));
    const wb=XLSX.read(await readFile(join(out.summary.folder,'报表清洗结果.xlsx')),{type:'buffer'});
    const evidence=XLSX.utils.sheet_to_json(wb.Sheets['原文件核对'],{header:1}).slice(1);
    assert.equal(evidence.length,3);
    assert.deepEqual(evidence.map(r=>r[6]),['XLSX','XLSX','TSV']);
    assert.deepEqual(evidence.map(r=>r[7]),result.run.input.files.map(f=>f.sha256));
    assert.equal(new Set(evidence.map(r=>r[7])).size,3);
    assert.deepEqual(result.run.skuChecks,v.skuChecks);
    assert.equal(wb.Sheets['SKU 核对'].J2.l.Target,"#'商品色码表'!A2");
    valueOnly(result);
    assert.ok(!(await act('open',{kind:'book'})).error);
    assert.equal(a.events.at(-1),join(out.summary.folder,'报表清洗结果.xlsx'));
  }
});
test('只交付已勾选文件的列与摘要，文件内子表可分别选择',async t=>{
  const a=await setup(t);
  await a.action('offline','jst');
  const sources=sampleFiles('jst');
  const first=Buffer.from(workbook({商品:fixtures.jst.商品资料,库存:fixtures.jst.分仓库存}));
  const v=await a.upload('jst',envelope([['xlsx',first],sources[2]]),'batch');
  assert.deepEqual(v.sheets.map(s=>[s.sheet,s.fileIndex,s.sourceSheet]),[[1,1,1],[2,1,2],[3,2,1]]);
  const selected=await a.action('sheets','jst',{fileId:v.fileId,selected:[1,2]});
  const out=await a.action('saveFile','jst',confirm(selected));
  const {run}=JSON.parse(await readFile(join(out.summary.folder,'报表核对.json'),'utf8'));
  assert.deepEqual(run.input.files.map(x=>x.index),[1]);
  assert.deepEqual(run.tables,['B02','M01']);assert.equal(run.input.skipped,1);
});
test('多文件入口拒绝重复输入、来源切换、越界文件数、非法格式、残缺或追加内容',async t=>{
  const a=await setup(t);
  await a.action('offline','jst');
  const f=sampleFiles('jst'),ok=envelope(f);
  const invalidFormat=Buffer.from(ok);invalidFormat[1]=4;
  const oversize=Buffer.from(ok);oversize.writeUInt32BE(0xffffffff,2);
  for(const bytes of [Buffer.from([2,0]),envelope([f[0]]),envelope([...f,...f,...f]),oversize,invalidFormat,
    ok.subarray(0,ok.length-1),Buffer.concat([ok,Buffer.from([0])]),envelope([f[0],f[0]])]){
    await assert.rejects(inspectErpFile('jst','batch',bytes),/报表|文件|格式|XLSX/);
  }
  await assert.rejects(inspectErpFile('local','batch',ok),/报表/);
  assert.ok((await a.upload('jst',envelope([f[1],f[1]]),'batch')).error);
  const v=await a.upload('jst',ok,'batch');
  assert.ok(v.preview);
  await a.action('offline','wdt');
  assert.ok((await a.action('saveFile','jst',confirm(v))).error);
  assert.ok((await a.upload('jst',ok,'batch')).error);
  assert.deepEqual(await readdir(a.root),[]);
});

test('七家 ERP 可合读商品 XLSX、库存表、销售 TSV，图片预览和保存必须来自同一选择',async t=>{
  const a=await setup(t);
  for(const [id,all] of Object.entries(pictured)){
    const act=(type,props={})=>a.action(type,id,props);
    await act('offline');
    const inputs=[['xlsx',demoWorkbook(id,{商品档案:all.商品档案})],['xlsx',demoWorkbook(id,{分仓库存:all.分仓库存})],
      ['tsv',Buffer.from(all.单品销售.map(r=>r.join('\t')).join('\r\n'))]];
    const v=await a.upload(id,envelope(inputs),'batch');
    assert.ok(v.preview,v.error);
    const photo=(target,offset=0)=>act('pictures',{preview:target.preview,fileId:target.fileId,offset});
    assert.equal(v.pictures.bound,9);
    assert.equal(v.pictures.saved,0);
    const first=await photo(v);
    assert.equal(first.items.length,3);
    assert.equal(first.items[0].style,all.商品档案[1][0]);
    assert.equal(first.items[0].sku,all.商品档案[1][1]);
    assert.match(first.items[0].url,/^data:image\/png;base64,/);
    for(const n of [9,-1,'0',0.5,null])assert.ok((await photo(v,n)).error);
    assert.ok((await act('saveFile',{...confirm(v),includePictures:'true'})).error);
    const partial=await act('sheets',{fileId:v.fileId,selected:[2,3]});
    assert.equal(partial.pictures,undefined);
    assert.ok((await photo(v)).error);
    assert.ok((await photo(partial)).error);
    assert.ok((await act('saveFile',{...confirm(partial),includePictures:true})).error);
    const updated=await act('sheets',{fileId:v.fileId,selected:[3,2,1]});
    const {summary,error}=await act('saveFile',{...confirm(updated),includePictures:true});
    assert.equal(summary?.pictures?.saved,9,error);
    assert.ok((await photo(updated)).error);
    assert.ok((await act('saveFile',confirm(updated))).error);
    const result=JSON.parse(await readFile(join(summary.folder,'报表核对.json'),'utf8'));
    assert.deepEqual(result.run.input.files.map(x=>x.index),[1,2,3]);
    assert.deepEqual(result.run.pictures,summary.pictures);
    assert.equal(result.pictureBindings.length,3);
    const x=await readFile(join(summary.folder,'报表清洗结果.xlsx'));
    assert.equal(Object.keys(unzip(x)).filter(k=>k.startsWith('xl/media/')).length,6);
    assert.doesNotMatch(JSON.stringify(result),/example\.invalid|data:image|base64/);
    valueOnly(result);
  }
  assert.deepEqual(a.events,[]);
});
test('本机图片预览在换系统或过期后失效，默认只保存索引',async t=>{
  const a=await setup(t);
  const open=async id=>{
    await a.action('offline',id);
    return a.upload(id,demoWorkbook(id,{商品档案:pictured[id].商品档案}),'xlsx');
  };
  const x=await open('jackyun'),v=await open('wdgj');
  const photo=(src,target)=>a.action('pictures',src,{fileId:target.fileId,preview:target.preview,offset:0});
  assert.ok((await photo('jackyun',x)).error);assert.ok((await photo('wdgj',x)).error);
  const {summary}=await a.action('saveFile','wdgj',confirm(v));
  assert.equal(summary.pictures.saved,0);
  const z=unzip(await readFile(join(summary.folder,'商品色码表.xlsx')));
  assert.ok(!Object.keys(z).some(k=>k.includes('/media/')));
  const timeout=await open('guanyi');
  a.tick(10*60*1000);
  assert.ok((await photo('guanyi',timeout)).error);
  assert.ok((await a.action('saveFile','guanyi',confirm(timeout))).error);
});
test('图片包在报表前后均可读取。按编号和文件名配图，整款图不填色码，同名不同目录不猜',async t=>{
  const a=await setup(t),id='wanliniu';
  await a.action('offline',id);
  const csv=Buffer.from('款号,SKU编码,颜色,尺码,图片文件名\nA100,00011,红,M,foo.png\nA100,00012,红,L,bar.png\nB100,00013,蓝,L,123/uni.png\nB100,00014,蓝,M,00011_细节.png');
  const names=['A100_正面.png','00011_背面.png','foo.png','B100/正面.png','left/bar.png','right/bar.png','123/uni.png','00011_细节.png','no-order.png'];
  const zip=Buffer.from(fflate.zipSync(Object.fromEntries(names.map((n,i)=>[n,sampleImage(i%4,i%3).bytes]))));
  for(const files of [[['zip',zip],['csv',csv]],[['csv',csv],['zip',zip]]]){
    const v=await a.upload(id,envelope(files),'batch');
    assert.ok(v.preview,v.error);
    assert.deepEqual([v.pictures.bound,v.pictures.archive,v.pictures.fromArchive,v.pictures.styles,v.pictures.skus],[5,9,5,2,2]);
    assert.equal(v.sheets[0].fileIndex,files[0][0]==='zip'?2:1);
    const {summary}=await a.action('saveFile',id,{...confirm(v),includePictures:true});
    assert.equal(summary.pictures.saved,5);
    const result=JSON.parse(await readFile(join(summary.folder,'商品色码核对.json'),'utf8'));
    assert.equal(result.pictureBindings.filter(g=>!g.sku).length,2);
    assert.equal(result.pictureBindings.find(g=>g.sku==='00011').photos.length,2);
    assert.ok(!result.pictureBindings.some(g=>['00012','00014'].includes(g.sku)));
    assert.doesNotMatch(JSON.stringify(result),/foo\.png|bar\.png|uni\.png|left\/|no-order/);
    const wb=XLSX.read(await readFile(join(summary.folder,'商品色码表.xlsx')),{type:'buffer'});
    assert.equal(wb.Sheets.原文件核对.G3.v,'ZIP');
    assert.equal(wb.Sheets.商品色码表.B3.l,undefined);
    assert.match(wb.Sheets.商品色码表.A3.l.Target,/款式图册/);
    assert.equal(result.photos.find(p=>p.line===5).style,undefined);
  }
  const wrong=Buffer.from(fflate.zipSync({'note.txt':Buffer.from('ignore')}));
  for(const files of [[['csv',csv],['zip',wrong]],[['zip',wrong],['zip',zip]],[['zip',csv],['csv',csv]]])
    assert.ok((await a.upload(id,envelope(files),'batch')).error);
});

const picBase='https://img.yifu-demo.cn',picUrl=picBase+'/privateName/main.png?v=7';
const onlySite=v=>({...confirm(v),sites:[1]});
const linkTable=()=>Buffer.from('款号,SKU编码,颜色,尺码,主图链接,细节图\nT1,001,蓝,M,'+picUrl+','+picBase+'/detail.png\nT1,002,蓝,L,'+picUrl+',');
test('七家 ERP 按原列下载图片，重用同一链接的多处 SKU，旧确认不能发起新下载或保存',async t=>{
  const calls=[];
  const a=await setup(t,{pictureRequest:async(url,opts)=>{
    calls.push([url,opts.limit,opts.signal.aborted]);
    return sampleImage(0,url===picUrl?0:1);
  }});
  for(const [id,tables] of Object.entries(pictured)){
    const act=(type,props={})=>a.action(type,id,props);
    await act('offline');
    const rows=tables.商品档案.slice(0,3).map((r,i)=>i?[...r.slice(0,3),picUrl,'',i===1?picBase+'/detail.png':'','']:r);
    const csv=Buffer.from(rows.map(r=>r.join('\t')).join('\r\n'));
    const before=calls.length;
    const v=await a.upload(id,csv,'tsv');
    assert.equal(v.pictures?.download.pending,3,v.error);assert.equal(calls.length,before);
    assert.ok((await act('pictures',{fileId:v.fileId,preview:v.preview,offset:0})).error);
    const got=await act('fetchPictures',onlySite(v));
    assert.ok(got.preview&&got.preview!==v.preview,got.error);
    assert.deepEqual(calls.slice(before).map(x=>x[0]),[picUrl,picBase+'/detail.png']);
    assert.ok(calls.every(x=>x[1]<=16*1024*1024&&!x[2]));
    assert.deepEqual([got.downloadInfo.done,got.downloadInfo.success,got.pictures.styles,got.pictures.skus,got.pictures.unique],[2,2,1,2,2]);
    assert.ok((await act('fetchPictures',onlySite(v))).error);
    assert.ok((await act('fetchPictures',onlySite(got))).error);
    assert.ok((await act('saveFile',confirm(v))).error);
    const page=await act('pictures',{fileId:got.fileId,preview:got.preview,offset:2});
    assert.deepEqual([page.items[0].style,page.items[0].sku],[rows[2][0],rows[2][1]]);
    const saved=await act('saveFile',{...confirm(got),includePictures:true});
    assert.equal(saved.summary?.pictures.saved,3,saved.error);
    const result=JSON.parse(await readFile(join(saved.summary.folder,'商品色码核对.json'),'utf8'));
    assert.deepEqual(result.run.pictures,saved.summary.pictures);valueOnly(result);
    assert.deepEqual(result.pictureBindings.map(r=>[r.sku,r.photos.length]),[[rows[1][1],2],[rows[2][1],1]]);
    assert.doesNotMatch(JSON.stringify([result,saved]),/yifu-demo|data:image|base64|https?:\/\//);
    assert.equal(calls.length,before+2);
  }
  assert.deepEqual(a.events,[]);
});
test('只有本次确认过的图片来源能下载，禁止传 URL、变更选择后重放、重复提交、跨软件或过期使用',async t=>{
  let count=0;
  const a=await setup(t,{pictureRequest:async()=>{count++;return sampleImage(0,0)}});
  await a.action('offline','jst');
  const v=await a.upload('jst',linkTable());
  const request=props=>a.action('fetchPictures','jst',props);
  for(const bad of [{confirm:false},{confirm:1},{confirm:undefined},{sites:[]},{sites:[0]},{sites:[1,1]},
    {sites:'1'},{sites:['1']},{sites:[2]},{sites:[picUrl]},{sites:[null]},{preview:'old'},{url:picUrl},{fileId:'old'}]){
    assert.ok((await request({...onlySite(v),...bad})).error,JSON.stringify(bad));
  }
  assert.ok((await a.action('fetchPictures','km',onlySite(v))).error);
  const again=await a.action('sheets','jst',{fileId:v.fileId,selected:[1]});
  assert.ok((await request(onlySite(v))).error);
  a.tick(600001);
  assert.ok((await request(onlySite(again))).error);
  const v2=await a.upload('jst',linkTable());
  await a.action('offline','km');
  assert.ok((await request(onlySite(v2))).error);
  assert.equal(count,0);assert.deepEqual(await readdir(a.root),[]);
});
test('停止时保留已经核对的图片，重试只补未取部分，保存索引不写图片文件',async t=>{
  const calls=[];
  let ready;
  const started=new Promise(resolve=>ready=resolve);
  const a=await setup(t,{pictureRequest:async(url,{signal})=>{
    calls.push(url);
    if(url===picUrl||calls.length>2)return sampleImage(0,0);
    ready();
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  }});
  await a.action('offline','wdt');
  const act=(type,props)=>a.action(type,'wdt',props),v=await a.upload('wdt',linkTable());
  const running=act('fetchPictures',onlySite(v));
  await Promise.race([started,running.then(()=>assert.fail('未开始图片下载'))]);
  const {progress}=await a.action('progress');
  assert.deepEqual(progress,{stage:'reading',pictures:true,done:1,total:2});
  assert.ok((await act('fetchPictures',onlySite(v))).error);
  assert.ok((await act('saveFile',confirm(v))).error);
  assert.equal((await a.action('stop')).stopping,true);
  const stopped=await running;
  assert.equal(stopped.downloadInfo?.stopped,true,stopped.error);
  assert.deepEqual([stopped.pictures.bound,stopped.pictures.download.pending],[2,1]);
  assert.equal((await a.action('progress')).progress,null);
  const completed=await act('fetchPictures',onlySite(stopped));
  assert.deepEqual(calls,[picUrl,picBase+'/detail.png',picBase+'/detail.png']);
  assert.equal(completed.pictures.bound,3);
  assert.deepEqual(await readdir(a.root),[]);
  const {summary}=await act('saveFile',confirm(completed));
  assert.equal(summary.pictures.saved,0);
  const x=unzip(await readFile(join(summary.folder,'商品色码表.xlsx')));
  assert.ok(!Object.keys(x).some(k=>k.startsWith('xl/media/')));
});
test('链接与内嵌、ZIP 中的同一张图片只保存一个文件，原行和引用全部可追溯',async t=>{
  const id='km',sample=sampleImage(0,0),all=pictured[id];
  const a=await setup(t,{pictureRequest:async()=>sample});
  await a.action('offline',id);
  const rows=all.商品档案.map((r,i)=>i?[...r.slice(0,6),i===1?picUrl:'']:r);
  const xlsx=demoWorkbook(id,{商品档案:rows});
  const zip=Buffer.from(fflate.zipSync({[rows[1][0]+'/主图.png']:sample.bytes}));
  const v=await a.upload(id,envelope([['xlsx',xlsx],['zip',zip]]),'batch');
  assert.equal(v.pictures.download.pending,1);
  const got=await a.action('fetchPictures',id,onlySite(v));
  assert.equal(got.pictures.unique,v.pictures.unique);
  assert.equal(got.pictures.bound,v.pictures.bound+1);
  assert.deepEqual([got.pictures.fromArchive,got.pictures.embedded,got.pictures.download.downloaded],[1,9,1]);
  const {summary}=await a.action('saveFile',id,{...confirm(got),includePictures:true});
  const output=unzip(await readFile(join(summary.folder,'商品色码表.xlsx')));
  assert.equal(Object.keys(output).filter(k=>k.startsWith('xl/media/')).length,got.pictures.unique);
  const result=JSON.parse(await readFile(join(summary.folder,'商品色码核对.json'),'utf8'));
  assert.equal(result.photos.length,11);
  assert.equal(result.pictureBindings.find(x=>x.sku==='').photos.length,1);
  assert.equal(result.pictureBindings.find(x=>x.sku===rows[1][1]).photos.length,4);
});

test('只下载到 WebP 也能独立保存原图和逐行对照，复导不需联网。原图包被修改后禁止从工作台打开',async t=>{
  const pixel=Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA','base64');
  let calls=0;
  const a=await setup(t,{pictureRequest:async()=>{calls++;return {bytes:pixel,mime:'image/webp'}}});
  const act=(type,props)=>a.action(type,'jst',props);
  await act('offline');
  const v=await a.upload('jst',linkTable()),got=await act('fetchPictures',onlySite(v));
  assert.deepEqual([got.pictures.bound,got.pictures.unique,got.pictures.eligible],[3,1,0]);
  const {summary,error}=await act('saveFile',{...confirm(got),includePictures:true});
  assert.equal(summary?.pictures.saved,0,error);assert.equal(summary.pictures.download.archived,1);
  const path=join(summary.folder,'款式原图.zip'),zip=await readFile(path),files=unzip(zip);
  assert.equal(Object.keys(files).length,2);
  const name=Object.keys(files).find(n=>n.endsWith('.webp'));
  assert.match(name,/^原图_T1_共用_P\d{5}\.webp$/);
  assert.deepEqual(Buffer.from(files[name]),pixel);
  const map=Buffer.from(files['款图对照.xlsx']);
  const rows=XLSX.utils.sheet_to_json(XLSX.read(map,{type:'buffer'}).Sheets.款图对照,{header:1,defval:''});
  assert.deepEqual(rows,[['款号','SKU编码','图片文件名'],['T1','001',name],['T1','001',name],['T1','002',name]]);
  const xlsx=await readFile(join(summary.folder,'商品色码表.xlsx'));
  const details=XLSX.utils.sheet_to_json(XLSX.read(xlsx,{type:'buffer'}).Sheets.商品图片,{header:1,defval:''});
  assert.equal(details[1].at(-1),name);
  assert.deepEqual(Object.keys(unzip(xlsx)).filter(k=>k.startsWith('xl/media/')),[]);
  assert.equal((await act('open',{kind:'originals'})).shown,true);
  assert.deepEqual(a.events,[path]);
  await writeFile(path,'changed');
  assert.ok((await act('open',{kind:'originals'})).error);
  assert.ok((await act('open',{kind:'folder'})).error);
  assert.deepEqual(a.events,[path]);
  const catalog=Buffer.from('款号,SKU编码,颜色,尺码\nT1,001,蓝,M\nT1,002,蓝,L');
  const offline=await a.upload('jst',envelope([['csv',catalog],['xlsx',map],['zip',zip]]),'batch');
  assert.deepEqual([offline.pictures?.bound,offline.pictures?.unique,offline.pictures?.skus],[3,1,2],offline.error);
  assert.equal(calls,2);
});
test('未授权留图时下载只供预览，未配款和失败的链接都不进入交付原图包',async t=>{
  const a=await setup(t,{pictureRequest:async url=>url===picUrl?sampleImage(0,0):{issue:'图片已失效或不存在'}});
  const act=(type,props)=>a.action(type,'km',props);
  await act('offline');
  for(const save of [false,true]){
    const v=await a.upload('km',linkTable()),got=await act('fetchPictures',onlySite(v));
    assert.equal(got.pictures.download.failed,1);
    const {summary}=await act('saveFile',{...confirm(got),...(save?{includePictures:true}:{})});
    const names=await readdir(summary.folder);
    assert.equal(names.includes('款式原图.zip'),save);
    const data=JSON.parse(await readFile(join(summary.folder,'商品色码核对.json'),'utf8'));
    assert.equal(data.photos.filter(p=>p.original).length,save?2:0);
    const marker=JSON.parse(await readFile(join(summary.folder,'本批完成.json'),'utf8'));
    assert.equal(!!marker.files['款式原图.zip'],save);
    valueOnly([marker,data]);
    if(!save)assert.ok((await act('open',{kind:'originals'})).error);
  }
});

test('整款表可先试 12 个链接，优先六款各两张，继续下载跳过已完成项，失效预览不能重放',async t=>{
  const calls=[];
  const a=await setup(t,{pictureRequest:async url=>{
    const id=Number(new URL(url).pathname.slice(1,-4));
    calls.push(id);return {bytes:sampleImage(id%4,id%3).bytes,mime:'image/png'};
  }});
  const act=(key,opts)=>a.action(key,'local',opts);
  await act('offline');
  const rows=['款号,商品主图,细节图,背面图'];
  for(let i=0;i<8;i++)rows.push(['款'+i,...[0,1,2].map(j=>'https://cdn.yifu-demo.cn/'+(3*i+j)+'.png')].join(','));
  const v=await a.upload('local',Buffer.from(rows.join('\n')));
  assert.deepEqual([v.styleCount,v.pictures.perSample,v.pictures.download.pending],[8,12,24]);
  const args={...confirm(v),sites:[1],sample:true};
  assert.ok((await act('fetchPictures',{...args,sample:1})).error);
  assert.deepEqual(calls,[]);
  const first=await act('fetchPictures',args);
  assert.deepEqual([first.styleCount,first.pictures.styles,first.pictures.bound,first.pictures.download.pending],[8,6,12,12]);
  assert.deepEqual([...calls].sort((a,b)=>a-b),[0,1,3,4,6,7,9,10,12,13,15,16]);
  assert.ok((await act('fetchPictures',args)).error);
  assert.ok((await act('saveFile',confirm(v))).error);
  const more=await act('fetchPictures',{...confirm(first),sites:[1]});
  assert.deepEqual([more.pictures.styles,more.pictures.skus,more.pictures.bound,more.pictures.download.pending,calls.length,new Set(calls).size],[8,0,24,0,24,24]);
  const res=await act('saveFile',{...confirm(more),includePictures:true});
  assert.equal(res.summary.styleCount,8);assert.equal(res.summary.book,'款式配图.xlsx');
  const items=await readdir(res.summary.folder);
  assert.ok(items.includes('款式原图.zip')&&items.includes('款式配图核对.json'));
  const audit=JSON.parse(await readFile(join(res.summary.folder,'款式配图核对.json'),'utf8'));
  assert.equal(audit.pictureBindings.length,8);
  assert.ok(audit.pictureBindings.every(group=>!group.sku&&group.photos.length===3));
  assert.doesNotMatch(JSON.stringify(audit),/https?:|data:image|yifu-demo/);
  assert.ok((await act('pictures',{preview:more.preview,fileId:more.fileId,offset:0})).error);
});
test('只有桌面导入报表和图片包使用 2 GiB 上限，其他入口不变，临时文件越界和关闭后不可读',async()=>{
  const MiB=2**20;
  assert.equal(reportLimit,2**31);
  for(const v of ['local','jst','wdt','km','jackyun','wanliniu','guanyi','wdgj','other']){
    assert.equal(uploadLimit('goods-'+v+'-xlsx'),reportLimit);
    assert.equal(uploadLimit('goods-'+v+'-csv'),24*MiB);
  }
  for(const v of ['xlsx','erp-xlsx'])assert.equal(uploadLimit(v),128*MiB);
  assert.equal(uploadLimit('match-xlsx'),reportLimit);
  assert.equal(uploadLimit('xlsx',true),reportLimit);
  assert.equal(uploadLimit('goods-jst-batch'),reportLimit+41);
  assert.equal(uploadLimit('goods-local-batch'),24*MiB);
  assert.equal(reportPartLimit('zip'),reportLimit);
  assert.equal(reportPartLimit('xls'),24*MiB);
  assert.equal(uploadLimit('return'),24*MiB);
  const blocks=[Buffer.from('Abc'),Buffer.from('DeF')];
  const tmp=await spoolReport(blocks,6);
  try{
    assert.equal(tmp.hash,digest(Buffer.concat(blocks)));
    assert.equal(tmp.hash,await hashBlob(tmp.bytes));
    assert.equal(Buffer.from(await tmp.bytes.slice(2,5).arrayBuffer()).toString(),'cDe');
    assert.equal(Buffer.from(await tmp.bytes.slice(-2).arrayBuffer()).toString(),'eF');
    assert.equal((await tmp.bytes.slice(1,90).arrayBuffer()).byteLength,5);
  }finally{tmp.close()}
  await assert.rejects(tmp.bytes.arrayBuffer(),/临时文件/);
  await assert.rejects(spoolReport(blocks,5),/2 GB/);
  await assert.rejects(spoolReport(blocks,6,AbortSignal.abort()),/abort/i);
  const store=photoStore();
  try{
    const block=Buffer.alloc(memoryThreshold,5);
    store.keep({bytes:block,hash:digest(block)});
    const next={bytes:blocks[0],hash:digest(blocks[0])};
    store.keep(next);
    assert.ok(!next.bytes);assert.deepEqual(next.readBytes(),blocks[0]);
    store.close();assert.throws(()=>next.readBytes(),/临时文件/);
  }finally{store.close()}
});
test('大表的接收文件夹同样分段读取，含图结果与批次摘要可复核，原件变化后停止保存',async t=>{
  const a=await setup(t),act=(type,opts)=>a.action(type,'local',opts);
  await act('connect');
  const box=await act('inbox'),path=join(box.folder,'privateFile.xlsx');
  const poll=()=>act('receive',{id:box.id});
  const {sheet,finish}=createReviewWorkbook(fflate);
  sheet('款式',[['款号','商品主图'],['A012','']],[18,24],[],false,[],[{row:2,column:2,image:sampleImage()}]);
  const files=unzip(finish());
  files['xl/media/unused.png']=new Uint8Array(memoryThreshold+8);
  const workbookBytes=fflate.zipSync(files,{level:0});
  await writeFile(path,workbookBytes);
  assert.equal((await poll()).waiting,'writing');a.tick(1200);
  assert.equal((await poll()).waiting,'writing');a.tick(1200);
  const {review}=await poll();
  assert.deepEqual([review.read,review.styleCount,review.pictures.bound],[1,1,1]);
  const {summary}=await act('saveFile',{...confirm(review),includePictures:true});
  assert.equal(summary.pictures.saved,1);
  const audit=JSON.parse(await readFile(join(summary.folder,'本批完成.json'),'utf8'));
  assert.equal(audit.run.input.sha256,await fileDigest(path));
  for(const [n,sha] of Object.entries(audit.files))assert.equal(await fileDigest(join(summary.folder,n)),sha);
  assert.equal((await readFile(path)).length,workbookBytes.length);
  const second=await act('inbox'),other=join(second.folder,'privateFile.xlsx');
  await writeFile(other,workbookBytes);
  for(let n=0;n<2;n++){await act('receive',{id:second.id});a.tick(1200)}
  const next=await act('receive',{id:second.id});assert.ok(next.review);
  await writeFile(other,'已修改');
  assert.match((await act('saveFile',confirm(next.review))).error,/变化/);
});

test('商品首尾坏值按原行、原列隔离，隐私列和被拦截的原值不进入预览、日志标记、JSON 或 Excel',async t=>{
  const a=await setup(t);await a.action('offline','jst');
  const rows=[['买家手机号','款式编码','订单号','商品编码','颜色','尺码','客户姓名'],
    ['privateName','privateItem','privateOrder','=REJECT_FIRST','红','M','privateName'],
    ['privateName','A','privateOrder','0002','黑','L','privateName'],
    ['privateName','privateItem','privateOrder','0003','https://example.invalid/REJECT_LAST','S','privateName']];
  for(const ext of ['csv','xlsx']){
    let input;
    if(ext==='csv')input=Buffer.from(rows.map(r=>r.join(',')).join('\n'));
    else{
      const sheet=XLSX.utils.aoa_to_sheet(rows),book=XLSX.utils.book_new();
      sheet.D2={t:'s',v:'REJECT_CACHE',f:'"REJECT_FIRST"'};
      XLSX.utils.book_append_sheet(book,sheet,'商品');
      input=Buffer.from(XLSX.write(book,{type:'buffer',bookType:'xlsx'}));
    }
    const v=await a.upload('jst',input,ext);
    assert.deepEqual([v.read,v.kept,v.held,v.folded,v.excluded,v.discarded],[3,1,2,0,0,3]);
    assert.deepEqual(v.blocked.map(r=>r.ref),['表 1 · 原行 2','表 1 · 原行 4']);
    assert.match(v.blocked[0].reason,/D 列 商品编码.*公式/);
    assert.match(v.blocked[1].reason,/E 列 颜色.*链接/);
    const out=await a.action('saveFile','jst',confirm(v)),dir=out.summary.folder;
    const json=JSON.parse(await readFile(join(dir,'商品色码核对.json'),'utf8'));
    assert.deepEqual(json.rows,[{款号:'A',SKU编码:'0002',颜色:'黑',尺码:'L'}]);
    assert.equal(json.run.read,json.run.kept+json.run.held+json.run.folded+json.run.excluded);
    const bytes=await readFile(join(dir,'商品色码表.xlsx'));
    const xml=Object.values(unzip(bytes)).map(b=>Buffer.from(b).toString()).join('\n');
    const marker=await readFile(join(dir,'本批完成.json'),'utf8');
    assert.doesNotMatch(JSON.stringify([v,out,json,marker,xml]),/privateName|privateItem|privateOrder|REJECT_|买家手机号|订单号|客户姓名|example\.invalid/);
    assert.match(xml,/D 列 商品编码/);assert.match(xml,/原行 4/);
  }
});
test('丢弃个人列后仍检查混合品牌、重复表头、凭据和歧义列，规格内嵌公式也隔离',async()=>{
  for(const id of ['local','other','jst']){
    const inspect=async raw=>prepareErpFile(await inspectErpFile(id,'csv',Buffer.from(raw)));
    const head='款号,SKU,颜色,尺码,品牌,订单号',row='A,X,蓝,S,甲,privateOrder';
    for(const raw of [[head,row,head,row],[head,row,'B,=BAD,蓝,M,乙,privateOrder'],
      [head+',access_token',row+',privateLogin'],['款号,SKU,SKU编号,颜色,尺码,订单号','A,X,Y,蓝,S,privateOrder']]){
      const v=await inspect(raw.join('\n'));
      assert.ok(!v.preview);assert.doesNotMatch(JSON.stringify(v),/privateOrder|privateLogin/);
    }
    const v=await inspect('款号,SKU,规格,买家手机号\nT1,001,颜色:+REJECT;尺码:M,privateName\nT2,002,颜色:蓝;尺码:L,privateName');
    assert.deepEqual([v.kept,v.held,v.discarded],[1,1,1]);
    assert.doesNotMatch(JSON.stringify(v),/REJECT|privateName/);
  }
});

test('客户款号只供人工核对，客户身份、订单及拼接列仍在预览前丢弃',async()=>{
  const raw='客户款号,客户名称,客户姓名,客户电话,客户地址,客户编号,客户订单号,客户款号备注,SKU编码,颜色,尺码,订单\nK01,private1,private2,private3,private4,private5,private6,private7,SKU1,蓝,M,private8';
  const f=await inspectErpFile('other','csv',Buffer.from(raw));
  const sheet=prepareErpFile(f).sheets[0];
  assert.equal(sheet.discarded,8);
  assert.equal(f.choices[0].records,undefined);
  assert.deepEqual(sheet.options.map(x=>[x.col,x.label,x.sku]),[['A','客户款号',false],['I','SKU编码',true]]);
  assert.doesNotMatch(JSON.stringify(f.choices),/private|客户(?:名称|姓名|电话|地址|编号|订单号|款号备注)/);
  assert.equal(confirmGoodsColumns(f,{confirm:true,sheet:1,style:0,sku:8,selected:[]}).kept,1);
  const own=await inspectErpFile('local','csv',Buffer.from('款号,客户款号,SKU编码,颜色,尺码\nSELF,OTHER,S1,蓝,M'));
  assert.equal(own.choices[0].records[0].values.款号,'SELF');
  assert.equal(own.choices[0].view.discarded,undefined);
});

test('隐私列在自动识别和手工选列前丢弃，不能影响 ERP 判断或变成候选、图片和判重依据',async()=>{
  const input='款式编码,订单编号,商品编码,客户姓名,颜色规格\nT1,货品编号,X,商家编码,颜色:蓝;尺码:L';
  const auto=await inspectErpFile('local','csv',Buffer.from(input));
  const v=prepareErpFile(auto);
  assert.deepEqual([auto.provider,v.kept,v.discarded],['jst',1,2]);
  const raw='货号,买家图片地址,商品编号,颜色,尺码,订单号\nA,https://example.invalid/privateName,001,黑,S,privateOrder';
  const f=await inspectErpFile('other','csv',Buffer.from(raw));
  const view=prepareErpFile(f);
  assert.deepEqual(view.sheets[0].options.map(o=>o.col),['A','C']);
  assert.doesNotMatch(JSON.stringify(f.choices),/privateName|privateOrder|订单号|买家图片地址/);
  const resolved=confirmGoodsColumns(f,{confirm:true,sheet:1,style:0,sku:2,selected:[]});
  assert.deepEqual([resolved.kept,resolved.discarded,resolved.pictures],[1,2,undefined]);
  assert.doesNotMatch(JSON.stringify(f.result),/privateName|privateOrder/);
});
