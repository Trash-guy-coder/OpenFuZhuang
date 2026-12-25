// 图片 ZIP 仅在内存中查找。文件名及表中路径不写进核对结果。匹配区分大小写和前导零。
import {studio as st} from '../工作台/node.mjs';
import {check} from './transport.mjs';

export function fileReference(value){
  if(typeof value!=='string')return '';
  const path=value.trim().replaceAll('\\','/');
  if(!/\.(?:png|jpe?g|webp)$/i.test(path)||path.length>1024||/[:\x00-\x1f|;，,]/.test(path)||
     path.split('/').some(x=>!x||x==='.'||x==='..'))return '';
  return path;
}
const base=path=>path.split('/').at(-1);
function imageView(part){
  if(part.length>32)return '';
  return st.viewFor(part)||(/^(?:主图|辅图|副图|详情图|颜色图|正面图?|反面图?|背面图?|侧面图?|细节图?|模特图?|平铺图?)(?:\d{1,2})?$/.test(part)?part:'');
}
function indexNames(items){
  const full=new Map(),short=new Map();
  for(const item of items){
    full.set(item.name,item);
    const k=base(item.name);
    short.set(k,short.has(k)?null:item);
  }
  return key=>key.includes('/')?full.get(key):short.get(key);
}
function candidates(path,styles,skus){
  const split=path.split('/'),stem=split.pop().replace(/\.[^.]+$/,'');
  const matches=[];
  const find=(k,field)=>{
    if(skus.has(k))matches.push({r:skus.get(k),field,basis:'图片文件名与 SKU 一致'});
    if(styles.has(k))matches.push({r:styles.get(k),field,basis:'图片文件名与款号一致'});
  };
  find(stem,'商品图片');
  const suffix=/^(.+)[_ -]([^_ -]+)$/.exec(stem);
  if(suffix&&imageView(suffix[2]))find(suffix[1],imageView(suffix[2]));
  const folder=split.at(-1);
  if(folder&&imageView(stem))find(folder,imageView(stem));
  // 若图片放在另一个已知款号的目录下，不单凭文件名配款。
  if(matches.length&&folder&&styles.has(folder)&&matches.some(m=>m.r.style!==folder))return [null,null];
  return matches;
}
// 只从本次勾选且核对通过的商品档案中建立编号字典。表内文件引用仍按原行取证。
export function productIndex(rows,conflict){
  const styles=new Map(),skus=new Map();
  for(const r of rows.values()){
    if(r.catalog&&r.status==='ok'&&r.whole&&r.style&&!r.sku){
      if(!styles.has(r.style))styles.set(r.style,r);
      continue;
    }
    if(!r.catalog||r.status!=='ok'||!r.sku||!r.style||conflict.has(r.sku))continue;
    skus.set(r.sku,r);
    if(!styles.has(r.style))styles.set(r.style,{style:r.style,sku:'',pos:r.pos,index:r.index,status:'ok',whole:true});
  }
  return {styles,skus};
}
export function attachArchive(packs,archive,rows,{styles,skus}){
  const used=new Set(),more=[],lookup=indexNames(archive);
  for(const pack of packs){
    pack.entries=pack.entries.map(entry=>{
      if(!entry.fileRef)return entry;
      const match=lookup(entry.fileRef);
      if(!match)return {...entry,issue:match===null?'图片包内有同名文件，请用完整相对路径核对':'图片包中没有唯一同名文件'};
      used.add(match);
      const row=rows.get('表 '+pack.sheet+' · 原行 '+entry.line);
      const named=candidates(match.name,styles,skus);
      const blocked=named.length>1||named.length===1&&
        (row?.style!==named[0].r.style||named[0].r.sku&&row?.sku!==named[0].r.sku);
      const issue=blocked?'图片文件名与原行编号不符或含义不唯一':match.issue;
      return {...entry,source:'图片包',image:issue?undefined:match.image,issue,archiveRef:match.ref,
        basis:'原行图片文件名与图片包一致'};
    });
  }
  for(const item of archive){
    if(used.has(item))continue;
    const named=candidates(item.name,styles,skus);
    const unique=named.length===1?named[0]:null;
    const issue=item.issue||(unique?'':named.length?'文件名可对应多个款号或 SKU':'图片包没有对应的确切款号或 SKU');
    more.push({source:'图片包',archiveRef:item.ref,field:unique?.field||'图片包',col:'',
      image:issue?undefined:item.image,issue,row:unique?.r,basis:unique?.basis});
  }
  check(more.length+packs.reduce((n,x)=>n+x.entries.length,0)<=st.limits.images,'所选图片和引用超过四万处，请分批处理。');
  if(more.length)packs.push({entries:more,columns:0});
  return true;
}
