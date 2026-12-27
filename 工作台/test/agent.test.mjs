import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {mkdtemp,writeFile,readFile,readdir,mkdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {studio as st,sha,unzip} from '../node.mjs';
import {runAgent as run} from '../agent.mjs';
import {collect} from '../../数据准备/collect.mjs';
import {assistantModels,splitFrames} from '../agent-inference.mjs';
const cli=fileURLToPath(new URL('../../自动整理.mjs',import.meta.url));
const scope=['--scope','云雀','--day','2026-12-21'];
const pngs=Object.values(unzip(readFileSync(new URL('../示例/分开交图示例/原图.zip',import.meta.url))));
const json=async f=>JSON.parse(await readFile(f,'utf8'));
const report=async text=>{
  const [p]=await st.loadBatch([{name:'企业资料.csv',bytes:Buffer.from(text)}]);
  return st.understand(p);
};
async function setup(t,files){
  const dir=await mkdtemp(join(tmpdir(),'galaxy-robot-'));
  t.after(()=>rm(dir,{force:true,recursive:true}));
  const input=join(dir,'本批');await mkdir(input);
  for(const [name,content] of Object.entries(files))await writeFile(join(input,name),content);
  const sub=(...a)=>join(dir,...a);
  const call=(name,...args)=>run([...scope,'--input',input,...name?['--out',sub(name)]:[],...args]);
  return {sub,call,input};
}
test('工具自述、演练和失败均只有一条 JSON，退出码区分待核、可用与运行错误',()=>{
  for(const [args,code] of [[['--describe'],0],[['--demo'],2],[['--wrong-flag'],1],[[],1]]){
    const p=spawnSync(process.execPath,[cli,...args],{encoding:'utf8',windowsHide:true});
    assert.equal(p.status,code,p.stderr);
    assert.equal(p.stdout.trim().split('\n').length,1);
    const r=JSON.parse(p.stdout);assert.equal(r.protocol,'galaxy-assistant/1');
    if(args.includes('--describe')){
      assert.ok(r.flags['--out']&&r.flags['--photo-dir']);
      assert.match(r.summary.todo,/styles/);
    }
    if(args.includes('--demo')){
      assert.equal(r.stats.read,13);assert.equal(r.stats.hold,1);assert.equal(r.photos.photos,5);
      assert.equal(r.binding.unbound,2);assert.equal(r.issueCount,3);assert.equal(r.written,false);
      assert.equal(r.todo.styles,r.styleTags.pending+r.featureTags.only);
      assert.equal(r.todo.both,r.featureTags.pending-r.featureTags.only);
      assert.equal(r.todo.styles,r.todo.roles+r.todo.featureReview-r.todo.both);
      assert.ok(r.reviewGroups.total>=2);
      // 公开演练必须含两项都缺的款。本机练习可以没有，此时不应出现去重提示。
      if(!existsSync(new URL('../本地案例/三表练习.json',import.meta.url)))assert.ok(r.todo.both>0);
      assert.equal(/已去重/.test(r.next),r.todo.both>0);
    }
  }
});

test('有图只有特征缺失时，禁用模型保留原角色、不生成 AI 输出和额外待办页',async t=>{
  const {call,sub}=await setup(t,{'清单.csv':'款号,款式角色\nT001,利润款','T001_正面平铺图.png':pngs[0]});
  const {report:r,code}=await call('手动','--no-model');
  assert.equal(code,0);
  assert.equal(r.styleTags.imported,1);
  assert.equal(r.styleTags.pending,0);
  assert.equal(r.featureTags.enabled,false);
  assert.deepEqual(r.todo,{styles:0,roles:0,featureReview:0,both:0,featureOnly:0});
  assert.equal(r.featureTags.analyzed,0);
  assert.equal(r.models.vision,'disabled');
  const files=await readdir(sub('手动'));
  assert(!files.includes('款式打标.html')&&!files.includes('款式特征建议.json'));
  const zip=unzip(await readFile(sub('手动','common.zip')));
  const line=JSON.parse(Buffer.from(zip['款式证据.jsonl']).toString('utf8'));
  assert.equal(line.角色来源,'原表');assert.deepEqual(line.款式特征,[]);
  assert.equal(line.图片.length,1);
});
test('助手按需生成可交回的打标页，尊重已有角色，没有图片授权时不另存图，未核实的文件不可覆盖',async t=>{
  const csv='款号,SKU编码,颜色,尺码,款式角色,款式特征,买家电话\n001,T01,红,M,引流款,基础款,13812345678\n002,Y,白,L,,图案款,13812345678';
  const {sub,call,input}=await setup(t,{'素材.csv':csv});
  const first=await call('初版','--no-model');
  assert.equal(first.report.styleTags.pending,1);
  assert.equal(first.report.styleTags.imported,1);
  assert.equal(first.report.styleTags.withPreview,0);
  const page=await readFile(sub('初版','款式打标.html'),'utf8');
  assert.ok(page.includes('mountStyleTagger'));assert.doesNotMatch(page,/13812345678|买家电话|<img[^>]+src="http/);
  const parts=await st.loadBatch([{name:'素材.csv',bytes:Buffer.from(csv)}]);
  const job=await st.organize(parts,st.defaults(parts),{scope:'云雀',day:'2026-12-21'});
  const f=st.tags.file(job.result,new Map([['002',{role:'利润款',features:['图案款','结构款']}]]));
  const choice=sub('我的打标.json');await writeFile(choice,JSON.stringify(f));
  const second=await call('合并','--no-model','--labels',choice);
  assert.equal(second.report.styleTags.pending,0);assert.equal(second.report.styleTags.marked,1);
  assert.ok(!second.report.files.includes('款式打标.html'));
  const cards=Buffer.from(unzip(await readFile(sub('合并','common.zip')))['款式证据.jsonl']).toString().trim().split('\n').map(JSON.parse);
  assert.deepEqual(cards.map(c=>c.款式角色),['引流款','利润款']);assert.deepEqual(cards[1].款式特征,['图案款','结构款']);
  await writeFile(join(input,'素材.csv'),csv.replace('白','绿'));
  await assert.rejects(call('错批','--no-model','--labels',choice),/打标进度/);
  assert.ok(!(await readdir(sub())).includes('错批'));
  await writeFile(join(input,'素材.csv'),csv.replace('L,,图案款','L,利润款,图案款'));
  const full=await call('完整','--no-model');
  assert.equal(full.report.styleTags.pending,0);
  assert.ok(!(await readdir(sub('完整'))).includes('款式打标.html'));
});
test('两批联查的逐行确认只接受重算后的候选，原图完全相同时自动给出证据，保持未配直至人工确认',async t=>{
  const first=readFileSync(new URL('../示例/跨批练习/01_商品评审与款图.xlsx',import.meta.url));
  const second=readFileSync(new URL('../示例/跨批练习/02_验货与商品日报.xlsx',import.meta.url));
  const {call,sub}=await setup(t,{'01.xlsx':first,'02.xlsx':second});
  const f=await call('核对列名');
  assert.equal(f.report.status,'needs_mapping');
  const d=await json(sub('核对列名','确认单.json'));
  assert.equal(d.sheets.length,1);
  d.sheets[0].approved=true;
  const path=sub('核准.json');await writeFile(path,JSON.stringify(d));
  const b=await call('核对款号','--decisions',path);
  assert.equal(b.report.status,'review');assert.equal(b.report.binding.unbound,2);
  const c=await json(sub('核对款号','确认单.json'));
  assert.equal(c.sheets[0].approved,true);
  const target=c.links.find(v=>v.id==='F02S01-3');
  assert.equal(target.approved,false);assert.equal(target.style,'');
  assert.equal(target.candidates[0].style,'00127');assert.equal(target.candidates[0].identical,true);
  target.approved=true;target.style='99999';await writeFile(path,JSON.stringify(c));
  await assert.rejects(call('错配','--decisions',path),/候选款号不符/);
  target.style='00127';await writeFile(path,JSON.stringify(c));
  const e=await call('复核','--decisions',path);
  assert.equal(e.report.binding.unbound,1);assert.equal(e.report.binding.manual,1);
  const pack=unzip(await readFile(sub('复核','common.zip')));
  const records=Buffer.from(pack['标准记录.jsonl']).toString().split('\n').filter(Boolean).map(JSON.parse);
  const found=records.find(v=>v.记录.SKU编码==='ERP99');
  assert.equal(found.配款.款号,'00127');assert.equal(found.配款.依据,'人工确认');
});
test('自动拆分明确规格，数字歧义、矛盾标签、随机色、少数异常和陌生表头不自动通过',async()=>{
  const header='商品款号,商家SKU编码,销售规格\n00127,SK01,';
  for(const val of ['奶白色 / XL','颜色分类：浅杏；尺码：165/88A','尺码:36 颜色:茶褐']){
    const p=await report(header+val);assert.equal(p.table,'B02');assert.equal(p.confirm,undefined,val);
    assert.equal(p.origin,'已自动拆分明确色码');
  }
  for(const val of ['奶白色 / 36','颜色：XL；尺码：红色','随机色 / M','黑 / L\n00127,SK02,粉紫 / M\n00127,SK03,待核']){
    const p=await report(header+val);assert.ok(p.confirm,val);
  }
  const mis=await report('货号\nKEY');assert.ok(mis.confirm);
});
test('自动文件夹模式仅处理指定目录，精确 SKU 归属保留前导零，无图不造图，单独保存图片索引',async t=>{
  const {sub,call,input}=await setup(t,{'表格.csv':'商品款号,商家SKU编码,销售规格\n00127,SK01,颜色分类：黑色；尺码：M',
    '验货.csv':'仓库编码,验货批号,商家SKU编码,实退数量,实检数量,可复架数量\nW,Q,SK01,8,7,6',
    'SK01_平铺正面.png':pngs[0],'~$未保存.xlsx':'not a sheet'});
  const before=await readdir(input);
  const dry=await call(null);
  assert.equal(dry.report.status,'ready');assert.equal(dry.report.binding.bound,1);assert.equal(dry.report.written,false);
  assert.deepEqual(await readdir(sub()),['本批']);
  const res=await call('结果');
  assert.equal(res.code,0);assert.equal(res.report.photos.photos,1);
  const zip=unzip(await readFile(sub('结果','common.zip')));
  const item=JSON.parse(Buffer.from(zip['款式图片.jsonl']).toString());
  assert.equal(item.款号,'00127');assert.equal(item.SHA256,await sha(pngs[0]));assert.match(item.位置,/SKU/);
  assert.deepEqual(await readdir(input),before);
  assert.ok(!(await readdir(sub('结果'))).some(x=>/jpg|原图|originals/.test(x)));
  await assert.rejects(call('结果'),/已存在/);
  assert.equal((await call('再做','--rules',sub('结果','列规则.json'))).code,0);
  await assert.rejects(run(['--input',input,'--scope','不同','--rules',sub('结果','列规则.json')]),/其他批次/);
});
test('陌生列只给建议，核实后复用规则。日期、内容、列顺序变化会阻止旧确认单直接重放',async t=>{
  const raw='品款代字,单件货码,销售规格,推广宝贝名\n00127,SK01,松绿 / M,云雾条纹翻领衬衫';
  const {sub,call,input}=await setup(t,{'甲.csv':raw});
  const a=await call('预检');
  assert.equal(a.code,2);assert.equal(a.report.status,'needs_mapping');assert.equal(a.report.models.language,'local');
  assert.equal(a.report.sheets[0].table,'B02');assert.ok(!(await readdir(sub('预检'))).includes('common.zip'));
  const c=await json(sub('预检','确认单.json'));
  assert.equal(c.sheets[0].approved,false);c.sheets[0].approved=true;
  const path=sub('签认.json');await writeFile(path,JSON.stringify(c));
  const second=await call('通过','--decisions',path);
  assert.equal(second.code,0);assert.equal(second.report.sheets[0].origin,'已复核列对应');
  await assert.rejects(run(['--input',input,'--scope','云雀','--day','2026-12-22','--decisions',path]),/不匹配/);
  await writeFile(join(input,'甲.csv'),raw.replace('SK01','SK02'));
  await assert.rejects(call('重放','--decisions',path),/不匹配/);
  assert.equal((await call('应用','--rules',sub('通过','列规则.json'))).report.sheets[0].origin,'同品牌列规则');
  await writeFile(join(input,'甲.csv'),raw.replace('品款代字,单件货码','单件货码,品款代字'));
  await assert.rejects(call('错位','--rules',sub('通过','列规则.json')),/一致/);
});
test('歧义列只可从候选中选取，隔离列、未确认选项不得借助确认单导入',async t=>{
  const {call,sub}=await setup(t,{'甲.csv':'款号,SKU编码,颜色,颜色,尺码,收件手机号\nA,001,红,蓝,M,13800000000'});
  const a=await call('预检');
  assert.doesNotMatch(JSON.stringify(a.report),/收件|13800000000/);
  assert.deepEqual(a.report.sheets[0].ambiguous[0].choices.map(x=>x.column),[3,4]);
  const c=await json(sub('预检','确认单.json')),path=sub('核准.json');
  c.sheets[0].approved=true;c.sheets[0].select={颜色:6};
  await writeFile(path,JSON.stringify(c));
  await assert.rejects(call('错误选择','--decisions',path),/同义候选/);
  c.sheets[0].select={颜色:4};
  await writeFile(path,JSON.stringify(c));
  assert.equal((await call('完成','--decisions',path)).report.stats.ok,1);
  const zip=unzip(await readFile(sub('完成','common.zip')));
  const row=JSON.parse(Buffer.from(zip['标准记录.jsonl']).toString());
  assert.equal(row.记录.颜色,'蓝');assert.doesNotMatch(JSON.stringify(row),/13800000000/);
});
test('主图文件名找到具体款号，未核实图片类型不交图，原图替换后旧的图片确认无效',async t=>{
  const {sub,call,input}=await setup(t,{'甲.csv':'款号,主图\n00127,IMG_01.png','IMG_01.png':pngs[0]});
  const a=await call('预检','--no-model');
  assert.equal(a.report.photos.photos,0);assert.equal(a.report.photos.review,1);
  const c=await json(sub('预检','确认单.json')),path=sub('确认.json');
  assert.equal(c.photos[0].style,'00127');assert.equal(c.photos[0].view,'');assert.equal(c.photos[0].approved,false);
  c.photos[0].approved=true;c.photos[0].view='正面平铺图';
  await writeFile(path,JSON.stringify(c));
  const b=await call('采用','--no-model','--decisions',path);
  assert.equal(b.report.photos.photos,1);assert.equal(b.report.photos.confirmed,1);
  await writeFile(join(input,'IMG_01.png'),pngs[1]);
  await assert.rejects(call('替换','--no-model','--decisions',path),/不匹配|原件已改变/);
});
test('同一主图文件跨款引用不猜归属，受限数据不进入助手摘要、核对清单和图片',async t=>{
  const {call,sub}=await setup(t,{'甲.csv':'款号,主图\n00127,IMG_01.png\n00082,IMG_01.png','IMG_01.png':pngs[0],
    '财务.csv':'主体代号,渠道,期间,款号,版次,统计口径,净收入,成本,渠道费\nSecretBiz,天猫,2026-09,00127,1,结算,87242.85,87241.78,43.10'});
  const a=await call('核对','--no-model');
  assert.equal(a.report.photos.photos,0);assert.equal(a.report.pictures.queued,0);
  assert.ok(a.report.files.includes('finance.zip'));
  for(const name of ['待核.jsonl','识别报告.json','列规则.json']){
    assert.doesNotMatch(await readFile(sub('核对',name),'utf8'),/87242|87241|SecretBiz|IMG_01/);
  }
});
test('助手按普通区来源和原因合并，只报告受限问题数量，不回显原值或文件名',async t=>{
  const {call}=await setup(t,{
    '01-隐去文件名.csv':'款号,SKU编码,颜色,尺码\nAAA1,AA01,雾蓝,S\nAAA1,AA02,雾蓝,\nAAA1,AA03,浅蓝,',
    '02-经营表.csv':'主体代号,渠道,期间,款号,版次,统计口径,净收入,成本,渠道费\nSecretBiz,天猫,2026-09,00127,1,结算,87242.85,缺金额,43.10'
  });
  const {report:r,code}=await call(null,'--no-model');
  assert.equal(code,2);
  assert.equal(r.reviewGroups.restrictedHold,1);
  assert.deepEqual(r.reviewGroups.items,[{part:'F01S01',table:'B02',state:'待核',issue:'缺少 尺码',count:2,first:'F01S01-3',action:'按原表行号回查，确认后补全。缺失内容继续留空。'}]);
  assert.doesNotMatch(JSON.stringify(r.reviewGroups),/隐去文件名|AAA1|AA03|SecretBiz|87242|缺金额|经营表|成本/);
  assert.equal(r.todo.styles,1);assert.equal(r.todo.featureReview,0);
  assert.match(r.next,/受限问题/);
});
test('同一目录显式指定的取数 JSON 不再提示遗漏，其余 JSON 及子目录仍按默认范围跳过',async t=>{
  const folder=fileURLToPath(new URL('../../数据准备/示例/',import.meta.url));
  const data=await collect(await json(join(folder,'从本地读评审.json')),{folder});
  const {input}=await setup(t,{'取数结果.json':JSON.stringify(data)});
  const args=['--input',input,join(input,'取数结果.json'),'--no-model','--day','2026-12-21'];
  const a=await run(args);
  assert.equal(a.report.stats.read,data.run.read);
  assert.equal(a.report.ignored.unsupported,0);
  assert.deepEqual(a.report.warnings,[]);
  await writeFile(join(input,'其他配置.json'),'bad json');
  await mkdir(join(input,'历史资料'));
  const b=await run(args);
  assert.equal(b.report.stats.read,data.run.read);
  assert.equal(b.report.ignored.unsupported,1);
  assert.equal(b.report.ignored.folders,1);
  assert.match(b.report.warnings.join(' '),/1 份 JSON/);
  assert.match(b.report.warnings.join(' '),/--photo-dir/);
  assert.doesNotMatch(JSON.stringify(b.report),/其他配置|历史资料/);
});
test('只有 ET 和部分 ET 时都说明如何另存，不出现源文件名',async t=>{
  const {call,input}=await setup(t,{'旧商品表.et':'unsupported'});
  await assert.rejects(call(null,'--no-model'),/WPS.*无宏 XLSX/);
  await writeFile(join(input,'商品.csv'),'款号,SKU编码,颜色,尺码\nA,S01,白,S');
  const a=await call(null,'--no-model');
  assert.equal(a.code,2);
  assert.equal(a.report.stats.ok,1);
  assert.match(a.report.warnings.join(' '),/1 份 ET.*无宏 XLSX/);
  assert.doesNotMatch(JSON.stringify(a.report),/旧商品表/);
});
test('组内图像逐项核对下标、长度和数量，不允许错误回包错配下一款',()=>{
  const packet=Buffer.alloc(16);packet.writeUInt32LE(1,8);
  assert.deepEqual(splitFrames(packet,2),[null,null]);
  assert.throws(()=>splitFrames(packet.subarray(0,15),2),/顺序/);
  assert.throws(()=>splitFrames(packet,1),/数量/);
  packet.writeUInt32LE(0,8);
  assert.throws(()=>splitFrames(packet,2),/顺序/);
  packet.writeUInt32LE(1,4);
  assert.throws(()=>splitFrames(packet,2),/长度/);
});
test('本机小组解码中间坏图只占空位，前后两张与逐张解码的图片及特征分数相同',async t=>{
  const m=assistantModels();
  if(!m.available())return t.skip('本机没有可用图片解码器');
  const group=[pngs[0],Buffer.from('no image'),pngs[1]].map((data,i)=>({blob:new Blob([data]),view:i===2?'背面平铺图':'正面平铺图'}));
  const batch=await m.featureBatch(group);
  assert.equal(batch.length,3);assert.equal(batch[1],null);
  for(const i of [0,2]){
    assert.ok(batch[i]?.scores?.服装);
    assert.deepEqual(batch[i],await m.picture(group[i].blob,true,group[i].view));
  }
});
test('未定类型的主图只建议图片用途，预览文件单独保存，标准交付中不混入 JPEG',async t=>{
  if(!assistantModels().available())return t.skip('本机没有可用图片解码器');
  const {sub,call}=await setup(t,{'甲.csv':'款号,主图\n00127,IMG_01.png','IMG_01.png':pngs[0]});
  const a=await call('本机','--previews');
  assert.equal(a.report.models.vision,'local');assert.equal(a.report.pictures.included,1);
  assert.equal(a.report.photos.photos,0);assert.ok(a.report.files.includes('看图核对.html'));
  const c=await json(sub('本机','确认单.json'));
  assert.equal(c.photos[0].approved,false);assert.equal(c.photos[0].view,'');
  const thumb=await readFile(sub('本机',c.photos[0].preview));
  assert.equal(thumb.readUInt16BE(0),0xffd8);assert.equal(thumb.readUInt16BE(thumb.length-2),0xffd9);
  const zip=unzip(await readFile(sub('本机','common.zip')));
  assert.ok(!Object.keys(zip).some(n=>/\.jpg|预览-/.test(n)));
});
