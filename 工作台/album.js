'use strict';
// 只让核对通过的款号进入相册。款号保留大小写、连字符和前导零，图片不复制到每个 SKU。
function makeAlbum(cat,engine,{zip,sha,notify=()=>{}},streams,imageCheck){
  const {assert,views,viewFor,pictureTable}=cat;
  const {isPhoto,limits,safePath}=streams;
  const column=n=>n>26?column(Math.floor((n-1)/26))+String.fromCharCode(65+(n-1)%26):String.fromCharCode(64+n);
  const key=(...a)=>JSON.stringify(a);
  const base=s=>s.split('/').at(-1);
  // 部分 ERP 用 SKU 命名原图。原样、逐字匹配，不取前缀、不去零、不合并大小写。
  // 若同一文件编号还可能是另一款的款号，必须由人核实。
  function photoCodes(){
    const direct=new Set(),skus=new Map(),bad=new Set();
    function add(style,sku,id,valid=true){
      if(valid&&style)direct.add(style);
      if(!sku)return;
      if(!valid||!style||skus.has(sku)&&skus.get(sku).style!==style)bad.add(sku);
      else if(!skus.has(sku))skus.set(sku,{style,id});
    }
    function resolve(code){
      const hit=skus.get(code);
      if(bad.has(code)||hit&&direct.has(code)&&hit.style!==code)return {conflict:true};
      if(direct.has(code))return {style:code};
      if(hit)return {style:hit.style,sku:true,id:hit.id};
      return {};
    }
    return {add,resolve};
  }
  function convention(path){
    const parts=path.split('/'),stem=parts.pop().replace(/\.[^.]+$/,'');
    const parentView=parts.length?viewFor(parts.at(-1)):'';
    if(parentView)return {style:stem,view:parentView};
    const view=viewFor(stem);
    if(view&&parts.length)return {style:parts.at(-1),view};
    // 分隔符从右往左找，保留款号里的横线、点、下划线等。
    for(let i=stem.length-1;i>=1&&i>=stem.length-48;i--){
      if(!/[-_ .　]/.test(stem[i]))continue;
      const v=viewFor(stem.slice(i+1));
      if(v)return {style:stem.slice(0,i),view:v};
    }
    return null;
  }
  function indexLoose(loose){
    const refs=new Map();
    function add(k,asset){
      if(!refs.has(k))refs.set(k,[]);
      refs.get(k).push(asset);
    }
    for(const f of loose){
      add(f.name,f);
      if(f.name!==base(f.name))add(base(f.name),f);
      const i=f.name.indexOf('/');
      if(i!==-1&&f.name.slice(i+1).includes('/'))add(f.name.slice(i+1),f);
    }
    return refs;
  }
  function cellFiles(raw,view,refs){
    if(typeof raw!=='string'||!raw.trim())return [];
    const path=raw.trim().replace(/\\/g,'/');
    const names=cat.repeatable(view)&&!refs.has(path)?path.split(/[|;；\r\n、]+/).map(x=>x.trim()).filter(Boolean):[path];
    return names.length<=cat.maxPerStyle&&names.every(x=>safePath(x)&&isPhoto(x)&&!cat.unsafeValue(x))?names:[];
  }
  async function organize(parts,plans,options){
    const result=engine.clean(parts,plans,options);
    const eligible=parts.filter(p=>plans[p.id].use&&pictureTable(plans[p.id].table));
    const loose=parts.media?.loose||[];
    const active=!!(options.requirePhotos&&eligible.length||loose.length||eligible.some(p=>plans[p.id].table==='D05'||
      Object.keys(plans[p.id].photos||{}).length||p.pics?.some(x=>x.n===null||x.n>p.data[plans[p.id].header].n)));
    const bareView=cat.canonicalView(options.bareView)||viewFor(options.bareView);
    assert(!options.bareView||bareView,'请给仅以款号命名的图片选择有效类型。');
    if(!active){await cat.tags.identify(result,sha,!!options.forTagsOnly);return {result}}
    const book=options.book;
    const codes=photoCodes();
    if(loose.length){
      const track=r=>{
        if(r.table==='B02'&&!r.skip&&['ok','hold'].includes(r.status))codes.add(r.values.款号,r.values.SKU编码,r.id,r.status==='ok');
      };
      for(const card of result.cards)codes.add(card.款号);
      for(const r of result.rows)track(r);
      if(book){
        for(const no of book.cards.keys())codes.add(no);
        for(const r of book.rows.values())track(r);
      }
    }
    assert(eligible.length||book?.cards.size&&result.zones.common,'请加入商品色码表或款式图片表，用原款号配图。图片不会从受限表或其他资料中提取。');
    const styles=new Map(result.cards.filter(c=>!c.来自款式库).map(c=>[c.款号,{card:c,slots:new Map(),issues:[]}]));
    const inBatch=new Map(result.cards.map(c=>[c.款号,c]));
    function available(no){
      if(styles.has(no))return true;
      if(!book?.cards.has(no))return false;
      const card=inBatch.get(no)||cat.tags.fill({款号:no,色码:[],评审:[],关联:{},来自款式库:true});
      if(!inBatch.has(no)){result.cards.push(card);inBatch.set(no,card)}
      styles.set(no,{card,slots:new Map(),issues:[],first:'库内款式'});return true;
    }
    const refs=indexLoose(loose),seen=new Set(),rowById=new Map(result.rows.map(r=>[r.id,r]));
    const issues=[],jobs=[],items=[],decisions=[],choices=options.photoChoices||[];
    const stats={styles:styles.size,ready:0,review:0,missing:0,unmatched:0,duplicates:0,
      photos:0,bytes:0,confirmed:0,ignored:parts.media?.ignored||0};
    const allowed=new Map(),held=new Set(),tableImages=new Set();
    const queue=new Map(),attach=options.attach||{},unknown=new Map();
    assert(cat.plain(attach)&&Object.keys(attach).length<=limits.images,'人工指定图片信息无效。');
    let attachedCount=0;
    function offer(ref,asset,style,view,location,why){
      const selected=attach[ref];
      if(!selected){
        queue.set(ref,{asset,style,view,location});report(style,view,location,why);return;
      }
      assert(cat.plain(selected)&&(!style||style===selected.style)&&available(selected.style)&&cat.canonicalView(selected.view)&&
        /^[0-9a-f]{64}$/.test(selected.hash),'图片目标款号或类型已变，请先撤回原图片指定。');
      enqueue(selected.style,cat.canonicalView(selected.view),asset,location,'人工指定');
      jobs.at(-1).verifyHash=selected.hash;attachedCount++;
    }
    function report(style,view,location,why){
      const entry={款号:style||'',角度:view||'',位置:location,问题:why};
      if(!style)stats.unmatched++;
      else styles.get(style)?.issues.push(entry);
      // 缺图是本批可暂缺的款号清单，不占用独立图片异常的额度。
      if(issues.length-stats.missing<100000)issues.push(entry);
      else throw Error('待核图片超过 10 万条，请按波段分批处理。');
    }
    function enqueue(style,view,asset,location,kind){
      assert(jobs.length<limits.perBatch*cat.maxPerStyle,'图片位置超过上限，请分批处理。');
      jobs.push({style,view,asset,location,kind});
    }
    function fromCell(style,view,raw,location,single=false){
      if(!raw||typeof raw==='string'&&!raw.trim())return;
      if(typeof raw!=='string'){
        report(style,view,location,'图片列含公式、链接或非文件名，请另交本地原图');return;
      }
      const path=raw.trim().replace(/\\/g,'/');
      // 同一格可放多个本地文件名。真实文件名中有分隔符时整串精确命中优先。
      if(!single&&cat.repeatable(view)&&!refs.has(path)&&/[|;；\r\n、]/.test(path)){
        const names=cellFiles(raw,view,refs);
        if(!names.length){
          report(style,view,location,'同一格请填 1 至 '+cat.maxPerStyle+' 个本地图片名，用分号分隔');return;
        }
        for(const name of names)fromCell(style,view,name,location,true);
        return;
      }
      if(!safePath(path)||!isPhoto(path)||cat.unsafeValue(path)){
        report(style,view,location,'只接受本地文件名或相对路径，不读取网络、公式和磁盘链接');return;
      }
      const found=refs.get(path)||[];
      if(found.length!==1){
        for(const f of found)seen.add(f);
        report(style,view,location,found.length?'同名图片不唯一，请写明相对路径':'未选入引用的本地图片，请补选图片或 ZIP');return;
      }
      const f=found[0],named=convention(f.name);
      seen.add(f);
      const stem=base(f.name).replace(/\.[^.]+$/,'');
      const code=codes.resolve(named?.style||stem);
      if(code.conflict||named&&((code.style||named.style)!==style||view&&!cat.compatibleView(named.view,view))||!named&&code.style&&code.style!==style){
        report(style,view,location+' · '+f.ref,'图片命名与表中款号或类型不一致，请确认');return;
      }
      if(!view){
        view=named?.view||(code.style===style?bareView:'');
        if(!view){
          const previous=unknown.get(f);
          if(!previous)unknown.set(f,{style,location:location+' · '+f.ref});
          else if(previous.style!==style)previous.conflict=true;
          return;
        }
      }
      enqueue(style,named?cat.exactView(view,named.view):view,f,location+' · '+f.ref,'表内文件名');
    }
    for(const part of eligible){
      const plan=plans[part.id],cols=Object.fromEntries(Object.entries(plan.photos||{}).map(([k,v])=>[k,cat.canonicalView(v)])),byRow=engine.groupBy(part.pics||[],p=>p.n??-1);
      const onSheet=new Set();
      // “主图”列可提供同一行的文件名。它不能单独证明是平铺、模特还是细节。
      const labels=cat.headersOf(part,plan.header);
      const generic=loose.length?labels.flatMap((l,i)=>!cols[i]&&cat.genericImage(l)&&!Object.values(plan.map).includes(i)?[i]:[]):[];
      for(const row of part.data.slice(plan.header+1)){
        const id=part.id+'-'+row.n,r=rowById.get(id),attached=byRow.get(row.n)||[];
        if(attached.length)onSheet.add(row.n);
        if(!r||!['ok','dupe'].includes(r.status)||!r.values.款号||!styles.has(r.values.款号)){
          if(attached.length&&r?.status!=='skip')report('','',id,'此行款号尚未通过核对，图片未收录');
          for(const col of [...Object.keys(cols),...generic]){
            const raw=row.c[col];
            if(typeof raw==='string')for(const f of refs.get(raw.trim().replace(/\\/g,'/'))||[])seen.add(f);
          }
          continue;
        }
        const style=r.values.款号;
        const origin=styles.get(style);
        if(!origin.first)origin.first=id;
        const pos=col=>id+' · '+column(Number(col)+1+(part.offset||0))+' 列';
        for(const p of attached){
          const view=cols[p.col];
          const location=p.col===null?id:pos(p.col);
          if(!view){
            if(p.asset&&!p.issue&&p.col!==null&&/图|照片|平铺|模特|正面|反面|正背|photo|image/i.test(cat.headersOf(part,plan.header)[p.col])){
              tableImages.add(p.asset);
              offer(id+'-I'+attached.indexOf(p),p.asset,style,'',location,'未指定类型，可用看图找款确认');
            }else report(style,'',location,'无法核实图片位置或类型，请核对原表');
            continue;
          }
          if(p.issue||!p.asset){report(style,view,location,p.issue||'无法定位原图');continue}
          tableImages.add(p.asset);
          enqueue(style,view,p.asset,location,p.source);
        }
        for(const [col,view] of Object.entries(cols)){
          const raw=row.c[col];
          if(attached.some(p=>p.col===+col)&&(raw===''||typeof raw==='object'||wpsText(raw)))continue;
          fromCell(style,view,raw,pos(col));
        }
        for(const col of generic){
          const value=row.c[col];
          if(typeof value==='string'&&isPhoto(value.trim())&&refs.has(value.trim().replace(/\\/g,'/')))fromCell(style,'',value,pos(col));
        }
      }
      for(const [n,pics] of byRow)if(!onSheet.has(n)){
        if(n!==-1&&n<=part.data[plan.header].n)continue;  // 报表页眉上的标识不参与。
        report('','',part.id+(n===-1?'':'-'+n),'有 '+pics.length+' 张图片未落在有效明细行，请调整左上角锚点');
      }
    }
    if(unknown.size){
      const known=new Map(jobs.map(j=>[j.asset,j.style])),conflicting=new Set();
      for(const [asset,rec] of unknown){
        if(rec.conflict||known.has(asset)&&known.get(asset)!==rec.style){
          report(rec.style,'',rec.location,'同一张主图在原表指向不同款号，请核实文件名');
          conflicting.add(asset);
        }else if(!known.has(asset))offer(asset.ref,asset,rec.style,'',rec.location,'主图已按原表找到款号，待确认图片类型');
      }
      if(conflicting.size)for(const job of jobs)if(conflicting.has(job.asset))job.conflict=true;
    }
    for(const f of loose){
      if(seen.has(f))continue;
      const named=convention(f.name);
      const stem=base(f.name).replace(/\.[^.]+$/,'');
      const code=codes.resolve(named?.style||stem);
      if(code.conflict){
        offer(f.ref,f,'',named?.view||'',f.ref,'图片编号对应多个款号或与 SKU 冲突，请核实原表');continue;
      }
      const target=code.style||named?.style||stem;
      const ref=style=>styles.get(style).first+(code.sku?' · 按 SKU':'')+' · '+f.ref;
      if(!named&&available(target)){
        if(bareView)enqueue(target,bareView,f,ref(target),'整批指定类型');
        else offer(f.ref,f,target,'',ref(target),'仅以款号或 SKU 命名，请统一指定类型或用看图找款确认');
        continue;
      }
      if(!named||!available(target)){
        offer(f.ref,f,'',named?.view||'',f.ref,named?'未找到相同的可用款号，请检查大小写和前导零':'未识别类型，请按“款号_正面平铺图”命名或在表中填文件名');
        continue;
      }
      enqueue(target,named.view,f,ref(target),'图片命名');
    }
    function wpsText(raw){return typeof raw==='string'&&/^=?(?:_xlfn\.)?DISPIMG\s*\(/i.test(raw.trim())}
    assert(attachedCount===Object.keys(attach).length,'图片集合或统一类型已变，请先撤回旧的指定。');
    stats.styles=styles.size;
    assert(tableImages.size+loose.length<=limits.images,'单批原图超过 4 万张，请按波段拆分。');
    let n=0;
    const owners=new Map();
    // 仅并行检查小图，按输入顺序归并。大文件逐张处理，防止常驻内存随原图总量增长。
    for(let i=0;i<jobs.length;){
      let end=i+1;
      if(jobs[i].asset.size<=512*1024)
        while(end<jobs.length&&end<i+5&&jobs[end].asset.size<=512*1024)end++;
      const batch=jobs.slice(i,end);
      const checked=await Promise.all(batch.map(job=>imageCheck.inspect(job.asset)));
      for(const [j,job] of batch.entries()){
        const {style,view,asset,location}=job,slot=styles.get(style).slots;
        const meta=checked[j];
        if(job.conflict)continue;
        if(job.verifyHash)assert(meta.hash===job.verifyHash,'待配图原件已改变，请重新核实。');
        notify('逐张核对原图',++n,jobs.length);
        if(meta.problem){report(style,view,location,meta.problem);continue}
        if(!slot.has(view))slot.set(view,new Map());
        const bucket=slot.get(view);
        if(bucket.has(meta.hash)){
          stats.duplicates++;bucket.get(meta.hash).copies++;continue;
        }
        const token=key(style,view,meta.hash);
        const rec={...job,meta,token,copies:1};
        bucket.set(meta.hash,rec);
        if(!owners.has(meta.hash))owners.set(meta.hash,[]);
        owners.get(meta.hash).push(rec);
      }
      i=end;
    }
    // 同一款内绝不将同一张图冒充多种类型。跨款复用也需要先回查原表。
    for(const all of owners.values())if(all.length>1){
      // 同款的泛称与一个明确方向可以共用一张图，正/背等相互矛盾的方向仍转待核。
      if(all.length===2&&all[0].style===all[1].style&&cat.compatibleView(all[0].view,all[1].view)){
        const generic=all.find(x=>x.view===cat.photoKind(x.view)),exact=all.find(x=>x!==generic);
        held.add(generic.token);exact.copies+=generic.copies;stats.duplicates+=generic.copies;continue;
      }
      for(const rec of all){
        held.add(rec.token);
        report(rec.style,rec.view,rec.location,'同一原图指向多种类型或款号，请核实后只留正确位置');
      }
    }
    const rights=cat.tags.rightsIndex(result.rows,book?.rows.values());
    const volumes=[];
    let index=0;
    function include(rec,manual,serial){
      const {style,view,asset,meta,location,kind,token,copies}=rec;
      if(kind==='人工指定')manual=true;
      let volume=volumes.at(-1);
      if(!volume||volume.bytes+meta.size>limits.volume||volume.count>=4000){
        volume={no:volumes.length+1,bytes:0,count:0};volumes.push(volume);
      }
      volume.bytes+=meta.size;volume.count++;
      const path='photos/'+String(++index).padStart(6,'0')+'-'+(views.indexOf(view)+1)+'.'+meta.ext;
      const item={款号:style,图片类型:cat.photoKind(view),序号:serial,角度:view,路径:path,卷:volume.no,SHA256:meta.hash,字节:meta.size,宽:meta.width,高:meta.height,
        来源:kind,位置:location,同图次数:copies,人工选图:!!manual};
      allowed.set(path,rec);items.push(item);
      stats.photos++;stats.bytes+=meta.size;if(manual)stats.confirmed++;
      return item;
    }
    assert(Array.isArray(choices)&&choices.length<=limits.images,'选图记录过多或无效');
    const selected=new Map(choices.map(x=>[key(x.style,cat.canonicalView(x.view)),x]));
    const ordinal=r=>Number(r.asset.name?.normalize('NFKC').match(/(\d{1,2})\)?\.[a-z]+$/i)?.[1]||0);
    for(const [style,{card,slots,issues:own,first}] of styles){
      card.图片=[];
      const ready=[];
      for(const view of cat.photoOrder){
        const bucket=slots.get(view);
        if(!bucket)continue;
        const candidates=[...bucket.values()].filter(x=>!held.has(x.token));
        if(!candidates.length)continue;
        if(candidates.length===1){ready.push([candidates[0],false]);continue}
        const pick=selected.get(key(style,view));
        const chosen=pick&&candidates.find(r=>r.meta.hash===pick.hash);
        const extraDetails=view===views[2]&&candidates.length>cat.detailLimit;
        const second=extraDetails&&chosen&&candidates.find(r=>r!==chosen&&r.meta.hash===pick.second);
        if(cat.repeatable(view)&&!chosen&&!extraDetails){
          // 先按原图去重，最多两张细节直接收录，同方向上身照也能并存。
          for(const rec of candidates.sort((a,b)=>ordinal(a)-ordinal(b)))ready.push([rec,false]);
          continue;
        }
        const decision={style,view,choice:chosen?.meta.hash||'',candidates:candidates.map(r=>{
          const id='candidate-'+allowed.size;
          allowed.set(id,r);return {id,hash:r.meta.hash,width:r.meta.width,height:r.meta.height,ref:r.location};
        })};
        if(extraDetails){decision.limit=cat.detailLimit;decision.second=second?.meta.hash||''}
        decisions.push(decision);
        if(chosen)ready.push([chosen,true]);
        else if(extraDetails)report(style,view,candidates[0].location,'设计细节图有 '+candidates.length+' 张，最多保留 2 张。请在「按款看图」选 1 或 2 张');
        else report(style,view,candidates[0].location,'同一类型有 '+candidates.length+' 张不同原图，请选择一张');
        if(second)ready.push([second,true]);
      }
      if(cat.photoProblem(ready.map(([rec])=>rec.view))){
        report(style,'',first,'这款有 '+ready.length+' 张不同原图，每款最多 '+cat.maxPerStyle+' 张。请选好要保留的图片后重新导入，本款暂不出图');
      }else{
        const counts=new Map();
        for(const [rec,manual] of ready){
          const kind=cat.photoKind(rec.view),serial=(counts.get(kind)||0)+1;
          counts.set(kind,serial);card.图片.push(include(rec,manual,serial));
        }
      }
      if(card.图片.length)card.图片权限=Object.fromEntries(card.图片.map(p=>[p.SHA256,rights(p.SHA256,style,result.day)]));
      if(own.length){stats.review++;card.图片状态='待核'}
      else if(!card.图片.length){
        stats.missing++;card.图片状态='缺图';
        report(style,'',first,'本款暂无图片。可先保留款号，稍后补图。');
      }else{stats.ready++;card.图片状态='已配图'}
    }
    stats.styles=styles.size;
    stats.rightsPending=items.filter(p=>{
      const grant=rights(p.SHA256,p.款号,result.day);
      return !grant.uses.some(use=>cat.tags.permitted(grant,use));
    }).length;
    result.photos={stats,items,issues,volumes,decisions,bareView,unassigned:queue.size,assigned:attachedCount};
    async function sourcePicture(ref){
      const rec=queue.get(ref)||allowed.get(ref);
      assert(rec,'这张图片已不在本批可处理范围。');
      const meta=rec.meta||await imageCheck.inspect(rec.asset);
      assert(!meta.problem,meta.problem);
      const data=await imageCheck.checked({asset:rec.asset,meta});
      return {blob:new Blob([data],{type:meta.mime}),hash:meta.hash,style:rec.style,view:rec.view};
    }
    async function preview(id,edge=1100){
      const rec=allowed.get(id);
      assert(rec,'此图片不在本批可核对的范围内。');
      assert(cat.tags.permitted(rights(rec.meta.hash,rec.style,result.day),'内部预览'),'当前图片未核准内部预览，请核对素材授权清单。');
      return imageCheck.thumbnail(rec.asset,edge,rec.meta);
    }
    // 单卷可用普通浏览器下载。合并大包只写入用户选定的流，介质不足时不能当作已完成。
    async function volume(no,sink){
      const list=no===0?items:items.filter(x=>x.卷===no);
      assert(list.length&&Number.isInteger(no)&&no>=0&&(no||sink),'请选择有效分卷，合并包须指定本地文件。');
      const size=list.reduce((n,x)=>n+x.字节,0);
      const target=sink||new zip.Uint8ArrayWriter();
      const writer=new zip.ZipWriter(target,{level:0,useWebWorkers:false,zip64:size>=4000*1024**2,bufferedWrite:false,
        dataDescriptor:true,lastModDate:new Date(2000,0,1),extendedTimestamp:false,preventClose:!!sink});
      const put=(name,b)=>writer.add(name,new zip.Uint8ArrayReader(b),{level:0});
      try{
        const info={格式:'galaxy-style-photos/3',图片类型:cat.photoKinds,角度代码:views,批次:result.scope,截止日:result.day,卷:no||'合并',分卷数:volumes.length,
          用途:'仅限授权内部核对。保留原图和原始元数据，不代表已获外部使用或模型训练许可。',原图:list};
        await put('款式图片索引.json',new TextEncoder().encode(JSON.stringify(info,null,2)+'\n'));
        let done=0;
        for(const item of list){
          await put(item.路径,await imageCheck.checked(allowed.get(item.路径)));
          notify('保存并复核原图',done+=item.字节,size);
        }
        const out=await writer.close();
        if(sink){await sink.close();return {count:list.length,bytes:size}}
        return out;
      }catch(e){
        if(sink)try{await sink.abort()}catch{}
        if(/^原图/.test(e.message))throw e;
        const suffix=({QuotaExceededError:'存储空间不足',NotAllowedError:'没有文件写入权限',NoModificationAllowedError:'文件被占用',NotReadableError:'原文件暂时不可读',AbortError:'浏览器取消写入',InvalidStateError:'文件状态已变化'})[e.name]||'请确认原文件可读且磁盘空间充足';
        throw Error('原图包未完整保存。'+suffix+'，可换用分卷下载。');
      }
    }
    await cat.tags.identify(result,sha,!!options.forTagsOnly);
    return {result,preview,volume,sourcePicture,queue,rights};
  }
  return {organize,convention,indexLoose,cellFiles,photoCodes};
}
if(typeof module!=='undefined')module.exports={makeAlbum};
