'use strict';
// OOXML 引用按关系文件解析。图像顺序、媒体文件名和工作表顺序都不是款号。
function makeXlsxReader(cat,{XLSX},streams,cellValue){
  const {assert,safeLabel}=cat,{limits}=streams;
  const rid=a=>a['r:id']||Object.entries(a).find(([k])=>k.endsWith(':id'))?.[1];
  const embed=a=>a['r:embed']||Object.entries(a).find(([k])=>k.endsWith(':embed'))?.[1];
  const integer=s=>/^\d{1,8}$/.test(s??'')?Number(s):-1;
  const unescape=s=>s.replace(/_x([0-9a-f]{4})_/gi,(_,n)=>String.fromCharCode(parseInt(n,16)));
  const problem='图片引用缺失、外链或不支持的结构，请提供本地原图';
  const wps=/^=?\s*(?:_xlfn\.)?DISPIMG\s*\(\s*"([^"]{1,256})"\s*[,;]\s*[01]\s*\)\s*$/i;
  function linkImage(book,rels,id){
    const path=rels.get(id);
    return path&&/^xl\/media\/[^/]+$/i.test(path)?book.image(path):null;
  }
  async function cellImages(book){
    const path='xl/cellimages.xml',images=new Map();
    if(!book.get(path))return images;
    const rels=await book.rels(path);
    let pic;
    await book.xml(path,{open(t,a){
      if(t==='pic')pic={};
      if(!pic)return;
      if(t==='cNvPr')pic.id=a.name;
      if(t==='blip'&&embed(a))pic.asset=linkImage(book,rels,embed(a));
    },close(t){
      if(t==='pic'&&pic){
        if(pic.id)images.set(pic.id,images.has(pic.id)?null:pic.asset);
        pic=null;
      }
    }});
    return images;
  }
  // Excel“置于单元格”用 vm -> valueMetadata -> futureMetadata -> rv -> rel 四段引用。
  async function richImages(book){
    const path='xl/richData/richValueRel.xml';
    if(!book.get(path)||!book.get('xl/metadata.xml'))return [];
    const types=[],values=[],indices=[],structures=[],records=[],images=[];
    let rich=false,inValues=false,meta,rv,v,keys;
    await book.xml('xl/metadata.xml',{open(t,a){
      if(t==='metadataType')types.push(a.name);
      if(t==='futureMetadata')rich=a.name==='XLRICHVALUE';
      if(t==='valueMetadata')inValues=true;
      if(t==='bk')meta=-1;
      if(t==='rvb'&&rich)meta=integer(a.i);
      if(t==='rc'&&inValues&&types[integer(a.t)-1]==='XLRICHVALUE')meta=integer(a.v);
    },close(t){
      if(t==='bk'&&rich)indices.push(meta);
      if(t==='bk'&&inValues)values.push(meta);
      if(t==='futureMetadata')rich=false;
      if(t==='valueMetadata')inValues=false;
    }});
    await book.xml('xl/richData/rdrichvaluestructure.xml',{open(t,a){
      if(t==='s')keys=a.t==='_localImage'?[]:null;
      if(t==='k'&&keys)keys.push(a.n);
    },close(t){if(t==='s')structures.push(keys?.indexOf('_rvRel:LocalImageIdentifier')??-1)}},true);
    await book.xml('xl/richData/rdrichvalue.xml',{open(t,a){
      if(t==='rv')rv={at:structures[integer(a.s)],values:[]};
      if(t==='v'&&rv)v='';
    },text(s){if(v!==undefined)v+=s},close(t){
      if(t==='v'&&rv){rv.values.push(v);v=undefined}
      if(t==='rv'&&rv){records.push(integer(rv.values[rv.at]));rv=null}
    }},true);
    const rels=await book.rels(path);
    await book.xml(path,{open(t,a){if(t==='rel')images.push(linkImage(book,rels,rid(a)))}});
    return values.map(v=>images[records[indices[v]]]);
  }
  async function drawing(book,path,add,height){
    if(!path||!/^xl\/drawings\//i.test(path)||!book.get(path)){add(null,null,'浮动图',null,problem);return}
    const rels=await book.rels(path);
    let anchor,corner='',field='',buf='',inPic=false;
    const isAnchor=t=>['oneCellAnchor','twoCellAnchor','absoluteAnchor'].includes(t);
    await book.xml(path,{open(t,a){
      if(isAnchor(t))anchor={pics:[],from:{},to:{}};
      if(!anchor)return;
      if(t==='from'||t==='to')corner=t;
      if(corner&&(t==='col'||t==='row'||t==='rowOff')){field=t;buf=''}
      if(t==='ext'&&!inPic&&a.cy!=null)anchor.cy=integer(a.cy);
      if(t==='pic')inPic=true;
      if(inPic&&t==='blip')anchor.pics.push(linkImage(book,rels,embed(a)));
    },text(s){if(field)buf+=s},close(t){
      if(!anchor)return;
      if(field&&field===t){anchor[corner][field]=integer(buf.trim());field=''}
      if(t==='from'||t==='to')corner='';
      if(t==='pic')inPic=false;
      if(isAnchor(t)){
        const {from,to,cy}=anchor,pair=from.row>=0&&from.col>=0;
        // 一磅为 12700 EMU。正好结束在下一行的上边沿，仍属于起始行。
        const h=pair?height(from.row+1)*12700:0,y=from.rowOff??0,z=to.rowOff??0;
        const one=pair&&y>=0&&y<h&&(t==='oneCellAnchor'?cy>0&&cy+y<=h:
          t==='twoCellAnchor'&&(to.row===from.row&&z>y&&z<=h||to.row===from.row+1&&z===0));
        for(const asset of anchor.pics)add(pair?from.row+1:null,pair?from.col:null,'浮动图',asset,
          pair?'':'浮动图片没有行列锚点',pair&&!one?'浮动图跨行或边界不明':'');
        anchor=null;
      }
    }});
  }
  async function read(blob,code,cellLinks,onMissingRows){
    const book=await streams.archive(blob,true,code);
    const short=[],parts=[],skipped=[],sheets=[],strings=[],formats=[],custom=new Map();
    const built=XLSX.SSF.get_table(),wb='xl/workbook.xml';
    const refs=await book.rels(wb);
    let mode=false,inXfs=false,shared=null,inText=false,phon=0,cells=0,placements=0;
    await book.xml(wb,{open(t,a){
      if(t==='workbookPr')mode=/^(1|true)$/i.test(a.date1904);
      if(t==='sheet')sheets.push({name:a.name,path:refs.get(rid(a)),hidden:a.state&&a.state!=='visible'});
    }});
    assert(sheets.length&&sheets.length<=60,'工作表过多或工作簿缺失，请只保留需要的工作表。');
    await book.xml('xl/styles.xml',{open(t,a){
      if(t==='numFmt')custom.set(integer(a.numFmtId),a.formatCode);
      if(t==='cellXfs')inXfs=true;
      if(t==='xf'&&inXfs){
        const id=integer(a.numFmtId);
        formats.push(custom.get(id)||built[id]||((id>=27&&id<=36||id>=50&&id<=58)?'yyyy-mm-dd':''));
      }
    },close(t){if(t==='cellXfs')inXfs=false}},true);
    await book.xml('xl/sharedStrings.xml',{open(t){
      if(t==='si')shared='';
      if(t==='rPh')phon++;
      if(t==='t'&&!phon)inText=true;
    },text(s){if(inText&&shared!=null)shared+=s},close(t){
      if(t==='rPh')phon--;
      if(t==='t')inText=false;
      if(t==='si'){
        assert(strings.length<limits.cells&&shared.length<=32767,'工作簿共享文本过多或过长。');
        strings.push(unescape(shared));shared=null;
      }
    }},true,'读取共用文字');
    const byName=await cellImages(book),byVm=await richImages(book);
    for(let idx=0;idx<sheets.length;idx++){
      const {name,path,hidden}=sheets[idx],sheet=idx+1,label='第 '+sheet+' 张';
      if(hidden){skipped.push(label+'为隐藏表');continue}
      if(/^xl\/chartsheets\//i.test(path)){skipped.push(label+'为图表页');continue}
      assert(path&&/^xl\/worksheets\//i.test(path),'工作表引用异常。');
      const external=cellLinks?new Map():undefined;
      const rels=await book.rels(path,external),data=[],pics=[],drawings=new Set(),links=[];
      let row,cell,field='',width=0,start=Infinity,prev=0,lastCol=-1,merges=0,lastMergeRow=0,grid=false,inPhonetic=0;
      const heights=new Map(),hiddenCols=cellLinks?new Uint8Array(16384):null;
      let defaultHidden=false;
      let defaultHeight=15;
      function add(n,col,source,asset,issue='',bindingIssue=''){
        assert(++placements<=limits.perBatch*cat.maxPerStyle,'图片引用过多，请分批处理。');
        pics.push({n,col,source,asset,issue:issue||(!asset?problem:''),...(bindingIssue?{bindingIssue}:{})});
      }
      function value(x){
        let v=x.v;
        const type=x.t;
        if(type==='s'){
          const j=integer(v);
          assert(j>=0&&j<strings.length,'共享文字编号超出范围。');
          v=strings[j];
        }else if(type==='inlineStr'||type==='str')v=unescape(v);
        const disp=String(x.f??v).trim().match(wps);
        if(disp)add(row.n,x.col,'WPS 单元格图',byName.get(disp[1]));
        else if(x.vm!=null&&(x.t==='e'||byVm[integer(x.vm)-1]))add(row.n,x.col,'Excel 单元格图',byVm[integer(x.vm)-1]);
        else if(/^(?:=?\s*(?:_xlfn\.)?(?:DISPIMG|IMAGE))\s*\(/i.test(String(x.f??v).trim()))add(row.n,x.col,'图片公式',null,problem);
        if(!v&&x.f==null&&type!=='e')return '';
        if(type==='n')v=Number(v);
        if(type==='d'){
          if(x.f!=null)return {bad:'含公式，请在原表核实后粘贴为值'};
          if(!/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\dZ?)?$/.test(v))return {bad:'Excel 日期格式异常'};
          return {date:v.replace('T',' ').replace(/Z$/,'')};
        }
        return cellValue({t:type,v,f:x.f,z:formats[x.s]},mode);
      }
      await book.xml(path,{open(t,a){
        if(t==='drawing'&&rid(a))drawings.add(rid(a));
        if(hiddenCols&&t==='col'&&(/^(1|true)$/i.test(a.hidden)||Number(a.width)===0))
          hiddenCols.fill(1,Math.max(0,Number(a.min)-1),Math.min(16384,Number(a.max)));
        if(t==='sheetFormatPr'&&/^(1|true)$/i.test(a.zeroHeight))defaultHidden=true;
        if(t==='mergeCell'){
          merges++;
          const match=/:?[A-Z]{1,3}(\d{1,7})$/.exec(a.ref||'');
          lastMergeRow=match?Math.max(lastMergeRow,Number(match[1])):Infinity;
        }
        if(t==='hyperlink'&&a.ref){
          assert(/^[A-Z]{1,3}\d{1,7}(?::[A-Z]{1,3}\d{1,7})?$/.test(a.ref),'链接范围格式异常。');
          // 只放行导表结果内部的图册定位。外部超链接仍作为异常业务值，独立索引不改写表格内容。
          if(rid(a)||!/^'款式图册'!A[1-9]\d{0,6}$/.test(a.location||'')||!sheets.some(s=>s.name==='款式图册'&&!s.hidden))
            links.push({...XLSX.utils.decode_range(a.ref),target:external?.get(rid(a))});
        }
        if(t==='sheetFormatPr'&&a.defaultRowHeight!=null)defaultHeight=Number(a.defaultRowHeight);
        if(t==='sheetData')grid=true;
        if(!grid)return;
        if(t==='row'){
          const n=a.r===undefined?prev+1:integer(a.r);
          assert(!row&&n>prev&&n<=1048576,'工作表存在重叠或无效行号。');
          if(a.ht!=null||a.hidden)heights.set(n,/^(1|true)$/i.test(a.hidden)?0:Number(a.ht??defaultHeight));
          row={n,c:[]};prev=n;lastCol=-1;
        }
        if(!row)return;
        if(t==='c'){
          let col=lastCol+1;
          if(a.r!==undefined){
            assert(/^[A-Z]{1,3}\d{1,7}$/.test(a.r),'单元格坐标格式异常。');
            const pos=XLSX.utils.decode_cell(a.r);col=pos.c;
            assert(pos.r+1===row.n,'单元格行号不一致。');
          }
          assert(!cell&&col>lastCol&&col<16384,'存在重叠或无效的单元格。');
          lastCol=col;
          cell={col,t:a.t||'n',v:'',s:integer(a.s??'0'),vm:a.vm};
        }else if(cell){
          if(t==='rPh')inPhonetic++;
          if(t==='f'){field='f';cell.f=''}
          if(t==='v'||t==='t'&&!inPhonetic&&cell.t==='inlineStr')field='v';
        }
      },text(s){
        if(field&&cell){
          assert(cell[field].length+s.length<=32767,'单元格文本过长。');
          cell[field]+=s;
        }
      },close(t){
        if(t==='sheetData')grid=false;
        if(!row)return;
        if(t==='f'||t==='v'||t==='t')field='';
        if(t==='rPh'&&cell)inPhonetic--;
        if(t==='c'&&cell){
          const raw=value(cell);
          if(cellLinks&&raw?.bad&&cell.f)cellLinks.set(raw,{formula:cell.f});
          if(raw!==''){
            start=Math.min(start,cell.col);width=Math.max(width,cell.col+1);
            assert(width-start<=limits.columns,'数据列相隔过远或超过 100 列，请删除多余列。');
            row.c[cell.col]=raw;
          }
          cell=null;
        }
        if(t==='row'){
          if(row.c.length){
            assert(data.length<limits.rows+12,'单表超过 12 万条明细，请分批处理。');
            data.push(row);
          }
          row=null;
        }
      }},false,label+' · 提取表格');
      if(data.length<2){
        if(onMissingRows){
          const count=data[0]?.c.filter(v=>typeof v==='string'?v.trim()!=='':v!=null).length||0;
          short.push({rows:count?1:0,cells:count});
        }
        skipped.push(label+'没有明细');continue;
      }
      cells+=(width-start)*data.length;
      assert(cells<=limits.cells,'工作簿超过 300 万个单元格，请拆分。');
      for(const r of data){
        if(start)r.c=r.c.slice(start);
        r.c.length=width-start;
        for(let j=0;j<r.c.length;j++)if(r.c[j]===undefined)r.c[j]='';
      }
      if(links.length){
        const map=new Map(data.map(r=>[r.n,r]));
        let checked=0;
        for(const {s,e,target} of links){
          checked+=(e.r-s.r+1)*(e.c-s.c+1);
          assert(checked<=limits.cells,'含超大范围链接，请删除外部链接再导入。');
          for(let i=s.r+1;i<=e.r+1;i++){
            const r=map.get(i);
            if(r)for(let j=Math.max(start,s.c);j<=Math.min(e.c,width-1);j++){
              const display=r.c[j-start],v={bad:'含链接，请改用内部代号'};
              if(cellLinks&&target&&s.r===e.r&&s.c===e.c&&!display?.bad)cellLinks.set(v,{target,display});
              r.c[j-start]=v;
            }
          }
        }
      }
      for(const id of drawings)await drawing(book,rels.get(id),add,n=>heights.get(n)??defaultHeight);
      for(const p of pics)if(p.col!==null)p.col-=start;
      if(cellLinks)cellLinks.set(data,{hidden:(n,col)=>!!hiddenCols[col+start]||(heights.get(n)??(defaultHidden?0:defaultHeight))===0});
      parts.push({data,pics,encoding:'Excel',format:'XLSX',sheet,offset:start,sheetLabel:safeLabel(name)||'工作表 '+sheet,merges,lastMergeRow});
    }
    // 完成全部可见表的结构检查后只报告数量。隐藏表、图表页、异常文件不能当作空表。
    if(!parts.length&&short.length)onMissingRows?.({sheets:short.length,
      rows:short.reduce((n,x)=>n+x.rows,0),cells:short.reduce((n,x)=>n+x.cells,0)});
    assert(parts.length,'没有可读取的可见明细表，请检查表头。');
    return {parts,skipped};
  }
  return read;
}
if(typeof module!=='undefined')module.exports={makeXlsxReader};
