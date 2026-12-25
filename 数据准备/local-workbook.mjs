// 本地工作簿和编号台账共用边界。交回的任务表与旧式二进制表仍使用较小的上限。
import {pictureColumn} from './design-fields.mjs';
import {imageFile} from './design-pictures.mjs';
import {fileUploadPart,erpBatchPart,maxErpFiles} from './report-sources.mjs';
import {memoryThreshold,pictureVolume,reportBlob} from './erp-storage.mjs';

const MiB=1024*1024;
export const fileLimit=128*MiB;
// 设计原表按已绑定的任务识别。个人交回表、接口查询编号表和其他部门任务沿用原边界。
export const reportLimit=2*1024*MiB;
const report=new RegExp('^(?:'+fileUploadPart+'-xlsx|'+erpBatchPart+')$');
export const largeReport=(kind,design=false)=>report.test(kind)||kind==='match-xlsx'||design&&kind==='xlsx';
export const uploadLimit=(kind,design=false)=>largeReport(kind,design)?reportLimit+(kind.endsWith('-batch')?1+maxErpFiles*5:0):
  /^(?:erp-)?xlsx$/.test(kind)?fileLimit:24*MiB;
export const reportPartLimit=ext=>['xlsx','zip'].includes(ext)?reportLimit:uploadLimit(ext);
export const reportHint='XLSX 和图片 ZIP 合计最大 2 GB（2,048 MiB），XLS、CSV、TSV 每份最大 24 MiB。';
export const acceptWorkbook=(ext,bytes)=>['xlsx','xls','csv','tsv'].includes(ext)&&Buffer.isBuffer(bytes)&&
  bytes.length>0&&bytes.length<=uploadLimit(ext);
export const fileHint='XLSX 最大 128 MiB，XLS、CSV、TSV 最大 24 MiB。';
export const designHint='带图 XLSX 最大 2 GB（2,048 MiB），XLS、CSV、TSV 最大 24 MiB。';
export function workbookBlob(ext,bytes,design=false){
  if(!design||ext!=='xlsx')return acceptWorkbook(ext,bytes)?reportBlob(bytes):null;
  if(Buffer.isBuffer(bytes)&&bytes.length>reportLimit)return null;
  const blob=reportBlob(bytes);
  return blob?.size>0&&blob.size<=reportLimit?blob:null;
}

// 沿用工作台的 OOXML 关系和绝对行号。只认表头明确的图片列，不猜测孤立的浮动图或访问外链。
export function anchored(part,header){
  const titles=part.data[header].c,rows=new Set(part.data.slice(header+1).map(r=>r.n));
  return (part.pics||[]).filter(p=>Number.isInteger(p.col)&&p.col>=0&&pictureColumn(titles[p.col])&&rows.has(p.n));
}
export async function workbookPictures(selected,locate,signal,allowed){
  const photos=new Map(),cache=new Map(),byRow=new Map();
  let missing=0,used=0,references=0,kept=0;
  for(const {part,plan} of selected){
    for(const {n,asset,issue,bindingIssue} of anchored(part,plan.header)){
      signal?.throwIfAborted();
      const ref=locate(part,n);
      if(allowed&&!allowed.has(ref))continue;
      if(issue||bindingIssue||!asset||++references>40000){missing++;continue}
      if(!cache.has(asset)){
        let f=null;
        if(asset.size>0&&asset.size<=32*MiB&&used+asset.size<=pictureVolume){
          used+=asset.size;
          try{
            const raw=await asset.read(),bytes=Buffer.from(raw.buffer,raw.byteOffset,raw.byteLength);
            if(bytes.length===asset.size)f=imageFile(bytes);
            if(f&&!photos.has(f.key)){
              // 超过内存预算后只留已经核验的 ZIP 成员，按需重读，不把 2 GB 原图放进任务数据。
              if(kept+bytes.length<=memoryThreshold){photos.set(f.key,bytes);kept+=bytes.length}
              else photos.set(f.key,asset);
            }
          }catch{/* 损坏或有问题的单个资源单独计数。 */}
        }
        cache.set(asset,f);
      }
      const f=cache.get(asset);
      if(!f){missing++;continue}
      if(!byRow.has(ref))byRow.set(ref,new Map());
      byRow.get(ref).set(f.key,f);
    }
  }
  signal?.throwIfAborted();
  return {photos,byRow,missing};
}
export async function attachLocalPictures(d,selected,signal){
  const rows=new Map(d.rows.map(r=>[r.ref,r]));
  const {photos,byRow,missing}=await workbookPictures(selected,(part,n)=>part.id+'-'+n,signal,rows);
  for(const [ref,files] of byRow)rows.get(ref).localPictures=[...files.values()];
  d.localPhotos={pictures:photos.size,missing};
  return photos;
}
