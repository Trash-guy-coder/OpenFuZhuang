import test from 'node:test';
import assert from 'node:assert/strict';
import {fflate,unzip,XLSX,studio as st} from '../工作台/node.mjs';
import {createReviewWorkbook} from '../工作台/xlsx-output.js';
import {fixtures,demoWorkbook,sampleImage} from './示例/七家ERP多图虚构导出.mjs';
import {inspectErpFile,prepareErpFile} from './erp-file.mjs';
import {includeErpPictures,picturePage} from './erp-pictures.mjs';
import {erpWorkbook} from './erp-export.mjs';
import {reportWorkbook} from './report-workbook.mjs';
import {erpNames} from './report-sources.mjs';
import {digest} from './office-values.mjs';
const clock=()=>Date.UTC(2026,11,25,4);
const book=b=>XLSX.read(b,{type:'buffer'});
const matrix=(wb,k)=>XLSX.utils.sheet_to_json(wb.Sheets[k],{header:1,defval:''});
const media=b=>Object.entries(unzip(b)).filter(([k])=>k.startsWith('xl/media/'));
const encode=s=>Buffer.from(s);
async function parse(data,id='jackyun',selected){
  const csv=typeof data==='string';
  const file=await inspectErpFile(id,csv?'csv':'xlsx',csv?encode(data):data,clock);
  const v=prepareErpFile(file,selected,clock);
  return {v,file,result:file.result};
}
function input(rows,pics=[],secondary){
  const w=createReviewWorkbook(fflate);
  w.sheet('商品',rows,[],[],false,[],pics.map(([row,column,image=sampleImage(0,0)])=>({row,column,image})));
  if(secondary)w.sheet(...secondary);
  return Buffer.from(w.finish());
}
function change(bytes,fn){
  const zip=unzip(bytes);
  const edit=(k,transform)=>{zip[k]=encode(transform(Buffer.from(zip[k]).toString()))};
  fn(zip,edit);
  return Buffer.from(fflate.zipSync(zip));
}
const header=['款号','SKU编码','颜色','尺码','主图','细节图'];
const a=['A','0001','红','M','',''],b=['B','0002','蓝','S','',''];
for(const id of Object.keys(fixtures)){
  test(erpNames[id]+' · 三表识别和清洗，九处图片对应两色三码，跳回证据行',async()=>{
    const bytes=demoWorkbook(id);
    for(const from of [id,'local','other']){
      const {v,result,file}=await parse(bytes,from);
      assert.equal(file.provider,id);
      assert.deepEqual(v.sheets.map(s=>s.table),['B02','M01','ERP-SKU']);
      assert.deepEqual([v.read,v.kept,v.held,v.folded,v.excluded,v.nonData],[9,7,1,1,0,1]);
      assert.deepEqual([v.skuChecks.matched,v.skuChecks.conflict,v.skuChecks.unmatched],[3,1,1]);
      assert.equal(result.list[4].status,'hold');
      assert.equal(result.list[5].values.库存量,'0');
      const p=v.pictures;
      assert.deepEqual([p.bound,p.unique,p.styles,p.skus,p.links,p.saved],[9,6,1,3,1,0]);
      assert.deepEqual(result.pictureBindings.map(r=>r.photos.length),[3,3,3]);
      assert.equal(new Set(result.pictureBindings.map(r=>r.color)).size,2);
      assert.equal(result.photos[0].hash,result.photos[3].hash);
      assert.notEqual(result.photos[0].hash,result.photos[6].hash);
      assert.notEqual(result.photos[0].sku,result.photos[3].sku);
      assert.equal(result.photos[9].note,'只记录链接所在位置，未下载');
      assert.doesNotMatch(JSON.stringify([result,v]),/example\.invalid|data:image|base64|virtual-photo/);
      if(from!==id)continue;
      const pg=picturePage(result,0);
      assert.deepEqual(pg.choices.map(x=>x.offset),[0,3,6]);
      assert.equal(pg.items.length,3);
      assert.equal(picturePage(result,2).items.length,1);
      const bare=reportWorkbook(result);
      assert.equal(media(bare).length,0);
      assert.match(book(bare).Sheets.款式图册.E2.v,/^仅索引/);
      includeErpPictures(result,true);
      const x=reportWorkbook(result),wb=book(x);
      assert.deepEqual(new Set(media(x).map(([,buf])=>digest(buf))),new Set(result.photos.filter(x=>x.hash).map(x=>x.hash)));
      assert.equal(media(x).length,6);
      assert.equal(wb.Sheets.商品色码表.A4.l.Target,"#'款式图册'!A2");
      assert.equal(wb.Sheets.商品色码表.B4.l.Target,"#'款式图册'!A4");
      assert.equal(wb.Sheets.库存快照.C2.l.Target,"#'款式图册'!A2");
      assert.equal(wb.Sheets.库存快照.C3.l,undefined);
      assert.equal(wb.Sheets.单品销售汇总.C2.l.Target,"#'款式图册'!A3");
      assert.equal(wb.Sheets.款式图册.I3.l.Target,"#'商品图片'!A6");
      assert.equal(wb.Sheets.商品图片.A6.l.Target,"#'款式图册'!A3");
      assert.equal(wb.Sheets.商品图片.B6.l.Target,"#'原行去向'!A3");
      assert.equal(wb.Sheets.商品图片.A11.l,undefined);
      assert.deepEqual(matrix(wb,'款式图册').slice(1).map(r=>r.slice(0,4)),matrix(wb,'商品色码表').slice(1));
      const parts=await st.loadBatch([{name:'output.xlsx',blob:new Blob([x])}]);
      const album=parts.find(s=>s.sheetLabel==='款式图册');
      assert.equal(album.pics.length,9);
      const plan=st.defaults(parts)[album.id];
      assert.equal(plan.use,false);
      assert.match(st.verify(album,{...plan,use:true})[0],/仅供核对/);
      assert.equal(parts[0].data[1].c[1],result.photos[0].sku);
      for(const pic of album.pics){
        const r=result.photos[(pic.n-2)*3+pic.col-4];
        assert.equal(pic.bindingIssue,undefined);
        assert.equal(r.hash,digest(await pic.asset.read()));
        assert.equal(r.sku,album.data[pic.n-1].c[1]);
      }
      for(const [k,buf] of Object.entries(unzip(x)))if(/\.(?:rels|xml)$/.test(k))
        assert.doesNotMatch(Buffer.from(buf).toString(),/TargetMode="External"|example\.invalid|virtual-photo/);
      assert.equal(prepareErpFile(file,[2,3]).pictures,undefined);
      assert.throws(()=>includeErpPictures(file.result,true));
      const only=prepareErpFile(file,[1]);
      assert.equal(only.pictures.saved,0);
      assert.equal(file.result.run.report,'B02');
      includeErpPictures(file.result,true);
      const single=erpWorkbook(file.result);
      assert.equal(media(single).length,6);
      assert.equal(book(single).Sheets.商品色码表.B3.l.Target,"#'款式图册'!A3");
    }
  });
}

test('同图跨款不串色，四图同款自动续行，空款、重复 SKU 不写图册',async()=>{
  const rows=[header,a,b,['','0003','白','L','',''],['C','0004','蓝','XL','',''],['D','0004','蓝','XL','','']];
  const {v,result}=await parse(input(rows,[[2,5],[3,5],[4,5],[5,5],[6,5]]));
  assert.deepEqual([v.kept,v.held,v.pictures.bound,v.pictures.unbound,v.pictures.unique],[2,3,2,3,1]);
  assert.deepEqual(result.pictureBindings.map(g=>[g.style,g.sku,g.photos]),[['A','0001',['P00001']],['B','0002',['P00002']]]);
  assert.equal(picturePage(result,0).items.length,1);
  assert.equal(picturePage(result,2).items[0].style,'');
  includeErpPictures(result,true);
  const out=erpWorkbook(result);
  assert.equal(media(out).length,1);
  assert.equal(book(out).Sheets.商品图片.A4.l,undefined);
  assert.equal(book(out).Sheets.商品图片.B4.l.Target,"#'原行去向'!A4");
  const next=await parse(input([[...header,'细节图2','反面图'],[...a,'','']],[5,6,7,8].map(n=>[2,n,sampleImage(n%4,1)])));
  assert.equal(next.v.pictures.bound,4);
  assert.equal(next.result.photos.at(-1).albumLine,3);
  assert.equal(next.result.photos.at(-1).albumSlot,1);
  next.result.photos[0].style='B';
  assert.throws(()=>erpWorkbook(next.result),/图片与本批/);
});
test('销售图只挂已查到的商品 SKU，撤掉商品表后原绑定消失',async()=>{
  const sales=[['店铺编号','销售日期','规格编号','销售数量','主图'],['店A','2026-11-18','0002',3,''],['店A','2026-11-18','0003',1,'']];
  const {result,file,v}=await parse(input([header,a,b],[],['销售',sales,[],[],false,[],
    [{row:2,column:5,image:sampleImage(0,1)},{row:3,column:5,image:sampleImage(1,1)}]]));
  assert.deepEqual([v.pictures.bound,v.pictures.unbound],[1,1]);
  assert.equal(result.photos[0].proof,'表 1 · 原行 3');
  assert.equal(result.photos[0].position,'表 2 · 原行 2');
  assert.deepEqual([result.photos[0].style,result.photos[0].size],['B','S']);
  assert.equal(result.photos[1].style,undefined);
  assert.equal(prepareErpFile(file,[2]).pictures.bound,0);
  assert.equal(file.result.pictureBindings,undefined);
  assert.throws(()=>includeErpPictures(file.result,true));
});
test('浮动图跨行、未知图片列、损坏 PNG、图片公式缺文件均不自动绑定',async()=>{
  const raw=input([header,a,b],[[2,5]]);
  const altered=[
    change(raw,(_,edit)=>edit('xl/drawings/drawing1.xml',s=>s.replace(/cy="\d+"/,'cy="3000000"'))),
    change(raw,(_,edit)=>edit('xl/drawings/drawing1.xml',s=>s.replaceAll('oneCellAnchor','twoCellAnchor')
      .replace('</xdr:from>','</xdr:from><xdr:to><xdr:row>2</xdr:row><xdr:rowOff>99</xdr:rowOff></xdr:to>'))),
    input([header,a],[[2,4]]),
    change(raw,z=>{z['xl/media/picture1.png'][61]^=1}),
    input([header,[...a.slice(0,4),'=DISPIMG("lost",1)','']])
  ];
  for(const buf of altered){
    const {v,result}=await parse(buf);
    assert.deepEqual([v.pictures.bound,v.pictures.unresolved,v.pictures.eligible],[0,1,0]);
    assert.equal(result.photos[0].style,undefined);
    assert.throws(()=>picturePage(result,0));
    assert.throws(()=>includeErpPictures(result,true));
    assert.equal(media(erpWorkbook(result)).length,0);
  }
});
test('WPS 图片按单元格关系定位，外部地址和缺失的引用不读取',async()=>{
  const data=input([header,[...a.slice(0,4),'=DISPIMG("picB",1)','=DISPIMG("picA",1)'],
    [...b.slice(0,4),'=DISPIMG("external",1)','=DISPIMG("lost",1)']]);
  const bytes=change(data,z=>{
    z['xl/cellimages.xml']=encode('<etc:cellImages>'+['picA','picB','external'].map((v,i)=>
      '<etc:cellImage><xdr:pic><xdr:cNvPr name="'+v+'"/><a:blip r:embed="rid'+i+'"/></xdr:pic></etc:cellImage>').join('')+'</etc:cellImages>');
    z['xl/_rels/cellimages.xml.rels']=encode('<Relationships><Relationship Id="rid0" Target="media/a.png"/><Relationship Id="rid1" Target="media/b.png"/><Relationship Id="rid2" TargetMode="External" Target="https://example.invalid/private.png"/></Relationships>');
    z['xl/media/a.png']=sampleImage(0,1).bytes;z['xl/media/b.png']=sampleImage(1,1).bytes;
  });
  const {v,result}=await parse(bytes);
  assert.deepEqual([v.pictures.bound,v.pictures.unresolved],[2,2]);
  assert.equal(result.photos[0].hash,digest(sampleImage(1,1).bytes));
  assert.equal(result.photos[0].col,'E');assert.equal(result.photos[1].col,'F');
  assert.doesNotMatch(JSON.stringify(result),/example\.invalid|private\.png|DISPIMG/);
});
test('只认明确图片列，未下载的链接和文件名仅保留位置，丢弃隐私列且禁止从这些列读取图片',async()=>{
  const h='货品编号,规格编号,货品规格名称,';
  const {v,result}=await parse(h+'主图地址,SKU图片,细节图1,pic_big\nA,0001,颜色:绿;尺码:M,https://example.invalid/secret.jpg,private.png,https://example.invalid/x,hidden.webp');
  assert.equal(v.kept,1);
  assert.deepEqual([v.pictures.links,v.pictures.filenames,v.pictures.bound],[2,2,0]);
  assert.equal(result.photos[0].style,'A');assert.equal(result.pictureBindings,undefined);
  assert.doesNotMatch(JSON.stringify(result),/example\.invalid|secret\.jpg|private\.png|hidden\.webp/);
  for(const name of ['收货地址','买家图片地址','图片地址手机','收件人','订单号','主图地址Cookie']){
    const blocked=await parse(h+name+'\nA,001,颜色:黑;尺码:M,不能收');
    if(name.includes('Cookie'))assert.equal(blocked.result,null,name);
    else{
      assert.deepEqual([blocked.v.kept,blocked.v.discarded],[1,1],name);
      assert.equal(blocked.v.pictures,undefined);
      assert.doesNotMatch(JSON.stringify([blocked.v,blocked.result]),/不能收/);
    }
  }
});
test('网店管家的条码与附加码不自动认作 SKU，管易云订单占用数不能当作已锁量',async()=>{
  const v=await parse('货品编号,条码,附加码,货品规格\nA,001,B,颜色:红;尺码:M','wdgj');
  assert.equal(v.result,null);
  const {result}=await parse('货主编号,仓库代码,库存快照时间,单位,商品代码,规格代码,数量,可销售数,订单占用数\nDEMO,W01,2026-11-18 18:00:00,件,X,0001,10,7,3','guanyi');
  const r=result.list[0];
  assert.deepEqual([r.values.库存量,r.values.可售量,r.erp.订单占有数],['10','7','3']);
  assert.ok(!r.values.已锁量&&!r.values.账面可用量);
});

test('独立款图表按本批商品表核对。只有款号时保留整款，SKU 缺失或冲突不猜色码',async()=>{
  const rows=[['款号','SKU编码','商品主图'],['A','',''],['','0002',''],['A','0002',''],['Z','',''],['','0004','']];
  const {v,file,result}=await parse(input([header,a,b,['C','0005','褐','S','','']],[],['图片',rows,[],[],false,[],
    [2,3,4,5,6].map(row=>({row,column:3,image:sampleImage((row-2)%4,1)}))]));
  assert.equal(v.read,3);assert.equal(v.sheets[1].referenceRows,5);
  assert.deepEqual([v.pictures.styles,v.pictures.skus,v.pictures.bound,v.pictures.unbound,v.pictures.withoutPhoto],[2,1,2,3,1]);
  assert.deepEqual(result.pictureBindings.map(r=>[r.style,r.sku]),[['A',''],['B','0002']]);
  assert.equal(result.photos[0].color,'');
  assert.equal(result.photos[1].proof,'表 1 · 原行 3');
  assert.equal(result.photos[2].style,undefined);
  assert.equal(result.photos[2].eligible,false);
  assert.match(result.photos[2].note,/款号不一致/);
  assert.match(result.photos[3].note,/没有通过核对的对应款号/);
  assert.match(result.photos[4].note,/唯一通过核对的对应 SKU/);
  assert.ok(!('index' in result.photos[2]));
  assert.equal(picturePage(result,0).items.length,1);
  includeErpPictures(result,true);
  const wb=book(erpWorkbook(result));
  assert.equal(wb.Sheets.商品图片.M3.l.Target,"#'原行去向'!A3");
  assert.equal(wb.Sheets.商品色码表.B2.l,undefined);
  assert.equal(wb.Sheets.商品色码表.A2.l.Target,"#'款式图册'!A2");
  assert.equal(wb.Sheets.商品色码表.B3.l.Target,"#'款式图册'!A3");
  assert.equal(wb.Sheets.商品色码表.A4.l,undefined);
  assert.equal(wb.Sheets.商品图片.B3.l,undefined);
  assert.match(prepareErpFile(file,[2]).problem,/商品档案/);
  assert.equal(file.result,null);
  assert.equal(prepareErpFile(file,[1]).pictures.bound,0);
});
test('独立图片表清除个人列，不能绕过品牌、条码或业务表校验',async()=>{
  for(const [columns,row] of [
    [['条码','主图'],['0001','']], [['客户姓名','款号','主图'],['private','A','']],
    [['款号','销售额','商品图片'],['A',100,'']],[['货号','主图'],['A','']]]){
    const {v,result}=await parse(input([header,a],[],['款图',[columns,row],[],[],false,[],
      [{row:2,column:columns.length,image:sampleImage(0,0)}]]));
    if(columns[0]==='客户姓名'){
      assert.equal(v.discarded,1);
      assert.doesNotMatch(JSON.stringify([v,result]),/客户姓名|private/);
      continue;
    }
    assert.notEqual(v.sheets[1].table,'ERP-PICTURES');
    assert.equal(result?.pictureBindings,undefined);
  }
  const {v}=await parse(input([[...header,'品牌'],[...a,'B1']],[],['图片',[['品牌','款号','主图'],['B2','A','']],[],[],false,[],
    [{row:2,column:3,image:sampleImage(0,0)}]]));
  assert.match(v.problem,/品牌/);
});
test('大量款式按组定位，同一文件重复引用只保存一份',async()=>{
  const n=1003,rows=[header],pics=[];
  for(let i=0;i<n;i++){
    rows.push(['A'+i,'SKU'+i,'红','S','','']);
    pics.push([i+2,5]);
  }
  const {v,result}=await parse(input(rows,pics));
  assert.equal(v.pictures.skus,n);
  const head=picturePage(result,0),tail=picturePage(result,1002);
  assert.equal(head.choices.length,200);
  assert.equal(head.groups.at(-1).offset,1000);
  assert.equal(tail.group,5);assert.equal(tail.selected,2);
  assert.equal(tail.items[0].sku,'SKU1002');
  includeErpPictures(result,true);
  const x=erpWorkbook(result);
  assert.equal(media(x).length,1);
  assert.equal(book(x).Sheets.商品色码表.B1004.l.Target,"#'款式图册'!A1004");
});
test('Excel 单元格内置图片按元数据关系定位，不使用文件排列顺序',async()=>{
  const data=input([header,a,b]);
  const buf=change(data,(z,edit)=>{
    edit('xl/worksheets/sheet1.xml',s=>s.replace(/(<row r="2"[^>]*>.*?)<\/row>/,'$1<c r="E2" t="e" vm="1"><v>#VALUE!</v></c></row>'));
    z['xl/metadata.xml']=encode('<metadata><metadataTypes><metadataType name="XLRICHVALUE"/></metadataTypes><futureMetadata name="XLRICHVALUE"><bk><rvb i="0"/></bk></futureMetadata><valueMetadata><bk><rc t="1" v="0"/></bk></valueMetadata></metadata>');
    z['xl/richData/rdrichvaluestructure.xml']=encode('<rvStructures><s t="_localImage"><k n="_rvRel:LocalImageIdentifier"/></s></rvStructures>');
    z['xl/richData/rdrichvalue.xml']=encode('<rvData><rv s="0"><v>1</v></rv></rvData>');
    z['xl/richData/richValueRel.xml']=encode('<richValueRels><rel r:id="rId1"/><rel r:id="rId2"/></richValueRels>');
    z['xl/richData/_rels/richValueRel.xml.rels']=encode('<Relationships><Relationship Id="rId1" Target="../media/a.png"/><Relationship Id="rId2" Target="../media/b.png"/></Relationships>');
    z['xl/media/a.png']=sampleImage(0,0).bytes;z['xl/media/b.png']=sampleImage(1,0).bytes;
  });
  const {v,result}=await parse(buf);
  assert.equal(v.pictures.bound,1);
  assert.equal(result.photos[0].kind,'Excel 单元格图');
  assert.equal(result.photos[0].hash,digest(sampleImage(1,0).bytes));
  assert.deepEqual([result.photos[0].style,result.photos[0].col],['A','E']);
});
