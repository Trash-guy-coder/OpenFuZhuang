'use strict';
// 输入使用浏览器 File 或 Node openAsBlob。对报表分片，对 ZIP 只打开被引用的成员。
function makeStreams(cat,{zip,GalaxyHash,GalaxySax,Papa,createSha256,notify=()=>{}}){
  const {assert}=cat, MiB=1024*1024, GiB=1024*MiB;
  const limits=Object.freeze({files:18,bytes:8*GiB,total:16*GiB,text:192*MiB,xls:24*MiB,json:32*MiB,
    rows:120000,perBatch:180000,columns:100,cells:3000000,parts:32,images:40000,image:32*MiB,
    xml:256*MiB,bookXML:512*MiB,entries:85000,volume:128*MiB,pixels:48000000});
  zip.configure({useWebWorkers:false,maxWorkers:2,chunkSize:512*1024});
  const ext=name=>String(name).split('.').pop().toLowerCase();
  const isPhoto=name=>/\.(jpe?g|png|webp)$/i.test(name);
  function blobOf(f){
    if(f instanceof Blob)return f;
    if(f.blob instanceof Blob||f.blob&&Number.isSafeInteger(f.blob.size)&&typeof f.blob.slice==='function'&&typeof f.blob.arrayBuffer==='function')return f.blob;
    assert(f.bytes instanceof ArrayBuffer||ArrayBuffer.isView(f.bytes),'文件不可读，请重新选择本机文件。');
    return new Blob([f.bytes]);
  }
  async function chunks(blob,block,read){
    for(let i=0;i<blob.size;i+=block){
      const b=new Uint8Array(await blob.slice(i,i+block).arrayBuffer());
      assert(b.byteLength===Math.min(block,blob.size-i),'读取期间文件内容变化，请重新选择。');
      await read(b,i+b.length);
    }
  }
  async function digest(blob,code){
    const h=createSha256?createSha256():GalaxyHash.sha256.create();
    await chunks(blob,4*MiB,(b,n)=>{
      h.update(b);notify(code+' · 核对文件指纹',n,blob.size);
    });
    return Array.from(h.digest(),b=>b.toString(16).padStart(2,'0')).join('');
  }
  // 引号里的换行可以跨分片。仅保留上次未消费的半条记录，行号指向原文件物理行。
  async function delimited(blob,kind,code){
    assert(blob.size<=limits.text,'CSV 或 TSV 单个文件上限 192 MiB，请按品牌或波段分开。');
    const bom=new Uint8Array(await blob.slice(0,3).arrayBuffer());
    const utf16=bom[0]===255&&bom[1]===254?'utf-16le':bom[0]===254&&bom[1]===255?'utf-16be':null;
    const invalid=new Error('无法识别编码，请另存 UTF-8 CSV 或 XLSX。');
    for(const enc of utf16?[utf16]:['utf-8','gb18030']){
      const decoder=new TextDecoder(enc,{fatal:true}),data=[];
      let tail='',line=1,cells=0,tab,parser,cr=false;
      try{
        await chunks(blob,512*1024,(b,n)=>{
          const last=n===blob.size;
          let piece;
          try{piece=decoder.decode(b,{stream:!last})}catch{throw invalid}
          if(piece.includes('\0')||piece.includes('\uFFFD'))throw invalid;
          if(cr)piece='\r'+piece;
          cr=!last&&piece.endsWith('\r');
          if(cr)piece=piece.slice(0,-1);
          let text=tail+piece.replace(/\r\n?/g,'\n');
          if(!parser){
            // Excel 的 sep 指令必须独占首行。引号内的分号和逗号不参与判定。
            const directive=kind==='tsv'?null:/^sep=([;,\t])\n/i.exec(text);
            if(directive){text=text.slice(directive[0].length);line++}
            const lead=text.split('\n',12).filter(Boolean).map(t=>t.replace(/"(?:[^"]|"")*"/g,''));
            const hasPair=sep=>{
              const widths=lead.map(t=>t.split(sep).length);
              return widths.some((w,i)=>w>=3&&widths[i+1]===w);
            };
            tab=kind==='tsv'||(directive?directive[1]==='\t':lead.some(t=>t.split('\t').length>=3)&&!lead[0]?.includes(','));
            const delimiter=tab?'\t':directive?.[1]||(!hasPair(',')&&hasPair(';')?';':',');
            parser=new Papa.Parser({delimiter,newline:'\n',fastMode:false});
          }
          const r=parser.parse(text,0,!last);
          assert(!r.errors.length,'第 '+line+' 行起有引号或分隔符异常，请检查原表。');
          tail=text.slice(r.meta.cursor);
          assert(tail.length<=MiB,'单条记录超过 1 MiB，请检查引号或过长单元格。');
          for(const c of r.data){
            assert(c.length<=limits.columns,'每表最多 100 列，请先裁列。');
            assert(c.every(v=>v.length<=32767),'有单元格超过 32767 个字符，请先检查原表。');
            if(c.some(v=>v.trim()!=='')){
              cells+=c.length;
              assert(cells<=limits.cells&&data.length<limits.rows+12,'单表超过 12 万行或 300 万格，请分批导出。');
              data.push({n:line,c});
            }
            line+=1+c.reduce((x,v)=>x+(v.includes('\n')?v.split('\n').length-1:0),0);
          }
          notify(code+' · 读取明细',n,blob.size);
        });
        assert(data.length,'文件为空。');
        return {data,encoding:enc.toUpperCase(),format:tab?'TSV':'CSV'};
      }catch(e){if(e!==invalid||enc!=='utf-8')throw e}
    }
    throw invalid;
  }
  function safePath(s){
    return typeof s==='string'&&s.length>0&&s.length<=1024&&!/[\0-\x1f\\:]|^\//.test(s)&&
      !s.split('/').some(t=>t==='.'||t==='..'||!t);
  }
  function resolve(owner,raw){
    if(!raw||raw.length>2048||/[\\:#?]/.test(raw)||raw.startsWith('//'))return '';
    try{raw=decodeURIComponent(raw)}catch{return ''}
    const dir=raw.startsWith('/')?[]:owner.split('/').slice(0,-1);
    for(const name of raw.replace(/^\//,'').split('/')){
      if(name==='..'){if(!dir.length)return '';dir.pop()}
      else if(name!=='.')dir.push(name);
    }
    const full=dir.join('/');
    return safePath(full)?full:'';
  }
  async function archive(blob,book,code){
    assert(blob.size<=limits.bytes,'单个 XLSX 或图片 ZIP 最大 8 GiB。');
    const head=new Uint8Array(await blob.slice(0,4).arrayBuffer());
    assert(head[0]===80&&head[1]===75,'压缩文件格式不符，请由授权人员另存无宏、未加密的 XLSX 或图片 ZIP。');
    const reader=new zip.ZipReader(new zip.BlobReader(blob),{useWebWorkers:false,decodeText(bytes,enc,kind){
      // 无 UTF-8 标志且不能作为 UTF-8 读取的国内旧压缩包通常使用 GBK。
      if(!book&&/437/.test(enc))return new TextDecoder('gb18030',{fatal:true}).decode(bytes);
    }});
    const entries=new Map(),fold=x=>book?x.toLowerCase():x;
    let count=0,expanded=0,xmlBytes=0;
    try{
      for await(const e of reader.getEntriesGenerator()){
        assert(++count<=limits.entries,'压缩包目录超过 85000 项，请拆分。');
        if(e.directory)continue;
        const key=fold(e.filename);
        assert(safePath(e.filename)&&!entries.has(key)&&!e.encrypted&&!e.splitZipFile,'压缩包含重名、不安全路径或加密内容，请重新导出。');
        assert(!book||!/(^|\/)(?:vbaProject\.bin|activeX|embeddings)(?:$|\/)/i.test(key),'工作簿含宏或嵌入对象，请另存仅含数据和图片的 XLSX。');
        assert(Number.isSafeInteger(e.uncompressedSize)&&e.uncompressedSize>=0,'压缩包目录大小异常。');
        expanded+=e.uncompressedSize;
        assert(expanded<=limits.total+limits.bookXML,'压缩包展开后过大，请按批次拆分。');
        entries.set(key,e);
        if(!(count%1000))notify(code+' · 已读取 '+count+' 个目录项');
      }
    }catch(e){
      await reader.close();
      if(e.message==='Unsafe filename')throw Error('压缩包包含不安全路径，请重新打包。');
      throw /[\u4e00-\u9fff]/.test(e.message)?e:Error('ZIP 目录损坏或格式不支持，请另存标准 XLSX 或图片 ZIP。');
    }
    const get=path=>entries.get(fold(path));
    async function stream(e,max,write){
      assert(e&&e.uncompressedSize<=max,'文件内容过大或缺失。');
      let bytes=0;
      const sink=new WritableStream({write(b){
        bytes+=b.length;
        assert(bytes<=e.uncompressedSize&&bytes<=max,'解压大小与目录不符。');
        return write(b,bytes);
      }});
      await e.getData(sink,{useWebWorkers:false,checkSignature:true,preventClose:false});
      assert(bytes===e.uncompressedSize,'读取不完整，请检查文件。');
    }
    const handles=new Map();
    function image(path){
      const e=get(path);
      if(!e)return null;
      if(!handles.has(e))handles.set(e,{name:e.filename,size:e.uncompressedSize,async read(){
        const bytes=new Uint8Array(e.uncompressedSize<=limits.image?e.uncompressedSize:0);
        await stream(e,limits.image,(chunk,n)=>bytes.set(chunk,n-chunk.length));
        return bytes;
      }});
      return handles.get(e);
    }
    async function xml(path,{open,close,text},optional=false,title=''){
      const e=get(path);
      if(optional&&!e)return;
      assert(e,'工作簿缺少必要的工作表或引用文件。');
      xmlBytes+=e.uncompressedSize;
      assert(xmlBytes<=limits.bookXML&&e.uncompressedSize<=limits.xml,'工作簿文本展开后过大，请把不同批次分表。');
      const dec=new TextDecoder('utf-8',{fatal:true});
      const parser=GalaxySax.parser(true,{strictEntities:true,xmlns:false});
      let depth=0;
      parser.ondoctype=parser.onsgmldeclaration=()=>{throw Error('不支持含自定义实体的工作簿。')};
      const short=name=>name.slice(name.lastIndexOf(':')+1);
      parser.onopentag=t=>{
        assert(++depth<=96,'工作簿 XML 嵌套过深。');
        open?.(short(t.name),t.attributes,depth);
      };
      parser.onclosetag=name=>{close?.(short(name),depth);depth--};
      parser.ontext=parser.oncdata=s=>text?.(s);
      try{
        await stream(e,limits.xml,(bytes,n)=>{
          parser.write(dec.decode(bytes,{stream:true}));
          if(title)notify(code+' · '+title,n,e.uncompressedSize);
        });
        parser.write(dec.decode()).close();
      }catch(err){
        if(err.message?.length<=150&&/^[\u4e00-\u9fff]/.test(err.message))throw err;
        throw Error('工作簿内部数据不完整或不是标准 XML，请另存为 XLSX。');
      }
    }
    async function rels(owner,hyperlinks){
      const i=owner.lastIndexOf('/')+1, path=owner.slice(0,i)+'_rels/'+owner.slice(i)+'.rels';
      const links=new Map();
      await xml(path,{open(tag,a){
        if(tag!=='Relationship')return;
        assert(a.Id&&!links.has(a.Id),'工作簿引用编号缺失或重复。');
        // 外部超链接不参与工作簿内部路径解析。只有调用方显式提供临时索引才保留目标。
        if(hyperlinks&&a.TargetMode?.toLowerCase()==='external'&&/\/hyperlink$/.test(a.Type)&&typeof a.Target==='string')
          hyperlinks.set(a.Id,a.Target);
        links.set(a.Id,a.TargetMode&&a.TargetMode.toLowerCase()!=='internal'?'':resolve(owner,a.Target));
      }},true);
      return links;
    }
    return {entries,get,xml,rels,image,close:()=>reader.close()};
  }
  return {limits,ext,isPhoto,blobOf,digest,delimited,archive,safePath};
}
if(typeof module!=='undefined')module.exports={makeStreams};
