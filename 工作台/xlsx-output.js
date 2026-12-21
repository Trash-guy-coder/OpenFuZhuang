'use strict';
// 交付表使用显式文本单元格。边写行边压缩，避免同时建立几百万个 SheetJS 单元格和一份巨大的 XML 字符串。
function createReviewWorkbook(fflate,notify=()=>{}){
  const {Zip,ZipDeflate}=fflate;
  const enc=new TextEncoder(),pieces=[],names=[],destinations=[];
  const archive=new Zip((err,b)=>{if(err)throw err;pieces.push(b)});
  const decl='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const doc='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const rel='http://schemas.openxmlformats.org/package/2006/relationships';
  const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const type='application/vnd.openxmlformats-officedocument.spreadsheetml.';
  const clean=s=>String(s).replace(/_x[0-9a-f]{4}_/gi,x=>'_x005F_'+x.slice(1))
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/\r/g,'&#13;');
  const col=n=>n>26?col(Math.floor((n-1)/26))+String.fromCharCode(65+(n-1)%26):String.fromCharCode(64+n);
  function file(path){
    const sink=new ZipDeflate(path,{level:4});
    sink.mtime=new Date(2000,0,1);
    archive.add(sink);
    return (s,done=true)=>sink.push(enc.encode(s),done);
  }
  // 出口只接受程序生成的表名和行号。只写工作簿内部定位，不创建外链或公式。
  function sheet(name,rows,widths=[],links=[]){
    const header=rows[0],max=header.length,lead=name==='使用说明';
    const wrapped=lead||name==='问题汇总';
    const places=new Map();
    for(const {row,column=1,target,line=1} of links){
      if(!Number.isInteger(row)||row<2||row>rows.length||!Number.isInteger(column)||column<1||column>max||
        !rows[row-1][column-1]||!Number.isInteger(line)||line<1||typeof target!=='string'||
        !/^[\p{L}\d_.-]{1,31}$/u.test(target))throw Error('核对表中有无效的工作表定位。');
      const cell=col(column)+row;
      if(places.has(cell))throw Error('核对表中有重复定位。');
      places.set(cell,`'${target}'!A${line}`);
      destinations.push({target,line});
    }
    const cols=header.map((_,i)=>col(i+1)),range='A1:'+cols.at(-1)+rows.length;
    names.push({name,count:rows.length});
    const flush=file('xl/worksheets/sheet'+names.length+'.xml');
    let xml=decl+'<worksheet xmlns="'+ns+'"><dimension ref="'+range+'"/><sheetViews><sheetView workbookViewId="0">'+
      (lead?'':'<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>')+'</sheetView></sheetViews>'+
      '<sheetFormatPr defaultRowHeight="20"/><cols>'+header.map((v,i)=>{
        const w=widths[i]||(/原因|摘要|口径|答复|任务|解释|原话/.test(v)?40:21);
        return '<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>';
      }).join('')+'</cols><sheetData>';
    for(let i=0;i<rows.length;i++){
      const row=rows[i],n=i+1;
      let height=0;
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
        const style=!i?' s="1"':places.size&&places.has(addr)?' s="2"':wrapped?' s="3"':'';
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
    flush(xml+'</sheetData>'+(!lead&&rows.length>1?'<autoFilter ref="'+range+'"/>':'')+anchors+'</worksheet>');
  }
  function finish(){
    const lengths=new Map(names.map(({name,count})=>[name,count]));
    if(lengths.size!==names.length||destinations.some(({target,line})=>line>(lengths.get(target)||0)))
      throw Error('核对表定位不完整，未生成文件。');
    file('[Content_Types].xml')(decl+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
      '<Default Extension="xml" ContentType="application/xml"/>'+
      '<Override PartName="/xl/workbook.xml" ContentType="'+type+'sheet.main+xml"/>'+
      '<Override PartName="/xl/styles.xml" ContentType="'+type+'styles+xml"/>'+
      names.map((n,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="'+type+'worksheet+xml"/>').join('')+'</Types>');
    const relationships=lines=>decl+'<Relationships xmlns="'+rel+'">'+lines.map(([kind,target],i)=>
      '<Relationship Id="rId'+(i+1)+'" Type="'+doc+'/'+kind+'" Target="'+target+'"/>').join('')+'</Relationships>';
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
      '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'+
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>'+
      '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'+
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs>'+
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
    archive.end();
    const result=new Uint8Array(pieces.reduce((n,b)=>n+b.length,0));
    let off=0;
    for(const b of pieces){result.set(b,off);off+=b.length}
    // fflate 0.8.4 流式写入在局部头设置位 3（数据描述符），中央目录可能只保留压缩级别。
    // 只检查本函数刚生成的单盘、无注释、非 ZIP64 工作簿，绝不改动或放宽外部文件的校验。
    const data=new DataView(result.buffer),end=result.length-22;
    const u16=i=>data.getUint16(i,true),u32=i=>data.getUint32(i,true);
    const must=b=>{if(!b)throw Error('生成的核对表结构有误，已取消交付。')};
    must(u32(end)===0x06054b50&&u16(end+20)===0&&u16(end+10)===names.length+5);
    let cursor=u32(end+16);
    for(let i=0;i<u16(end+10);i++){
      must(u32(cursor)===0x02014b50);
      const local=u32(cursor+42);
      must(u32(local)===0x04034b50);
      const flag=u16(local+6);
      must((flag|8)===(u16(cursor+8)|8));
      if(flag&8){
        const tail=local+30+u16(local+26)+u16(local+28)+u32(cursor+20);
        must(u32(tail)===0x08074b50&&u32(tail+4)===u32(cursor+16)&&u32(tail+8)===u32(cursor+20)&&u32(tail+12)===u32(cursor+24));
      }
      data.setUint16(cursor+8,flag,true);
      cursor+=46+u16(cursor+28)+u16(cursor+30)+u16(cursor+32);
    }
    must(cursor===end);
    return result;
  }
  return {sheet,finish};
}
if(typeof module!=='undefined')module.exports={createReviewWorkbook};
