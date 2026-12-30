'use strict';
// 交付表使用显式文本单元格。边写行边压缩，避免同时建立几百万个 SheetJS 单元格和一份巨大的 XML 字符串。
function createReviewWorkbook(fflate,notify=()=>{},writeChunk){
  const {Zip,ZipDeflate}=fflate;
  const enc=new TextEncoder(),pieces=[],names=[],destinations=[];
  let textColumns=false;
  // fflate 依次送出局部头、数据、描述符，最后一块是中央目录。流式导出只暂留核对所需的头尾。
  let offset=0,entry,directory;
  const boundaries=new Map();
  const archive=new Zip((err,b,final)=>{
    if(err)throw err;
    if(!writeChunk){pieces.push(b);return}
    if(offset+b.length>=2**32)throw Error('工作簿超过普通 ZIP 大小，请分批。');
    if(final){directory=b;return}
    if(!entry.head)entry.head=b;
    entry.tail=b;
    entry.end=offset+=b.length;
    writeChunk(b);
  });
  const decl='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const doc='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const rel='http://schemas.openxmlformats.org/package/2006/relationships';
  const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const type='application/vnd.openxmlformats-officedocument.spreadsheetml.';
  const clean=s=>String(s).replace(/_x[0-9a-f]{4}_/gi,x=>'_x005F_'+x.slice(1))
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/\r/g,'&#13;');
  const col=n=>n>26?col(Math.floor((n-1)/26))+String.fromCharCode(65+(n-1)%26):String.fromCharCode(64+n);
  const drawings=[],media=new Map();
  function file(path,binary=false){
    // 图片沿用无压缩 DEFLATE，兼容不识别 STORE 数据描述符的表格读取器。
    const sink=new ZipDeflate(path,{level:binary?0:4});
    sink.mtime=new Date(2000,0,1);
    if(writeChunk){entry={};boundaries.set(offset,entry)}
    archive.add(sink);
    return (s,done=true)=>sink.push(binary?s:enc.encode(s),done);
  }
  const relationships=lines=>decl+'<Relationships xmlns="'+rel+'">'+lines.map(([kind,target],i)=>
    '<Relationship Id="rId'+(i+1)+'" Type="'+doc+'/'+kind+'" Target="'+target+'"/>').join('')+'</Relationships>';
  // 每个位置直接对应一行，重复的图片对象只存一份。关系和名称由程序生成，不复用原工作簿的外部路径。
  function drawPictures(number,pictures,box){
    const nsDrawing='http://schemas.openxmlformats.org/drawingml/2006/';
    const refs=[],seen=new Map(),name='drawing'+number+'.xml';
    drawings.push(name);
    file('xl/worksheets/_rels/sheet'+number+'.xml.rels')(relationships([['drawing','../drawings/'+name]]));
    for(const {image} of pictures){
      if(!media.has(image)){
        const path='picture'+(media.size+1)+'.'+image.ext;
        media.set(image,path);
        const bytes=image.readBytes?image.readBytes():image.bytes;
        if(!(bytes instanceof Uint8Array)||!bytes.length||image.readBytes&&bytes.length!==image.length)
          throw Error('图片读取不完整，已取消交付。');
        file('xl/media/'+path,true)(bytes);
      }
      if(!seen.has(image))seen.set(image,refs.push(['image','../media/'+media.get(image)]));
    }
    file('xl/drawings/_rels/'+name+'.rels')(relationships(refs));
    const write=file('xl/drawings/'+name);
    let xml=decl+'<xdr:wsDr xmlns:xdr="'+nsDrawing+'spreadsheetDrawing" xmlns:a="'+nsDrawing+'main" xmlns:r="'+doc+'">';
    let i=0;
    for(const {row,column,image} of pictures){
      const scale=(box-12)/Math.max(image.width,image.height);
      const w=Math.max(1,Math.round(image.width*scale)),h=Math.max(1,Math.round(image.height*scale));
      const extent=' cx="'+(w*9525)+'" cy="'+(h*9525)+'"';
      xml+='<xdr:oneCellAnchor><xdr:from><xdr:col>'+(column-1)+'</xdr:col><xdr:colOff>'+Math.floor((box-w)/2)*9525+'</xdr:colOff>'+
        '<xdr:row>'+(row-1)+'</xdr:row><xdr:rowOff>'+Math.floor((box-h)/2)*9525+'</xdr:rowOff></xdr:from><xdr:ext'+extent+'/>'+
        '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="'+(++i)+'" name="Picture '+i+'"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>'+
        '<xdr:blipFill><a:blip r:embed="rId'+seen.get(image)+'"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>'+
        '<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext'+extent+'/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>'+
        '<xdr:clientData/></xdr:oneCellAnchor>';
      if(xml.length>262144){write(xml,false);xml=''}
    }
    write(xml+'</xdr:wsDr>');
  }
  // 出口只接受程序生成的表名和行号。只写工作簿内部定位，不创建外链或公式。
  function sheet(name,rows,widths=[],links=[],stylePicker=false,asText=[],pictures=[],tagLayout=false){
    const header=rows[0],max=header.length,lead=name==='使用说明';
    const photoRows=new Set(),positions=new Set();
    for(const {row,column,image} of pictures){
      if(!Number.isInteger(row)||row<2||row>rows.length||positions.has(row+'/'+column)||!Number.isInteger(column)||column<1||column>max||
        !image||!['jpg','png'].includes(image.ext)||(typeof image.readBytes==='function'?
          !Number.isSafeInteger(image.length)||image.length<=0:!(image.bytes instanceof Uint8Array)||!image.bytes.length)||
        ![image.width,image.height].every(x=>Number.isSafeInteger(x)&&x>0&&x<100000))
        throw Error('工作表图片或行列位置有误。');
      photoRows.add(row);positions.add(row+'/'+column);
    }
    const box=tagLayout?180:120;
    const wrapped=lead||name==='问题汇总';
    const template=stylePicker==='template';
    const numbering=name==='编号核对'&&header.at(-1)==='核对标识';
    if(stylePicker&&(header[4]!=='款式标签'||(template?header[3]!=='设计人':stylePicker!==true||header.at(-1)!=='任务校验'||rows.length<2)))
      throw Error('打标表列不完整。');
    textColumns||=template||numbering||asText.length>0;
    const places=new Map();
    for(const {row,column=1,target,line=1} of links){
      if(!Number.isInteger(row)||row<2||row>rows.length||!Number.isInteger(column)||column<1||column>max||
        !rows[row-1][column-1]||!Number.isInteger(line)||line<1||typeof target!=='string'||
        target.length>31||!/^[\p{L}\d_.-]+(?: [\p{L}\d_.-]+)*$/u.test(target))throw Error('核对表中有无效的工作表定位。');
      const cell=col(column)+row;
      if(places.has(cell))throw Error('核对表中有重复定位。');
      places.set(cell,`'${target}'!A${line}`);
      destinations.push({target,line});
    }
    const cols=header.map((_,i)=>col(i+1)),range='A1:'+cols.at(-1)+rows.length;
    names.push({name,count:rows.length});
    const flush=file('xl/worksheets/sheet'+names.length+'.xml');
    let xml=decl+'<worksheet xmlns="'+ns+'"><dimension ref="'+range+'"/><sheetViews><sheetView workbookViewId="0">'+
      (lead?'':tagLayout?'<pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/>':'<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>')+'</sheetView></sheetViews>'+
      '<sheetFormatPr defaultRowHeight="20"/><cols>'+header.map((v,i)=>{
        const w=widths[i]||(/原因|摘要|口径|答复|任务|解释|原话/.test(v)?40:21);
        return '<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"'+(template&&i<2||numbering&&[10,11,12].includes(i)||asText.includes(i)?' style="4"':(stylePicker===true||numbering)&&i===header.length-1?' hidden="1"':'')+'/>';
      }).join('')+'</cols><sheetData>';
    for(let i=0;i<rows.length;i++){
      const row=rows[i],n=i+1;
      let height=photoRows.has(n)?box*.75:tagLayout&&i?55:0;
      if(wrapped&&i){
        const lines=row.reduce((m,v,j)=>{
          const len=String(v??'').replace(/[^\u0000-\u007f]/g,'XX').length;
          return Math.max(m,Math.ceil(len/Math.max(8,(widths[j]||21)-4)));
        },1);
        height=Math.min(138,lines*18+10);
      }
      xml+='<row r="'+n+'"'+(!i?' ht="30" customHeight="1"':height?' ht="'+height+'" customHeight="1"':'')+'>';
      for(let j=0;j<max;j++){
        const v=row[j];
        if(v==null||v==='')continue;
        const addr=cols[j]+n;
        const style=!i?' s="1"':places.size&&places.has(addr)?' s="2"':wrapped||tagLayout?' s="3"':'';
        if(typeof v==='number')xml+='<c r="'+addr+'"'+style+'><v>'+v+'</v></c>';
        else xml+='<c r="'+addr+'"'+style+' t="inlineStr"><is><t xml:space="preserve">'+clean(v)+'</t></is></c>';
      }
      xml+='</row>';
      if(xml.length>=262144){
        flush(xml,false);xml='';
        notify('写入 '+name,n,rows.length);
      }
    }
    const anchors=places.size?'<hyperlinks>'+[...places].map(([ref,location])=>
      '<hyperlink ref="'+ref+'" location="'+clean(location)+'"/>').join('')+'</hyperlinks>':'';
    // 只写固定枚举。允许 WPS 或 Excel 用顿号输入多项，交回时会再次校验。
    const menu=stylePicker?'<dataValidations count="1"><dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="0" promptTitle="款式标签" prompt="下拉选择，多个特征用顿号隔开" sqref="E2:E'+(template?180001:rows.length)+'"><formula1>"基础款,图案款,质感款,结构款"</formula1></dataValidation></dataValidations>':'';
    const rolePicker=stylePicker===true&&name==='打标任务'&&header[3]==='款式角色'?
      menu.replace('count="1"','count="2"').replace('</dataValidations>','<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="D2:D'+rows.length+'"><formula1>"引流款,动销款,利润款"</formula1></dataValidation></dataValidations>'):menu;
    const drawing=pictures.length?'<drawing xmlns:r="'+doc+'" r:id="rId1"/>':'';
    flush(xml+'</sheetData>'+(!lead&&rows.length>1?'<autoFilter ref="'+range+'"/>':'')+rolePicker+anchors+drawing+'</worksheet>');
    if(pictures.length)drawPictures(names.length,pictures,box);
  }
  function finish(){
    const lengths=new Map(names.map(({name,count})=>[name,count]));
    if(lengths.size!==names.length||destinations.some(({target,line})=>line>(lengths.get(target)||0)))
      throw Error('核对表定位不完整，未生成文件。');
    file('[Content_Types].xml')(decl+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
      '<Default Extension="xml" ContentType="application/xml"/>'+
      (drawings.length?'<Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/>':'')+
      drawings.map(n=>'<Override PartName="/xl/drawings/'+n+'" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>').join('')+
      '<Override PartName="/xl/workbook.xml" ContentType="'+type+'sheet.main+xml"/>'+
      '<Override PartName="/xl/styles.xml" ContentType="'+type+'styles+xml"/>'+
      names.map((n,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="'+type+'worksheet+xml"/>').join('')+'</Types>');
    file('_rels/.rels')(relationships([['officeDocument','xl/workbook.xml']]));
    file('xl/workbook.xml')(decl+'<workbook xmlns="'+ns+'" xmlns:r="'+doc+'"><sheets>'+
      names.map(({name},i)=>'<sheet name="'+clean(name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>');
    file('xl/_rels/workbook.xml.rels')(relationships([...names.map((n,i)=>['worksheet','worksheets/sheet'+(i+1)+'.xml']),['styles','styles.xml']]));
    file('xl/styles.xml')(decl+'<styleSheet xmlns="'+ns+'">'+
      '<fonts count="3"><font><sz val="11"/><name val="微软雅黑"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="微软雅黑"/></font>'+
      '<font><u/><sz val="11"/><color rgb="FF14567C"/><name val="微软雅黑"/></font></fonts>'+
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'+
      '<fill><patternFill patternType="solid"><fgColor rgb="FF191919"/><bgColor indexed="64"/></patternFill></fill></fills>'+
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'+
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
      '<cellXfs count="'+(textColumns?5:4)+'"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'+
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>'+
      '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'+
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'+
      (textColumns?'<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>':'')+'</cellXfs>'+
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
    archive.end();
    const result=writeChunk?directory:new Uint8Array(pieces.reduce((n,b)=>n+b.length,0));
    let off=0;
    for(const b of pieces){result.set(b,off);off+=b.length}
    // fflate 0.8.4 流式写入在局部头设置位 3（数据描述符），中央目录可能只保留压缩级别。
    // 只检查本函数刚生成的单盘、无注释、非 ZIP64 工作簿，绝不改动或放宽外部文件的校验。
    const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
    const data=view(result),end=result.length-22;
    const u16=i=>data.getUint16(i,true),u32=i=>data.getUint32(i,true);
    const must=b=>{if(!b)throw Error('生成的核对表结构有误，已取消交付。')};
    must(u32(end)===0x06054b50&&u16(end+20)===0&&u16(end+10)===names.length+5+drawings.length*3+media.size);
    let cursor=u32(end+16)-offset;
    must(cursor>=0&&(!writeChunk||cursor===0&&boundaries.size===u16(end+10)));
    for(let i=0;i<u16(end+10);i++){
      must(u32(cursor)===0x02014b50);
      const local=u32(cursor+42);
      const part=writeChunk?boundaries.get(local):null;
      must(!writeChunk||part&&part.head.length>=30&&part.tail.length===16);
      const head=part?view(part.head):data,base=part?0:local;
      must(head.getUint32(base,true)===0x04034b50);
      const flag=head.getUint16(base+6,true);
      must((flag|8)===(u16(cursor+8)|8));
      if(flag&8){
        const tail=local+30+head.getUint16(base+26,true)+head.getUint16(base+28,true)+u32(cursor+20);
        must(!part||tail+16===part.end);
        const descriptor=part?view(part.tail):data;
        const word=i=>descriptor.getUint32((part?0:tail)+i,true);
        must(word(0)===0x08074b50&&word(4)===u32(cursor+16)&&word(8)===u32(cursor+20)&&word(12)===u32(cursor+24));
      }
      data.setUint16(cursor+8,flag,true);
      cursor+=46+u16(cursor+28)+u16(cursor+30)+u16(cursor+32);
    }
    must(cursor===end);
    if(writeChunk){writeChunk(result);return}
    return result;
  }
  // 设计师任务保留 D、E 两列供填写，任务校验仍在隐藏的最后一列。每个款号只占一行。
  function tagSheet(rows,widths,photos,task=false){
    const limit=6,at=task?5:3;
    if(rows.length!==photos.length+1)throw Error('图片与打标款数不一致。');
    const count=photos.reduce((n,p)=>Math.max(n,Math.min(limit,p.images.length)),1);
    const titles=Array.from({length:count},(_,i)=>'款图 '+(i+1));
    const main=[],extra=[],more=[['款号','图片序号',...titles]];
    const data=rows.map((raw,i)=>{
      const cells=raw.slice();
      if(!i){cells.splice(at,0,...titles);return cells}
      const {images,note}=photos[i-1],slots=Array(count).fill('');
      if(!images.length)slots[0]=note||'暂无图片';
      const hint=[images.length>limit?'另有 '+(images.length-limit)+' 张见「更多款图」':'',images.length&&note].filter(Boolean).join('，');
      if(hint){
        if(task)cells[2]+=' · '+hint;
        else cells[5]=[cells[5],hint].filter(Boolean).join(' · ');
      }
      cells.splice(at,0,...slots);
      for(let j=0;j<images.length;j++){
        if(j<limit)main.push({row:i+1,column:at+j+1,image:images[j]});
        else{
          if(j%limit===0)more.push([raw[0],(j+1)+'–'+Math.min(images.length,j+limit),...Array(limit).fill('')]);
          extra.push({row:more.length,column:3+j%limit,image:images[j]});
        }
      }
      return cells;
    });
    const sizes=widths.slice();sizes.splice(at,0,...Array(count).fill(27));
    sheet(task?'打标任务':'款式打标',data,sizes,[],task,[0],main,true);
    if(extra.length)sheet('更多款图',more,[24,16,...Array(limit).fill(27)],[],false,[0],extra,true);
  }
  return {sheet,tagSheet,finish};
}
if(typeof module!=='undefined')module.exports={createReviewWorkbook};
