'use strict';
// 只读对照层。只接收当前工作表、已选记录或款式卡的位置，不从页面接受路径、款号或自定义 URL。
// 图像句柄、库内缩略图及临时映射均留在本机 Worker，不进入业务记录、进度或交付文件。
function makeComparison(cat,engine,album,checker,parts,plans,session,book){
  const result=session?.result,limit=cat.maxPerStyle;
  const rights=cat.tags.rightsIndex(result?.rows,book?.rows.values());
  const permitted=(hash,style)=>cat.tags.permitted(rights(hash,style,result?.day),'内部预览');
  // 打开本地表格时，可在核对与本批打标时对照内嵌原图。库图、散图、识别和交付不走这条路径。
  // 有素材清单时（包括未选用、未核完、过期或互相冲突的授权）始终按逐图权限处理。
  let hasRegister=parts.some(part=>plans[part.id]?.table==='D03'||part.locked==='D03'||
    cat.headersOf(part,plans[part.id]?.header??0).some(k=>/授权版次|授权依据|权限范围|文件摘要|图片摘要/.test(k)))||
    !!result?.rows.some(r=>r.table==='D03');
  if(book&&!hasRegister)for(const row of book.rows.values())if(row.table==='D03'){hasRegister=true;break}
  const sheets=new Map(),lists=new Map();
  let loose,byRow,byCode,reference,byHash,tagRefs;
  const main=cat.pictureTable;
  // 查看同款的不同原行时，优先展示该行的商品图，避免沿用整款相册的第一张。
  const merged=new Set();
  for(const r of result?.rows||[])if(r.table==='D05'&&r.status==='dupe')merged.add(r.duplicateOf);
  const cleanRow=r=>r&&r.zone==='common'&&!r.skip&&!r.redacted&&!r.upstream&&!r.frozen;

  const stem=name=>name.split('/').at(-1).replace(/\.[^.]+$/,'');
  function looseIndex(){
    if(loose)return loose;
    const files=parts.media?.loose||[],byStyle=new Map();
    const codes=album.photoCodes(),keys=new Set(files.map(f=>album.convention(f.name)?.style||stem(f.name)));
    // 只索引实际出现的图片编号。字段页预览不构成配款或入库依据。
    if(book){
      for(const no of book.cards.keys())if(keys.has(no))codes.add(no);
      for(const r of book.rows.values())if(r.table==='B02'&&keys.has(r.values.SKU编码))codes.add(r.values.款号,r.values.SKU编码,r.id);
    }
    for(const part of parts){
      const p=plans[part.id];
      if(!p?.use||!main(p.table)||cat.verify(part,p).length)continue;
      for(let i=p.header+1;i<part.data.length;i++){
        const r=part.data[i],no=r.c[p.map.款号],sk=r.c[p.map.SKU编码];
        const style=typeof no==='string'?no.trim():'',sku=typeof sk==='string'?sk.trim():'';
        if(!keys.has(style)&&!keys.has(sku))continue;
        codes.add(style,sku,null,!!style&&!cat.unsafeValue(style,true)&&r.c.length===part.data[p.header].c.length);
      }
    }
    for(const asset of files){
      const named=album.convention(asset.name),key=named?.style||stem(asset.name),hit=codes.resolve(key);
      if(hit.conflict)continue;
      const style=hit.style||key;
      if(!style||cat.unsafeValue(style,true))continue;
      if(!byStyle.has(style))byStyle.set(style,[]);
      const list=byStyle.get(style);
      if(list.length<limit)list.push({asset,view:named?.view||'',label:named?.view||'未标类型',origin:'另交原图'});
    }
    return loose={byStyle,refs:album.indexLoose(files),codes};
  }
  function sheet(id){
    if(sheets.has(id))return sheets.get(id);
    const part=parts.find(p=>p.id===id),plan=plans[id];
    if(!part||!plan?.use||part.locked||part.upstream||cat.catalog[plan.table]?.zone!=='common')return null;
    const labels=cat.headersOf(part,plan.header),cols=new Map(),s=cat.catalog[plan.table];
    // 无法判定用途的图片、隔离列、受限表不能通过预览绕过原有范围。
    const used=new Set(Object.values(plan.map));
    for(const [col,label] of labels.entries()){
      if(!label||used.has(col)||cat.conflict('款号',label,s))continue;
      const mapped=main(plan.table)?cat.canonicalView(plan.photos?.[col]):'';
      const view=mapped||cat.viewFor(label);
      if(view||cat.genericImage(label))cols.set(col,{view,label,field:col+(part.offset||0)});
    }
    const attached=new Map();
    for(const pic of part.pics||[]){
      if(!cols.has(pic.col)||!pic.asset||pic.issue||pic.n==null)continue;
      if(!attached.has(pic.n))attached.set(pic.n,[]);
      attached.get(pic.n).push(pic);
    }
    const keys=Object.entries(plan.map).filter(([,j])=>j>=0);
    const safe=row=>row&&!row.upstreamHold&&row.c.length===labels.length&&keys.every(([k,j])=>{
      const val=row.c[j];
      return labels[j]&&!cat.conflict(k,labels[j],s)&&!val?.bad&&
        !(typeof val==='string'&&cat.unsafeValue(val,/编号|款号|编码|代号|行号|ID/.test(k)));
    });
    function styleOf(row){
      const raw=row.c[plan.map.款号];
      return typeof raw==='string'&&!cat.unsafeValue(raw,true)?raw.trim():'';
    }
    function originals(row,style,includeNamed,all=false){
      const images=[],seen=new Set();
      function add(asset,col,embedded=false){
        if(!all&&(images.length>=limit||seen.has(asset)))return;
        images.push({asset,...cols.get(col),origin:'原表图片',embedded});seen.add(asset);
      }
      for(const p of attached.get(row.n)||[])add(p.asset,p.col,true);
      if(parts.media?.loose.length){
        const {refs,byStyle,codes}=looseIndex();
        for(const [col,{view}] of cols){
          for(const path of album.cellFiles(row.c[col],view,refs)){
            const found=refs.get(path);
            if(found?.length!==1)continue;
            const file=found[0],named=album.convention(file.name);
            const id=codes.resolve(named?.style||stem(file.name));
            if(id.conflict||style&&id.style&&id.style!==style||named&&(style&&(id.style||named.style)!==style||view&&!cat.compatibleView(named.view,view)))continue;
            add(file,col);
          }
        }
        if(includeNamed&&style){
          for(const item of byStyle.get(style)||[]){
            if(!seen.has(item.asset)&&images.length<limit)images.push(item);
          }
        }
      }
      return images;
    }
    function sourceLine(n){
      // 工作表按原行号排序，按需定位，绝不为十几万行复制图片数据。
      let lo=plan.header+1,hi=part.data.length-1;
      while(lo<=hi){
        const mid=(lo+hi)>>1,row=part.data[mid];
        if(row.n===n)return row;
        if(row.n<n)lo=mid+1;else hi=mid-1;
      }
    }
    const info={part,plan,labels,attached,cols,styleOf,safe,originals,sourceLine};
    sheets.set(id,info);
    return info;
  }
  function samples(id){
    if(lists.has(id))return lists.get(id);
    const x=sheet(id),rows=[],seen=new Set();
    if(x&&(x.attached.size||parts.media?.loose.length)){
      const {part,plan}=x;
      for(let i=plan.header+1;i<part.data.length;i++){
        const row=part.data[i];
        if(!x.attached.has(row.n)&&!parts.media?.loose.length)continue;
        const code=x.styleOf(row);
        const named=code&&parts.media?.loose.length&&!seen.has(code)&&looseIndex().byStyle.has(code);
        if(!x.attached.has(row.n)&&!named&&!x.cols.size)continue;
        if(!x.safe(row))continue;
        const pics=x.originals(row,code,named);
        if(!pics.length)continue;
        if(code)seen.add(code);
        rows.push({line:row.n,style:code,pics});
      }
    }
    lists.set(id,rows);
    return rows;
  }
  const noMatch=(hint='')=>({style:'',groups:[],hint});
  function approved(style,why='',pending=false,historyOnly=false){
    if(!style)return noMatch();
    if(!historyOnly)byCode??=new Map(result.cards.map((c,i)=>[c.款号,i]));
    const i=byCode?.get(style),card=historyOnly?null:result.cards[i],stored=book?.cards.get(style)?.images||[];
    const base={style,why,pending};
    if(card?.图片?.length){
      const pics=card.图片.map(p=>({path:p.路径,card:i,view:p.角度,type:p.图片类型,number:p.序号}));
      return {...base,groups:[{name:'本批款图',pics}]};
    }
    const pics=[],counts=new Map();
    for(const entry of stored.slice(0,limit)){
      const type=cat.photoKind(entry.view),number=(counts.get(type)||0)+1;
      counts.set(type,number);
      if(entry.feature?.thumb&&permitted(entry.hash,entry.style))pics.push({hash:entry.hash,thumb:entry.feature.thumb,view:entry.view,type,number});
    }
    if(pics.length)return {...base,groups:[{name:'库内缩略图',pics}],library:true};
    const hint=stored.length?'库内仅有图片记录，未保存缩略图。可补选本地原图。':
      card?.图片状态==='待核'?'款图待核，请先在「按款看图」确认。':'这款暂无图片，可补选带图表格或原图。';
    return {...base,groups:[],hint};
  }
  function supplements(){
    if(parts.length||!book||!parts.media?.loose.length)return [];
    if(lists.has('supplements'))return lists.get('supplements');
    const {codes}=looseIndex(),bins=new Map(),pages=[];
    for(const asset of parts.media.loose){
      const named=album.convention(asset.name),code=codes.resolve(named?.style||stem(asset.name));
      const style=code.style&&book.cards.has(code.style)?code.style:'';
      let page=bins.get(style);
      if(!page||page.pics.length===limit){
        page={style,pics:[]};pages.push(page);bins.set(style,page);
      }
      page.pics.push({asset,view:named?.view||'',label:named?.view||'未标类型',origin:'本次补图'});
    }
    lists.set('supplements',pages);
    return pages;
  }
  function reviewRow(r){
    if(!cleanRow(r))return noMatch();
    let link=r.blocked||r.unbound?null:r.link;
    if(!link&&!r.blocked&&!r.unbound){
      if(main(r.table)&&['ok','dupe'].includes(r.status))link={款号:r.values.款号};
      else if(['hold','dupe'].includes(r.status)){
        reference??=engine.linker.referenceLookup(book,result.rows);
        link=reference(r);
      }
    }
    const show=link?approved(link.款号,link.依据,!!link.pending):noMatch();
    // 已识别角度但还不能调用相册时，改用当前原行的图片，不从其他行或其他款取图。
    const card=show.groups[0]?.pics[0]?.card;
    const useSource=card!=null&&!hasRegister&&result.cards[card].图片.some(p=>!permitted(p.SHA256,show.style));
    const ownRow=r.table==='D05'&&merged.has(r.duplicateOf||r.id);
    if(ownRow||!main(r.table)||!show.groups.length||show.library||show.pending||useSource){
      const x=sheet(r.part),row=x?.sourceLine(r.line);
      if(x?.safe(row)){
        const pics=x.originals(row,x.styleOf(row),false);
        if(ownRow&&pics.length||useSource&&pics.some(p=>p.embedded))show.groups=[];
        if(pics.length)show.groups.unshift({name:'原表图片',pics,raw:true});
      }
    }
    if(!show.groups.length&&r.unbound)show.hint=r.blocked?'编号归属冲突，暂不显示其他款图。':'还未配到款，确认款号后可对照款图。';
    return show;
  }
  // 只提示同一张原图的唯一归属，不把图片相同当成业务编号已经确认。
  async function exact(row){
    if(!cleanRow(row)||!row.unbound||row.blocked||row.status!=='ok'||
      !(result?.photos?.items.length||book?.photos.size))return null;
    const x=sheet(row.part),source=x?.sourceLine(row.line);
    if(!x?.safe(source))return null;
    const originals=x.originals(source,x.styleOf(source),false);
    if(originals.length!==1||!cat.genericImage(originals[0].label))return null;
    const image=await checker.inspect(originals[0].asset);
    if(image.problem)return null;
    if(!byHash){
      byHash=new Map();
      const put=(hash,style,view)=>{
        if(!byHash.has(hash))byHash.set(hash,{style,view,score:100,exact:true});
        else if(byHash.get(hash)?.style!==style)byHash.set(hash,null);
      };
      if(book)for(const p of book.photos.values())put(p.hash,p.style,p.view);
      for(const p of result.photos?.items||[])put(p.SHA256,p.款号,p.角度);
    }
    return byHash.get(image.hash)||null;
  }
  // 只从普通区、款号通过核对的原行提取内嵌图。按当前款按需计算摘要，缓存不持有图片字节。
  let styleRows;
  const galleries=new Map();
  const styleKey=r=>cleanRow(r)&&main(r.table)&&!r.blocked&&!r.unbound&&['ok','dupe'].includes(r.status)?r.values.款号:'';
  async function reviewPage(msg,stale=()=>false){
    if(!result||!['rows','tags'].includes(msg.mode))return page(msg);
    const tag=msg.mode==='tags';
    byRow??=new Map(result.rows.map(r=>[r.id,r]));
    const style=tag?result.cards[msg.card]?.款号:msg.rows.slice(0,10).includes(msg.active)&&styleKey(byRow.get(msg.active));
    if(!style)return page(msg);
    if(!styleRows){
      styleRows=new Map();
      for(const r of result.rows){
        const code=styleKey(r);
        if(!code)continue;
        if(!styleRows.has(code))styleRows.set(code,[]);
        styleRows.get(code).push(r);
      }
    }
    let list=galleries.get(style);
    if(!list){
      const unique=new Map();
      for(const r of styleRows.get(style)||[]){
        const x=sheet(r.part),row=x?.sourceLine(r.line);
        if(!x?.safe(row)||!x.attached.has(r.line))continue;
        for(const p of x.originals(row,style,false,true)){
          if(!p.embedded)continue;
          if(stale())return;
          const meta=await checker.inspect(p.asset);
          if(meta.problem||!meta.hash)continue;
          if(!unique.has(meta.hash))unique.set(meta.hash,{...p,hash:meta.hash,style,lines:new Set(),count:0});
          const entry=unique.get(meta.hash);
          entry.lines.add(r.id);entry.count++;
        }
      }
      if(stale())return;
      // 散图、库图只沿用原预览凭据。已有角度的同一文件不再重复显示。
      if(unique.size){
        const fullyCovered=new Set();
        const formal=approved(style);
        for(const group of formal.groups)for(const p of group.pics){
          const hash=p.hash||result.cards[p.card].图片.find(i=>i.路径===p.path)?.SHA256;
          if(!hash||!permitted(hash,style))continue;
          if(!unique.has(hash))unique.set(hash,{...p,hash,style,count:1});
          if(p.path)fullyCovered.add(hash);
        }
        // 已授权的正式相册覆盖了整款时，保留原有相册角度、放大和顺序。
        if(fullyCovered.size===unique.size&&styleRows.get(style).length===1&&
          [...unique.values()].every(p=>p.count===1))unique.clear();
      }
      list=[...unique.values()];galleries.set(style,list);
    }
    if(!list.length)return page(msg);
    const ordered=tag?list:[...list.filter(p=>p.lines?.has(msg.active)),...list.filter(p=>!p.lines?.has(msg.active))];
    const total=ordered.length,offset=Number.isInteger(msg.offset)&&msg.offset>=0&&msg.offset<total?msg.offset:0;
    const duplicates=list.reduce((n,p)=>n+p.count-1,0);
    // 未合并的单行继续使用原表对照及已授权相册的原有标题、角度和操作。
    if(!tag&&styleRows.get(style).length===1&&!duplicates&&total<=limit)return page(msg);
    const pics=ordered.slice(offset,offset+limit).map(p=>({...p,here:!tag&&!!p.lines?.has(msg.active)}));
    return page(msg,{style,name:tag?'参考图':'同款图片',raw:true,pics,total,offset,duplicates});
  }
  function page(msg,gallery=null){
    const refs=new Map(),handles=new Map(),covers=[];
    function register(p){
      const identity=p.asset||p.path||p.thumb;
      if(!refs.has(identity)){
        const key=String(handles.size+1);
        refs.set(identity,key);handles.set(key,p);
      }
      const {path,card,view,type,number,field,label,origin}=p;
      return {key:refs.get(identity),path,card,view,type,number,field,label,origin,
        ...(p.lines?{here:p.here,count:p.count,line:[...p.lines][0]}:{})};
    }
    let selected=noMatch(),pos=0,total=0;
    if(msg.mode==='supplement'){
      const items=supplements();total=items.length;
      pos=Math.max(0,Math.min(total-1,Number.isInteger(msg.pos)?msg.pos:0));
      const item=items[pos];
      if(item){
        const past=approved(item.style,'',false,true);
        selected={style:item.style,library:past.library,groups:[
          {name:item.style?'本次补图':'待核图片',pics:item.pics,raw:true},...past.groups]};
        if(!item.style)selected.hint='这组图片尚无唯一款号，核对后可在「看图找款」指定。';
      }
    }else if(msg.mode==='sheet'){
      const items=samples(msg.part);total=items.length;
      pos=Math.max(0,Math.min(total-1,Number.isInteger(msg.pos)?msg.pos:0));
      const sample=items[pos];
      if(sample){
        const x=sheet(msg.part),row=x.sourceLine(sample.line);
        const examples=cat.examplesFor(x.part,x.plan,x.labels,row);
        const specs=['SKU编码','颜色','尺码'].map(k=>examples[x.plan.map[k]]).filter(Boolean);
        selected={style:sample.style,line:sample.line,examples,specs,groups:[{name:'导入预览',pics:sample.pics,raw:true}]};
      }
    }else if(result&&msg.mode==='rows'){
      byRow??=new Map(result.rows.map(r=>[r.id,r]));
      const rows=new Map();
      for(const id of msg.rows.slice(0,10))rows.set(id,reviewRow(byRow.get(id)));
      selected=rows.get(msg.active)||selected;
      for(const [id,row] of rows){
        const cover=row.groups[0]?.pics[0];
        if(cover)covers.push({id,style:row.style,source:row.groups[0].name,...register({...cover,style:row.style})});
      }
    }else if(result&&(msg.mode==='card'||msg.mode==='tags')){
      selected=approved(result.cards[msg.card]?.款号);
      // 主图已明确款号、尚未判定角度时，只作打标参考，不改变图片归档状态。
      if(msg.mode==='tags'&&selected.style&&!selected.groups.length&&session.queue?.size){
        if(!tagRefs){
          tagRefs=new Map();
          for(const rec of session.queue.values()){
            if(!rec.style||rec.view)continue;
            if(!tagRefs.has(rec.style))tagRefs.set(rec.style,[]);
            const list=tagRefs.get(rec.style);
            if(list.length<limit&&!list.some(p=>p.asset===rec.asset))list.push({asset:rec.asset,label:'参考图 · 类型待核'});
          }
        }
        const pics=tagRefs.get(selected.style);
        if(pics?.length)selected.groups=[{name:'参考图',pics,raw:true}];
      }
    }
    if(gallery)selected={style:gallery.style,groups:[gallery]};
    const groups=selected.groups.map(g=>({...g,pics:g.pics.map(register)}));
    const detail=new Set(groups.flatMap(g=>g.pics.map(p=>p.key)));
    const keys=[...new Set([...detail,...covers.map(p=>p.key)])];
    async function preview(key,zoom=false){
      const p=handles.get(key);
      cat.assert(p,'当前预览已切换，请重新选择。');
      const edge=zoom==='task'?840:zoom?1300:detail.has(key)?420:120;
      if(p.path)return session.preview(p.path,edge);
      const hash=p.hash||(await checker.inspect(p.asset)).hash;
      const sourceOnly=p.embedded&&!hasRegister&&(msg.mode==='sheet'||msg.mode==='rows'||
        msg.mode==='tags'&&gallery&&gallery.style===p.style);
      cat.assert(permitted(hash,p.style||undefined)||sourceOnly,'图片预览授权待核');
      if(p.thumb)return new Blob([Uint8Array.from(atob(p.thumb),s=>s.charCodeAt(0))],{type:'image/jpeg'});
      return checker.thumbnail(p.asset,edge);
    }
    // 内部任务表复用打标页的同款预览。库内缩略图不随批次导出，权限检查在复用缓存之前。
    async function taskImage(key,cache,web){
      const p=handles.get(key);
      cat.assert(msg.mode==='tags'&&p&&selected.style,'当前款号无效。');
      if(p.thumb)return {note:'仅限库内预览'};
      const hash=p.path?result.cards[p.card].图片.find(i=>i.路径===p.path)?.SHA256:
        p.hash||(await checker.inspect(p.asset)).hash;
      if(!hash)return {note:'原图读取失败'};
      if(!(p.embedded&&gallery&&!hasRegister&&p.style===selected.style)&&!permitted(hash,selected.style))
        return {note:'预览授权待核'};
      if(cache.has(hash))return cache.get(hash);
      if(typeof self!=='undefined'&&(typeof OffscreenCanvas==='undefined'||typeof createImageBitmap!=='function'))
        return {note:'当前环境无法生成缩略图'};
      const blob=await preview(key,web?'task':false);
      const bytes=new Uint8Array(await blob.arrayBuffer()),meta=checker.probe(bytes);
      cat.assert(['jpg','png'].includes(meta.ext),'无法生成表内预览。');
      const image={bytes,ext:meta.ext,width:meta.width,height:meta.height};
      cache.set(hash,image);
      return image;
    }
    async function canSuggest(key){
      const p=handles.get(key);
      if(!p?.asset)return false;
      const hash=(await checker.inspect(p.asset)).hash;
      return cat.tags.permitted(rights(hash,undefined,result?.day),'本机识别');
    }
    const samePhoto=()=>msg.mode==='rows'&&msg.rows.slice(0,10).includes(msg.active)?exact(byRow?.get(msg.active)):null;
    return {manifest:{...selected,groups,covers,pos,total},keys,preview,taskImage,canSuggest,samePhoto};
  }
  async function tagImages(card,cache=new Map(),web=false){
    const images=new Set(),notes=new Set();
    let offset=0;
    for(;;){
      const view=await reviewPage({mode:'tags',card,offset});
      for(const key of view.keys){
        try{
          const p=await view.taskImage(key,cache,web);
          if(p.note)notes.add(p.note);else images.add(p);
        }catch{notes.add('原图读取失败')}
      }
      const g=view.manifest.groups[0];
      if(!g?.total||!g.pics.length||offset+g.pics.length>=g.total)break;
      offset+=g.pics.length;
    }
    if(!images.size&&!notes.size)notes.add('暂无图片');
    return {images:[...images],note:[...notes].join('、')};
  }
  return {page,reviewPage,tagImages,exact};
}
if(typeof module!=='undefined')module.exports={makeComparison};
