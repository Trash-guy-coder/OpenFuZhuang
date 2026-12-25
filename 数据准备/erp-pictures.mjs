// 本地解析和配图不会联网。仅经本人点选后才由独立下载步骤取回可核对的图片。
import {studio as st} from '../工作台/node.mjs';
import {digest} from './office-values.mjs';
import {check} from './transport.mjs';
import {isPriority} from './report-sources.mjs';
import {colText} from './report-file.mjs';
import {fileLimit} from './local-workbook.mjs';
import {pictureVolume} from './erp-storage.mjs';
import {fileReference,productIndex,attachArchive} from './erp-photo-files.mjs';
import {pictureTargets,rememberTarget,initDownloads,checkedPicture,picturePlan} from './erp-photo-download.mjs';
import {checkIdentifier,brandScope} from './erp-profiles.mjs';
const privateMedia=new WeakMap();
const visibleTables=new Set(['B02','M01','M02','ERP-SKU','P01','C03','W01','ERP-PICTURES','ERP-STYLES']);
const title=/^(?:(?:商品|货品|产品|款式|sku|单品|规格|商品规格|货品规格|颜色|款|正面|反面|背面|侧面|正反面|模特|平铺|细节|详情|局部|款式细节|设计细节|面料|工艺|展示|实拍|搭配|主|辅|附|缩略)?(?:图片?|照片|主图|辅图|细节图|详情图|颜色图|缩略图|款图|色图|轮播图|附图|副图)(?:地址|链接|路径|文件名|文件|url|列表|集)?|(?:sku|item|goods|main|big|detail|product)?(?:image|photo|pic|img)(?:s|url|path|link|list|big)?)$/;
export function pictureTitle(raw){
  if(typeof raw!=='string'||raw.length>52)return '';
  const k=st.fold(raw).replace(/[-_·.()（）【】\s]/g,'')
    .replace(/(?:第)?(?:\d{1,3}|[一二三四五六七八九十])(?:张)?(?=(?:链接|网址|地址|url|link)?$)/,'')
    .replace(/(?:网址|链接地址|链接列表|url列表|urls|urllist)$/,'url');
  if(title.test(k))return st.safeLabel(raw)||st.safeLabel(k.replace(/地址|链接|路径|url|link/g,''))||'图片引用';
  return st.viewFor(raw);
}
const referenceKind=value=>{
  if(value?.bad)return /链接/.test(value.bad)?'链接':'异常单元格';
  if(typeof value!=='string'||!value.trim())return '';
  if(/^https?:\/\//i.test(value.trim()))return '链接';
  if(/\.(png|jpe?g|webp|gif|bmp|avif|tiff?|heic)(?:$|[?#;，,\s])/i.test(value.trim()))return '文件名';
  if(/^=?(?:_xlfn\.)?(?:image|dispimg|hyperlink)\s*\(/i.test(value.trim()))return '图片公式';
  return '未识别的图片引用';
};
function address(part,col){
  return Number.isInteger(col)&&col>=0?colText(col+(part.offset||0)):'';
}
// 独立图片表仅接受明确的款号或 SKU 与图片列。不能把缺规格的业务表改成商品档案。
export function pictureReferenceTable(part,names){
  if(part.locked||part.native&&part.native.kind!=='B02')return;
  for(const [h,header] of part.data.slice(0,12).entries()){
    if(h+1>=part.data.length||part.lastMergeRow>=header.n)continue;
    const cells=part.native?.titles||header.c;
    if(part.native&&h!==part.native.h)continue;
    const map={},mapping=[];
    let pictures=0,valid=true;
    for(const [j,raw] of cells.entries()){
      const name=st.fold(raw);
      if(!name||/^(品牌|品牌编号|品牌编码|品牌名称|品牌代码|品牌id|brand|brand_code|brand_name|brand_id)$/.test(name))continue;
      const label=pictureTitle(raw);
      const ids=['款号','SKU编码'].filter(k=>names[k].has(name));
      if(!label&&(ids.length!==1||map[ids[0]]!==undefined)){valid=false;break}
      if(label)pictures++;
      else map[ids[0]]=j;
      mapping.push({col:address(part,j),name:label||st.safeLabel(raw)||ids[0],field:label?'图片引用':ids[0]});
    }
    if(!valid||!pictures||!Object.keys(map).length)continue;
    let scope;
    try{scope=brandScope(part,h)}catch{return}
    const evidence=new Map();
    for(const r of part.data.slice(h+1)){
      if(r.c.length!==cells.length)continue;
      const ref={};
      for(const [field,i] of Object.entries(map)){
        const v=r.c[i];
        if(v==null||v==='')continue;
        if(typeof v!=='string'||!v.trim()||v.length>100||st.unsafeValue(v,true)||checkIdentifier(v.trim())||/^[=+@-]/.test(v.trim())){ref.bad=true;break}
        ref[field]=v.trim();
      }
      evidence.set(r.n,ref);
    }
    return {...scope,evidence,removed:part.native?.removed,view:{sheet:part.sheet,header:header.n,count:0,referenceRows:part.data.length-h-1,
      title:'款图对照',table:'ERP-PICTURES',mapping,basis:'按本批商品档案核对，图片行不计入商品数量。'}};
  }
}
export async function inspectErpPictures(parts,choices,provider,archive,cellLinks,store,signal){
  const bySheet=new Map(),seen=new WeakMap(),byHash=new Map();
  if(!isPriority(provider)&&!['local','other'].includes(provider))return bySheet;
  let remaining=store?pictureVolume:fileLimit,count=0;
  async function image(asset){
    signal?.throwIfAborted();
    if(seen.has(asset))return seen.get(asset);
    let info={issue:'内嵌图片无法读取或格式不支持'};
    if(asset.size>st.limits.image||asset.size>remaining)info={issue:'图片超出本批读取上限，请分批导入'};
    else if(asset.size>0){
      remaining-=asset.size;
      try{
        const raw=await asset.read();
        const bytes=Buffer.from(raw.buffer,raw.byteOffset,raw.byteLength);
        if(bytes.length===asset.size)info={image:checkedPicture(bytes,byHash)};
      }catch{/* 原文件的路径或错误文本不进入结果 */}
      if(info.image)store?.keep(info.image);
    }
    seen.set(asset,info);return info;
  }
  for(const [index,c] of choices.entries()){
    const v=c.view;
    if(!isPriority(provider)&&!['ERP-STYLES','B02'].includes(v.table))continue;
    if(!v.header||!visibleTables.has(v.table)&&!v.options)continue;
    const part=parts[index],heading=part.data.find(r=>r.n===v.header);
    if(!heading)continue;
    const columns=new Map(),sourceRows=new Map(),entries=[],occupied=new Set(),visibility=cellLinks?.get(part.data);
    for(const [j,raw] of heading.c.entries()){
      const label=pictureTitle(raw);
      if(label)columns.set(j,label);
    }
    const removed=new Set((c.removed||[]).map(r=>r.line));
    for(const r of part.data)if(r.n>v.header&&!removed.has(r.n))sourceRows.set(r.n,r);
    const add=item=>{
      check(++count<=st.limits.images,'本批图片和引用超过四万处，请把报表分批导入。');
      entries.push(item);
    };
    for(const p of part.pics||[]){
      const {n:line,col}=p;
      if(line!=null&&(line<=v.header||removed.has(line)))continue;
      const row=sourceRows.get(line),field=columns.get(col);
      const base={line,col:address(part,col),field:field||'',source:p.source};
      if(p.source==='图片公式'&&!p.bindingIssue&&field&&row?.c.length===heading.c.length&&pictureTargets(row.c[col],cellLinks).length)continue;
      occupied.add(line+'-'+col);
      if(p.bindingIssue||!row||!field||row.c.length!==heading.c.length){
        add({...base,issue:p.bindingIssue||'缺少明确的图片列或原行位置'});continue;
      }
      if(!p.asset||p.issue){
        add({...base,issue:'缺少可读取的内嵌图片'});continue;
      }
      add({...base,...await image(p.asset)});
    }
    for(const {n:line,c:cells} of sourceRows.values())for(const [j,field] of columns){
      if(occupied.has(line+'-'+j))continue;
      const links=pictureTargets(cells[j],cellLinks);
      if(links.length){
        for(const [i,target] of links.entries()){
          const entry={line,col:address(part,j),field,source:'链接',issue:'只记录链接所在位置，未下载'};
          if(links.length>1)entry.linkNo=i+1;
          rememberTarget(entry,visibility?.hidden(line,j)?{issue:'图片链接位于隐藏行或列'}:
            cells.length===heading.c.length?target:{issue:'图片行的列数与表头不一致'});
          add(entry);
        }
        continue;
      }
      const source=referenceKind(cells[j]);
      if(source)add({line,col:address(part,j),field,source,...(archive&&source==='文件名'?{fileRef:fileReference(cells[j])}:{}),
        issue:source==='链接'?'只记录链接所在位置，未下载':source==='文件名'?'只记录文件引用位置，未读取表外文件':'未获得可核对的图片文件'});
    }
    if(!entries.length&&!columns.size&&part.format!=='XLS')continue;
    entries.sort((a,b)=>(a.line??Infinity)-(b.line??Infinity));
    bySheet.set(v.sheet,{entries,legacy:part.format==='XLS',columns:columns.size});
  }
  if(archive){
    const items=[];
    for(const [i,asset] of parts.media.loose.entries()){
      items.push({name:asset.name,ref:'文件 '+archive+' · 图 '+(i+1),...await image(asset)});
    }
    bySheet.set('archive',items);
  }
  // 用户另行选择下载的链接仍有独立的 128 MiB 上限。
  initDownloads(bySheet,byHash,Math.min(remaining,fileLimit));
  return bySheet;
}
const location=r=>'表 '+r.sheet+' · 原行 '+r.line;
function businessRows(result){
  if(result.run.report==='ERP-STYLES')return [
    ...result.origin.map((p,i)=>({pos:p.来源位置,status:'ok',catalog:true,style:result.rows[i].款号,sku:'',whole:true,basis:'款式图片表原款号'})),
    ...result.held.map(p=>({pos:p.来源位置,status:'hold',reason:p.原因}))
  ];
  if(result.list)return result.list.map(r=>({pos:location(r),status:r.status,catalog:r.table==='B02',
    basis:r.table==='B02'?'商品表原行':r.erp?.resolved?'商品表唯一 SKU':'原行款号和 SKU',
    proof:r.erp?.resolved?location(r.erp.match):location(r),
    sku:r.table==='P01'?r.values?.商家编码:r.values?.SKU编码,style:r.erp?.resolved?.款号||r.values?.款号||r.erp?.款号,
    color:r.erp?.resolved?.颜色||r.values?.颜色||r.erp?.颜色,size:r.erp?.resolved?.尺码||r.values?.尺码||r.erp?.尺码}));
  return [...result.origin.map((info,i)=>({pos:info.来源位置,status:'ok',catalog:true,sku:result.rows[i].SKU编码,style:result.rows[i].款号,
    color:result.rows[i].颜色,size:result.rows[i].尺码})),
    ...result.held.map(info=>({pos:info.来源位置,status:'hold'}))];
}
// 可序列化的结果只写本批位置与受控元数据。图像字节不进入 JSON、日志、链接或进度摘要。
export function bindErpPictures(result,source,chosen){
  if(!source?.size)return;
  const selected=chosen.map(c=>c.view.sheet).filter(id=>source.has(id));
  if(!selected.length&&!source.has('archive'))return;
  const rows=new Map(businessRows(result).map((r,i)=>[r.pos,{...r,index:i}]));
  // 商品表通过项和待核项分组存放，原行去向按原读取序号排列。
  if(!result.list)for(const info of [...result.origin,...result.held])rows.get(info.来源位置).index=info.序号-1;
  // 商品档案是这一批的优先依据。一张库存表的冲突行不能覆盖商品档案，也不能给别的款配图。
  const known=new Map(),conflict=new Set();
  for(const r of rows.values()){
    if(!r.sku||r.status!=='ok'||!r.style)continue;
    const old=known.get(r.sku);
    if(!old){known.set(r.sku,{...r});continue}
    for(const k of ['style','color','size']){
      if(!old[k])old[k]=r[k];
      if(r[k]&&r[k]!==old[k])conflict.add(r.sku);
    }
  }
  const photos=[],images=new Map(),unique=new Set(),styles=new Map(),held=[];
  const downloads=picturePlan(source);
  const stats={columns:0,embedded:0,unique:0,links:0,filenames:0,unresolved:0,eligible:0,saved:0,legacy:0,
    bound:0,unbound:0,styles:0,skus:0,archive:0,fromArchive:0};
  const packs=selected.map(sheet=>({sheet,...source.get(sheet)})),archive=source.get('archive');
  const catalog=productIndex(rows,conflict);
  for(const c of chosen)if(c.evidence){
    for(const [line,ref] of c.evidence){
      const item=ref.SKU编码?catalog.skus.get(ref.SKU编码):catalog.styles.get(ref.款号);
      const pos=location({sheet:c.view.sheet,line});
      if(ref.bad||!item||ref.款号&&item.style!==ref.款号){
        const reason=ref.bad||!ref.款号&&!ref.SKU编码?'图片表编号为空或格式异常':
          item?'图片表的款号与商品档案中该 SKU 的款号不一致':
          ref.SKU编码?'商品档案没有唯一通过核对的对应 SKU':'商品档案没有通过核对的对应款号';
        rows.set(pos,{pos,status:'hold',separate:true,reason});
        continue;
      }
      rows.set(pos,{...item,pos,catalog:false,separate:true,proof:item.pos,basis:item.whole?'对照表款号与商品档案一致':'对照表 SKU 与商品档案一致'});
    }
  }
  if(archive&&attachArchive(packs,archive,rows,catalog))stats.archive=archive.length;
  if(!packs.length)return;
  for(const pack of packs){
    const {sheet}=pack;
    stats.columns+=pack.columns;if(pack.legacy)stats.legacy++;
    for(const entry of pack.entries){
      const {line,col,source:kind,field}=entry,position=line?location({sheet,line}):entry.archiveRef||'表 '+sheet;
      let image=entry.image;
      const r=entry.row||rows.get(position),ok=r?.status==='ok'&&(!!r.sku||r.whole)&&!!r.style&&!conflict.has(r.sku);
      const id='P'+String(photos.length+1).padStart(5,'0');
      const rec={id,sheet,line,col,field,kind,position,...(Number.isInteger(r?.index)?{index:r.index+2}:{})};
      if(kind==='链接'){
        if(!entry.linkNo||entry.linkNo===1)stats.links++;
        if(entry.linkNo)rec.linkNo=entry.linkNo;
        const info=downloads.resolve(entry,ok,position,r?.reason||(conflict.has(r?.sku)?'同一 SKU 的款号或色码冲突':''),r?.style);
        rec.download=info.status;
        if(info.reason)rec.reason=info.reason;
        if(info.image){image=info.image;rec.kind='链接图片'}
      }
      if(r?.separate)rec.separate=true;
      if(entry.archiveRef)rec.archiveRef=entry.archiveRef;
      if(ok&&(image||kind==='链接'||kind==='文件名')){
        Object.assign(rec,{sku:r.sku,style:r.style,color:r.color||'',size:r.size||'',
          basis:entry.basis||r.basis||'商品表原行',proof:r.proof||r.pos||position});
      }
      if(image){
        unique.add(image.hash);
        if(kind==='图片包')stats.fromArchive++;
        else if(kind!=='链接')stats.embedded++;
        const canWrite=ok&&['jpg','png'].includes(image.ext);
        if(canWrite)stats.eligible++;
        let note;
        if(!ok)note=(r?.reason||(conflict.has(r?.sku)?'同一 SKU 的款号或色码冲突':'原行待核或款号、SKU 不全'))+'，未绑定';
        else if(!canWrite)note=kind==='链接'?'已绑定，WebP 可随原图包保存':'已绑定，此格式仅供本机预览';
        else note=r.whole?'已绑定整款，不指定色码':'已绑定款式和 SKU';
        Object.assign(rec,{hash:image.hash,ext:image.ext,width:image.width,height:image.height,eligible:canWrite,note});
        if(ok){
          stats.bound++;
          if(!styles.has(r.style))styles.set(r.style,new Map());
          const group=styles.get(r.style);
          if(!group.has(r.sku))group.set(r.sku,[]);
          group.get(r.sku).push(photos.length);
        }else{stats.unbound++;held.push(photos.length)}
        images.set(photos.length,image);
      }else{
        if(kind==='文件名')stats.filenames++;
        else if(kind!=='链接')stats.unresolved++;
        rec.note=rec.download==='下载失败'?rec.reason:entry.issue;
      }
      photos.push(rec);
    }
  }
  // 相同图片可以被多个 SKU 引用。摘要只去重文件，不能用来推断款式或扩大配图范围。
  const preview=[],byStyle=new Map(),bySku=new Map(),gallery=[],choices=[],bindings=[];
  const order=new Map();
  for(const r of rows.values())if(r.catalog&&r.style&&r.status==='ok'&&!order.has(r.style))order.set(r.style,order.size);
  const ordered=[...styles].sort(([a],[b])=>(order.get(a)??order.size)-(order.get(b)??order.size));
  for(const [style,group] of ordered)for(const [sku,indices] of [...group].sort(([a],[b])=>Number(!!a)-Number(!!b))){
    const {color,size}=known.get(sku)||{},line=gallery.length+2;
    if(!byStyle.has(style))byStyle.set(style,line);
    if(sku)bySku.set(sku,line);
    choices.push({style,sku,color,size,offset:preview.length,count:indices.length});
    bindings.push({style,sku,color:color||'',size:size||'',photos:indices.map(i=>photos[i].id)});
    preview.push(...indices);
    for(let k=0;k<indices.length;k+=3){
      const batch=indices.slice(k,k+3);
      for(const [j,i] of batch.entries())Object.assign(photos[i],{albumLine:gallery.length+2,albumSlot:j+1});
      gallery.push({style,sku,color,size,batch});
    }
  }
  if(held.length)choices.push({offset:preview.length,count:held.length});
  preview.push(...held);
  stats.styles=byStyle.size;stats.skus=bySku.size;stats.unique=unique.size;
  stats.catalogStyles=order.size;
  stats.withoutPhoto=[...order.keys()].filter(style=>!byStyle.has(style)).length;
  if(photos.length)result.photos=photos;
  if(bindings.length)result.pictureBindings=bindings;
  result.run.pictures=stats;
  privateMedia.set(result,{images,preview,byStyle,bySku,gallery,choices});
  return downloads.publish(result,stats);
}
export function picturePage(result,offset){
  const box=privateMedia.get(result);
  check(box&&Number.isInteger(offset)&&offset>=0&&offset<box.preview.length,'请重新选择本批图片。');
  const items=[];let size=0;
  const top=result.photos[box.preview[offset]];
  for(const j of box.preview.slice(offset,offset+3)){
    const m=box.images.get(j),p=result.photos[j];
    if(size&&(p.style!==top.style||p.sku!==top.sku||size+(m.length??m.bytes.length)>4*1024*1024))break;
    const bytes=m.readBytes?m.readBytes():m.bytes;
    size+=bytes.length;
    items.push({position:p.position,col:p.col,field:p.field,linkNo:p.linkNo,sku:p.sku||'',style:p.style||'',color:p.color||'',size:p.size||'',note:p.note,archiveRef:p.archiveRef,
      basis:p.basis,proof:p.proof,url:'data:'+m.mime+';base64,'+bytes.toString('base64')});
  }
  const page={offset,total:box.preview.length,items};
  if(box.choices.length>1){
    const limit=200;
    let low=0,high=box.choices.length;
    while(low+1<high){
      const mid=(low+high)>>1;
      if(box.choices[mid].offset<=offset)low=mid;
      else high=mid;
    }
    const first=low-low%limit;
    page.choices=box.choices.slice(first,first+limit);
    page.selected=low-first;
    if(box.choices.length>limit){
      page.groups=[];
      for(let i=0;i<box.choices.length;i+=limit){
        const last=Math.min(box.choices.length,i+limit);
        page.groups.push({offset:box.choices[i].offset,first:i+1,last,style:box.choices[i].style});
      }
      page.group=first/limit;
    }
  }
  return page;
}
export function includeErpPictures(result,confirmed){
  const stats=result?.run.pictures;
  check(confirmed===undefined||confirmed===true&&(stats?.eligible>0||stats?.download?.downloaded>0)&&privateMedia.has(result),'当前选择中没有可随表保存的商品图片。');
  if(!stats)return;
  stats.saved=confirmed?stats.eligible:0;
  if(!stats.download?.downloaded)return;
  const groups=new Map();
  delete stats.download.archived;
  for(const p of result.photos){
    delete p.original;
    if(!confirmed||p.kind!=='链接图片'||!p.style||!p.albumLine||!p.hash)continue;
    if(!groups.has(p.hash))groups.set(p.hash,[]);
    groups.get(p.hash).push(p);
  }
  // ZIP 文件名从已核对编号生成，禁止把地址、原路径或远端文件名带到磁盘。
  const part=value=>/^[a-zA-Z0-9\u4e00-\u9fff_-]{1,42}$/.test(value||'')?value:'';
  for(const group of groups.values()){
    const first=group[0];
    const style=group.every(p=>p.style===first.style)?part(first.style):'多款共用';
    const sku=group.every(p=>p.sku===first.sku)?part(first.sku):'共用';
    const name=['原图',style,sku,first.id].filter(Boolean).join('_')+'.'+first.ext;
    for(const p of group)p.original=name;
  }
  if(confirmed)stats.download.archived=groups.size;
}
export function linkedOriginals(result){
  const d=result.run.pictures?.download;
  if(!d?.archived)return;
  const images=new Map(),rows=[['款号','SKU编码','图片文件名']],media=privateMedia.get(result);
  for(const [i,p] of result.photos.entries()){
    if(!p.original)continue;
    const m=media?.images.get(i);
    check(p.kind==='链接图片'&&m?.hash===p.hash&&p.ext===m.ext&&p.albumLine&&p.style&&
      /^原图_[\u4e00-\u9fffa-zA-Z0-9_-]{1,96}\.(?:jpg|png|webp)$/.test(p.original),'图片与原图包记录不一致，请重新核对。');
    const saved=images.get(p.original);
    const bytes=m.readBytes?saved||m.readBytes():m.bytes;
    check(saved?saved===bytes:digest(bytes)===p.hash,'原图与预览内容不一致，请重新核对。');
    images.set(p.original,bytes);
    rows.push([p.style,p.sku||'',p.original]);
  }
  check(images.size===d.archived&&rows.length===d.downloaded+1,'原图包数量与本次配款不一致，请重新核对。');
  return {images,rows};
}
export function pictureSummary(run){
  const p=run.pictures;
  if(!p)return [];
  const references=run.input.sheets.reduce((n,s)=>n+(s.referenceRows||0),0);
  return [...(references?[['款图对照行数',references]]:[]),
    ['已配图款数',p.styles],['已配图 SKU 数',p.skus],['商品档案中尚未配到图的款数',p.withoutPhoto],
    ['确认关联的图片位置',p.bound],['已识别的不同图片文件',p.unique],['实际写入的图片位置',p.saved],
    ['待核的图片与引用',p.unbound+p.unresolved+(p.download?p.download.blocked+p.download.failed:0)],['图片链接或文件名的单元格',p.links+p.filenames],
    ...(p.download?[['已下载的不同链接',p.download.files],['已配款的链接图片位置',p.download.downloaded],
      ['跳过的链接位置',p.download.blocked],['下载失败的位置',p.download.failed],['尚未下载的位置',p.download.pending]]:[]),
    ['配图说明',p.bound?(p.skus?'点款号看整款，点带下划线的 SKU 看对应色码。':'点款号看整款。')+'图册中的来源可以追到原行。':'本批没有已绑定款式的图片。'],
    ...(p.download?.archived?[['下载原图文件数',p.download.archived],['原图位置','见同目录「款式原图.zip」，包内「款图对照.xlsx」保留每处引用。']]:[]),
    ['图片保存',p.saved?'JPG 与 PNG 按文件内容去重，每个图片位置单独保留。':p.download?.archived?'图册保留索引，WebP 保存在原图包。':'本次只记录索引，不另存图片。']];
}
// 保留商品表的四个标准列。款号跳到该款第一组图，SKU 只跳到完全对应的色码。
export function albumLinks(result,rows,fields){
  const media=privateMedia.get(result),links=[];
  if(!media?.gallery.length)return links;
  const skuCol=fields.indexOf('SKU编码')+1,styleCol=fields.indexOf('款号')+1;
  for(const [i,row] of rows.entries()){
    const v=row.values||row,sku=v.SKU编码,style=v.款号||row.erp?.resolved?.款号||row.erp?.款号;
    if(!style||!sku&&result.run.report!=='ERP-STYLES')continue;
    const add=(column,line)=>{if(column&&line)links.push({row:i+2,column,target:'款式图册',line})};
    if(v.款号)add(styleCol,media.byStyle.get(style));
    const line=media.bySku.get(sku);
    if(line&&media.gallery[line-2].style===style)add(skuCol,line);
  }
  return links;
}
export function pictureSheet(sheet,result){
  const stats=result.run.pictures;
  if(!stats||!result.photos?.length)return;
  const embeds=[],links=[],rows=[['查看图册','原表位置','图片列','原列名或视角','来源','款号','SKU编码','颜色','尺码','处理结果','图片编号','绑定依据','依据原行','图片摘要 SHA-256','图片包位置']];
  if(stats.download?.archived)rows[0].push('下载原图文件名');
  let imported=0;
  const verified=new Set(),media=privateMedia.get(result);
  check(media,'请在本次图片核对后重新导出。');
  if(media.gallery.length){
    const jumps=[],album=[['款号','SKU编码','颜色','尺码','款图 1','款图 2','款图 3','图 1 来源','图 2 来源','图 3 来源']];
    for(const {style,sku,color,size,batch} of media.gallery){
      const row=album.length+1,values=[style,sku,color||'',size||'','','','','','',''];
      for(const [j,i] of batch.entries()){
        const p=result.photos[i],image=media.images.get(i);
        check(p.style===style&&p.sku===sku&&p.albumLine===row&&p.albumSlot===j+1&&image?.hash===p.hash,'图片与本批款号或 SKU 不一致，请重新导入。');
        if(p.eligible&&stats.saved>0){
          check(image.readBytes||verified.has(image)||digest(image.bytes)===p.hash,'待保存图片与本次预览不一致。');
          verified.add(image);
          embeds.push({row,column:5+j,image});imported++;
        }else values[4+j]=(p.original?'见原图包 ':'仅索引 ')+p.id;
        values[7+j]=p.id+' · '+p.field+(p.linkNo?' · 第 '+p.linkNo+' 张':'');
        jumps.push({row,column:8+j,target:'商品图片',line:i+2});
      }
      album.push(values);
    }
    sheet('款式图册',album,[22,25,15,12,22,22,22,29,29,29],jumps,false,[0,1,3],embeds);
  }
  for(const [i,r] of result.photos.entries()){
    const row=i+2,save=r.eligible&&stats.saved>0;
    if(r.albumLine)links.push({row,column:1,target:'款式图册',line:r.albumLine});
    if(r.index&&(!r.separate||r.proof))links.push({row,column:r.separate?13:2,target:'原行去向',line:r.index});
    rows.push([r.albumLine?'图册第 '+r.albumLine+' 行 · 图 '+r.albumSlot:r.hash?'图片待核':'未取得',r.position,
      r.col?r.col+' 列':'',r.field,r.kind+(r.linkNo?' · 第 '+r.linkNo+' 个':''),r.style||'',r.sku||'',r.color||'',r.size||'',
      save?'已绑定，随表保存':r.original?'已绑定，见款式原图.zip':r.reason||r.note,r.id,r.basis||'',r.proof||'',r.hash||'',r.archiveRef||'',
      ...(stats.download?.archived?[r.original||'']:[])]);
  }
  check(imported===stats.saved,'保存图片的数量与本次确认不符。');
  sheet('商品图片',rows,[24,24,14,22,18,22,26,16,12,46,15,32,25,72,24,...(stats.download?.archived?[50]:[])],links);
}
