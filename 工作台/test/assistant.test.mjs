import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeDeskAssistant} from '../assistant.js';
import {canPreviewDirectly} from '../quick-start.js';
import {runAgent} from '../agent.mjs';
import {studio as st,XLSX,db,unzip,sha} from '../node.mjs';
import {columnQuestions,questionPage} from '../agent-columns.mjs';

const a=makeDeskAssistant(),ask=a.interpret;
test('短句覆盖查表、查图、按款追问、打标与下载，不把版本或图片数当款号',()=>{
  for(const [intent,phrases] of Object.entries({
    summary:['把这一批整理好','自动配款并汇总','这批有多少条'],
    cards:['JK001','查 SKU 00027','这款有没有上身图','下一款','看看这款是什么角色','所有款号'],
    officeGuide:['怎么接入飞书','从企业微信批量读取智能表格','连接钉钉 AI 表格','MCP 怎么用','打开办公取数'],
    goodsGuide:['表里只有货号怎么办','货号是款号吗'],photoGuide:['图片怎么命名','一款最多可以放几张图','正反面可以合图吗'],
    evidence:['这款是怎么配上的','这行为什么没配款','JK001 关联了哪些表'],
    issues:['还有什么要我做','先核对这批','哪些需要解决'],
    missing:['要给摄影师补图清单','哪些款没有设计细节图','哪些衣服还没拍照','列出缺图的款'],
    unbound:['哪些还没有配款','哪些没有对应到款号','还有没配上的款吗'],
    duplicates:['折叠了几条','查重复行'], reviews:['看V1','第2版','这款过了没','为什么这款没通过'],
    columns:['原表列名怎么对应','帮我核对字段'], delivery:['帮我导出 Excel','打包成 ZIP'],
    tags:['打标','还有几款要选角色'],progress:['下次怎么接着做'],templates:['有交图模板吗']
  }))for(const s of phrases)assert.equal(ask(s).kind,intent,s);
  assert.equal(ask('从企业微信读取聊天记录').kind,'unsupported');
  assert.equal(ask('从微信读取表格').kind,'unsupported');
  assert.equal(ask('连接飞书 https://demo.invalid').kind,'private');
  assert.equal(ask('查款号 春日-01').code,'春日-01');
  assert.equal(ask('查 SKU ００１２７').code,'00127');
  assert.equal(ask('找「松露-01」的模特图').code,'松露-01');
  assert.equal(ask('查「JK001」').code,'JK001');
  assert.equal(ask('这款还有2张上身图吗').code,undefined);
  assert.equal(ask('第2版').code,undefined);
  assert.equal(ask('第2版').edition,'v2');
  assert.equal(ask('第二版过稿了吗').edition,'v2');
  assert.equal(ask('JK001 的 V1 为什么需要改稿').edition,'v1');
  assert.equal(ask('查 00127 的 SKU').skus,true);
  for(const [term,tab,code] of [['查 K17 的款式历程','all','K17'],['交期核对','plan'],['复盘品牌经验','review'],['查 K17 的交期变更','plan','K17']]){
    const intent=ask(term);
    assert.deepEqual([intent.kind,intent.tab,intent.code],['journey',tab,code],term);
  }
  assert.equal(ask('查开发号 DK17 的评审').development,true);
  assert.equal(ask('K17 的首诺是哪天').tab,'plan');
  assert.equal(ask('K17 和 K18 的交期变更').kind,'multiple');
  assert.deepEqual(ask('试试单款复盘'),{kind:'journey',tab:'review',sample:true});
  assert.equal(ask('这款有什么角色').tags,true);
  assert.equal(ask('哪些款没选角色').missingRole,true);
  assert.deepEqual(ask('哪些是利润款').labels,['利润款']);
  assert.equal(ask('这批要处理什么').kind,'issues');
  assert.equal(ask('所有款号').list,true);
  assert.equal(ask('这款有没有上身图').category,'模特上身多视角');
  assert.equal(ask('哪些没拍平铺图').category,'平铺图');
  assert.equal(ask('上一款').move,-1);
  assert.equal(ask('哪些款不通过').verdict,'rejected');
  assert.ok(a.verdictMatches('改后再看',ask('这款为什么没过').verdict));
  assert.ok(!a.verdictMatches('改后再看','rejected'));
  assert.ok(!a.verdictMatches('不通过','passed'));
  assert.equal(ask('还有多少款没打标').open,false);
  assert.equal(ask('给 JK001 打标').open,true);
  assert.equal(ask('打包成 ZIP').format,'zip');
});

test('只按岗位和软件选内置部门指南，不覆盖款图和过稿问题',()=>{
  const phrases=['我是设计，先导出什么表','我没工厂','我第一次用','客服需要给什么','我做直播运营，先导什么','云仓要哪些资料','财务第一步','人事行政要准备什么'];
  assert.deepEqual(phrases.map(s=>ask(s).dept),['设计开发','生产采购','商品运营','客服售后','直播投放','仓储物流','财务','人事行政']);
  for(const [vendor,s] of Object.entries({jst:'聚水潭第一步导什么',km:'快麦要哪张表',wdt:'旺店通的第一张表',generic:'没有 ERP 怎么开始'})){
    assert.equal(ask(s).vendor,vendor,s);
    assert.equal(ask(s).dept,'商品运营');
  }
  assert.equal(ask('设计师的过稿原因').kind,'reviews');
  assert.equal(ask('设计细节图').kind,'cards');
  assert.equal(ask('我想导出结果').kind,'delivery');
});
test('不能自动改数、代决策、访问外部或从不确定语义触发动作',()=>{
  for(const [kind,phrases] of Object.entries({
    stop:['算了','不用了','不要导出','别帮我把图片弄丢了'],
    unsupported:['把所有款都设为利润款','帮我把这款设为动销款','删除全部','帮我发到微信','联网查一下','自动确认全部'],
    multiple:['查 0001 和 0002'],table:['款号\tSKU编码\nX\tY','查'.repeat(201)],
    private:['<script>','token=1234','https://sample.invalid','手机号','13800000000'],outside:['帮我预测销量','这款利润多少','毛利率多少']
  }))for(const s of phrases)assert.equal(ask(s).kind,kind,s);
  assert.equal(a.followChoice('看第 2 款'),1);
  assert.equal(a.followChoice('先看第二个'),1);
  assert.equal(a.followChoice('第2版'),null);
  assert.equal(a.followChoice('好的'),'yes');
  assert.equal(a.followChoice('不是'),null);
  assert.equal(a.followChoice('确认第一列'),null);
  assert.equal(a.suggest([['missing',.8],['cards',.79]]),'');
  assert.equal(a.suggest([['missing',.61]]),'');
  assert.equal(a.suggest([['__proto__',1],['delete',.99]]),'');
  assert.equal(a.suggest([['missing',NaN],['links',1]]),'');
  assert.equal(a.suggest([['missing',.81],['templates',.75]]),'missing');
});
test('确认货号只缩短普通单表。其他未知列、上游表、模型建议和受限表仍先停下',()=>{
  const p={use:true,table:'B02',header:0,map:{SKU编码:1,颜色:2,尺码:3},fixed:{}};
  const sheet={id:'A',choices:[{n:1}],labels:['货号','SKU编码','颜色','尺码'],rows:2,errors:[],tagColumns:[]};
  assert.equal(a.goodsColumn(sheet.labels,p),0);
  assert.equal(a.goodsColumn([...sheet.labels,'货号'],p),-1);
  assert.equal(a.goodsColumn(sheet.labels,{...p,table:'M03'}),-1);
  assert.equal(a.goodsColumn(sheet.labels,{...p,amb:['款号']}),-1);
  assert.equal(a.goodsColumn(sheet.labels,{...p,map:{颜色:0}}),-1);
  const accepted={...p,map:{款号:0,...p.map}};
  const allowed=(s={},plan={},decision={part:'A',index:0})=>canPreviewDirectly([{...sheet,...s}],{A:{...accepted,...plan}},st.catalog,{},decision);
  assert.ok(allowed());
  assert.ok(!allowed({}, {},null));
  assert.ok(!allowed({}, {},{part:'B',index:0}));
  assert.ok(!allowed({labels:[...sheet.labels,'内部备注']}));
  assert.ok(!allowed({locked:true}));
  assert.ok(!allowed({errors:['待核']}));assert.ok(!allowed({},{confirm:true}));
  assert.ok(!allowed({},{table:'M03'}));
});
test('补图表按款和类型筛选。保留前导零、跳过待核图，无图片也支持只取一类',async()=>{
  const cards=[
    {款号:'00127',图片状态:'缺图',色码:[{SKU编码:'SECRET-X'}]},{款号:'00127',图片状态:'缺图'},
    {款号:'待核',图片状态:'待核'},{款号:'无图'},
    {款号:'已配',图片状态:'已配图',图片:[{图片类型:'模特上身多视角'}]}];
  const r={cards,zones:{common:{}}};
  const data=category=>XLSX.utils.sheet_to_json(XLSX.read(st.imageChecklist(r,category),{type:'array'}).Sheets['款式图片'],{header:1});
  assert.deepEqual(data().slice(1),[['00127'],['无图']]);
  for(const k of a.categories){
    const rows=data(k);
    assert.equal(rows.length,k==='模特上身多视角'?3:4);
    assert.ok(rows[0].length>=2);
    assert.deepEqual(rows[1],['00127']);
    assert.doesNotMatch(JSON.stringify(rows),/SECRET|待核/);
    const [part]=await st.loadBatch([{name:'补图清单.xlsx',bytes:st.imageChecklist(r,k)}]);
    const plan=await st.understand(part);
    assert.equal(plan.table,'D05');
    assert.deepEqual(st.verify(part,plan),[]);
  }
  assert.throws(()=>st.imageChecklist({...r,zones:{business:{}}}),/普通业务/);
  assert.throws(()=>st.imageChecklist(r,'未确认的类型'),/请选择/);
  assert.throws(()=>st.imageChecklist({...r,cards:[{款号:'=1+1'}]}),/款号/);
});

async function workspace(t,body){
  const tmp=await mkdtemp(join(tmpdir(),'ofz-desk-'));
  t.after(()=>rm(tmp,{recursive:true,force:true}));
  const file=join(tmp,'内部名称请勿回显.csv');
  await writeFile(file,'\ufeff'+body);
  const run=(name,...configs)=>runAgent(['--scope','TEST','--day','2026-12-22','--no-model',
    ...name?['--out',join(tmp,name)]:[],...configs,file]);
  return {file,run,to:(...s)=>join(tmp,...s)};
}
test('助手列名确认只带选项，不包含原始行。选择、重新验列、复用和反复核对',async t=>{
  const body='货号,SKU编码,颜色,颜色,尺码\n00127,SK-A,SecretText,粉色,S\n00127,SK-B,SecretText,粉色,M';
  const {file,run,to}=await workspace(t,body);
  const {report:r,code}=await run('首次','--require-photos');
  assert.equal(code,2);assert.equal(r.status,'needs_mapping');
  assert.equal(r.questions.total,2);
  const html=await readFile(to('首次',r.questions.page),'utf8');
  assert.match(html,/同一款换颜色/);assert.match(html,/D 列/);assert.match(html,/Content-Security-Policy/);
  assert.doesNotMatch(html,/SecretText|内部名称|SK-A|粉色|00127/);
  const doc=JSON.parse(await readFile(to('首次','确认单.json'),'utf8'));
  const decision=to('已核实.json'),write=()=>writeFile(decision,JSON.stringify(doc));
  const approve=async select=>{
    Object.assign(doc.sheets[0],{approved:true,select});
    await write();
    return run(null,'--decisions',decision);
  };
  await assert.rejects(approve({款号:2,颜色:4}),/候选/);
  await assert.rejects(approve({款号:1,颜色:5}),/候选/);
  await assert.rejects(approve({款号:1}),/未解决/);
  await approve({款号:1,颜色:4});
  const {report:s}=await run('复核','--decisions',decision,'--require-photos');
  assert.equal(s.stats.ok,2);assert.equal(s.photos.missing,1);
  assert.ok(s.files.includes('补图清单.xlsx'));
  assert.match(s.next,/补图清单/);
  const book=XLSX.read(await readFile(to('复核','补图清单.xlsx')),{type:'array'});
  assert.equal(book.Sheets['款式图片'].A2.v,'00127');
  assert.equal(book.Sheets['款式图片'].A3,undefined);
  assert.deepEqual(await readFile(file,'utf8'),'\ufeff'+body);
  const again=await run(null,'--rules',to('复核','列规则.json'));
  assert.equal(again.report.stats.ok,2);
  await writeFile(file,body.replaceAll('00127','00128'));
  await assert.rejects(run(null,'--decisions',decision),/不匹配/);
});
test('摄影同事在补图表上填文件名，表与原图能按原款号合并，不重复创建色码',async t=>{
  const {run,to}=await workspace(t,'款号,SKU编码,颜色,尺码\n00127,PK1,粉色,S\n00127,PK2,粉色,M');
  const initial=await run('首批','--require-photos');
  assert.equal(initial.report.photos.missing,1);
  const book=XLSX.read(await readFile(to('首批','补图清单.xlsx')),{type:'array'});
  const photo='摄影-特写.png';
  const source=unzip(await readFile(new URL('../示例/多视角/原图.zip',import.meta.url)))['JK001_设计细节图01.png'];
  book.Sheets['款式图片'].G2={t:'s',v:photo};
  await writeFile(to('交图.xlsx'),XLSX.write(book,{bookType:'xlsx',type:'buffer'}));
  await writeFile(to(photo),source);
  const done=await run('回填','--require-photos',to('交图.xlsx'),to(photo));
  assert.equal(done.report.photos.photos,1);assert.equal(done.report.photos.missing,0);
  assert.equal(done.report.stats.ok,3);assert.equal(done.report.styleTags.total,1);
  assert.ok(!done.report.files.includes('补图清单.xlsx'));
  const zip=unzip(await readFile(to('回填','common.zip')));
  const item=JSON.parse(Buffer.from(zip['款式图片.jsonl']).toString());
  assert.equal(item.款号,'00127');assert.equal(item.图片类型,'设计细节图');
  assert.equal(item.SHA256,await sha(source));
});
test('复杂未决表和受限资料不出现一键列确认或原文示例',async t=>{
  const x=await workspace(t,'货号,SKU编码,颜色\n00127,A01,绿');
  const unresolved=(await x.run(null)).report;
  assert.equal(unresolved.status,'needs_mapping');assert.ok(!unresolved.questions);
  const y=await workspace(t,'主体代号,渠道,期间,款号,版次,统计口径,净收入,成本,渠道费\nSecretOrg,天猫,2026-09,00127,1,结算,87242.85,缺金额,43.10');
  const r=(await y.run(null)).report;
  assert.equal(r.reviewGroups.restrictedHold,1);
  assert.deepEqual(r.examples,[]);assert.ok(!r.questions);
  assert.deepEqual(columnQuestions([],{links:[{}],photos:[]},{}),[]);
  assert.doesNotMatch(questionPage([],{sheets:[{part:'</script><img onerror=x>'}]}),/<img/);
});
test('A3: 没通过与未通过图案款意图等价且取正式标签交集，不误入未确认或无关款，生产进度不误开进度恢复',async()=>{
  const q1=ask('列出本批没通过的图案款'),q2=ask('列出本批未通过的图案款');
  assert.deepEqual(q1,q2);
  assert.equal(q1.kind,'reviews');
  assert.equal(q1.verdict,'negative');
  assert.deepEqual(q1.labels,['图案款']);
  assert.equal(q1.broad,true);
  // 生产进度走单款历程，绝不误触发批次进度恢复；既有进度/缺图/历程查询保持不变
  const prod=ask('查 K17 的生产进度');
  assert.equal(prod.kind,'journey');
  assert.equal(prod.code,'K17');
  assert.equal(prod.topic,'production');
  assert.equal(ask('继续上次进度').kind,'progress');
  assert.equal(ask('列出本批没图的款').kind,'missing');
  assert.equal(ask('列出本批没图的款').unsupportedCombo,undefined);
  assert.deepEqual(ask('查 K17 的款式历程'),{kind:'journey',tab:'all',code:'K17'});
  // 缺图叠加标签或评审条件明确提示暂不支持组合，不静默丢条件
  const badCombo=ask('列出本批缺图的图案款');
  assert.equal(badCombo.kind,'missing');
  assert.equal(badCombo.unsupportedCombo,true);
  assert.deepEqual(badCombo.labels,['图案款']);
  // 实际过滤交集验证
  const parts=await st.loadBatch([
    {name:'商品.csv',bytes:Buffer.from([
      '款号,SKU编码,颜色,尺码,款式特征',
      'K1,S1,黑,M,图案款',
      'K2,S2,黑,M,图案款',
      'K3,S3,黑,M,图案款',
      'K4,S4,黑,M,基础款',
      'K5,S5,黑,M,'
    ].join('\n'))},
    {name:'评审.csv',bytes:Buffer.from([
      '款号,开发号,版次,评审时间,结果,原因',
      'K1,,V1,2026-09-01 10:00,不通过,印花太密',
      'K2,,V1,2026-09-01 10:05,改后再看,图案偏大',
      'K3,,V1,2026-09-01 10:10,通过,版型合适',
      'K4,,V1,2026-09-01 10:15,不通过,袖长过短',
      'K5,,V1,2026-09-01 10:20,不通过,面料偏薄',
      ',DK9,V1,2026-09-01 10:25,不通过,未定稿'
    ].join('\n'))}
  ]);
  const r=st.clean(parts,st.defaults(parts),{scope:'TEST',day:'2026-12-21'});
  // 给 K5 挂上仅 AI 建议（未确认），绝不可当成正式图案款混入
  const k5=r.cards.find(c=>c.款号==='K5');
  k5.模型建议={features:['图案款']};
  const edits=new Map();
  const res=a.filterReviews(r,q1,edits,st.tags);
  assert.equal(res.status,'ok');
  assert.deepEqual(res.matched.map(x=>x.款号),['K1','K2']);
  assert.ok(res.conditions.some(s=>s.includes('未通过')));
  assert.ok(res.conditions.some(s=>s.includes('图案款')));
  assert.ok(res.gaps.some(s=>s.includes('尚未确认款式特征')));
  assert.ok(res.gaps.some(s=>s.includes('未绑定正式款号')));
  // 多标签歧义拒绝静默丢弃
  const multi=ask('列出本批没通过的图案款和利润款');
  assert.equal(multi.kind,'reviews');
  assert.deepEqual(multi.labels,['图案款','利润款']);
  const multiRes=a.filterReviews(r,multi,edits,st.tags);
  assert.equal(multiRes.status,'ambiguous');
  assert.ok(multiRes.split.length>=2);
  // B2 特征待核的款即使保留了合法“图案款”也不能冒充正式标签进入交集
  const pHold=await st.loadBatch([
    {name:'商品.csv',bytes:Buffer.from('款号,SKU编码,颜色,尺码,款式特征\nH1,HS1,黑,M,图案款、绗缝\n')},
    {name:'评审.csv',bytes:Buffer.from('款号,版次,评审时间,结果,原因\nH1,V1,2026-09-01 10:00,不通过,太密\n')}
  ]);
  const rHold=st.clean(pHold,st.defaults(pHold),{scope:'TEST',day:'2026-12-21'});
  const holdRes=a.filterReviews(rHold,q1,new Map(),st.tags);
  assert.equal(holdRes.matched.length,0);
  assert.equal(holdRes.status,'incomplete');
  assert.ok(holdRes.gaps.some(s=>s.includes('尚未确认款式特征')));
});
