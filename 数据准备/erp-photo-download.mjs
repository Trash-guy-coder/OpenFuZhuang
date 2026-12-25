// 导入时只整理候选。地址、网站与字节仅在当前批次内存里，网页不能提交下载地址。
import {crc32} from 'node:zlib';
import {probeImage} from '../工作台/node.mjs';
import {digest} from './office-values.mjs';
import {check} from './transport.mjs';
import {imageTarget,requestPicture,remoteImageLimit} from './erp-photo-request.mjs';

const batches=new WeakMap(),targets=new WeakMap(),plans=new WeakMap();
const maxPerClick=500;
const sampleSize=12;
const problem='图片文件损坏、格式不符或分辨率太高';
const full='本批图片达到读取上限，请分批导入';
const stale='图片范围已改变，请按当前预览重新选择。';
const invalid='无法确认图片直链，请核对原表';
const starts=/^(?:https?:)?\/\//i;
const formula=/^=?\s*(?:_xlfn\.)?(?:image|hyperlink)\s*\(\s*"([^"\r\n]+)"(?:\s*[,;]\s*(?:"(?:[^"]|"")*"|\d+(?:\.\d+)?)?){0,4}\s*\)$/i;

// 只识别单个超链接、文字地址和第一项是字符串常量的图片公式。绝不计算公式或取用其它列。
export function pictureTargets(cell,cellLinks){
  const meta=cellLinks?.get(cell);
  if(meta?.target){
    const target=imageTarget(meta.target);
    if(typeof meta.display==='string'&&starts.test(meta.display.trim())&&target.url!==imageTarget(meta.display.trim()).url)
      return [{issue:'链接显示文字与实际地址不一致'}];
    return [target];
  }
  const text=meta?.formula??cell;
  if(typeof text!=='string'||!text.trim())return [];
  const value=text.trim();
  const literal=formula.exec(value);
  if(literal)return [imageTarget(literal[1])];
  if(meta?.formula)return [];
  let parts;
  if(value.startsWith('[')){
    try{parts=JSON.parse(value)}catch{return []}
    if(!Array.isArray(parts)||!parts.length||!parts.every(x=>typeof x==='string'&&starts.test(x.trim())))return [];
  }else if(starts.test(value)){
    // 地址内的逗号、分号等保留，只有紧接下一条网址才分开。
    parts=value.split(/[\s,，;；|、](?=(?:https?:)?\/\/)/i);
    for(let i=0;i<parts.length-1;i++)parts[i]=parts[i].trimEnd().replace(/[,，;；|、]$/,'');
  }else return [];
  if(parts.length>100)return [{issue:'单格链接超过 100 个，请拆列后导入'}];
  return parts.map(part=>imageTarget(part.trim()));
}
export function rememberTarget(entry,target){targets.set(entry,target)}
export function initDownloads(source,byHash,remaining){
  batches.set(source,{byHash,remaining,results:new Map()});
}
// 本批内嵌图、ZIP 和下载图片共用字节摘要。相同文件只存一份，每个原图位置仍单独留证。
export function checkedPicture(bytes,byHash,mime){
  const meta=probeImage(bytes);
  if(mime&&mime!=='application/octet-stream'&&mime!==meta.mime)throw Error(problem);
  if(meta.ext==='png')for(let i=8;i<bytes.length;){
    const end=i+8+bytes.readUInt32BE(i);
    if(crc32(bytes.subarray(i+4,end))!==bytes.readUInt32BE(end))throw Error(problem);
    i=end+4;
  }
  const hash=digest(bytes);
  if(!byHash.has(hash))byHash.set(hash,{...meta,hash,bytes});
  return byHash.get(hash);
}

export function picturePlan(source){
  const batch=batches.get(source),sites=new Map(),jobs=new Map(),issues=new Map(),complete=new Set();
  const counts={references:0,downloaded:0,blocked:0,failed:0,pending:0,files:0};
  function resolve(entry,ok,position,reasonIfHeld,style){
    const {url,host,issue}=targets.get(entry)||{};
    counts.references++;
    const cached=ok&&url?batch?.results.get(url):null;
    if(cached?.image){
      complete.add(url);counts.downloaded++;
      return {image:cached.image,status:'已下载'};
    }
    let reason='',status='';
    if(!ok||!url||!batch||!batch.remaining){
      reason=!ok?reasonIfHeld||'原行或款号、SKU 未通过核对':!url?issue||invalid:full;
      counts.blocked++;status='已跳过';
    }else{
      if(cached){counts.failed++;reason=cached.issue;status='下载失败'}
      else{counts.pending++;status='未下载'}
      if((!cached||cached.retry)&&!jobs.has(url)){
        if(!sites.has(host))sites.set(host,{id:sites.size+1,host,count:0,retry:0});
        const site=sites.get(host);
        site.count++;
        if(cached)site.retry++;
        jobs.set(url,{site:site.id,host,url,style,retry:!!cached});
      }
    }
    if(reason){
      if(!issues.has(reason))issues.set(reason,{reason,first:position+(entry.col?' · '+entry.col+' 列':''),count:0});
      issues.get(reason).count++;
    }
    return {status,reason};
  }
  function publish(result,stats){
    if(!counts.references)return {...stats};
    counts.files=complete.size;
    stats.download=counts;
    const offered=[...sites.values()].slice(0,100);
    if(offered.length)plans.set(result,{jobs:[...jobs.values()],batch,sites:offered.length});
    // 域名只供本次点选。导出的核对结果不包含域名、查询参数、下载凭据或原链接。
    return {...stats,sites:offered,issues:[...issues.values()],perClick:maxPerClick,perSample:sampleSize,moreSites:sites.size-offered.length};
  }
  return {resolve,publish};
}

// 先看一小批时优先取每款的前两张。只从用户选中的域名、本次核准的款号与原有链接取样。
function sampleLinks(jobs){
  const counts=new Map(),sample=[],extra=[];
  for(const job of jobs){
    const n=counts.get(job.style)||0;
    if(n>=2||!n&&counts.size>=sampleSize/2)extra.push(job);
    else{
      counts.set(job.style,n+1);
      sample.push(job);
      if(sample.length===sampleSize)break;
    }
  }
  return sample.concat(extra.slice(0,sampleSize-sample.length));
}
export async function downloadPictures(result,ids,{signal,request=requestPicture,progress,timeoutMs=120000,sample=false}={}){
  const plan=plans.get(result);
  check(plan&&Array.isArray(ids)&&ids.length>0&&ids.length<=plan.sites&&ids.length===new Set(ids).size&&
    ids.every(id=>Number.isInteger(id)&&id>0&&id<=plan.sites),stale);
  const selected=new Set(ids),{batch}=plan;
  const jobs=plan.jobs.filter(job=>selected.has(job.site)).sort((a,b)=>Number(a.retry)-Number(b.retry));
  const queue=sample?sampleLinks(jobs):jobs.slice(0,maxPerClick);
  check(queue.length,stale);
  plans.delete(result);
  const deadline=AbortSignal.timeout(timeoutMs),active=signal?AbortSignal.any([signal,deadline]):deadline;
  const paused=new Set();
  let cursor=0,done=0,success=0;
  progress?.(0,queue.length);
  async function worker(){
    while(cursor<queue.length&&!active.aborted&&batch.remaining>0){
      const {url,host}=queue[cursor++];
      if(paused.has(host))continue;
      let received;
      try{received=await request(url,{signal:active,limit:Math.min(batch.remaining,remoteImageLimit)})}
      catch{received={issue:'无法连接图片来源，请稍后重试',retry:true}}
      if(active.aborted)return;
      const {bytes,mime,issue,retry,slow}=received||{};
      if(slow)paused.add(host);
      let cached;
      if(issue)cached={issue,retry:!!retry};
      else if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>remoteImageLimit)cached={issue:problem};
      else if(bytes.length>batch.remaining)cached={issue:full};
      else{
        batch.remaining-=bytes.length;
        try{
          cached={image:checkedPicture(bytes,batch.byHash,mime)};
          success++;
        }catch{cached={issue:problem}}
      }
      batch.results.set(url,cached);
      done++;
      progress?.(done,queue.length);
    }
  }
  await Promise.all(Array.from({length:Math.min(queue.length,3)},worker));
  return {done,success,stopped:!!signal?.aborted,timedOut:deadline.aborted,limited:paused.size>0};
}
