'use strict';
// 统计汇总、观测日去重、实际可售首日与首 120 天窗口计算。
// 只服务于受控统计与独立测款导出，不改变既有复盘层对明细与汇总的并列展示。
function makeMetrics(db,cat){
  const {assert}=cat;
  const DAY_RE=/^\d{4}-\d{2}-\d{2}$/;
  const validDay=d=>{
    if(typeof d!=='string'||!DAY_RE.test(d))return false;
    const ms=Date.parse(d+'T00:00:00Z');
    return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===d;
  };
  function resolveTimeZone(timeZone){
    assert(typeof timeZone==='string'&&timeZone.trim().length>0,'请提供显式品牌业务时区，例如 Asia/Shanghai。');
    const tz=timeZone.trim();
    try{new Intl.DateTimeFormat('en-CA',{timeZone:tz}).format(0)}
    catch{assert(false,'不支持的品牌业务时区：'+tz)}
    return tz;
  }
  function instantToDay(input,timeZone){
    const tz=resolveTimeZone(timeZone);
    const ms=typeof input==='number'?input:Date.parse(String(input??''));
    assert(Number.isFinite(ms),'无效的时间戳：'+input);
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(ms));
    const pick=t=>parts.find(p=>p.type===t)?.value;
    return [pick('year'),pick('month'),pick('day')].join('-');
  }
  function instantToStamp(input,timeZone){
    const tz=resolveTimeZone(timeZone);
    const ms=typeof input==='number'?input:Date.parse(String(input??''));
    assert(Number.isFinite(ms),'无效的时间戳：'+input);
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',
      hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(ms));
    const pick=t=>parts.find(p=>p.type===t)?.value;
    return [pick('year'),pick('month'),pick('day')].join('-')+' '+[pick('hour'),pick('minute'),pick('second')].join(':');
  }
  function addDays(day,offset){
    assert(validDay(day)&&Number.isInteger(offset),'无效的日期或天数偏移。');
    const ms=Date.parse(day+'T00:00:00Z')+offset*86400000;
    return new Date(ms).toISOString().slice(0,10);
  }
  function diffDays(fromDay,toDay){
    assert(validDay(fromDay)&&validDay(toDay),'无效的日期范围。');
    return Math.round((Date.parse(toDay+'T00:00:00Z')-Date.parse(fromDay+'T00:00:00Z'))/86400000);
  }
  function parseDec(v){
    const s=String(v??'').trim();
    assert(/^-?\d+(?:\.\d+)?$/.test(s),'非法十进制数值：'+s);
    const neg=s.startsWith('-'),body=neg?s.slice(1):s;
    const [int,frac='']=body.split('.');
    return {neg,int:int.replace(/^0+(?=\d)/,'')||'0',frac};
  }
  function formatBig(val,scale){
    if(val===0n)return '0';
    const neg=val<0n,abs=neg?-val:val;
    if(!scale)return (neg?'-':'')+String(abs);
    const digits=String(abs).padStart(scale+1,'0');
    const out=(digits.slice(0,-scale)+'.'+digits.slice(-scale)).replace(/0+$/,'').replace(/\.$/,'');
    return (neg?'-':'')+out;
  }
  function sumDec(values){
    if(!values.length)return '0';
    const parsed=values.map(parseDec);
    const scale=parsed.reduce((m,p)=>Math.max(m,p.frac.length),0);
    let total=0n;
    for(const p of parsed){
      const raw=BigInt(p.int+p.frac.padEnd(scale,'0'));
      total+=p.neg?-raw:raw;
    }
    return formatBig(total,scale);
  }
  function subDec(a,b){
    const pb=parseDec(b);
    const flipped=pb.neg?pb.int+(pb.frac?'.'+pb.frac:''):'-'+pb.int+(pb.frac?'.'+pb.frac:'');
    return sumDec([a,flipped]);
  }
  function cmpDec(a,b){
    const diff=subDec(a,b);
    return diff==='0'?0:diff.startsWith('-')?-1:1;
  }
  const allowedRow=r=>r&&r.zone==='common'&&r.status==='ok'&&!r.redacted&&!r.frozen&&!r.upstream&&!r.skip;
  const salesTables=new Set(['M02','sycm-M02','compass-M02','R01','R02','E01','O02','C01']);
  const isNetBasis=v=>/^(?:净售|净销|净销售|净售件数|净销件数|净销售件数|净售数量|净销数量|净销售数量)$/.test(String(v||'').trim());
  const styleOf=r=>r.link?.款号||r.values?.款号||null;
  const businessDayOf=r=>r.values?.业务日||r.values?.快照时间?.slice(0,10)||null;
  function obsFactKey(r){
    const v=r.values;
    switch(r.table){
      case 'M02':case 'sycm-M02':case 'compass-M02':
        return JSON.stringify([r.table,v.店铺||'',v.业务日||'',v.商品代号||'',v.统计口径||'',v.SKU编码||'']);
      case 'E01':
        return JSON.stringify([r.table,v.平台||'',v.店铺||'',v.业务日||'',v.商品代号||'',v.流量来源||'']);
      case 'R01':case 'R02':
        return JSON.stringify([r.table,v.门店代号||'',v.业务日||'',v.SKU编码||'',v.渠道||'']);
      case 'O02':
        return JSON.stringify([r.table,v.店铺||'',v.业务日||'',v.市场||'',v.渠道SKU||'',v.币种||'',v.品牌||'']);
      case 'C01':
        return JSON.stringify([r.table,v.店铺||'',v.业务日||'',v.动作||'',v.款号||'',v.SKU编码||'',v.原因分类||'']);
      default:return null;
    }
  }
  function metricFingerprint(r){
    const v=r.values;
    if(['M02','sycm-M02','compass-M02'].includes(r.table))return JSON.stringify([v.件数??null,v.金额??null]);
    if(r.table==='R01')return JSON.stringify([v.销售件数??null,v.退货件数??null,v.净销售件数??null,v.商品净销售金额??null]);
    if(r.table==='R02')return JSON.stringify([v.净销售件数??null,v.退货件数??null,v.商品净销售金额??null]);
    if(r.table==='E01')return JSON.stringify([v.支付件数??null,v.成交件数??null,v.支付金额??null,v.成交金额??null]);
    if(r.table==='C01')return JSON.stringify([v.件数??null]);
    return JSON.stringify(v);
  }
  // 同业务事实若存在多个观察日，仅取统计截止日时可见且最新的适用版本，绝不相加。
  function resolveObservations(rows,options={}){
    const cutoffDay=options.cutoffDay||'9999-12-31';
    if(options.cutoffDay)assert(validDay(cutoffDay),'观察日截止日期无效：'+cutoffDay);
    const groups=new Map(),active=[],superseded=[],excluded=[],conflicts=[];
    for(const r of rows){
      if(!allowedRow(r)||!salesTables.has(r.table))continue;
      const v=r.values,bDay=v.业务日||'',oDay=v.观察日||'';
      if((bDay&&bDay>cutoffDay)||(oDay&&oDay>cutoffDay)){
        excluded.push({id:r.id,table:r.table,businessDay:bDay||null,observationDay:oDay||null,reason:'业务日或观察日晚于统计截止日'});
        continue;
      }
      const k=obsFactKey(r);
      if(!k)continue;
      if(!groups.has(k))groups.set(k,[]);
      groups.get(k).push(r);
    }
    for(const list of groups.values()){
      if(list.length===1){active.push(list[0]);continue}
      const sorted=list.slice().sort((a,b)=>{
        const oa=a.values.观察日||'',ob=b.values.观察日||'';
        if(oa!==ob)return oa<ob?-1:1;
        return String(a.id).localeCompare(String(b.id));
      });
      const latestObs=sorted.at(-1).values.观察日||'';
      const winners=sorted.filter(r=>(r.values.观察日||'')===latestObs);
      for(const r of sorted)if((r.values.观察日||'')!==latestObs){
        superseded.push({id:r.id,table:r.table,observationDay:r.values.观察日||null,supersededBy:winners[0].id,latestObservationDay:latestObs||null});
      }
      const distinctVals=new Set(winners.map(metricFingerprint));
      if(distinctVals.size>1){
        conflicts.push({table:winners[0].table,businessDay:winners[0].values.业务日||null,observationDay:latestObs||null,
          refs:winners.map(r=>r.id),reason:'同一业务事实在同一观察日存在冲突数值，未相加或擅选'});
      }else{
        active.push(winners[0]);
        for(const dup of winners.slice(1)){
          superseded.push({id:dup.id,table:dup.table,observationDay:latestObs||null,supersededBy:winners[0].id,latestObservationDay:latestObs||null,duplicate:true});
        }
      }
    }
    return {active,superseded,excluded,conflicts};
  }
  function m02MetricKind(basis){
    const b=String(basis||'').trim();
    if(isNetBasis(b))return {kind:'netSales',alreadyDeducted:['退货']};
    if(/退货|实退/.test(b))return {kind:'returns',alreadyDeducted:[]};
    if(/退款/.test(b))return {kind:'refunds',alreadyDeducted:[]};
    if(/发货|出库/.test(b))return {kind:'dispatch',alreadyDeducted:[]};
    return {kind:'grossSales',alreadyDeducted:[]};
  }
  // 统一聚合层级：同店同品同日同口径合计与 SKU 明细只计一次；不平或残缺分码标差额，不擅选也不分摊。
  function aggregateSales(rows,options={}){
    const obs=resolveObservations(rows,options);
    const expectedMap=options.expectedSkusByStyle instanceof Map?options.expectedSkusByStyle:
      new Map(Object.entries(options.expectedSkusByStyle||{}));
    const facts=[],discrepancies=[...obs.conflicts];
    const m02Groups=new Map(),storeGroups=new Map(),otherRows=[];
    for(const r of obs.active){
      const v=r.values;
      if(['M02','sycm-M02','compass-M02'].includes(r.table)){
        const fk=JSON.stringify([r.table,v.店铺||'',v.业务日||'',v.商品代号||'',v.统计口径||'',v.观察日||'']);
        if(!m02Groups.has(fk))m02Groups.set(fk,[]);
        m02Groups.get(fk).push(r);
      }else if(r.table==='R01'||r.table==='R02'){
        const sk=JSON.stringify([v.门店代号||'',v.业务日||'',v.SKU编码||'',v.渠道||'']);
        if(!storeGroups.has(sk))storeGroups.set(sk,{r01:[],r02:[]});
        storeGroups.get(sk)[r.table==='R01'?'r01':'r02'].push(r);
      }else{
        otherRows.push(r);
      }
    }
    for(const group of m02Groups.values()){
      const sample=group[0],v=sample.values;
      const summaryRows=group.filter(r=>!r.values.SKU编码);
      const skuRows=group.filter(r=>!!r.values.SKU编码);
      const style=group.map(styleOf).find(Boolean)||null;
      const rawRefs=group.map(r=>r.id);
      const {kind,alreadyDeducted}=m02MetricKind(v.统计口径);
      const base={table:sample.table,channel:sample.table==='sycm-M02'?'生意参谋':sample.table==='compass-M02'?'电商罗盘':'商品经营日汇总',
        shop:v.店铺||'',businessDay:v.业务日||'',productId:v.商品代号||'',basis:v.统计口径||'',
        observationDay:v.观察日||null,style,metricKind:kind,alreadyDeducted,unit:'件',rawRefs};
      if(summaryRows.length>1&&new Set(summaryRows.map(r=>r.values.件数)).size>1){
        const item={...base,level:'conflict',status:'discrepancy',qty:null,amount:null,reason:'同键存在多条不一致的商品合计行'};
        facts.push(item);discrepancies.push(item);continue;
      }
      if(summaryRows.length&&skuRows.length){
        const sumQty=summaryRows[0].values.件数;
        const skuSum=sumDec(skuRows.map(r=>r.values.件数));
        const hasAmount=summaryRows[0].values.金额!=null;
        const amount=hasAmount?summaryRows[0].values.金额:null;
        if(cmpDec(sumQty,skuSum)===0){
          facts.push({...base,level:'summary_verified_by_sku',status:'ok',qty:sumQty,amount,
            summaryQty:sumQty,detailSum:skuSum,skuCount:skuRows.length,discrepancy:null});
        }else{
          const diff=subDec(sumQty,skuSum);
          const item={...base,level:'mismatch',status:'discrepancy',qty:null,amount:null,
            summaryQty:sumQty,detailSum:skuSum,discrepancy:{summary:sumQty,detailSum:skuSum,diff},
            reason:'商品合计（'+sumQty+'）与 SKU 明细之和（'+skuSum+'）不平，差额 '+diff+'，未擅选较大值或分摊'};
          facts.push(item);discrepancies.push(item);
        }
      }else if(summaryRows.length){
        facts.push({...base,level:'product_summary',status:'ok',qty:summaryRows[0].values.件数,
          amount:summaryRows[0].values.金额??null,summaryQty:summaryRows[0].values.件数,detailSum:null,discrepancy:null});
      }else{
        const skuSum=sumDec(skuRows.map(r=>r.values.件数));
        const amounts=skuRows.map(r=>r.values.金额).filter(x=>x!=null&&x!=='');
        const amount=amounts.length===skuRows.length?sumDec(amounts):null;
        const observedSkus=[...new Set(skuRows.map(r=>r.values.SKU编码))];
        const expected=style&&expectedMap.has(style)?[...expectedMap.get(style)]:[];
        const missingSkus=expected.filter(s=>!observedSkus.includes(s));
        if(options.requireCompleteSkus&&missingSkus.length){
          const item={...base,level:'incomplete_sku',status:'incomplete_breakdown',qty:null,amount:null,
            detailSum:skuSum,observedSkus,missingSkus,reason:'仅有不完整分码明细（缺 '+missingSkus.join('、')+'），未向缺失尺码分摊'};
          facts.push(item);discrepancies.push(item);
        }else{
          facts.push({...base,level:'sku_sum',status:'ok',qty:skuSum,amount,detailSum:skuSum,observedSkus,
            ...(missingSkus.length?{missingSkus,partialSkuNote:'部分主档 SKU 当日无明细行，未做分摊'}:{}),discrepancy:null});
        }
      }
    }
    for(const {r01,r02} of storeGroups.values()){
      const all=[...r01,...r02],first=all[0],v=first.values;
      const style=all.map(styleOf).find(Boolean)||null;
      const base={channel:v.渠道||'线下门店',shop:v.门店代号||'',businessDay:v.业务日||'',sku:v.SKU编码||'',
        style,unit:'件',rawRefs:all.map(r=>r.id)};
      if(r01.length&&r02.length){
        const a=r01[0].values,b=r02[0].values;
        const r01Computed=subDec(a.销售件数,a.退货件数);
        const r01Net=a.净销售件数??r01Computed;
        const r02Net=b.净销售件数;
        if(cmpDec(r01Computed,r01Net)!==0||cmpDec(r01Net,r02Net)!==0){
          const item={...base,table:'R01+R02',basis:'净售',metricKind:'netSales',alreadyDeducted:['退货'],
            level:'store_mismatch',status:'discrepancy',qty:null,
            discrepancy:{r01Gross:a.销售件数,r01Return:a.退货件数,r01Net,r02Net},
            reason:'同店同日同 SKU 的 R01 销退与 R02 净售不一致，未重复合计或擅选'};
          facts.push(item);discrepancies.push(item);
        }else{
          facts.push({...base,table:'R01+R02',basis:'净售',metricKind:'netSales',alreadyDeducted:['退货'],
            level:'store_r01_r02_deduped',status:'ok',qty:r02Net,
            grossSales:a.销售件数,returns:a.退货件数,netSales:r02Net,amount:b.商品净销售金额??a.商品净销售金额??null,
            discrepancy:null,note:'R01 销退与 R02 净售一致，已去重仅计一次，未重复扣退货'});
        }
      }else if(r01.length){
        const a=r01[0].values,computed=subDec(a.销售件数,a.退货件数);
        if(a.净销售件数!=null&&cmpDec(computed,a.净销售件数)!==0){
          const item={...base,table:'R01',basis:'销退',metricKind:'netSales',alreadyDeducted:['退货'],
            level:'store_mismatch',status:'discrepancy',qty:null,
            discrepancy:{gross:a.销售件数,returns:a.退货件数,statedNet:a.净销售件数,expectedNet:computed},
            reason:'R01 销售减退货与净销售件数不平，请核实是否重复扣退货'};
          facts.push(item);discrepancies.push(item);
        }else{
          facts.push({...base,table:'R01',basis:'净售',metricKind:'netSales',alreadyDeducted:['退货'],
            level:'store_sku',status:'ok',qty:a.净销售件数??computed,
            grossSales:a.销售件数,returns:a.退货件数,netSales:a.净销售件数??computed,
            amount:a.商品净销售金额??null,discrepancy:null});
        }
      }else{
        const b=r02[0].values;
        facts.push({...base,table:'R02',basis:'净售',metricKind:'netSales',alreadyDeducted:['退货'],
          level:'store_sku',status:'ok',qty:b.净销售件数,netSales:b.净销售件数,
          returns:b.退货件数??null,amount:b.商品净销售金额??null,discrepancy:null,
          note:b.退货件数!=null?'R02 净售已扣退货，附带退货件数单独留证不再二次扣减':null});
      }
    }
    for(const r of otherRows){
      const v=r.values,style=styleOf(r);
      if(r.table==='C01'){
        const isReason=!!v.原因分类;
        facts.push({table:'C01',channel:'售后',shop:v.店铺||'',businessDay:v.业务日||'',observationDay:v.观察日||null,
          style,basis:v.动作||'退款退货',metricKind:/退货|实退/.test(v.动作||'')?'returns':'refunds',
          alreadyDeducted:[],unit:'件',level:isReason?'reason_tag_count':'after_sale',status:'ok',
          qty:v.件数,amount:null,rawRefs:[r.id],doNotSumWithNet:true,
          ...(isReason?{reasonCategory:v.原因分类,note:'原因分类可能多选重叠，不能相加代替退货总量'}:{})});
      }else if(r.table==='E01'){
        facts.push({table:'E01',channel:v.平台||'电商转化',shop:v.店铺||'',businessDay:v.业务日||'',
          productId:v.商品代号||'',style,basis:v.支付件数!=null?'支付':'成交',metricKind:'grossSales',
          alreadyDeducted:[],unit:'件',level:'product_summary',status:'ok',
          qty:v.支付件数??v.成交件数??null,amount:v.支付金额??v.成交金额??null,rawRefs:[r.id]});
      }else if(r.table==='O02'){
        facts.push({table:'O02',channel:'海外销售',shop:v.店铺||'',businessDay:v.业务日||'',market:v.市场||'',
          currency:v.币种||'',sku:v.渠道SKU||'',style,basis:'海外净售',metricKind:'netSales',
          alreadyDeducted:['折扣','销售冲减'],unit:'件',level:'overseas_sku',status:'ok',
          qty:v.净售件数??null,amount:v.净销售额??null,grossAmount:v.商品总销售额??null,
          discount:v.销售折扣??null,adjustment:v.销售冲减??null,rawRefs:[r.id]});
      }
    }
    facts.sort((a,b)=>(a.businessDay||'').localeCompare(b.businessDay||'')||(a.table||'').localeCompare(b.table||'')||
      (a.shop||'').localeCompare(b.shop||'')||(a.productId||a.sku||'').localeCompare(b.productId||b.sku||''));
    return {facts,discrepancies,superseded:obs.superseded,excluded:obs.excluded};
  }
  // 旺店通等单品销售汇总：严格区分销售日期、发货日期和支付日期，赠品/退货/退款/发货/净售分桶留证。
  function normalizeErpSalesFact(record){
    const v=record?.values||record||{};
    const basis=record?.basis||v.日期口径||'';
    const unit=v.单位||'件';
    const salesDate=v.销售日期||(basis==='销售日期'?v.业务日:null)||null;
    const dispatchDate=v.发货日期||(basis==='发货日期'?v.业务日:null)||null;
    const paymentDate=v.支付日期||(typeof v.支付时间==='string'?v.支付时间.slice(0,10):null)||null;
    const notes=[...(record?.notes||[])];
    if(!paymentDate)notes.push('缺少明确支付时间，未将发货日期或销售日期视为支付日期');
    if(v.发货总量!=null)notes.push('发货总量保留在发货日期，可能包含赠品，不自动推算为净售');
    return {
      id:record?.id||null,
      shop:v.店铺||null,
      sku:v.SKU编码||null,
      style:record?.erp?.resolved?.款号||record?.erp?.款号||v.款号||null,
      basis:basis||null,
      salesDate,
      dispatchDate,
      paymentDate,
      paymentDateStatus:paymentDate?'verified':'missing',
      metrics:{
        dispatch:v.发货总量!=null?{value:String(v.发货总量),date:dispatchDate,unit,includesGifts:v.赠品数量!=null,source:'发货汇总'}:null,
        gifts:v.赠品数量!=null?{value:String(v.赠品数量),date:dispatchDate||salesDate,unit,source:'赠品列'}:null,
        grossSales:(v.销售件数??v.销售数量)!=null?{value:String(v.销售件数??v.销售数量),date:salesDate||v.业务日||null,unit,source:'销售列'}:null,
        returns:(v.退货量??v.当前退货量)!=null?{value:v.退货量!=null?String(v.退货量):null,current:v.当前退货量!=null?String(v.当前退货量):null,unit,source:'退货列'}:null,
        refunds:(v.退款件数??v.退款数量??v.当前退款量)!=null?{value:(v.退款件数??v.退款数量)!=null?String(v.退款件数??v.退款数量):null,current:v.当前退款量!=null?String(v.当前退款量):null,unit,source:'退款列'}:null,
        netSales:(v.净销售件数??v.净销售数量)!=null?{value:String(v.净销售件数??v.净销售数量),date:salesDate||v.业务日||null,unit,alreadyDeducted:['退货'],source:'净售列'}:null
      },
      notes:[...new Set(notes)]
    };
  }
  // 计划上新日与首次实际可售日严格区分：仅有计划日期时标为代理日期，不静默混入正式样本。
  function resolveLaunchDay(style,rows,options={}){
    const tz=options.timeZone?resolveTimeZone(options.timeZone):null;
    const explicitActual=options.actualSellableDays?.[style]||null;
    const explicitPlanned=options.plannedLaunchDays?.[style]||null;
    if(explicitActual)assert(validDay(explicitActual),'无效的实际可售日：'+explicitActual);
    if(explicitPlanned)assert(validDay(explicitPlanned),'无效的计划上新日：'+explicitPlanned);
    let planned=explicitPlanned,inventorySellable=null,firstSale=null;
    for(const r of rows){
      if(!allowedRow(r)||styleOf(r)!==style)continue;
      const v=r.values;
      if(r.table==='M04'&&v.上新日&&validDay(v.上新日)){
        if(!planned||v.上新日<planned)planned=v.上新日;
      }
      if(r.table==='M01'&&v.快照时间&&v.可售量!=null&&cmpDec(v.可售量,'0')>0){
        const d=v.快照时间.slice(0,10);
        if(validDay(d)&&(!inventorySellable||d<inventorySellable))inventorySellable=d;
      }
      if(r.table==='O01'&&v.快照时间&&v.渠道可售!=null&&cmpDec(v.渠道可售,'0')>0){
        const d=v.快照时间.slice(0,10);
        if(validDay(d)&&(!inventorySellable||d<inventorySellable))inventorySellable=d;
      }
      if(salesTables.has(r.table)&&r.table!=='C01'&&v.业务日&&validDay(v.业务日)){
        if(!firstSale||v.业务日<firstSale)firstSale=v.业务日;
      }
    }
    const d0=explicitActual||inventorySellable||null;
    const d0Source=explicitActual?'verified_launch_record':inventorySellable?'verified_sellable_inventory':planned?'planned_only_proxy':'missing';
    if(d0){
      return {style,d0,d0Source,plannedLaunchDay:planned,launchDelayDays:planned?diffDays(planned,d0):null,
        proxyD0:null,firstObservedSaleDay:firstSale,officialSampleEligible:true,timeZone:tz,reason:null};
    }
    if(planned){
      return {style,d0:null,d0Source,plannedLaunchDay:planned,launchDelayDays:null,
        proxyD0:planned,firstObservedSaleDay:firstSale,officialSampleEligible:false,timeZone:tz,
        reason:'仅有计划上新日，缺少已核实的首次实际可售日，标为代理日期且不静默混入正式样本'};
    }
    return {style,d0:null,d0Source,plannedLaunchDay:null,launchDelayDays:null,
      proxyD0:null,firstObservedSaleDay:firstSale,officialSampleEligible:false,timeZone:tz,
      reason:'缺少已核实的首次实际可售日'};
  }
  // 首 120 天结果严格按品牌业务时区 [D0, D0+120) 计算（含 D0，不含 D0+120）。
  // 不自定旺爆、平销、滞销阈值；将未满 120 天、缺日与真实零销量分开汇报。
  function compute120DayOutcome(style,rows,options={}){
    const tz=resolveTimeZone(options.timeZone);
    assert(options.outcomeAsOf,'计算首 120 天结果必须提供明确的事后观察截止时刻 outcomeAsOf。');
    const outcomeCutoffDay=validDay(options.outcomeAsOf)?options.outcomeAsOf:instantToDay(options.outcomeAsOf,tz);
    const refundBackfillCutoff=options.refundBackfillCutoff||outcomeCutoffDay;
    const styleRows=rows.filter(r=>allowedRow(r)&&styleOf(r)===style);
    const launch=resolveLaunchDay(style,styleRows,{...options,timeZone:tz});
    if(!launch.officialSampleEligible||!launch.d0){
      return {style,eligible:false,timeZone:tz,outcomeCutoffDay,refundBackfillCutoff,launch,
        exclusionReason:launch.reason,window:null,totalsByBasis:null,byChannel:null,completeness:null,evidence:null};
    }
    const windowStart=launch.d0,windowEndExclusive=addDays(windowStart,120),windowEndInclusive=addDays(windowStart,119);
    const effectiveEnd=outcomeCutoffDay<windowEndInclusive?outcomeCutoffDay:windowEndInclusive;
    const observedCalendarDays=effectiveEnd>=windowStart?diffDays(windowStart,effectiveEnd)+1:0;
    const remainingWindowDays=Math.max(0,120-observedCalendarDays);
    const windowComplete=outcomeCutoffDay>=windowEndInclusive;
    const inWindow=styleRows.filter(r=>{
      const d=businessDayOf(r);
      return d&&d>=windowStart&&d<windowEndExclusive;
    });
    const agg=aggregateSales(inWindow,{cutoffDay:outcomeCutoffDay,expectedSkusByStyle:options.expectedSkusByStyle,
      requireCompleteSkus:options.requireCompleteSkus});
    const salesFacts=agg.facts.filter(f=>f.table!=='C01');
    const afterSaleFacts=agg.facts.filter(f=>f.table==='C01');
    const totalsByBasis={},byChannel={},daySums=new Map();
    const channels=new Set(),salesBases=new Set();
    for(const f of salesFacts){
      if(f.status!=='ok'||f.qty==null)continue;
      const bk=f.table+':'+(f.basis||f.metricKind);
      totalsByBasis[bk]??={table:f.table,basis:f.basis,metricKind:f.metricKind,alreadyDeducted:f.alreadyDeducted,unit:f.unit,qty:'0',rows:0};
      totalsByBasis[bk].qty=sumDec([totalsByBasis[bk].qty,f.qty]);
      totalsByBasis[bk].rows++;
      const ck=f.channel+'|'+f.shop+'|'+bk;
      byChannel[ck]??={channel:f.channel,shop:f.shop,table:f.table,basis:f.basis,qty:'0',rows:0};
      byChannel[ck].qty=sumDec([byChannel[ck].qty,f.qty]);
      byChannel[ck].rows++;
      channels.add(f.channel);salesBases.add(bk);
      if(!daySums.has(f.businessDay))daySums.set(f.businessDay,[]);
      daySums.get(f.businessDay).push(f.qty);
    }
    const afterSaleTotals={};
    for(const f of afterSaleFacts){
      if(f.level==='reason_tag_count'||f.qty==null)continue;
      const k=f.basis||'售后';
      afterSaleTotals[k]=sumDec([afterSaleTotals[k]||'0',f.qty]);
    }
    let zeroSalesDays=0,positiveSalesDays=0,negativeNetDays=0;
    for(const list of daySums.values()){
      const s=sumDec(list),c=cmpDec(s,'0');
      if(c===0)zeroSalesDays++;
      else if(c>0)positiveSalesDays++;
      else negativeNetDays++;
    }
    const reportedDays=[...daySums.keys()].sort();
    const missingDaysCount=Math.max(0,observedCalendarDays-reportedDays.length);
    const stockoutDays=new Set(),promoDays=new Set();
    for(const r of inWindow){
      const v=r.values,d=businessDayOf(r);
      if(r.table==='M01'&&((v.可售量!=null&&cmpDec(v.可售量,'0')===0)||(v.可售量==null&&v.库存量!=null&&cmpDec(v.库存量,'0')<=0)))stockoutDays.add(d);
      if(r.table==='O01'&&v.渠道可售!=null&&cmpDec(v.渠道可售,'0')<=0)stockoutDays.add(d);
      if(r.table==='O02'&&v.销售折扣!=null&&cmpDec(v.销售折扣,'0')!==0)promoDays.add(d);
    }
    return {
      style,eligible:true,timeZone:tz,outcomeCutoffDay,refundBackfillCutoff,launch,
      window:{start:windowStart,endInclusive:windowEndInclusive,endExclusive:windowEndExclusive,
        effectiveEnd:observedCalendarDays?effectiveEnd:null,lengthDays:120,
        observedCalendarDays,remainingWindowDays,complete:windowComplete},
      completeness:{
        windowComplete,
        maturity:windowComplete?'complete_120d':observedCalendarDays?'incomplete_window':'not_started',
        observedCalendarDays,
        reportedDaysCount:reportedDays.length,
        missingDaysCount,
        zeroSalesDaysCount:zeroSalesDays,
        positiveSalesDaysCount:positiveSalesDays,
        negativeNetDaysCount:negativeNetDays,
        discrepancyCount:agg.discrepancies.length
      },
      totalsByBasis,
      afterSaleTotals,
      byChannel:Object.values(byChannel),
      discrepancies:agg.discrepancies,
      supersededObservations:agg.superseded,
      evidence:{
        refundBackfillCutoff,
        channels:[...channels].sort(),
        salesBases:[...salesBases].sort(),
        promoDays:[...promoDays].sort(),
        stockoutDays:[...stockoutDays].sort(),
        rawFactCount:salesFacts.length
      }
    };
  }
  return {resolveTimeZone,instantToDay,instantToStamp,addDays,diffDays,sumDec,subDec,cmpDec,
    resolveObservations,aggregateSales,normalizeErpSalesFact,resolveLaunchDay,compute120DayOutcome};
}
if(typeof module!=='undefined')module.exports={makeMetrics};
