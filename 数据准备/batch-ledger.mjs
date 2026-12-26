// D1 分批规划与可恢复批次台账。
// 保留单批 8 份 / 2 GiB / 2 万行资源保护，按品牌、来源、时间区间与业务键追踪断点续跑、去重与修订。
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {dirname} from 'node:path';
import {check} from './transport.mjs';
import {maxErpFiles,isPriority} from './report-sources.mjs';
import {reportLimit} from './local-workbook.mjs';

const MiB=1024*1024;
export const ERP_SINGLE_BATCH_LIMITS=Object.freeze({
  maxFiles:maxErpFiles,
  maxBytes:reportLimit,
  maxRows:20000,
  maxTextFileBytes:24*MiB
});

const sha256=data=>createHash('sha256').update(typeof data==='string'?Buffer.from(data,'utf8'):data).digest('hex');

// 读取前给出容量边界、拆分建议和实际单批限制，不绕过或取消单批保护。
export function assessBatchCapacity({source='other',files=[],estimatedRows=0,hasWideSizeMatrix=false}={}){
  const namedErp=isPriority(source);
  const limits=ERP_SINGLE_BATCH_LIMITS;
  const fileCount=Array.isArray(files)?files.length:Number(files)||0;
  const totalBytes=Array.isArray(files)?files.reduce((s,f)=>s+(Number(f?.size)||0),0):0;
  const rows=Number(estimatedRows)||0;
  const reasons=[];
  if(fileCount>limits.maxFiles)reasons.push('文件数超过单批上限（'+fileCount+' > '+limits.maxFiles+' 份）');
  if(totalBytes>limits.maxBytes)reasons.push('文件总大小超过单批上限（'+(totalBytes/MiB).toFixed(1)+' MiB > 2,048 MiB）');
  if(rows>limits.maxRows)reasons.push('明细行数超过单批上限（'+rows+' > '+limits.maxRows+' 行）');
  if(Array.isArray(files)){
    for(const f of files){
      const ext=String(f?.ext||f?.name?.split('.').pop()||'').toLowerCase();
      if(['csv','tsv','xls'].includes(ext)&&(Number(f?.size)||0)>limits.maxTextFileBytes){
        reasons.push('单份 '+ext.toUpperCase()+' 文件超过 24 MiB 上限');
      }
    }
  }
  const byRows=rows>0?Math.ceil(rows/limits.maxRows):1;
  const byFiles=fileCount>0?Math.ceil(fileCount/limits.maxFiles):1;
  const byBytes=totalBytes>0?Math.ceil(totalBytes/limits.maxBytes):1;
  const recommendedBatches=Math.max(1,byRows,byFiles,byBytes);
  const guidance=[
    '同一批只处理同一品牌、同一套编号，跨批引用商品色码主档时先锁定主档版本与摘要。',
    '单批严守最多 '+limits.maxFiles+' 份文件、合计 2 GiB、最多 '+limits.maxRows+' 行的保护边界。',
    ...(recommendedBatches>1?['建议按时间区间（例如按周或按自然日段）拆为至少 '+recommendedBatches+' 批顺序导入，保持同一业务键落在同一批内。']:[]),
    ...(hasWideSizeMatrix?['尺码横表将按展开后的色码行数核对容量，并分别汇报原始行数与展开行数。']:[])
  ];
  return {
    source,namedErp,limits,
    actual:{files:fileCount,bytes:totalBytes,estimatedRows:rows},
    fitsSingleBatch:reasons.length===0,
    recommendedBatches,
    reasons,
    guidance
  };
}

function addIntDec(a,b){
  const parse=v=>{
    const s=String(v??'0').trim();
    const neg=s.startsWith('-'),body=neg?s.slice(1):s;
    const [i,f='']=body.split('.');
    return {neg,i:i||'0',f};
  };
  const pa=parse(a),pb=parse(b),scale=Math.max(pa.f.length,pb.f.length);
  const toBig=p=>{const n=BigInt(p.i+p.f.padEnd(scale,'0'));return p.neg?-n:n};
  const sum=toBig(pa)+toBig(pb);
  if(sum===0n)return '0';
  const neg=sum<0n,abs=neg?-sum:sum;
  if(!scale)return (neg?'-':'')+String(abs);
  const d=String(abs).padStart(scale+1,'0');
  return (neg?'-':'')+(d.slice(0,-scale)+'.'+d.slice(-scale)).replace(/0+$/,'').replace(/\.$/,'');
}

// 每个批次保留自己的有效行。去重索引只供查询，修订或恢复时可由所有生效版本重建。
const format='openfuzhuang-batch-ledger/2';
const validDay=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&
  Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
const inRange=(day,range)=>!range||(!range.from||day>=range.from)&&(!range.to||day<=range.to);
function rangeOf(input){
  if(!input)return null;
  const {from='',to=''}=input;
  check((!from||validDay(from))&&(!to||validDay(to))&&(!from||!to||from<=to),'请检查台账日期范围。');
  return {from,to};
}
const sameRecord=(a,b)=>a.day===b.day&&a.style===b.style&&a.sku===b.sku&&a.qty===b.qty;
function normalizeBatchRecord(rec,batchId){
  check(rec&&rec.key!=null&&String(rec.key).trim(),'台账有效行缺少业务键。');
  check(rec.qty!=null&&/^-?\d+(?:\.\d+)?$/.test(String(rec.qty)),'台账有效行缺少有效数量。');
  check(!rec.day||validDay(rec.day),'台账业务日期无效。');
  return {key:String(rec.key),day:rec.day||null,style:rec.style||null,sku:rec.sku||null,
    qty:addIntDec('0',rec.qty),ref:rec.ref||'',batchId};
}
function emptyState({scope,source,timeRange,expectedBatches,masterLock=null}){
  check(typeof scope==='string'&&scope.trim().length>0,'分批台账必须指定品牌代号 scope。');
  check(typeof source==='string'&&source.trim().length>0,'分批台账必须指定来源 source。');
  check(Number.isInteger(expectedBatches)&&expectedBatches>=1,'预计批次数须为正整数。');
  return {format,scope:scope.trim(),source:source.trim(),timeRange:rangeOf(timeRange),expectedBatches,
    masterLock:masterLock?{batchId:masterLock.batchId,sha256:masterLock.sha256,skuCount:masterLock.skuCount||0}:null,
    batches:{},revisions:[],attemptFailures:[],rowsByBatch:{},heldByBatch:{},statsByBatch:{}};
}
function indexOfBatches(state,except=null){
  const index=Object.create(null);
  for(const [id,items] of Object.entries(state.rowsByBatch)){
    if(id===except)continue;
    for(const r of items){
      const prior=index[r.key];
      check(r.batchId===id&&(!prior||prior.batchId!==id&&sameRecord(prior,r)),'台账有冲突或来源不完整，请核实原批次。');
      if(!prior)index[r.key]=r;
    }
  }
  return index;
}
// 跨批折叠数受其他批次影响，不属于本批原始内容。旧格式的纯数字业务键可能在写盘时被重排。
function resultDigest(items,held,stats,range){
  const ordered=[...items].sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
  return sha256(JSON.stringify([ordered,held,{...stats,crossBatchDeduplicated:0},range]));
}
function wrapLedger(state,storagePath=null){
  for(const k of ['batches','rowsByBatch','heldByBatch','statsByBatch'])Object.setPrototypeOf(state[k],null);
  const bad='台账生效记录不完整或已改变，请核实原批次。';
  for(const id of Object.keys(state.rowsByBatch))check(state.batches[id]?.status==='completed',bad);
  for(const [id,b] of Object.entries(state.batches))if(b.status==='completed'){
    const items=state.rowsByBatch[id],stats=state.statsByBatch[id],held=state.heldByBatch[id];
    check(b.batchId===id&&Array.isArray(items)&&items.length===stats?.valid&&Array.isArray(held)&&held.length===stats.held&&
      stats.valid+stats.held+stats.duplicate+stats.excluded===stats.read&&
      items.every(r=>!r.day||validDay(r.day)&&inRange(r.day,state.timeRange)&&inRange(r.day,b.timeRange))&&
      b.contentDigest===resultDigest(items,held,stats,b.timeRange),bad);
  }
  let index=indexOfBatches(state);
  Object.defineProperty(state,'records',{get:()=>index,enumerable:false});
  let saves=Promise.resolve();
  function save(path=storagePath){
    if(!path)return Promise.resolve();
    const data=JSON.stringify(state)+'\n';
    const write=async()=>{
      await mkdir(dirname(path),{recursive:true});
      const tmp=path+'.tmp-'+randomUUID();
      try{
        await writeFile(tmp,data,{encoding:'utf8',flag:'wx',mode:0o600});
        await rename(tmp,path);
      }catch(e){await unlink(tmp).catch(()=>{});throw e}
    };
    const task=saves.then(write);
    saves=task.catch(()=>{});
    return task;
  }
  function lockMaster({batchId,sha256:digest,skuCount=0}){
    check(typeof batchId==='string'&&batchId&&typeof digest==='string'&&/^[0-9a-f]{64}$/.test(digest),'主档锁需要有效的批次号与 SHA-256 摘要。');
    if(state.masterLock){
      check(state.masterLock.sha256===digest&&state.masterLock.batchId===batchId,
        '跨批引用的商品主档版本不一致（已锁定 '+state.masterLock.batchId+'），禁止静默替换主档。');
      return state.masterLock;
    }
    state.masterLock={batchId,sha256:digest,skuCount};
    return state.masterLock;
  }
  function verifyMasterLock(masterRef){
    if(!state.masterLock)return;
    check(masterRef&&masterRef.sha256===state.masterLock.sha256&&masterRef.batchId===state.masterLock.batchId,
      '本批引用的商品主档版本与已锁定主档不一致（期望 '+state.masterLock.batchId+' / '+state.masterLock.sha256.slice(0,12)+'）。');
  }
  function recordFailure(batchId,reason,{sourceDigest=null,read=0,timeRange=null}={}){
    check(typeof batchId==='string'&&batchId.trim(),'请提供有效的批次号。');
    const prev=state.batches[batchId];
    const failed={batchId,status:'failed',attempts:(prev?.attempts||0)+1,sourceDigest,timeRange,read,
      failureReason:String(reason||'批次处理失败'),updatedAt:new Date().toISOString()};
    state.attemptFailures.push(failed);
    if(prev?.status!=='completed')state.batches[batchId]=failed;
    return failed;
  }
  function ingestBatch({
    batchId,sourceBytes=null,sourceDigest=null,timeRange=null,masterRef=null,
    read,validRecords=[],heldRecords=[],duplicateCount=0,excludedCount=0,
    originalRows=null,expandedRows=null,acceptRevision=false,revisionReason=''
  }){
    check(typeof batchId==='string'&&batchId.trim(),'批次号不能为空。');
    verifyMasterLock(masterRef);
    const range=rangeOf(timeRange);
    check([duplicateCount,excludedCount,...(read==null?[]:[read])].every(x=>Number.isSafeInteger(x)&&x>=0),'分批行数无效。');
    const heldMap=new Map();
    for(const h of heldRecords){
      const ref=String(h.ref||h.id||'');
      check(ref,'待核记录缺少原行定位。');
      if(!heldMap.has(ref))heldMap.set(ref,{ref,reasons:[]});
      const {reasons}=heldMap.get(ref);
      for(const reason of Array.isArray(h.reasons)?h.reasons:[h.reason||'待核'])if(!reasons.includes(reason))reasons.push(reason);
    }
    const uniqueHeld=[...heldMap.values()];
    const conserved=validRecords.length+uniqueHeld.length+duplicateCount+excludedCount;
    const effectiveRead=read??conserved;
    const reject=(outcome,reason,extra={})=>{
      recordFailure(batchId,reason,{sourceDigest,read:effectiveRead,timeRange:range});
      return {outcome,batchId,reason,...extra};
    };
    const maxRows=ERP_SINGLE_BATCH_LIMITS.maxRows;
    if(Math.max(effectiveRead,conserved)>maxRows)
      return reject('rejected_over_limit','单批超过 20,000 行上限，请按时间或范围拆批后重试。',{maxRows});
    check(conserved===effectiveRead,'行数不守恒，请核对有效、待核、重复、排除和读取数。');
    if(originalRows!==null||expandedRows!==null)
      check(Number.isInteger(originalRows)&&originalRows>=0&&expandedRows===effectiveRead,
        '横表展开时需同时提供原始行数与等于读取数的展开行数。');

    const incoming=new Map();
    for(const raw of validRecords){
      const r=normalizeBatchRecord(raw,batchId),prior=incoming.get(r.key);
      if(r.day&&(!inRange(r.day,state.timeRange)||!inRange(r.day,range)))
        return reject('out_of_range','业务日超出台账或本批范围，请核对日期。',{ref:r.ref});
      if(!prior)incoming.set(r.key,r);
      else if(!sameRecord(prior,r))
        return reject('within_batch_conflict','批内同一业务键有不同内容，整批暂不生效。',{conflicts:[{key:r.key,refs:[prior.ref,r.ref]}]});
    }
    const items=[...incoming.values()];
    const stats={read:effectiveRead,valid:items.length,held:uniqueHeld.length,
      duplicate:duplicateCount+validRecords.length-items.length,excluded:excludedCount,
      crossBatchDeduplicated:0,...(originalRows!==null?{originalRows,expandedRows}:{})};
    // 同一原件按不同列规则处理也可能改变有效事实，原件摘要不能代替结果摘要。
    const contentDigest=resultDigest(items,uniqueHeld,stats,range);
    const digest=sourceDigest||(sourceBytes!=null?sha256(sourceBytes):sha256(JSON.stringify({validRecords,heldRecords,duplicateCount,excludedCount})));
    const prev=state.batches[batchId],revising=prev?.status==='completed';
    let change;
    if(revising){
      if(prev.sourceDigest===digest&&prev.contentDigest===contentDigest)
        return {outcome:'already_completed',deduplicated:true,batchId,sourceDigest:digest};
      const pair={batchId,previousDigest:prev.sourceDigest,nextDigest:digest,
        previousContent:prev.contentDigest,nextContent:contentDigest};
      change=state.revisions.find(r=>r.status==='pending_review'&&Object.keys(pair).every(k=>pair[k]===r[k]));
      // 旧版待审只有原件摘要，第一次重交后绑定有效版本与此次结果，仍需明示核准。
      if(!change){
        change=state.revisions.find(r=>r.status==='pending_review'&&!r.nextContent&&r.batchId===batchId&&
          r.previousDigest===pair.previousDigest&&r.nextDigest===digest);
        if(change)Object.assign(change,pair);
      }
      if(acceptRevision!==true){
        if(!change)state.revisions.push({...pair,status:'pending_review',detectedAt:new Date().toISOString()});
        return {outcome:'revision_required',needsReview:true,...pair};
      }
      change??=pair;
    }
    // 只在修订时重建排除旧版的候选索引。新批次先完整预检，避免每次复制整季。
    const candidate=revising?indexOfBatches(state,batchId):index;
    const conflicts=[];
    for(const r of items){
      const prior=candidate[r.key];
      if(!prior)continue;
      if(sameRecord(prior,r))stats.crossBatchDeduplicated++;
      else conflicts.push({key:r.key,priorBatch:prior.batchId,priorQty:prior.qty,nextBatch:batchId,nextQty:r.qty});
    }
    if(conflicts.length)return reject('cross_batch_conflict','跨批同业务键内容冲突，原生效版本未变。',{conflicts});

    const completedAt=new Date().toISOString();
    const version={batchId,status:'completed',attempts:(prev?.attempts||0)+1,sourceDigest:digest,contentDigest,
      timeRange:range,masterBatch:masterRef?.batchId||state.masterLock?.batchId||null,completedAt};
    if(revising){
      if(!state.revisions.includes(change))state.revisions.push(change);
      Object.assign(change,{status:'accepted',reason:revisionReason||'已核对修订',acceptedAt:completedAt});
    }
    for(const r of items)candidate[r.key]??=r;
    state.rowsByBatch[batchId]=items;
    state.heldByBatch[batchId]=uniqueHeld;
    state.statsByBatch[batchId]=stats;
    state.batches[batchId]=version;
    index=candidate;
    return {outcome:revising?'revision_applied':'completed',batchId,sourceDigest:digest,stats};
  }
  function summarize(){
    const allBatches=Object.values(state.batches);
    const completed=allBatches.filter(b=>b.status==='completed');
    const failed=allBatches.filter(b=>b.status==='failed');
    const pendingRevisions=state.revisions.filter(r=>r.status==='pending_review');
    const totals={read:0,valid:0,held:0,duplicate:0,excluded:0,originalRows:0,expandedRows:0,hasWideTables:false};
    for(const b of completed){
      const st=state.statsByBatch[b.batchId];
      if(!st)continue;
      totals.read+=st.read;totals.valid+=st.valid;totals.held+=st.held;
      totals.duplicate+=st.duplicate;totals.excluded+=st.excluded;
      if(st.originalRows!==undefined){
        totals.hasWideTables=true;
        totals.originalRows+=st.originalRows;
        totals.expandedRows+=st.expandedRows;
      }
    }
    const qtyByDay={},qtyByStyle=Object.create(null);
    const recordValues=Object.values(state.records);
    for(const rec of recordValues){
      if(rec.day)qtyByDay[rec.day]=addIntDec(qtyByDay[rec.day]||'0',rec.qty);
      if(rec.style)qtyByStyle[rec.style]=addIntDec(qtyByStyle[rec.style]||'0',rec.qty);
    }
    const heldList=completed.flatMap(b=>(state.heldByBatch[b.batchId]||[]).map(h=>({batchId:b.batchId,...h})));
    const batchesComplete=completed.length===state.expectedBatches&&failed.length===0;
    const {from,to}=state.timeRange||{},missingDays=[];
    if(from&&to){
      for(let t=Date.parse(from);t<=Date.parse(to);t+=86400000){
        const day=new Date(t).toISOString().slice(0,10);
        if(!Object.hasOwn(qtyByDay,day))missingDays.push(day);
      }
    }
    const coverageComplete=from&&to?missingDays.length===0:null;
    const seasonComplete=batchesComplete&&pendingRevisions.length===0&&coverageComplete===true;
    return {
      format,batchesComplete,coverageComplete,missingDays,failedAttempts:state.attemptFailures.length,
      scope:state.scope,
      source:state.source,
      timeRange:state.timeRange,
      masterLock:state.masterLock,
      expectedBatches:state.expectedBatches,
      completedBatches:completed.length,
      failedBatches:failed.length,
      pendingRevisions:pendingRevisions.length,
      remainingBatches:Math.max(0,state.expectedBatches-completed.length),
      seasonComplete,
      statusLabel:seasonComplete?'批次及逐日报送已齐，另核待核明细':!batchesComplete?'批次尚未齐备':pendingRevisions.length?'仍有待核修订':coverageComplete===null?'批次已齐，未指定完整应报日期范围':'批次已齐，仍有缺报日期',
      rowConservationOk:totals.valid+totals.held+totals.duplicate+totals.excluded===totals.read,
      totals,
      uniqueRecordCount:recordValues.length,
      qtyByDay,
      qtyByStyle,
      heldCount:heldList.length,
      heldList,
      failedDetails:failed.map(b=>({batchId:b.batchId,attempts:b.attempts,reason:b.failureReason})),
      completedIds:completed.map(b=>b.batchId).sort()
    };
  }
  function getRecord(key){return state.records[key]?{...state.records[key]}:null}
  return {state,save,lockMaster,recordFailure,ingestBatch,summarize,getRecord};
}

export function createBatchLedger(config,storagePath=null){
  return wrapLedger(emptyState(config),storagePath);
}
export async function loadBatchLedger(storagePath){
  const raw=JSON.parse(await readFile(storagePath,'utf8'));
  check([format,'openfuzhuang-batch-ledger/1'].includes(raw?.format)&&typeof raw.scope==='string','无法识别的分批台账文件。');
  if(raw.format!==format){
    // 旧台账没有记录被跨批折叠的第二来源。缺证据时不猜所有者，也不覆盖原件。
    raw.rowsByBatch=Object.create(null);
    const message='旧台账缺少完整的逐批来源，请用原始批次在新文件中重建。';
    for(const b of Object.values(raw.batches))if(b.status==='completed'){
      check(!raw.statsByBatch[b.batchId]?.crossBatchDeduplicated,message);
      raw.rowsByBatch[b.batchId]=[];
    }
    for(const row of Object.values(raw.records)){
      check(Object.hasOwn(raw.rowsByBatch,row.batchId),message);
      raw.rowsByBatch[row.batchId].push(normalizeBatchRecord(row,row.batchId));
    }
    for(const id of Object.keys(raw.statsByBatch))check(raw.batches[id]?.status==='completed',message);
    for(const [id,items] of Object.entries(raw.rowsByBatch)){
      const stats=raw.statsByBatch[id],held=raw.heldByBatch[id],b=raw.batches[id];
      check(items.length===stats?.valid&&Array.isArray(held),message);
      b.timeRange=rangeOf(b.timeRange);
      b.contentDigest=resultDigest(items,held,stats,b.timeRange);
    }
    // 旧版相同待审可能重复写入，也可能在已核准之后仍显示为待审。
    const pending=new Map();
    for(const r of raw.revisions){
      const key=JSON.stringify([r.batchId,r.previousDigest,r.nextDigest]);
      if(r.status==='pending_review'){
        if(pending.has(key))r.status='duplicate';
        else pending.set(key,r);
      }else if(r.status==='accepted'&&pending.has(key)){
        pending.get(key).status='closed';
        pending.delete(key);
      }
    }
    delete raw.records;
    raw.attemptFailures=[];
    raw.format=format;
  }
  return wrapLedger(raw,storagePath);
}
