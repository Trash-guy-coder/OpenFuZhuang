import test from 'node:test';
import assert from 'node:assert/strict';
import {studio as st,unzip,XLSX} from '../node.mjs';
import {createReviewWorkbook} from '../xlsx-output.js';
import {fflate} from '../node.mjs';
const sample='款号,开发号,版次,评审时间,结果,已确认语音转写,波段\n001,D1,V1,20260901,未过,肩线宽,早秋\n001,D1,V2,20260903,通过,这里更合适,早秋\n,D2,V1,20260904,不过,与上一波重复,早秋\n,D3,V1,20260906,暂缓,,冬一\n,D4,V1,20260908,没说清,不能统计,冬一';
test('独立设计表也能回看波段决策，未过、无款号、未说明保留且分母只算可用评审',async()=>{
  const parts=await st.loadBatch([{name:'设计评审.csv',bytes:Buffer.from(sample)}]);
  const r=st.clean(parts,st.defaults(parts),{day:'2026-09-30',scope:'A'});
  assert.equal(r.stats.ok,4);
  assert.equal(r.review.total,4);
  assert.equal(r.review.missing,1);
  assert.equal(r.review.development,2);
  assert.equal(r.review.groups.find(g=>g.波段==='早秋'&&g.结果==='不通过').条数,2);
  const files=unzip(await st.bundle(r,'common'));
  const obj=JSON.parse(Buffer.from(files['评审回顾.json']).toString());
  assert.equal(obj.有效评审,4);
  assert.equal(obj.分组.length,3);
  assert.doesNotMatch(JSON.stringify(obj),/不能统计/);
  assert.match(JSON.stringify(obj),/肩线宽/);
  const book=XLSX.read(files['核对与标准表.xlsx']);
  assert.equal(book.Sheets['评审回顾']['!ref'].split(':')[1].slice(1),'5');
});
test('独立核对记录能追溯修正前后的值，不把隔离或排除项写进修改明细',async()=>{
  const parts=await st.loadBatch([{name:'设计评审.csv',bytes:Buffer.from(sample)}]);
  const opts={day:'2026-09-30',scope:'A',edits:{
    'F01S01-2':{set:{原因:'肩线偏宽'},reason:st.reasons[0]},'F01S01-3':{set:{原因:'排除隐私样例'},reason:st.reasons[3],skip:true}}};
  const r=st.clean(parts,st.defaults(parts),opts);
  const files=unzip(await st.bundle(r,'common'));
  const txt=Buffer.from(files['逐行核对.jsonl']).toString();
  const logs=txt.trim().split('\n').map(JSON.parse);
  assert.equal(logs[0].修正[0].原值,'肩线宽');assert.equal(logs[0].修正[0].新值,'肩线偏宽');
  assert.doesNotMatch(txt,/排除隐私样例|这里更合适|不能统计/);
});

test('交付表按普通、财务分区归纳待核和未配款，内链按各自核对表的行号定位',async()=>{
  const data=['款号,SKU编码,颜色,尺码\nA01,000111,雾蓝,S\nA01,000112,蓝,\nA01,000113,白,\nB01,000114,,S',
    '主体代号,渠道,期间,款号,版次,统计口径,净收入,成本,渠道费\nBrand,天猫,9月,B122,01,结算,546,84.10,10\nBrand,天猫,9月,B123,01,结算,546,错单位,10',
    '款号,开发号,版次,评审时间,结果,原因,波段\nA01,T01,v1,20260901,通过,配色比较清爽,秋\n,T02,v1,20260902,改后再看,颜色,冬'];
  const parts=await st.loadBatch(data.map(x=>({name:'表.csv',bytes:Buffer.from(x)})));
  const r=st.clean(parts,st.defaults(parts),{day:'2026-11-01',scope:'Brand'});
  for(const zone of ['common','finance']){
    const bytes=st.excel(r,zone),raw=unzip(bytes),book=XLSX.read(bytes);
    const rows=XLSX.utils.sheet_to_json(book.Sheets.问题汇总,{header:1}).slice(1);
    const docs=Object.entries(raw).filter(([name])=>name.endsWith('.xml')).map(([,b])=>Buffer.from(b).toString('utf8')).join('\n');
    assert.doesNotMatch(docs,/TargetMode="External"|<f[ >]|<hyperlink [^>]*r:id=|错单位/);
    assert.equal(book.SheetNames[0],'使用说明');
    if(zone==='common'){
      assert.deepEqual(rows.map(x=>[x[0],x[1],x[4],x[5]]),[
        ['待核','F01S01',2,'F01S01-3'],['待核','F01S01',1,'F01S01-5'],['可用未配款','F03S01',1,'F03S01-3']]);
      assert.match(docs,/location="'B02'!A1"/);assert.doesNotMatch(docs,/B122|M03|F02S01/);
    }else{
      assert.equal(rows.length,1);assert.equal(rows[0][5],'F02S01-3');
      assert.match(docs,/location="'M03'!A1"/);assert.doesNotMatch(docs,/B02|配色比较清爽|配款核对|F03S01/);
    }
    const xml=Buffer.from(raw['xl/worksheets/sheet2.xml']).toString('utf8');
    const targets=[...xml.matchAll(/<hyperlink ref="F(\d+)" location="'([^']+)'!A(\d+)"\/>/g)];
    assert.equal(targets.length,rows.length);
    for(const [,n,name,line] of targets)assert.equal(book.Sheets[name]['A'+line].v,rows[n-2][5]);
  }
});

test('没有待办时不增加问题表，工作簿内部定位只接受真实工作表和行号',async()=>{
  const parts=await st.loadBatch([{name:'A.csv',bytes:Buffer.from('款号,SKU编码,颜色,尺码\nA01,AA-S,雾蓝,S')}]);
  const r=st.clean(parts,st.defaults(parts),{day:'2026-11-01',scope:'A'});
  const book=XLSX.read(st.excel(r,'common'));
  assert.ok(!book.Sheets.问题汇总);
  for(const target of ['https://example.invalid','[a.xlsx]B02',"D01'!A1",'外部工作表']){
    const wb=createReviewWorkbook(fflate);
    assert.throws(()=>{wb.sheet('使用说明',[['首页'],['明细表']],[],[{row:2,target}]);wb.finish()},/定位/);
  }
  const wb=createReviewWorkbook(fflate);
  wb.sheet('使用说明',[['首页'],['明细表']],[],[{row:2,target:'使用说明',line:3}]);
  assert.throws(()=>wb.finish(),/定位/);
});

test('同一原因按来源归纳，同一行的重复问题只算一次',()=>{
  const row={part:'F01S01',table:'B02',status:'hold',errors:['缺少 尺码','缺少 尺码','需核对']};
  const groups=st.reviewGroups([{...row,id:'F01S01-2'},{...row,id:'F01S01-3',errors:['缺少 尺码']},
    {...row,id:'F02S01-2',part:'F02S01',errors:['缺少 尺码']}]);
  assert.deepEqual(groups.map(x=>[x.part,x.count,x.line]),[['F01S01',2,2],['F01S01',1,2],['F02S01',1,4]]);
});
