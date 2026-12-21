'use strict';
// 这里只检查文件元数据。先让用户确认范围，再把选中的 File 传给工作线程。
function planIntake(files){
  if(files.length>40036)throw Error('文件过多，请按品牌或波段分批。');
  const excluded={nested:0,json:0,convert:0,system:0,other:0};
  const plain=[],inside=[],tables=[],archives=[],pictures=[];
  let folder=false;
  for(const file of files){
    const path=file.webkitRelativePath||file.path||file.name;
    if(typeof path!=='string'||!path||path.includes('\\')||path.startsWith('/')||/^[a-z]:/i.test(path))
      throw Error('文件路径异常，请直接选择本批文件。');
    const parts=path.split('/');
    if(parts.length>13)throw Error('目录层级太深，请只选本批资料所在的文件夹。');
    if(parts.some(x=>!x||x==='..'||x==='.')||parts.at(-1)!==file.name)
      throw Error('文件路径与名称不一致，请重新选择文件。');
    if(parts.length>1)folder=true;
    if(parts.some(x=>/^(?:\.|~\$|__MACOSX$|Thumbs\.db$|desktop\.ini$)/i.test(x))){excluded.system++;continue}
    if(parts.length===1)plain.push({file,path,depth:1});
    else inside.push({file,path,depth:parts.length});
  }
  // 文件选择器与拖放返回的目录顺序可能不同。避免进度依据在下次选择同一目录时失效。
  inside.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  for(const {file,path,depth} of plain.concat(inside)){
    if(/\.(?:png|webp|jpe?g)$/i.test(path))pictures.push(file);
    else if(/\.(?:xls|xlsx|tsv|csv|zip)$/i.test(path)){
      if(depth>2)excluded.nested++;
      else if(/\.zip$/i.test(path))archives.push(file);
      else tables.push(file);
    }else if(/\.json$/i.test(path)){
      if(depth===1)tables.push(file);
      else excluded.json++;
    }else if(/\.(?:et|xlsm|xlsb)$/i.test(path)){
      if(depth===1)throw Error('请用 WPS 将 ET、XLSM 或 XLSB 另存为无宏的 XLSX，再重新选择。');
      excluded.convert++;
    }else if(depth===1)throw Error('不支持所选文件。请选 Excel、CSV、TSV、取数结果 JSON、图片或图片 ZIP。');
    else excluded.other++;
  }
  return {folder,tables,archives,pictures,excluded};
}

// 模糊查找只用于导航。结果始终保留原始款号，同名、全半角和大小写不作为业务配款依据。
const foldedQuery=v=>String(v??'').normalize('NFKC').trim().toLowerCase();
function findStyleCards(cards,query,{album=false,filter=''}={}){
  const q=foldedQuery(query),exact=[],prefix=[],partial=[];
  const rank=value=>{
    const s=foldedQuery(value);
    return s===q?0:s.startsWith(q)?1:s.includes(q)?2:3;
  };
  for(let i=0;i<cards.length;i++){
    const c=cards[i];
    if(album&&(!c.图片||filter&&c.图片状态!==filter))continue;
    if(!q){prefix.push(i);continue}
    let score=rank(c.款号);
    for(const sku of c.色码||[]){
      if(score===0)break;
      score=Math.min(score,rank(sku.SKU编码));
    }
    if(score===0)exact.push(i);
    else if(score===1)prefix.push(i);
    else if(score===2)partial.push(i);
  }
  const positions=exact.concat(prefix,partial);
  return {positions,target:q&&(exact.length===1||positions.length===1)?positions[0]:null};
}
if(typeof module!=='undefined')module.exports={planIntake,findStyleCards};
