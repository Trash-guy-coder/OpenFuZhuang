import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {studio as st,loadBatch,defaults,db,XLSX,unzip,Papa} from '../node.mjs';
import {makeDeskAssistant} from '../assistant.js';
import {one} from './标准样例.mjs';
import {reviewRows} from '../../数据准备/collect.mjs';
import {prepareErpFile,inspectErpFile} from '../../数据准备/erp-file.mjs';

const ctx={scope:'TrialA',day:'2026-12-23'};
const file=(s,name='通用.csv')=>({name,bytes:Buffer.from(s)});
const books=['01_业务部门演练','02_财务演练_虚构','03_人事演练_虚构'].map(name=>
  file(readFileSync(new URL('../../数据准备/示例/部门演练/'+name+'.xlsx',import.meta.url)),name+'.xlsx'));
async function plan(...items){
  const parts=await loadBatch(items.map(o=>typeof o==='string'?file(o):o));
  return [parts,defaults(parts)];
}
const clean=async(...items)=>st.clean(...await plan(...items),ctx);
const csv=rows=>Papa.unparse(rows);
const sample=(id,change={})=>{
  const [head,body]=Papa.parse(one(id)).data;
  assert.ok(Object.keys(change).every(k=>head.includes(k)),id+' 的测试不能使用未定义列');
  return csv([head,head.map((k,i)=>change[k]??body[i])]);
};

test('部门清单和本机助手按 13 个中心分工，岗位入口保留，软件名不会授权取数',()=>{
  const a=makeDeskAssistant();
  const say=s=>a.interpret(s+'先导什么表');
  assert.deepEqual(db.departments.map(d=>d.center).sort((a,b)=>a-b),Array.from({length:13},(_,i)=>i+1));
  for(const d of [...db.departments,...db.specialists]){
    assert.equal(say(d.label||d.name).dept,d.name,d.name);
    const book=XLSX.read(readFileSync(new URL('../../数据准备/部门清单/'+d.file,import.meta.url)));
    const rows=XLSX.utils.sheet_to_json(book.Sheets['按报表认列'],{header:1});
    assert.deepEqual(rows.slice(2).map(r=>r[0].split(' ')[0]),d.ids);
  }
  const form=XLSX.read(readFileSync(new URL('../../数据准备/服装企业取数清单.xlsx',import.meta.url)));
  const rows=key=>XLSX.utils.sheet_to_json(form.Sheets[key],{header:1});
  assert.deepEqual(rows('先看这里').slice(3,16).map(r=>r[0]),db.departments.map(d=>d.label||d.name));
  assert.equal(rows('按部门取数').length,59);
  const names={'总经办':'G01','产销协同':'G02','项目里程碑':'G03','预算':'F01','金蝶总账':'F02',
    '岗位招聘':'X02','培训':'X03','DataWorks':'I01','CRM':'I02','调拨明细':'W01','快麦调拨汇总':'W02',
    'Shopify库存':'O01','海外销售':'O02','商品企划':'M05','OTB预算':'M06','订货会':'M07','花型企划':'D06',
    '版房':'T01','放码':'T02','PMC':'S05','金蝶生产进度':'Q01','质检':'Q02','委外报工':'Q03','有赞门店':'R01',
    '门店净售':'R02','门店自提':'R03','银豹':'R04','京麦':'E01'};
  for(const [s,k] of Object.entries(names)){
    const t=say(s),dept=db.departments.find(x=>x.name===t.dept);
    assert.equal(t.kind,'departments',s);
    assert.equal(t.report||dept?.ids[0],k,s);
    assert.ok(dept.ids.includes(k),s);
  }
});

test('部门和岗位分表的首项提示、必取列、可选列和验收说明与取数标准一致',()=>{
  const sources=new Map(db.sources.map(s=>[s.id,s]));
  for(const d of [...db.departments,...db.specialists]){
    const book=XLSX.read(readFileSync(new URL('../../数据准备/部门清单/'+d.file,import.meta.url)));
    const cover=book.Sheets[d.name],detail=book.Sheets['按报表认列'];
    for(const [i,id] of d.ids.entries()){
      const s=sources.get(id),either=s.oneOf||[];
      const required=[...(either.length?[either.join('或')]:[]),...s.required].join('、');
      const optional=s.optional.filter(k=>!either.includes(k)).join('、')||'—';
      for(const [j,value] of [required,optional,s.check].entries()){
        const addr='CDE'[j]+(i+3);
        assert.equal(detail[addr]?.v,value,d.file+' 按报表认列 '+addr+' '+id);
        if(i===0)assert.equal(cover['B'+(j+6)]?.v,value,d.file+' 首页 B'+(j+6));
      }
    }
  }
});

test('三份演练表直接读入，业务、受限分区、18 位编号、原币和图片以外的原资料可追溯',async()=>{
  const r=await clean(...books);
  assert.deepEqual(Object.values(r.zones).map(o=>[o.read,o.ok]),[[31,31],[4,4],[2,2]]);
  assert.equal(r.sources.length,32);
  const by=id=>r.rows.find(o=>o.table===id);
  const ext=db.sources.filter(s=>s.localOnly);
  assert.equal(ext.length,30);
  const start=await clean(file(readFileSync(new URL('../../数据准备/示例/部门演练/05_客服与直播演练.xlsx',import.meta.url)),'起步.xlsx'));
  assert.deepEqual(start.rows.map(r=>[r.table,r.status]),[['C05','ok'],['C05','ok'],['L05','ok'],['L05','ok']]);
  for(const s of ext)assert.ok(['C05','L05'].includes(s.id)?start.rows.some(r=>r.table===s.id):by(s.id),s.id);
  for(const id of ['R01','W01','M07','E01','S05','T01','Q01','Q02'])assert.equal(by(id).link.款号,'00127',id);
  for(const id of ['O01','O02','W02','R04'])assert.equal(by(id).link,undefined,id);
  assert.equal(by('E01').values.商品代号,'100000000000000027');
  assert.equal(by('E01').values.成交人数,'26');
  assert.equal(by('O01').values.当前现货,'19');
  assert.equal(by('O01').values.渠道可售,'13');
  assert.equal(by('O02').values.币种,'SGD');
  assert.equal(by('O02').values.销售冲减,'-12.1');
  assert.equal(by('F02').values.科目编码,'001201');
  assert.equal(by('F02').values.期末借方,'110.3');
  assert.equal(by('G01').values.实际值,'63.8');
  assert.equal(by('R02').values.净销售件数,'-1');
  assert.equal(by('R04').values.门店货号,'Style-001');
  assert.equal(by('R04').values.条码,'0012300000004');
  assert.equal(by('D01').values.原因,'领高影响活动，需降低。');
  assert.equal(by('M01').values.账面可用量,'21');
  assert.equal(by('M01').values.可售量,null);
  const common=unzip(await st.bundle(r,'common'));
  const text=Object.entries(common).filter(([n])=>/json|csv|html/.test(n)).map(([,b])=>new TextDecoder().decode(b)).join('\n');
  assert.doesNotMatch(text,/12543\.61|GL01|Course05|Class01|001201|B008/);
  assert.match(text,/00127-P-S/);
});

test('高频问题可无答复，草稿留在待审核对表，不能映射或导出成已审话术',async()=>{
  const head='问题,适用范围,出现次数,线索,来源,草拟答复,审核状态';
  const text=head+'\n能机洗吗,夹克,2,,周报,尚未审核的示范语,\n能晾晒吗,衬衫,,反馈,周报,,待审';
  const [parts,plans]=await plan(text),result=st.clean(parts,plans,ctx);
  assert.equal(result.stats.ok,2);
  assert.ok(result.rows.every(r=>r.table==='C05'&&r.values.审核状态==='待审'&&r.values.草拟答复===null));
  const library=st.registry.empty(ctx.scope);
  const event=st.registry.buildEvent(library,result,parts,plans);
  assert.doesNotMatch(JSON.stringify(event),/尚未审核的示范语/);
  st.registry.replay(library,event);st.registry.rebuild(library);
  const pack=unzip(await st.bundle(result,'common'));
  const read=(p,n)=>new TextDecoder().decode(p[n]);
  assert.doesNotMatch(read(pack,'标准记录.jsonl')+read(pack,'tables/c05.csv')+read(unzip(st.registry.exportBook(library,{day:ctx.day})),'有效记录.jsonl'),/尚未审核的示范语|C02/);
  const xlsx=XLSX.read(pack['核对与标准表.xlsx']);
  assert.match(XLSX.utils.sheet_to_csv(xlsx.Sheets.C05),/尚未审核的示范语,待审/);
  assert.equal(xlsx.Sheets.C02,undefined);
  for(const bad of ['问法,商城,0,,周报,,','问法,商城,1.5,,周报,,','问法,商城,,,周报,,','问法,商城,2,,周报,,已审核',
    '买家：原话,商城,1,,周报,,','问法,商城,1,,周报,https://example.invalid,','问法,商城,1,,周报,13800000000,']){
    const r=await clean(head+'\n'+bad);
    assert.equal(r.stats.hold,1,bad);
  }
  await assert.rejects(clean(head+',买家昵称\n问题一,商城,2,,周报,,,A'),/聊天|个人/);
  const cols=db.sources.find(s=>s.id==='C02').required;
  const approved='Q1,夹克,V1,洗涤,查洗标,已审';
  assert.equal((await clean(cols.join(',')+'\n'+approved)).stats.ok,1);
  assert.equal((await clean(cols.join(',')+'\n'+approved.replace('已审','待审'))).stats.hold,1);
  const config={scope:'DemoA',source:'feishu',report:'C02',fields:Object.fromEntries(cols.map(k=>[k,k]))};
  const values=Object.fromEntries(cols.map((k,i)=>[k,approved.split(',')[i]]));
  const pending=reviewRows(config,[{values:{...values,审核状态:'待审'}}]);
  assert.equal(pending.rows.length,0);assert.equal(pending.held.length,1);
  assert.throws(()=>reviewRows({...config,fields:{...config.fields,已审答复:'答复草稿'}},[{values}]),/草稿/);
  const [raw]=await plan(cols.join(',').replace('已审答复','答复草稿')+'\n'+approved);
  const p=st.auto(raw[0],0,'C02');p.map.已审答复=4;
  assert.match(st.verify(raw[0],p).join(),/待审问题/);
});
test('本机入口识别问题与讲解别名，场次按款号或过款序号核对，拒绝无出处、无复核与聊天',async()=>{
  const head='场次,款号,过款序号,原话摘录,对应卖点,时间点,复核状态';
  const good='Live1,00127,,两档调节,袖口搭扣,02:13,已复核';
  const r=await clean(head+'\n'+good+'\nLive1,,2,有内袋,口袋,00:03:25,待复核');
  assert.equal(r.stats.ok,2);assert.ok(r.rows.every(x=>x.table==='L05'));
  for(const row of [good.replace('00127',''),good.replace('02:13','00:85:12'),good.replace('02:13',''),
    good.replace('已复核','未知'),good.replace('两档调节',''),good.replace('袖口搭扣',''),good.replace('两档调节','顾客：某人')])
    assert.equal((await clean(head+'\n'+row)).stats.hold,1,row);
  for(const [id,text] of [['L05',head+'\n'+good],['C05','问题摘要,适用场景,频次,资料来源\n能晾晒吗,夏装,3,售后周报']]){
    const f=await inspectErpFile('local','csv',Buffer.from(text));
    try{assert.equal(prepareErpFile(f).kept,1);assert.equal(f.result.list[0].table,id)}
    finally{await f.close()}
  }
});
test('每个新增报表仅保留最低要求列也能直接识别，无需文件名或指定表种',async()=>{
  const errors=[];
  for(const s of db.sources.filter(s=>s.localOnly)){
    const [head,row]=Papa.parse(one(s.id)).data;
    for(const extra of s.oneOf||['']){
      const c=[...s.required,...(extra?[extra]:[])];
      const [a,p]=await plan(csv([c,c.map(k=>row[head.indexOf(k)])]));
      const pl=p[a[0].id];
      if(pl.table!==s.id||st.verify(a[0],pl).length)errors.push([s.id,extra,pl.table,st.verify(a[0],pl)]);
    }
  }
  assert.deepEqual(errors,[]);
});

const matrix='订货单编号,颜色名称,款式编码,S,M,L,合计\nD1,红,0012,3,0,2,5';
test('横向订货按原行和尺码列展开，0 件有效，空白、合计差异不生成半张订单',async()=>{
  const r=await clean(matrix);
  assert.deepEqual(r.rows.map(x=>[x.id,x.values.尺码,x.values.订货件数]),[
    ['F01S01-2-C4','S','3'],['F01S01-2-C5','M','0'],['F01S01-2-C6','L','2']]);
  assert.deepEqual(r.sources[0].map.订货件数,[4,5,6]);
  assert.equal(r.sources[0].map.颜色,2);
  for(const value of [matrix.replace(',0,',',,'),matrix.replace(',0,',',2,'),matrix.replace('D1','小计')]){
    const bad=await clean(value);
    assert.equal(bad.stats.hold,3);
    assert.ok(bad.rows.every(x=>x.frozen));
  }
  await assert.rejects(plan(matrix.replace(',M,',',s,')),/重复尺码/);
  await assert.rejects(plan(matrix.replace(',L,',',其他,')),/未识别的列/);
  const [parts,p]=await plan(matrix);
  p.F01S01.fixed={门店代号:'Shop1'};
  assert.equal(st.clean(parts,p,ctx).rows[0].values.门店代号,'Shop1');
  p.F01S01.map.颜色=0;
  assert.match(st.verify(parts[0],p.F01S01).join(' '),/映射不可覆盖/);
});

test('总账双层表头支持 XLSX 和 XLS，借贷差一分也不能通过，缺失绝不补零',async()=>{
  const data=[
    ['余额表'],['账套编码','会计期间','科目编号','币别','期初余额','','本期发生额','','期末余额',''],
    ['','','','','借方','贷方','借方','贷方','借方','贷方'],
    ['A','2026-08','001200','CNY','9007199254740992.10','0','0.20','0','9007199254740992.30','0']];
  for(const bookType of ['xls','xlsx']){
    const b=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet(data),'表一');
    const r=await clean(file(XLSX.write(b,{type:'buffer',bookType}),'账簿.'+bookType));
    assert.equal(r.rows[0].status,'ok');
    assert.equal(r.rows[0].zone,'finance');
    assert.deepEqual(r.sources[0].layout.rows,[2,3]);
  }
  const mismatch=await clean(csv(data).replace('92.30','92.31'));
  assert.equal(mismatch.stats.hold,1);
  assert.match(mismatch.rows[0].errors.join(''),/借贷/);
  assert.equal((await clean(csv(data).replace(',0,0.20',',,0.20'))).stats.hold,1);
});

test('ERP 区分主款和规格，快麦、聚水潭及旺店通的展开列不混库存或调拨口径',async()=>{
  for(const pair of ['款式编码,商品编码','货品编号,商家编码','主商品商家编码,规格商家编码','goods_no,spec_no','i_id,sku_id']){
    const r=await clean(pair+',color,size\n0001,0001R,红,M');
    assert.equal(r.rows[0].table,'B02',pair);
    assert.equal(r.rows[0].values.款号,'0001',pair);
    assert.equal(r.rows[0].values.SKU编码,'0001R',pair);
  }
  const r=await clean('owner_code,warehouseCode,skuOuterId,库存时间,totalAvailableStockSum,totalAvailableStock,totalLockStock,totalDefectiveStock,sellableNum,单位\nA,D01,S001,2026-08-09 08:00:00,20,13,6,1,15,件',
    'transfer_no,from_warehouse_no,to_warehouse_no,goods_count,goods_out_count,goods_in_count\nT1,A,B,90,85,80');
  assert.equal(r.stats.ok,2);
  assert.equal(r.rows[0].values.可售量,'15');
  assert.equal(r.rows[0].values.账面可用量,'13');
  assert.equal(r.rows[1].table,'W02');
  assert.equal(r.rows[1].values.调入总数,'80');
  assert.equal(r.rows[1].link,undefined);
  const [a,p]=await plan('调拨单号,调出仓,调入仓,商家编码,调拨总数量\nT1,A,B,S001,90');
  p.F01S01.map.调拨数量=4;
  assert.match(st.verify(a[0],p.F01S01).join(''),/总量|总数/);
});

test('只有商品销售件数时要求核实净售口径，三个数齐备可以自动对账，绝不二扣',async()=>{
  const [a,p]=await plan('店铺名称,日期,商品规格编码,商品销售件数,商品退货件数\nStore1,2026-09-18,S1,6,1');
  const pl=p.F01S01;
  assert.equal(pl.table,'R02');
  assert.ok(!Object.hasOwn(pl.map,'净销售件数'));
  assert.match(st.verify(a[0],pl).join(''),/已扣退货/);
  pl.map.净销售件数=3;
  assert.equal(st.clean(a,p,ctx).rows[0].values.净销售件数,'6');
  const r=await clean('门店,日期,SKU,商品支付件数,商品销售件数,商品退货件数\nST,2026-09-08,SKU1,10,9,1\nST,2026-09-09,SKU1,10,8,1');
  assert.equal(r.rows[0].table,'R01');
  assert.equal(r.rows[0].values.净销售件数,'9');
  assert.equal(r.stats.hold,1);
});

test('明确平台的流量表不被归到其他平台，配款同时核对来源、店铺和生效日',async()=>{
  const header='平台,店铺,日期,商品ID,商品访客数,商品浏览量,成交件数,成交金额,成交人数';
  const r=await clean('款号,SKU,颜色,尺码\nP01,A1,红,M',
    '来源,店铺,来源编号,款号,生效日,失效日\n唯品会,Shop,1234,P01,2026-08-01,2026-10-01',
    [header,'唯品会,Shop,2026-09-08,1234,20,30,10,200,4','京东,Shop,2026-09-08,1234,20,30,10,200,4',
      '唯品会,Shop,2026-10-01,1234,20,30,10,200,4','唯品会,Shop2,2026-09-08,1234,20,30,10,200,4'].join('\n'));
  const a=r.rows.filter(o=>o.table==='E01');
  assert.equal(a.length,4);
  assert.deepEqual(a.map(o=>o.link?.款号),['P01',undefined,undefined,undefined]);
  assert.equal(a[0].values.成交件数,'10');
  assert.equal(a[0].values.成交人数,'4');
  assert.equal(a[0].values.成交金额,'200');
});

test('多品牌不跨批混用，不能把含个人维度的明细当汇总，禁止借改表种跨分区',async()=>{
  const h='品牌,款号,SKU,颜色,尺码\n';
  await assert.rejects(clean(h+'A,K,X,青,M\nB,K,Y,青,S'),/第 3 行有多个品牌/);
  await assert.rejects(clean(h+'A,K,X,青,M',h+'B,K,Y,青,S'),/多个品牌/);
  assert.equal((await clean(h+'A,K,X,青,M',h+'A,K,Y,青,S')).stats.ok,2);
  for(const [id,personal] of [['I02','会员卡号'],['X02','应聘人姓名'],['X03','工号'],['O02','Customer ID'],['R03','收货地址'],['E01','用户ID']]){
    const [head,row]=Papa.parse(one(id)).data;
    const [a,p]=await plan(csv([[...head,personal],[...row,'PERSON_SECRET']]));
    assert.match(st.verify(a[0],p.F01S01).join(''),/个人或订单明细/,id);
    assert.doesNotMatch(JSON.stringify(st.examplesFor(a[0],p.F01S01,st.headersOf(a[0],0))),/PERSON_SECRET/);
  }
  const [a]=await plan('款号,SKU,颜色,尺码,新增简历数,面试人数,入职人数\nK,X,灰,M,12,5,3');
  const cross=st.auto(a[0],0,'B02');
  assert.match(st.verify(a[0],cross).join(''),/不能跨区/);
  assert.ok(st.examplesFor(a[0],cross,st.headersOf(a[0],0)).every(x=>!x||x==='受限列'));
});

test('业务校验按来源区分抽样、批量、数量、金额、时间与档差，异常不静默放行',async()=>{
  for(const [id,change,rx] of [
    ['G01',{实际值:'1%',指标单位:'件'},/数值/],['M06',{可订金额:'75'},/订货预算/],
    ['X03',{通过人数:'2'},/通过人数/],['I01',{同步模式:'逐行',写入行数:'2'},/读写数量/],
    ['W01',{调入仓:'CA01'},/相同/],['W02',{调入总数:'2'},/调入数量/],
    ['O01',{渠道可售:'4'},/现货/],['O02',{币种:'$'},/币种/],['O02',{净销售额:'41'},/原币/],
    ['T01',{样板状态:'未封样'},/封样日期/],['T02',{目标尺寸:'49'},/档差/],['T02',{单位:'件'},/尺寸单位/],
    ['Q01',{完工数量:'2'},/完工/],['Q02',{样本不合格数:'5'},/抽检/],['Q02',{合格数:'2'},/合格/],
    ['Q03',{合格数:'3'},/工序/],['R01',{净销售件数:'10'},/净售/],['R03',{已履约单数:'5'},/履约/],
    ['E01',{商品访客数:'3'},/浏览/],['E01',{商品浏览量:'2.2'},/数值/],['M07',{订货件数:'-1'},/数值/]
  ]){
    const r=await clean(sample(id,change));
    assert.equal(r.stats.hold,1,id+' '+JSON.stringify(change));
    assert.match(r.rows[0].errors.join(''),rx,id);
  }
});

test('跨境库存不把待写值、可售、在途或海外渠道 SKU 当当前现货和本地 SKU',async()=>{
  const csv='Handle,Option1 Value,Location,Available (not editable),On hand (new)\ncoat,Blue,Warehouse,6,9';
  const [a,p]=await plan(csv);
  const v=p.F01S01;
  assert.equal(v.table,'O01');
  assert.equal(v.map.当前现货,undefined);
  for(const n of [3,4]){
    v.map.当前现货=n;
    assert.match(st.verify(a[0],v).join(''),/现货/);
  }
  const r=await clean('款号,SKU,颜色,尺码\nA,PRODUCT-B,蓝,M',
    'Handle,SKU,Location,On hand (current),On hand (new)\ncoat,PRODUCT-B,Warehouse,18,200');
  assert.equal(r.rows[1].values.当前现货,'18');
  assert.equal(r.rows[1].link,undefined);
});

test('中文与海外导出兼容 UTF-16 TSV、Excel sep 指令、分号 CSV 以及逗号和跨行引号',async()=>{
  const base=[['门店编码','营业日期','规格编码','净售件数','净销售金额'],['S','2026-06-08','014R','6','1,200.50']];
  const as=delimiter=>Papa.unparse(base,{delimiter});
  for(const data of [file(Buffer.from('\ufeff'+as('\t'),'utf16le'),'a.tsv'),as(','),as(';'),'sep=;\r\n'+as(';')]){
    const r=await clean(data);
    assert.equal(r.stats.ok,1);
    assert.equal(r.rows[0].values.商品净销售金额,'1200.50');
    assert.equal(r.rows[0].line,typeof data==='string'&&data.startsWith('sep=')?3:2);
  }
  const r=await clean('款号,评审时间,版次,结果,原因\nX,2026-06-01 12:00:00,1,通过,"领口;秀气;利落\n保留,刺绣"');
  assert.equal(r.rows[0].values.原因,'领口;秀气;利落\n保留,刺绣');
});

test('合计进待核、分页表头排除、相同明细折叠，行数守恒',async()=>{
  const h='门店,日期,SKU,净售件数',row='店甲,2026-06-08,S-A,0';
  const r=await clean([h,row,h,row,'合计,2026-06-08,总计,0'].join('\n'));
  assert.deepEqual([r.stats.read,r.stats.ok,r.stats.hold,r.stats.skip,r.stats.dupe],[4,1,1,1,1]);
});

test('经营目标仅在明确百分单位时还原 Excel 百分格式，保留源单元格含义',async()=>{
  function target(unit){
    const b=XLSX.utils.book_new();
    const t=XLSX.utils.aoa_to_sheet([['考核期间','事业部','考核指标','计量单位','目标数','实绩'],['2026-08','一部','售罄率',unit,0.615,0.628]]);
    t.E2.z='0.0%';t.F2.z='0.0%';
    XLSX.utils.book_append_sheet(b,t,'进度表');
    return file(XLSX.write(b,{type:'buffer',bookType:'xlsx'}),'绩效汇总.xlsx');
  }
  const ok=await clean(target('%'));
  assert.equal(ok.rows[0].values.目标值,'61.5');
  assert.equal(ok.rows[0].values.实际值,'62.8');
  const wrong=await clean(target('件'));
  assert.equal(wrong.stats.hold,1);
  assert.match(wrong.rows[0].errors.join(''),/百分/);
});

test('国标号型及带码字的列可展开，未标单位的裸数字列不会当作尺码',async()=>{
  for(const sizes of ['155/80A,160/84A,165/88A','S(155/80A),M(160/84A),L(165/88A)','28码,29码,30码']){
    const r=await clean(matrix.replace('S,M,L',sizes));
    assert.equal(r.stats.ok,3);
    assert.deepEqual(r.rows.map(x=>x.values.尺码),sizes.split(','));
  }
  const [parts]=await plan(matrix.replace('S,M,L','1,2,3'));
  assert.equal(parts[0].layout,undefined);
});

test('同单调拨和同店同日同色码的不同口径只提示，不叠加也不代改原值',async()=>{
  const inputs=['调拨单号,调出仓,调入仓,SKU编码,调拨数量,单位\nT1,W1,W2,A,3,件\nT1,W1,W2,B,2,件',
    '调拨单号,调出仓,调入仓,申请调拨总数\nT1,W1,W2,6',
    '门店,日期,SKU,销售数量,退货数量\nS1,2026-09-08,P1,10,1',
    '门店,日期,SKU,净售件数\nS1,2026-09-08,P1,8'];
  const r=await clean(...inputs);
  assert.equal(r.stats.ok,5);
  assert.match(r.rows[2].notes.join(' '),/不能重复合计.*有差异/);
  assert.equal(r.rows[2].values.申请调拨总数,'6');
  for(const v of r.rows.slice(-2))assert.match(v.notes.join(' '),/件数不平/);
  const same=await clean(...inputs.map(s=>s.replace(/,6$/,',5').replace(/,8$/,',9')));
  assert.doesNotMatch(same.rows[2].notes.join(' '),/有差异/);
  for(const v of same.rows.slice(-2))assert.match(v.notes.join(' '),/勿重复合计/);
  const diff=await clean(inputs[2],inputs[3].replace('S1','S2'));
  for(const v of diff.rows)assert.doesNotMatch(v.notes.join(' '),/同店同日/);
});

test('订货横表带品牌、款名、季节和门店时保留原值及每个尺码的实际列号',async()=>{
  const data='订货单编号,款式编码,颜色名称,门店名称,品牌,季节,款式名称,S,M,L,合计\nDH19,00019,白色,门店3,示范,秋,衬衣,2,3,6,11';
  const r=await clean(data);
  assert.equal(r.stats.ok,3);
  assert.deepEqual(r.rows.map(o=>o.id),['F01S01-2-C8','F01S01-2-C9','F01S01-2-C10']);
  for(const {values:v} of r.rows)
    assert.deepEqual([v.款号,v.门店代号,v.品牌,v.款名,v.季节],['00019','门店3','示范','衬衣','秋']);
  await assert.rejects(()=>plan(data.replace('季节','品牌名')),/重名或同义/);
});

test('部门表回存款式库只含普通分区，分码行可追溯，重跑不会二次入库',async()=>{
  const [a,p]=await plan(...books);
  const lib=st.registry.empty(ctx.scope);
  const {result}=await st.organize(a,p,{...ctx,book:lib});
  const ev=st.registry.buildEvent(lib,result,a,p);
  assert.equal(ev.rows.length,31);
  assert.equal(ev.meta.sources.length,26);
  st.registry.replay(lib,ev);
  st.registry.rebuild(lib);
  assert.equal(lib.cards.size,1);
  const sizes=[...lib.rows.values()].filter(x=>x.table==='M07');
  assert.equal(sizes.length,3);
  assert.ok(sizes.every(o=>/-C[567]$/.test(o.id)));
  assert.equal(st.registry.buildEvent(lib,result,a,p).changed,false);
});
