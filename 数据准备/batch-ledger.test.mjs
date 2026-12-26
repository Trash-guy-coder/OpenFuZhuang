// D1 回归：单批容量边界（19,999 / 20,000 / 20,001）、288,000 条 15 批中断续跑、重传去重、修订核对与主档锁。
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {assessBatchCapacity,createBatchLedger,loadBatchLedger,ERP_SINGLE_BATCH_LIMITS} from './batch-ledger.mjs';
import {inspectErpFile,prepareErpFile} from './erp-file.mjs';

const sha=s=>createHash('sha256').update(s).digest('hex');

test('D1: 读取前容量评估与 19,999 / 20,000 / 20,001 边界、多问题同行计 1 条待核、横表展开行数及主档锁',async()=>{
  assert.deepEqual([ERP_SINGLE_BATCH_LIMITS.maxFiles,ERP_SINGLE_BATCH_LIMITS.maxRows],[8,20000]);
  const ok19999=assessBatchCapacity({source:'jst',files:[{name:'a.xlsx',size:1024}],estimatedRows:19999});
  assert.equal(ok19999.fitsSingleBatch,true);assert.equal(ok19999.recommendedBatches,1);
  const ok20000=assessBatchCapacity({source:'wdt',files:Array.from({length:8},(_,i)=>({name:`f${i}.xlsx`,size:1024})),estimatedRows:20000});
  assert.equal(ok20000.fitsSingleBatch,true);
  const overRows=assessBatchCapacity({source:'km',files:[{name:'a.xlsx',size:1024}],estimatedRows:20001});
  assert.equal(overRows.fitsSingleBatch,false);assert.equal(overRows.recommendedBatches,2);
  assert.ok(overRows.reasons.some(x=>x.includes('20001')));
  const overFiles=assessBatchCapacity({source:'jst',files:Array.from({length:9},(_,i)=>({name:`f${i}.xlsx`,size:1024})),estimatedRows:100});
  assert.equal(overFiles.fitsSingleBatch,false);assert.equal(overFiles.recommendedBatches,2);
  const overBytes=assessBatchCapacity({source:'jst',files:[{name:'big.xlsx',size:2*1024**3+1}],estimatedRows:100});
  assert.equal(overBytes.fitsSingleBatch,false);

  // 真实 ERP 文件入口校验 19,999 / 20,000 放行，20,001 被单批 2 万行保护拦截（不删改上限）
  const header='款式编码,商品编码,颜色,尺码\n';
  const makeB02=n=>Buffer.from(header+Array.from({length:n},(_,i)=>`K${i},SKU${String(i).padStart(6,'0')},黑,M`).join('\n'));
  const f19999=await inspectErpFile('jst','csv',makeB02(19999),()=>Date.UTC(2026,11,24,4));
  assert.equal(prepareErpFile(f19999,undefined,()=>Date.UTC(2026,11,24,4),{timeZone:'Asia/Shanghai'}).kept,19999);
  const f20000=await inspectErpFile('jst','csv',makeB02(20000),()=>Date.UTC(2026,11,24,4));
  assert.equal(prepareErpFile(f20000,undefined,()=>Date.UTC(2026,11,24,4),{timeZone:'Asia/Shanghai'}).kept,20000);
  const overFile=await inspectErpFile('jst','csv',makeB02(20001),()=>Date.UTC(2026,11,24,4));
  assert.match(overFile.choices[0].view.why,/两万行/);
  assert.ok(prepareErpFile(overFile,undefined,()=>Date.UTC(2026,11,24,4),{timeZone:'Asia/Shanghai'}).problem);

  // 台账校验 19,999 / 20,000 放行，20,001 拦截；多问题指向同一行只计 1 条待核；横表分报原行数与展开行数；主档版本锁
  const ledger=createBatchLedger({scope:'BrandD1',source:'jst',timeRange:{from:'2026-09-01',to:'2026-09-30'},expectedBatches:3});
  const masterA={batchId:'B02-M1',sha256:sha('master-v1'),skuCount:12};
  const masterB={batchId:'B02-M2',sha256:sha('master-v2'),skuCount:12};
  ledger.lockMaster(masterA);
  const makeRecs=(prefix,n)=>Array.from({length:n},(_,i)=>({key:`${prefix}-${i}`,day:'2026-09-01',style:'K01',sku:'S1',qty:'1',ref:`${prefix}-R${i+2}`}));
  const r19999=ledger.ingestBatch({batchId:'B-19999',masterRef:masterA,read:19999,validRecords:makeRecs('A',19999)});
  assert.equal(r19999.outcome,'completed');
  const r20000=ledger.ingestBatch({batchId:'B-20000',masterRef:masterA,read:20000,validRecords:makeRecs('B',20000)});
  assert.equal(r20000.outcome,'completed');
  const r20001=ledger.ingestBatch({batchId:'B-20001',masterRef:masterA,read:20001,validRecords:makeRecs('C',20001)});
  assert.equal(r20001.outcome,'rejected_over_limit');
  // 同一行有 3 条问题只计 1 条待核，且横表分别汇报原始 2 行与展开 8 行
  const rWide=ledger.ingestBatch({
    batchId:'B-WIDE',masterRef:masterA,read:8,originalRows:2,expandedRows:8,
    validRecords:makeRecs('W',5),
    heldRecords:[
      {ref:'F01S01-3',reason:'缺颜色'},
      {ref:'F01S01-3',reason:'缺尺码'},
      {ref:'F01S01-3',reason:'数量异常'}
    ],
    duplicateCount:1,excludedCount:1
  });
  assert.equal(rWide.outcome,'completed');
  assert.equal(rWide.stats.held,1);
  assert.equal(rWide.stats.originalRows,2);
  assert.equal(rWide.stats.expandedRows,8);
  // 跨批切换不同主档版本必须拦截
  assert.throws(()=>ledger.ingestBatch({batchId:'B-BAD-MASTER',masterRef:masterB,read:1,validRecords:makeRecs('M',1)}),/主档版本/);
  const sum=ledger.summarize();
  assert.equal(sum.rowConservationOk,true);
  assert.equal(sum.totals.originalRows,2);
  assert.equal(sum.totals.expandedRows,8);
  // B-20001 处于 failed 状态，不可报告整季已齐
  assert.equal(sum.seasonComplete,false);
  assert.equal(sum.failedBatches,1);
});

test('D1 规模演练: 200款×3色×4码×120天=288,000条（15批）中断续跑、重传去重、修订核对与全量基准逐日逐款一致',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ofz-d1-288k-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const storagePath=join(dir,'season-ledger.json');
  const cap=assessBatchCapacity({source:'wdt',files:Array.from({length:1},()=>({name:'season.xlsx',size:50*1024*1024})),estimatedRows:288000});
  assert.equal(cap.fitsSingleBatch,false);
  assert.equal(cap.recommendedBatches,15);

  // 生成 200 款 × 3 色 × 4 码 = 2,400 SKU × 120 天 = 288,000 条记录（其中固定 15 条作为待核样例）
  const styles=Array.from({length:200},(_,i)=>'K'+String(i+1).padStart(3,'0'));
  const skus=[];
  for(const st of styles)for(let c=0;c<3;c++)for(let sz=0;sz<4;sz++)skus.push({style:st,sku:`${st}-C${c}-Z${sz}`});
  assert.equal(skus.length,2400);
  const days=Array.from({length:120},(_,d)=>{
    const ms=Date.UTC(2026,8,1)+d*86400000;
    return new Date(ms).toISOString().slice(0,10);
  });

  // 构建全量基准真值
  const truthByDay={},truthByStyle={},truthHeld=[];
  const allBatches=[];
  const batchSize=20000;
  let globalIdx=0,curValid=[],curHeld=[];
  const flushBatch=()=>{
    const id='BATCH-'+String(allBatches.length+1).padStart(2,'0');
    allBatches.push({
      batchId:id,
      read:curValid.length+curHeld.length,
      validRecords:curValid,
      heldRecords:curHeld,
      sourceDigest:sha(`${id}:${curValid.length}:${curHeld.length}`)
    });
    curValid=[];curHeld=[];
  };
  for(let d=0;d<days.length;d++){
    const day=days[d];
    for(let s=0;s<skus.length;s++){
      const {style,sku}=skus[s];
      const ref=`D${d+1}-R${s+2}`;
      if(s===0&&d%10===0){
        // 12 条确定性待核行（每 10 天首行）
        curHeld.push({ref,reason:'模拟异常单位待核'});
        truthHeld.push(ref);
      }else{
        const qty=(d+s)%5; // 含 0..4
        curValid.push({key:`${day}|${sku}`,day,style,sku,qty:String(qty),ref});
        truthByDay[day]=(truthByDay[day]||0)+qty;
        truthByStyle[style]=(truthByStyle[style]||0)+qty;
      }
      globalIdx++;
      if(curValid.length+curHeld.length===batchSize)flushBatch();
    }
  }
  if(curValid.length+curHeld.length)flushBatch();
  assert.equal(globalIdx,288000);
  assert.equal(allBatches.length,15);
  const expectedValidCount=288000-truthHeld.length;

  const masterRef={batchId:'B02-SEASON',sha256:sha('season-2400-skus'),skuCount:2400};
  const ledger1=createBatchLedger({scope:'SeasonBrand',source:'wdt',timeRange:{from:days[0],to:days.at(-1)},expectedBatches:15},storagePath);
  ledger1.lockMaster(masterRef);

  // 先跑前 7 批，在第 8 批模拟中途断线失败并落盘
  for(let i=0;i<7;i++){
    const res=ledger1.ingestBatch({...allBatches[i],masterRef});
    assert.equal(res.outcome,'completed');
  }
  ledger1.recordFailure('BATCH-08','模拟处理中断',{sourceDigest:allBatches[7].sourceDigest,read:allBatches[7].read});
  await ledger1.save();
  const mid=ledger1.summarize();
  assert.equal(mid.seasonComplete,false);
  assert.equal(mid.completedBatches,7);
  assert.equal(mid.failedBatches,1);
  assert.equal(mid.remainingBatches,8);

  // 从磁盘恢复续跑
  const resumed=await loadBatchLedger(storagePath);
  // 1) 重传已完成的 BATCH-03（内容未变）：幂等去重，绝不重复计量
  const dupRes=resumed.ingestBatch({...allBatches[2],masterRef});
  assert.equal(dupRes.outcome,'already_completed');
  assert.equal(dupRes.deduplicated,true);
  // 2) 重传 BATCH-05 但摘要变化：未授权时要求修订核对，不静默覆写
  const revCheck=resumed.ingestBatch({...allBatches[4],sourceDigest:sha('altered-batch-05'),masterRef});
  assert.equal(revCheck.outcome,'revision_required');
  assert.equal(revCheck.needsReview,true);
  // 通过正式批准路径应用同内容的新原件，不能直接修改内部待审记录。
  const applied=resumed.ingestBatch({...allBatches[4],sourceDigest:revCheck.nextDigest,masterRef,acceptRevision:true});
  assert.equal(applied.outcome,'revision_applied');
  assert.equal(resumed.summarize().pendingRevisions,0);
  // 3) 续跑第 8 至第 15 批并落盘
  for(let i=7;i<15;i++){
    const res=resumed.ingestBatch({...allBatches[i],masterRef});
    assert.equal(res.outcome,'completed');
  }
  await resumed.save();

  // 重新从磁盘核对全量汇总与基准逐日、逐款、待核及抽样行定位完全一致
  const finalLedger=await loadBatchLedger(storagePath);
  const final=finalLedger.summarize();
  assert.equal(final.seasonComplete,true);
  assert.equal(final.rowConservationOk,true);
  assert.equal(final.totals.read,288000);
  assert.equal(final.totals.valid,expectedValidCount);
  assert.equal(final.totals.held,truthHeld.length);
  assert.equal(final.uniqueRecordCount,expectedValidCount);
  for(const day of days)assert.equal(final.qtyByDay[day],String(truthByDay[day]),'day '+day);
  for(const st of styles)assert.equal(final.qtyByStyle[st],String(truthByStyle[st]),'style '+st);
  assert.deepEqual(final.heldList.map(h=>h.ref),truthHeld);
  // 抽样行定位校验（首批、续跑首批、末批）
  const s1=finalLedger.getRecord(`${days[0]}|K001-C0-Z1`);
  assert.deepEqual([s1.batchId,s1.ref],['BATCH-01','D1-R3']);
  const sMid=finalLedger.getRecord(`${days[60]}|K050-C1-Z2`);
  assert.equal(sMid.ref,'D61-R596');
  const sEnd=finalLedger.getRecord(`${days[119]}|K200-C2-Z3`);
  assert.deepEqual([sEnd.batchId,sEnd.ref],['BATCH-15','D120-R2401']);
});

const season=path=>createBatchLedger({scope:'LedgerFix',source:'wdt',timeRange:{from:'2026-09-01',to:'2026-09-02'},expectedBatches:2},path);
const line=(key,n,d=1,sku=key)=>({key,qty:String(n),day:'2026-09-0'+d,style:'K17',sku,ref:key+'-'+n});
const put=(l,batchId,validRecords,extra={})=>l.ingestBatch({batchId,validRecords,...extra});
const total=l=>l.summarize().qtyByStyle.K17;

test('T10/T11/N24 冲突不改变生效记录和批准，重试按前后版本关闭准确的待审',()=>{
  const l=season();
  put(l,'A',[line('X',10)]);put(l,'B',[line('Y',5,2)]);
  const old=l.state.batches.A.sourceDigest;
  assert.equal(put(l,'A',[line('Y',8,2)],{acceptRevision:true}).outcome,'cross_batch_conflict');
  assert.equal(total(l),'15');assert.equal(l.state.batches.A.sourceDigest,old);
  assert.equal(l.state.revisions.some(x=>x.status==='accepted'),false);
  assert.equal(l.summarize().completedBatches,2);
  const a=[line('X',11)];
  for(let i=0;i<2;i++)assert.equal(put(l,'A',a).outcome,'revision_required');
  assert.equal(l.summarize().pendingRevisions,1);
  assert.equal(put(l,'A',a,{acceptRevision:true}).outcome,'revision_applied');
  assert.equal(total(l),'16');assert.equal(l.summarize().pendingRevisions,0);
  assert.equal(l.summarize().seasonComplete,true);
  assert.equal(put(l,'A',[line('X',17)],{sourceDigest:l.state.batches.A.sourceDigest}).outcome,'revision_required');
  assert.equal(total(l),'16');
});

test('T12/T13/N11 相同副本折叠、同键异值暂停，范围和 SKU 各自核验',()=>{
  const l=season();
  for(const rows of [[line('X',10),line('X',12)],[line('X',12),line('X',10)]])
    assert.equal(put(l,'A',rows).outcome,'within_batch_conflict');
  assert.equal(l.summarize().uniqueRecordCount,0);
  const r=put(l,'A',[line('X',10),line('X',10)]);
  assert.deepEqual([r.stats.valid,r.stats.duplicate],[1,1]);
  assert.equal(put(l,'B',[line('X',10,1,'Z')]).outcome,'cross_batch_conflict');
  assert.equal(put(l,'B',[{...line('X',10),day:'2026-07-01'}]).outcome,'out_of_range');
  put(l,'B',[line('X',10)]);
  const s=l.summarize();
  assert.equal(s.batchesComplete,true);assert.equal(s.seasonComplete,false);
  assert.deepEqual(s.missingDays,['2026-09-02']);assert.equal(total(l),'10');
});

test('N10 多批共享的来源保存、重载、换所有者及重传均可重建',async t=>{
  const d=await mkdtemp(join(tmpdir(),'ofz-shared-'));t.after(()=>rm(d,{recursive:true,force:true}));
  for(const reverse of [false,true]){
    const p=join(d,'ledger'+reverse+'.json'),l=season(p);
    const a=[line('X',10)],b=[{...line('X',10),ref:'B-2'},line('Y',5,2)];
    for(const [id,rows] of reverse?[['B',b],['A',a]]:[['A',a],['B',b]])put(l,id,rows);
    assert.equal(total(l),'15');await l.save();
    const x=await loadBatchLedger(p);
    assert.equal(put(x,'A',[line('X',4)],{acceptRevision:true}).outcome,'cross_batch_conflict');
    assert.equal(total(x),'15');
    assert.equal(put(x,'A',[line('Z',4)],{acceptRevision:true}).outcome,'revision_applied');
    await x.save();
    const after=await loadBatchLedger(p);
    assert.equal(put(after,'B',b).outcome,'already_completed');
    assert.equal(total(after),'19');assert.equal(after.getRecord('X').ref,'B-2');
    assert.equal(after.summarize().uniqueRecordCount,3);assert.equal(after.summarize().seasonComplete,true);
  }
});

test('N39 超限重试不能把旧记录贴上新版本摘要',()=>{
  const l=season();
  put(l,'A',[line('X',10)]);
  assert.equal(put(l,'A',[],{read:20001}).outcome,'rejected_over_limit');
  assert.equal(l.summarize().totals.valid,1);assert.equal(total(l),'10');
  const a=[line('X',17)];
  assert.equal(put(l,'A',a).outcome,'revision_required');
  assert.equal(put(l,'A',a,{acceptRevision:true}).outcome,'revision_applied');
  assert.equal(put(l,'A',a).outcome,'already_completed');
  assert.equal(total(l),'17');
});

test('旧台账原件相同可重传，缺来源拒绝升级，写盘失败保留旧结果，重载核对有效内容',async t=>{
  const d=await mkdtemp(join(tmpdir(),'ofz-upgrade-'));t.after(()=>rm(d,{recursive:true,force:true}));
  const path=join(d,'ledger.json'),l=season(),rows=[line('2',10),line('1',2)],rev=[line('2',8)];
  put(l,'A',rows);put(l,'B',[line('Y',5,2)]);put(l,'A',rev);
  const v1={...l.state,format:'openfuzhuang-batch-ledger/1',records:l.state.records};
  delete v1.rowsByBatch;delete v1.attemptFailures;
  for(const b of Object.values(v1.batches))delete b.contentDigest;
  const [r]=v1.revisions;
  delete r.previousContent;delete r.nextContent;v1.revisions.push({...r});
  const write=x=>writeFile(path,JSON.stringify(x));
  await write(v1);
  const up=await loadBatchLedger(path);
  assert.equal(put(up,'A',rows).outcome,'already_completed');
  assert.equal(up.summarize().pendingRevisions,1);
  assert.equal(put(up,'A',rev,{acceptRevision:true}).outcome,'revision_applied');
  assert.equal(up.summarize().pendingRevisions,0);
  await assert.rejects(up.save(d));
  assert.equal(total(await loadBatchLedger(path)),'17');
  await up.save();assert.equal(total(await loadBatchLedger(path)),'13');
  const damaged=JSON.parse(await readFile(path,'utf8'));damaged.rowsByBatch.A[0].qty='3';
  await write(damaged);await assert.rejects(loadBatchLedger(path),/已改变/);
  v1.statsByBatch.B.crossBatchDeduplicated=1;
  await write(v1);await assert.rejects(loadBatchLedger(path),/重建/);
  assert.equal(await readFile(path,'utf8'),JSON.stringify(v1));
});
