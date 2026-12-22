import test from 'node:test';
import assert from 'node:assert/strict';
import {planIntake,findStyleCards} from '../batch-tools.js';

function f(path){return {name:path.split('/').at(-1),webkitRelativePath:path.includes('/')?path:''}}
const names=list=>list.map(x=>x.name);

test('整夹按相对路径稳定排序，只取首层报表、首层图片包和子目录图片',()=>{
  const files=['本批/Z_评审.XLSX','本批/A_商品.csv','本批/商品款图.zip','本批/照片/JK001_正面.jpg','本批/JK003.webp',
    '本批/照片/历史表.csv','本批/合同/过年.zip','本批/配置.json','本批/款图.et','本批/笔记.docx',
    '本批/隐藏/.缓存/1.png','本批/~$商品.XLSX','本批/.DS_Store','本批/__MACOSX/JK001.png'].map(f);
  const a=planIntake(files),b=planIntake(files.toReversed());
  assert.deepEqual(a,b);
  assert.deepEqual(names(a.tables),['A_商品.csv','Z_评审.XLSX']);
  assert.deepEqual(names(a.archives),['商品款图.zip']);
  assert.deepEqual(names(a.pictures),['JK003.webp','JK001_正面.jpg']);
  assert.deepEqual(a.excluded,{nested:2,json:1,convert:1,system:4,other:1});
  assert.equal(a.folder,true);
});
test('明确选择的报表保持原始顺序，文件夹里不自动带入取数 JSON',()=>{
  const a=planIntake(['Z.csv','核对.json','ABC.xls','本批/C.tsv','本批/其他.json','本批/图/b.png'].map(f));
  assert.deepEqual(names(a.tables),['Z.csv','核对.json','ABC.xls','C.tsv']);
  assert.equal(a.excluded.json,1);
  assert.equal(a.folder,true);
  const b=planIntake(['b.webp','a.jpg','a.png'].map(f));
  assert.deepEqual(names(b.pictures),['b.webp','a.jpg','a.png']);
  assert.equal(b.folder,false);
});
test('不把目录穿越、绝对路径、太深的目录或文件过多的批次当作普通文件夹',()=>{
  for(const path of ['../a.xlsx','/x/b.xlsx','C:/x/a.jpg','本批/a/../1.png','本批/'+'a/'.repeat(14)+'1.png']){
    assert.throws(()=>planIntake([f(path)]),/目录|路径/);
  }
  assert.throws(()=>planIntake(new Array(40037).fill(f('a.png'))),/过多/);
});
test('同名表保留两份，临时锁文件不进清洗，独立拖入的不支持格式要有提示',()=>{
  const a=planIntake(['本批1/商品.xlsx','本批2/商品.xlsx','~$商品.xlsx','folder/Thumbs.db'].map(f));
  assert.equal(a.tables.length,2);
  assert.equal(a.excluded.system,2);
  assert.throws(()=>planIntake([f('A.tsv'),f('其他.pdf')]),/不支持/);
  assert.throws(()=>planIntake([f('xls.et')]),/另存/);
});
test('只预选一份办公批次中的原核对件，跳过输出表、ZIP、散图、配置与其他目录',()=>{
  const pick=paths=>planIntake(paths.map(f));
  const files=['本批/本批完成.json','本批/01_feishu_B02_核对.json','本批/02_wecom_C03_核对.json'];
  const p=pick([...files,'本批/核对与标准表.xlsx','本批/整理结果/common.zip','本批/图/01.jpg','本批/其他.json','本批/随手放的表.xlsx'].reverse());
  assert.equal(p.office.marker.name,'本批完成.json');
  assert.deepEqual(names(p.tables),['01_feishu_B02_核对.json','02_wecom_C03_核对.json']);
  assert.equal(p.archives.length+p.pictures.length,0);
  assert.throws(()=>pick(files.slice(1)),/完整/);
  assert.throws(()=>pick([files[0],files[2]]),/缺失/);
  assert.throws(()=>pick([...files,'另批/1.csv']),/一个批次/);
  assert.throws(()=>pick([...files,'本批/03_wecom_M03_核对.json']),/顺序/);
  assert.throws(()=>pick(files.map(s=>'总目录/'+s)),/进入办公取数/);
  assert.throws(()=>pick([...files,'跨批表格.xlsx']),/一个批次/);
});
test('超出前一百款仍可按 SKU 定位，保留前导零，匹配只用于查看',()=>{
  const cards=Array.from({length:180},(_,i)=>({款号:'JK-'+i,色码:[{SKU编码:'BL-'+i+'-S'}]}));
  const before=JSON.stringify(cards);
  assert.deepEqual(findStyleCards(cards,'ｂｌ-１７８-s').positions,[178]);
  assert.equal(findStyleCards(cards,'bl-178-S').target,178);
  assert.equal(findStyleCards(cards,'jk-1').target,1);
  assert.equal(findStyleCards(cards,'JK').target,null);
  assert.equal(findStyleCards(cards,' 0001 ').positions.length,0);
  assert.equal(JSON.stringify(cards),before);
});
test('款号与另一款 SKU 重号时给出所有候选，不自动跳转，图册筛选保留角度状态',()=>{
  const cards=[{款号:'001',色码:[],图片:[],图片状态:'缺图'},{款号:'002',色码:[{SKU编码:'001'}],图片:[{}],图片状态:'已配图'},{款号:'0019',色码:[]}];
  assert.deepEqual(findStyleCards(cards,'001'),{positions:[0,1,2],target:null});
  assert.deepEqual(findStyleCards(cards,'001',{album:true,filter:'已配图'}),{positions:[1],target:1});
  assert.deepEqual(findStyleCards(cards,'',{album:true}).positions,[0,1]);
  assert.equal(findStyleCards(cards,'01').target,null);
  assert.deepEqual(findStyleCards(cards,'0 01').positions,[]);
});
