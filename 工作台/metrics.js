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
  const allowedRow=r=>r&&!r.blocked&&r.zone==='common'&&r.status==='ok'&&!r.redacted&&!r.frozen&&!r.upstream&&!r.skip;
  const salesTables=new Set(['ERP-SKU','M02','sycm-M02','compass-M02','R01','R02','E01','O02','C01']);
  const isNetBasis=v=>/^(?:净售|净销|净销售|净售件数|净销件数|净销售件数|净售数量|净销数量|净销售数量)$/.test(String(v||'').trim());
  const styleOf=r=>r.link?.款号||(!r.unbound&&r.values?.款号)||null;
  const businessDayOf=r=>r.values?.业务日||r.values?.快照时间?.slice(0,10)||null;
  function obsFactKey(r){
    const v=r.values;
    switch(r.table){
      case 'ERP-SKU':return JSON.stringify([r.table,v.ERP来源,v.店铺,v.渠道||'',v.仓代号||'',v.SKU编码,v.日期口径,v.业务日]);
      case 'M02':case 'sycm-M02':case 'compass-M02':
        return JSON.stringify([r.table,v.店铺||'',v.业务日||'',v.商品代号||'',v.统计口径||'']);
      case 'E01':
        return JSON.stringify([r.table,v.平台||'',v.店铺||'',v.业务日||'',v.商品代号||'',v.流量来源||'']);
      case 'R01':case 'R02':
        return JSON.stringify([r.table,v.门店代号||'',v.业务日||'',v.SKU编码||'',v.渠道||'']);
      case 'O02':
        return JSON.stringify([r.table,v.店铺||'',v.业务日||'',v.市场||'',v.渠道SKU||'',v.币种||'',v.品牌||'']);
      case 'C01':
        return JSON.stringify([r.table,v.店铺||'',v.业务日||'',v.动作||'',v.款号||'',v.SKU编码||'',v.原因分类||'',v.归因方式||'']);
      default:return null;
    }
  }
  function metricFingerprint(r){
    const v=r.values;
    if(r.table==='ERP-SKU')return JSON.stringify(erpColumns.map(([,kind,k,cols])=>[kind,eventDay(v,k),...cols.map(n=>v[n]??null)]));
    if(['M02','sycm-M02','compass-M02'].includes(r.table))return JSON.stringify([v.件数??null,v.金额??null]);
    if(r.table==='R01')return JSON.stringify([v.销售件数??null,v.退货件数??null,v.净销售件数??null,v.商品净销售金额??null]);
    if(r.table==='R02')return JSON.stringify([v.净销售件数??null,v.退货件数??null,v.商品净销售金额??null]);
    if(r.table==='E01')return JSON.stringify([v.支付件数??null,v.成交件数??null,v.支付金额??null,v.成交金额??null]);
    if(r.table==='C01')return JSON.stringify([v.件数??null]);
    return JSON.stringify(v);
  }
  const productTables=new Set(['M02','sycm-M02','compass-M02']);
  // 先在整商品范围核实归属、选择观察版本，再在该版本内比较合计与每个 SKU。
  function outsidePeriod(sku,v,options){
    const period=options.skuPeriods?.[sku];
    if(!period||period.channel&&period.channel!==channelOf(v,options))return false;
    return !validDay(period.from)||!period.proof?.trim()||period.from>v.业务日||
      !!period.through&&(!validDay(period.through)||period.through<v.业务日);
  }
  function expectedSkus(options,style,v){
    const expected=options.expectedSkusByStyle;
    const list=expected instanceof Map?expected.get(style):expected?.[style];
    return (list||[]).filter(sku=>{
      const period=options.skuPeriods?.[sku];
      if(period){
        assert(validDay(period.from)&&(!period.through||validDay(period.through)&&period.through>=period.from)&&period.proof?.trim(),
          '尺码有效期需要生效日期、有效截止日及依据。');
        if(!period.channel||period.channel===channelOf(v,options))
          return period.from<=v.业务日&&(!period.through||period.through>=v.业务日);
      }
      const seen=options.skuFirstSeen?.get(sku);
      return !seen||seen<=v.业务日;
    });
  }
  function resolveObservations(rows,options={}){
    const cutoffDay=options.cutoffDay||'9999-12-31';
    assert(validDay(cutoffDay),'观察日截止日期无效。');
    const refundDay=options.refundBackfillCutoff||cutoffDay;
    assert(validDay(refundDay),'售后回补截止日期无效。');
    const groups=new Map(),active=[],superseded=[],excluded=[],conflicts=[];
    for(const r of rows){
      if(!allowedRow(r)||!salesTables.has(r.table))continue;
      const v=r.values,bDay=v.业务日||'',oDay=v.观察日||'';
      const end=r.table==='C01'&&refundDay<cutoffDay?refundDay:cutoffDay;
      if(bDay>end||oDay>end){
        excluded.push({id:r.id,table:r.table,businessDay:bDay||null,observationDay:oDay||null,reason:'业务日或观察日晚于统计截止日'});
        continue;
      }
      const range=r.table==='ERP-SKU'&&Object.hasOwn(options.erpRanges||{},r.id)&&options.erpRanges[r.id];
      if(range)assert(typeof range==='string'&&range.trim()===range,'ERP 独立范围必须使用已核实的范围代号。');
      const k=range?JSON.stringify([obsFactKey(r),range]):obsFactKey(r);
      if(!groups.has(k))groups.set(k,[]);
      groups.get(k).push(r);
    }
    for(const list of groups.values()){
      if(list.length===1){active.push(list[0]);continue}
      const {table,values:v}=list[0],product=productTables.has(table);
      const styles=[...new Set(list.map(styleOf))];
      const conflict=(reason,extra={})=>conflicts.push({table,businessDay:v.业务日,styles:styles.filter(Boolean),
        refs:list.map(r=>r.id).sort(),status:'discrepancy',reason,...extra});
      if(styles.length>1){
        conflict('同一商品或 SKU 的业务事实有多个归属或未配行，不能跨款核准。');
        continue;
      }
      const sorted=list.slice().sort((a,b)=>
        (b.values.观察日||'').localeCompare(a.values.观察日||'')||String(a.id).localeCompare(String(b.id)));
      const first=sorted[0],latest=first.values.观察日||'';
      if(latest&&!sorted.at(-1).values.观察日){
        conflict('有观察日和缺观察日的版本并存，无法判断替代关系。');
        continue;
      }
      const current=new Map(),removed=[];
      let invalid=false;
      for(const r of sorted){
        const obs=r.values.观察日||'',key=product?r.values.SKU编码||'':'';
        const prior=current.get(key);
        if(obs===latest&&!prior){current.set(key,r);continue}
        if(obs===latest&&metricFingerprint(prior)!==metricFingerprint(r)){invalid=true;break}
        removed.push({id:r.id,table,style:styles[0],businessDay:v.业务日,observationDay:obs||null,
          supersededBy:(prior||first).id,latestObservationDay:latest||null,...(obs===latest?{duplicate:true}:{})});
      }
      if(invalid){
        conflict('同一观察版存在冲突数值，整组暂停核准。',{observationDay:latest||null});
        continue;
      }
      if(product&&!current.has('')&&sorted.length>current.size){
        // 只更新部分尺码时，既不借旧量补缺，也不将新版片段视为完整替代。
        const missingSkus=[...new Set(sorted.map(r=>r.values.SKU编码).filter(k=>k&&!current.has(k)))];
        const hadSummary=sorted.some(r=>!r.values.SKU编码);
        const catalog=expectedSkus(options,styles[0],v);
        if(missingSkus.length||hadSummary&&(!catalog?.length||catalog.some(k=>!current.has(k)))){
          conflict('仅分码修订，无法核实当前版本已覆盖全部尺码。',{status:'incomplete_breakdown',
            missingSkus:[...new Set([...missingSkus,...(catalog||[]).filter(k=>!current.has(k))])]});
          continue;
        }
      }
      for(const r of current.values())active.push(r);
      for(const r of removed)superseded.push(r);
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
  // 交付核对逐观察日检查。不能让后到的修订掩盖本批另一观察日的差额。
  function salesCheck(rows){
    const groups=new Map(),items=[];
    for(const r of rows){
      if(r.zone!=='common'||r.status!=='ok'||!['M02','sycm-M02','compass-M02'].includes(r.table))continue;
      const v=r.values,k=JSON.stringify([r.table,v.店铺,v.业务日,v.商品代号,v.统计口径,v.观察日||'']);
      if(!groups.has(k))groups.set(k,[]);
      groups.get(k).push(r);
    }
    let compared=0;
    for(const group of groups.values()){
      const totals=group.filter(r=>!r.values.SKU编码),detail=group.filter(r=>r.values.SKU编码);
      if(totals.length!==1||!detail.length)continue;
      compared++;
      const total=totals[0],refs=[total.id,...detail.map(r=>r.id)];
      const quantityDiff=subDec(total.values.件数,sumDec(detail.map(r=>r.values.件数)));
      const amountDiff=group.every(r=>r.values.金额!=null&&r.values.金额!=='')?
        subDec(total.values.金额,sumDec(detail.map(r=>r.values.金额))):null;
      const scopeConflict=new Set(group.map(r=>r.link?.款号||r.values.款号).filter(Boolean)).size>1;
      if(quantityDiff==='0'&&(!amountDiff||amountDiff==='0')&&!scopeConflict)continue;
      items.push({table:total.table,refs,owner:'商品运营',quantityDiff,amountDiff,scopeConflict});
    }
    return {status:items.length?'review':compared?'matched':'not_applicable',compared,total:items.length,items};
  }
  // 先按原表行和观察版本去重，再拆成各自的业务事件。多列不能当成多条销售。
  const erpColumns=[
    ['净售','netSales','销售日期',['净销售件数','净销售数量']],
    ['销售','grossSales','销售日期',['销售件数','销售数量']],
    ['发货','dispatch','发货日期',['发货总量']],['赠品','gifts','发货日期',['赠品数量']],
    ['支付','payment','支付日期',['支付件数']],['退货','returns','退货日期',['退货量']],
    ['退款','refunds','退款日期',['退款件数','退款数量']]
  ];
  const eventDay=(v,k)=>v[k]||(v.日期口径===k?v.业务日:null);
  function erpIssue(v){
    if(!v.ERP来源||!v.店铺||!v.SKU编码||!validDay(v.业务日)||!validDay(v.观察日))return '请核实 ERP 来源、店铺、SKU、业务日和报表观察日';
    if(v.观察日<v.业务日)return '观察日早于业务日';
    if(v.销售口径确认!=='已核实')return '请先确认销售口径与业务日期';
    if(!['业务日','销售日期','发货日期','支付日期'].includes(v.日期口径))return '日期口径待核';
    if(v.日期口径!=='业务日'&&v[v.日期口径]&&v[v.日期口径]!==v.业务日)return '业务日与声明的日期口径矛盾，请核对原表';
    if(v.单位&&!/^(件|pcs?)$/i.test(v.单位))return '不同单位不能作为件数汇总';
    let n=0;
    for(const [basis,kind,date,names] of erpColumns){
      const cols=names.filter(k=>v[k]!=null&&v[k]!=='');
      if(!cols.length)continue;
      const d=eventDay(v,date);
      if(!validDay(d)||d>v.观察日)return basis+'缺少有效的'+date+'或晚于观察日';
      if(!v.单位&&!cols[0].endsWith('件数'))return basis+'数量缺少计件单位';
      if(cols.some(k=>!/^\d{1,28}(?:\.0+)?$/.test(String(v[k]))&&!(kind==='netSales'&&/^-\d{1,28}(?:\.0+)?$/.test(String(v[k])))))return basis+'数量无效';
      if(cols.length>1&&cmpDec(v[cols[0]],v[cols[1]])!==0)return basis+'数量列不一致';
      n++;
    }
    return n?'':'没有可按日期转换的销售事件，未计作零销量';
  }
  function prepareErp(rows,options){
    const audit={read:0,accepted:0,review:0,duplicate:0,excluded:0},pending=[],ready=[];
    for(const r of rows){
      if(r.table!=='ERP-SKU'){ready.push(r);continue}
      audit.read++;
      if(r.status==='dupe'){audit.duplicate++;continue}
      if(r.skip||r.status==='skip'){audit.excluded++;continue}
      const source=r.erpSource||r.values?.ERP来源;
      const v={...r.values,ERP来源:source,日期口径:r.basis||r.values?.日期口径};
      const profile=options.erpProfile;
      if(profile&&profile.source===source&&profile.confirmed===true&&profile.basis===v.日期口径){
        v.销售口径确认='已核实';v.观察日||=profile.observationDay;
      }
      const style=r.erp?.resolved?.款号||styleOf(r);
      const issue=r.status!=='ok'||r.blocked||r.unbound||r.frozen||r.redacted||r.upstream||r.zone&&r.zone!=='common'?
        '原行待核或未配款':!style?'缺少已核实的 ERP 款号':erpIssue(v);
      if(issue){
        audit.review++;
        pending.push({table:r.table,status:'review',style,refs:[r.id],businessDay:v.业务日||null,
          relatedDays:erpColumns.map(([,kind,date])=>eventDay(v,date)).filter(d=>validDay(d)),reason:issue});
      }else ready.push({...r,zone:'common',values:v,link:{款号:style}});
    }
    return {audit,pending,ready};
  }
  // 第二步按指标的实际发生日对齐不同导出视角。数量相同本身不能证明范围相同。
  function reconcileErp(events,facts,discrepancies,superseded,audit){
    const groups=new Map(),held=new Set();
    for(const e of events){
      const key=JSON.stringify([e.source,e.shop,e.sku,e.businessDay,e.metricKind]);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(e);
    }
    for(const group of groups.values()){
      const partitions=new Map();
      const ambiguous=['warehouse','sourceChannel','range'].some(k=>group.some(e=>!e[k])&&group.some(e=>e[k]));
      for(const e of group){
        const key=ambiguous?'':JSON.stringify([e.warehouse,e.sourceChannel,e.range]);
        if(!partitions.has(key))partitions.set(key,[]);
        partitions.get(key).push(e);
      }
      for(const rows of partitions.values()){
        const views=new Set(rows.map(e=>e.view.basis));
        if(!ambiguous&&views.size===1){facts.push(...rows);continue}
        rows.sort((a,b)=>b.observationDay.localeCompare(a.observationDay)||a.view.basis.localeCompare(b.view.basis));
        const first=rows[0],rawRefs=rows.flatMap(e=>e.rawRefs).sort();
        const evidence=rows.map(e=>e.view);
        const proven=!ambiguous&&views.size===rows.length&&rows.every(e=>e.style===first.style&&
          e.view.dates[e.view.basis]===e.view.day&&JSON.stringify(e.view.dates)===JSON.stringify(first.view.dates));
        const conflict=rows.some(e=>e.observationDay===first.observationDay&&cmpDec(e.qty,first.qty)!==0);
        const event={...first,rawRefs,evidence};
        if(!proven||conflict){
          const issue={...event,styles:[...new Set(rows.map(e=>e.style))],qty:null,status:'discrepancy',level:'erp_overlap',
            reason:!proven?'ERP 日期视角或分区范围可能交叠，缺少同一业务或独立范围的证据。':'同一观察版的 ERP 指标不一致，请核对原行。'};
          facts.push(issue);discrepancies.push(issue);
          for(const id of rawRefs)held.add(id);
        }else{
          facts.push({...event,level:'erp_reconciled'});
          for(const e of rows.slice(1))superseded.push({table:e.table,id:e.rawRefs[0],style:e.style,businessDay:e.businessDay,
            basis:e.basis,observationDay:e.observationDay,supersededBy:first.rawRefs[0],duplicate:e.observationDay===first.observationDay});
        }
      }
    }
    audit.accepted-=held.size;audit.review+=held.size;
  }
  function aggregateSales(rows,options={}){
    // 先归属再对账。保留原表，空渠道只有明确映射时才参与与已知渠道的对照。
    const mapped=rows.map(r=>{
      if(!['R01','R02'].includes(r.table)||r.values.渠道)return r;
      const ch=channelOf(r.values,options);
      return ch?{...r,values:{...r.values,渠道:ch}}:r;
    });
    const {audit,pending,ready}=prepareErp(mapped,options);
    const obs=resolveObservations(ready,options);
    for(const c of obs.conflicts)if(c.table==='ERP-SKU')audit.review+=c.refs.length;
    for(const r of obs.superseded)if(r.table==='ERP-SKU')audit[r.duplicate?'duplicate':'excluded']++;
    for(const r of obs.excluded)if(r.table==='ERP-SKU')audit.excluded++;
    obs.conflicts.push(...pending);
    const facts=[],discrepancies=[...obs.conflicts];
    if(options.saleReviews?.length){
      const pending=new Map(),seen=new Set();
      for(const item of options.saleReviews){
        if(!pending.has(item.prior))pending.set(item.prior,[]);
        pending.get(item.prior).push(item);
      }
      for(const r of obs.active)for(const {day,batch} of pending.get(r.id)||[]){
        if(day>(options.cutoffDay||'9999-12-31'))continue;
        const k=JSON.stringify([obsFactKey(r),day,batch]);
        if(seen.has(k))continue;
        seen.add(k);
        discrepancies.push({table:r.table,style:styleOf(r),businessDay:businessDayOf(r),observationDay:day,
          prior:r.id,batch,status:'pending_revision',reason:'有待核的新版销售记录，当前保留最近已核值，不能作为无差异定稿。'});
      }
    }
    const m02Groups=new Map(),storeGroups=new Map(),otherRows=[];
    // 空白来源可能是合计，也可能是未知渠道。混有明确细项时不把它当成一个独立、可相加的渠道。
    const scopes=new Map(),unresolved=new Set();
    for(const r of obs.active){
      const v=r.values,traffic=r.table==='E01';
      if(!traffic&&!['R01','R02'].includes(r.table))continue;
      const key=JSON.stringify(traffic?['E01',v.平台,v.店铺,v.业务日,v.商品代号]:['门店',v.门店代号,v.业务日,v.SKU编码]);
      if(!scopes.has(key))scopes.set(key,{traffic,rows:[],values:new Set()});
      const g=scopes.get(key);
      g.rows.push(r);g.values.add((traffic?v.流量来源:v.渠道)||'');
    }
    for(const {traffic,rows:group,values} of scopes.values()){
      const styles=[...new Set(group.map(styleOf))];
      if(!(values.size>1&&values.has(''))&&styles.length===1)continue;
      for(const r of group)unresolved.add(r);
      discrepancies.push({table:[...new Set(group.map(r=>r.table))].sort().join('+'),businessDay:businessDayOf(group[0]),
        styles:styles.filter(Boolean),refs:group.map(r=>r.id).sort(),status:'discrepancy',level:'unresolved_scope',
        reason:styles.length>1?'同店同日同一商品或 SKU 归属不一致，无法核准。':
          (traffic?'流量来源':'门店渠道')+'空白和明细并存，范围可能重叠，请核实后再汇总。'});
    }
    for(const r of obs.active){
      if(unresolved.has(r))continue;
      const v=r.values;
      if(['R01','R02'].includes(r.table)&&!v.渠道&&(options.channel||options.actualSellableDays?.[styleOf(r)]&&
        typeof options.actualSellableDays[styleOf(r)]==='object')){
        discrepancies.push({table:r.table,style:styleOf(r),businessDay:v.业务日,refs:[r.id],
          status:'discrepancy',level:'unmapped_shop',reason:'门店渠道缺失且没有映射，无法归属到销售范围。'});
        continue;
      }
      if(['M02','sycm-M02','compass-M02'].includes(r.table)){
        const fk=JSON.stringify([r.table,v.店铺||'',v.业务日||'',v.商品代号||'',isNetBasis(v.统计口径)?'净售':v.统计口径||'']);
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
      const bases=[...new Set(group.map(r=>r.values.统计口径))];
      const outside=skuRows.filter(r=>outsidePeriod(r.values.SKU编码,v,options));
      if(bases.length>1||outside.length){
        const item={...base,status:'discrepancy',qty:null,amount:null,level:outside.length?'inactive_sku':'basis_alias',
          bases,invalidSkus:outside.map(r=>r.values.SKU编码),styles:[...new Set(group.map(styleOf))],
          reason:outside.length?'尺码在销售日尚未生效或已失效，请核实主档和原行':'同商品净售别名并存，范围和观察版本待核，未相加或抵消'};
        facts.push(item);discrepancies.push(item);continue;
      }
      if(summaryRows.length>1&&new Set(summaryRows.map(r=>r.values.件数)).size>1){
        const item={...base,level:'conflict',status:'discrepancy',qty:null,amount:null,reason:'同键存在多条不一致的商品合计行'};
        facts.push(item);discrepancies.push(item);continue;
      }
      if(summaryRows.length&&skuRows.length){
        const sumQty=summaryRows[0].values.件数;
        const skuSum=sumDec(skuRows.map(r=>r.values.件数));
        const hasAmount=summaryRows[0].values.金额!=null;
        const amount=hasAmount?summaryRows[0].values.金额:null;
        const amounts=skuRows.map(r=>r.values.金额);
        const detailAmount=amounts.every(x=>x!=null)?sumDec(amounts):null;
        const missingSkus=expectedSkus(options,style,v).filter(k=>!skuRows.some(r=>r.values.SKU编码===k));
        if(cmpDec(sumQty,skuSum)===0&&amount!=null&&detailAmount!=null&&cmpDec(amount,detailAmount)!==0){
          const item={...base,level:'amount_mismatch',status:'discrepancy',qty:null,amount:null,
            discrepancy:{summaryAmount:amount,detailAmount,diff:subDec(amount,detailAmount)},reason:'商品合计与分码金额不平'};
          facts.push(item);discrepancies.push(item);
        }else if(cmpDec(sumQty,skuSum)===0&&options.requireCompleteSkus&&missingSkus.length){
          const item={...base,level:'incomplete_sku',status:'incomplete_breakdown',qty:null,amount:null,
            missingSkus,reason:'件数相等但缺少主档分码，未核准完整明细'};
          facts.push(item);discrepancies.push(item);
        }else if(cmpDec(sumQty,skuSum)===0){
          facts.push({...base,level:'summary_verified_by_sku',status:'ok',qty:sumQty,amount,
            summaryQty:sumQty,detailSum:skuSum,skuCount:skuRows.length,amountVerified:amount!=null&&detailAmount!=null,missingSkus,discrepancy:null});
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
        const expected=expectedSkus(options,style,v);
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
        const detail=all.map(r=>({ref:r.id,table:r.table,day:r.values.业务日,definition:options.returnBasis?.[r.id]||'业务日退货件数',
          qty:r.values.退货件数??null,amount:r.values.商品净销售金额??null}));
        const returnConflict=b.退货件数!=null&&(cmpDec(a.退货件数,b.退货件数)!==0||detail[0].definition!==detail[1].definition);
        const amountConflict=a.商品净销售金额!=null&&b.商品净销售金额!=null&&cmpDec(a.商品净销售金额,b.商品净销售金额)!==0;
        if(returnConflict||amountConflict)discrepancies.push({...base,table:'R01+R02',status:'discrepancy',
          level:'store_components',detail,returnConflict,amountConflict,
          reason:[returnConflict?'退货定义或件数不一致':'',amountConflict?'净销售金额不一致':''].filter(Boolean).join('，')+'，分项待核。'});
        if(cmpDec(r01Computed,r01Net)!==0||cmpDec(r01Net,r02Net)!==0){
          const item={...base,table:'R01+R02',basis:'净售',metricKind:'netSales',alreadyDeducted:['退货'],
            level:'store_mismatch',status:'discrepancy',qty:null,
            discrepancy:{r01Gross:a.销售件数,r01Return:a.退货件数,r01Net,r02Net},
            reason:'同店同日同 SKU 的 R01 销退与 R02 净售不一致，未重复合计或擅选'};
          facts.push(item);discrepancies.push(item);
        }else{
          facts.push({...base,table:'R01+R02',basis:'净售',metricKind:'netSales',alreadyDeducted:['退货'],
            level:'store_r01_r02_deduped',status:'ok',qty:r02Net,
            grossSales:a.销售件数,returns:returnConflict?null:a.退货件数,netSales:r02Net,returnEvidence:detail,
            amount:amountConflict?null:b.商品净销售金额??a.商品净销售金额??null,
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
    const events=[];
    for(const r of otherRows){
      const v=r.values,style=styleOf(r);
      if(r.table==='ERP-SKU'){
        audit.accepted++;
        for(const [basis,metricKind,k,names] of erpColumns){
          const key=names.find(n=>v[n]!=null&&v[n]!=='');
          if(!key)continue;
          const dates=Object.fromEntries(['销售日期','发货日期','支付日期','退货日期','退款日期'].map(d=>[d,eventDay(v,d)]));
          const range=Object.hasOwn(options.erpRanges||{},r.id)?options.erpRanges[r.id]:null;
          events.push({table:r.table,style,source:v.ERP来源,shop:v.店铺,sku:v.SKU编码,warehouse:v.仓代号||null,
            sourceChannel:v.渠道||null,range,view:{ref:r.id,basis:v.日期口径,day:v.业务日,dates,qty:String(v[key]),observed:v.观察日},
            channel:v.渠道||v.店铺,businessDay:eventDay(v,k),observationDay:v.观察日,
            basis,metricKind,unit:'件',qty:String(v[key]),alreadyDeducted:metricKind==='netSales'?['退货']:[],
            rawRefs:[r.id],level:'erp_sku',status:'ok'});
        }
      }else if(r.table==='C01'){
        const isReason=!!v.原因分类;
        facts.push({table:'C01',channel:'售后',shop:v.店铺||'',businessDay:v.业务日||'',observationDay:v.观察日||null,
          style,attribution:v.归因方式||null,basis:v.动作||'退款退货',metricKind:/退货|实退/.test(v.动作||'')?'returns':'refunds',
          alreadyDeducted:[],unit:'件',level:isReason?'reason_tag_count':'after_sale',status:'ok',
          qty:v.件数,amount:null,rawRefs:[r.id],doNotSumWithNet:true,
          ...(isReason?{reasonCategory:v.原因分类,note:'原因分类可能多选重叠，不能相加代替退货总量'}:{})});
      }else if(r.table==='E01'){
        for(const basis of ['支付','成交']){
          const qty=v[basis+'件数']??null,amount=v[basis+'金额']??null;
          if(qty==null&&amount==null)continue;
          facts.push({table:'E01',channel:v.平台||'电商转化',shop:v.店铺||'',businessDay:v.业务日||'',
            productId:v.商品代号||'',trafficSource:v.流量来源||null,style,basis,metricKind:'grossSales',
            alreadyDeducted:[],unit:'件',level:'product_summary',status:'ok',qty,amount,rawRefs:[r.id]});
        }
      }else if(r.table==='O02'){
        facts.push({table:'O02',channel:'海外销售',shop:v.店铺||'',businessDay:v.业务日||'',market:v.市场||'',
          currency:v.币种||'',sku:v.渠道SKU||'',style,basis:'海外净售',metricKind:'netSales',
          alreadyDeducted:['折扣','销售冲减'],unit:'件',level:'overseas_sku',status:'ok',
          qty:v.净售件数??null,amount:v.净销售额??null,grossAmount:v.商品总销售额??null,
          discount:v.销售折扣??null,adjustment:v.销售冲减??null,rawRefs:[r.id]});
      }
    }
    reconcileErp(events,facts,discrepancies,obs.superseded,audit);
    // ERP 分码按事件日、店与口径核对。发货日期不能替代净售日期或充当缺码零报。
    const skuDays=new Map();
    for(const f of facts){
      if(f.table!=='ERP-SKU'||f.status!=='ok')continue;
      const key=JSON.stringify([f.source,f.shop,f.style,f.businessDay,f.metricKind,f.sourceChannel||'']);
      if(!skuDays.has(key))skuDays.set(key,[]);
      skuDays.get(key).push(f);
    }
    for(const items of skuDays.values()){
      const f=items[0],v={业务日:f.businessDay,店铺:f.shop,渠道:f.sourceChannel};
      const present=new Set(items.map(x=>x.sku)),invalidSkus=[...present].filter(k=>outsidePeriod(k,v,options));
      const target=options.targetBasis||'净售';
      const strict=options.requireCompleteSkus&&(target===f.basis||target==='ERP-SKU:'+f.basis);
      const missingSkus=strict?expectedSkus(options,f.style,v).filter(k=>!present.has(k)):[];
      if(!invalidSkus.length&&!missingSkus.length)continue;
      const reason=invalidSkus.length?'ERP 事件含有效期外尺码，请核实主档和原行':'ERP 事件缺有效尺码，未将缺报视为零报';
      discrepancies.push({table:f.table,style:f.style,shop:f.shop,businessDay:f.businessDay,basis:f.basis,reason,
        invalidSkus,missingSkus,rawRefs:items.flatMap(x=>x.rawRefs),level:'sku_period',status:'discrepancy'});
      for(const x of items){x.status='discrepancy';x.observedQty=x.qty;x.qty=null;x.reason=reason}
    }
    for(const issue of discrepancies)issue.refs=[...new Set([...(issue.refs||[]),...(issue.rawRefs||[]),issue.prior].filter(Boolean))];
    facts.sort((a,b)=>(a.businessDay||'').localeCompare(b.businessDay||'')||(a.table||'').localeCompare(b.table||'')||
      (a.shop||'').localeCompare(b.shop||'')||(a.productId||a.sku||'').localeCompare(b.productId||b.sku||''));
    if(audit.read)assert(audit.read===audit.accepted+audit.review+audit.duplicate+audit.excluded,'ERP 原行对账不平');
    return {facts,discrepancies,superseded:obs.superseded,excluded:obs.excluded,...(audit.read?{erpAudit:audit}:{})};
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
        grossSales:(v.销售件数??v.销售数量)!=null?{value:String(v.销售件数??v.销售数量),date:salesDate||(basis==='发货日期'?null:v.业务日)||null,unit,source:'销售列'}:null,
        returns:(v.退货量??v.当前退货量)!=null?{value:v.退货量!=null?String(v.退货量):null,current:v.当前退货量!=null?String(v.当前退货量):null,unit,source:'退货列'}:null,
        refunds:(v.退款件数??v.退款数量??v.当前退款量)!=null?{value:(v.退款件数??v.退款数量)!=null?String(v.退款件数??v.退款数量):null,current:v.当前退款量!=null?String(v.当前退款量):null,unit,source:'退款列'}:null,
        netSales:(v.净销售件数??v.净销售数量)!=null?{value:String(v.净销售件数??v.净销售数量),date:salesDate||(basis==='发货日期'?null:v.业务日)||null,unit,alreadyDeducted:['退货'],source:'净售列'}:null
      },
      notes:[...new Set(notes)]
    };
  }
  // 库存只证明曾有可售量。正式起点来自已核实可下单、可履约的记录。
  function sellingWarehouse(v,options){
    if(/样衣|样品|质检|待验|待检|残次|次品|不良|报废|退货/.test(v.仓库类型||''))return false;
    return !options.fulfillmentWarehouses||options.fulfillmentWarehouses.includes(v.仓代号);
  }
  function channelOf(v,options){
    const shops=options.channelByShop||{};
    const store=v.店铺||v.门店代号;
    return v.渠道||(Object.hasOwn(shops,store)?shops[store]:v.店铺)||'';
  }
  // 没有渠道字段的仓库快照只给候选提示，有渠道的证据必须匹配本次范围。
  function inChannel(r,channel,options){
    const source=channelOf(r.values||{},options);
    return source===channel||r.table==='M01'&&!source;
  }
  function resolveLaunchDay(style,rows,options={}){
    const timeZone=options.timeZone?resolveTimeZone(options.timeZone):null;
    const channel=options.channel||'';
    const map=options.actualSellableDays||{},given=Object.hasOwn(map,style)?map[style]:null;
    const explicit=given&&typeof given==='object'?(channel&&Object.hasOwn(given,channel)?given[channel]:null):
      options.multipleLaunchChannels?null:given;
    const starts=options.coverageStart;
    const coverageStart=starts&&typeof starts==='object'?(channel&&Object.hasOwn(starts,channel)?starts[channel]:null):starts;
    if(coverageStart)assert(validDay(coverageStart),'无效的报表覆盖起点');
    const cutoff=options.cutoffDay||'9999-12-31';
    let planned=options.plannedLaunchDays?.[style]||null,inventory=null,firstSale=null,presale=null;
    const earlier=(a,b)=>validDay(b)&&b<=cutoff&&(!a||b<a)?b:a;
    const actual=new Set(),proofChannels=new Set();
    if(explicit){
      assert(validDay(explicit),'无效的实际可售日');
      if(explicit<=cutoff)actual.add(explicit);
    }
    if(planned)assert(validDay(planned),'无效的计划上新日');
    for(const r of rows){
      if(!allowedRow(r)||styleOf(r)!==style)continue;
      const v=r.values,d=v.快照时间?.slice(0,10);
      if(channel&&!inChannel(r,channel,options))continue;
      if(r.table==='M04'){
        if(validDay(v.上新日)&&(!planned||v.上新日<planned))planned=v.上新日;
        presale=earlier(presale,v.预售开始日);
        if(v.可售依据&&validDay(v.首次实际可售日)&&v.首次实际可售日<=cutoff&&v.渠道){
          actual.add(v.首次实际可售日);proofChannels.add(v.渠道);
        }
      }
      if(r.table==='M01'&&sellingWarehouse(v,options)&&v.可售量!=null&&cmpDec(v.可售量,'0')>0)
        inventory=earlier(inventory,d);
      if(r.table==='O01'&&v.渠道可售!=null&&cmpDec(v.渠道可售,'0')>0)inventory=earlier(inventory,d);
      if(salesTables.has(r.table)&&r.table!=='C01'&&
        [v.件数,v.销售件数,v.支付件数,v.净销售件数,v.净销售数量,v.净售件数].some(q=>q!=null&&q!==''&&cmpDec(q,'0')>0))
        firstSale=earlier(firstSale,r.table==='ERP-SKU'?eventDay(v,'销售日期'):v.业务日);
    }
    const conflict=actual.size>1||proofChannels.size>1;
    const d0=conflict?null:[...actual][0]||null;
    const early=!!(d0&&firstSale&&firstSale<d0);
    const proof=options.presaleProof?.[style]?.[channel];
    const presaleVerified=!!(early&&proof?.approved===true&&proof.ref?.trim()&&validDay(proof.from)&&
      proof.from<=firstSale&&proof.through===addDays(d0,-1));
    const startConflict=conflict||early&&!presaleVerified;
    const incomplete=!!(d0&&coverageStart&&coverageStart>d0);
    const reason=incomplete?'报表覆盖起点晚于首次实际可售日，请补齐首段数据':conflict?'首次实际可售日不一致，请按渠道核实':d0?
      (startConflict?'存在早于实际可售日的销售记录，请核对预售与渠道范围':null):
      '缺少已核实的首次实际可售日，库存、排期和首单仅供核对，不能纳入正式样本';
    return {style,channel:channel||[...proofChannels][0]||null,d0,
      d0Source:d0?'verified_launch_record':conflict?'conflict':planned?'planned_only_proxy':'missing',
      candidateInventoryDay:inventory,presaleDay:presale,plannedLaunchDay:planned,
      launchDelayDays:planned&&d0?diffDays(planned,d0):null,proxyD0:d0?null:planned,
      startConflict,presaleVerified,firstObservedSaleDay:firstSale,windowComputable:!!d0,
      startVerified:!!d0&&!incomplete&&!startConflict,officialSampleEligible:false,...(coverageStart?{coverageStart}:{}),timeZone,reason};
  }
  // 首 120 天结果严格按品牌业务时区 [D0, D0+120) 计算（含 D0，不含 D0+120）。
  // 不自定旺爆、平销、滞销阈值；将未满 120 天、缺日与真实零销量分开汇报。
  // 同一批只聚合一次，再把事实及其冲突分发给关联款。不能先筛单款再做跨款检查。
  function computeOutcomes(styles,rows,options={}){
    const tz=resolveTimeZone(options.timeZone);
    assert(options.outcomeAsOf,'计算首 120 天结果必须提供明确的事后观察截止时刻 outcomeAsOf。');
    const cutoffDay=validDay(options.outcomeAsOf)?options.outcomeAsOf:instantToDay(options.outcomeAsOf,tz);
    // 在同一组原始事实上计算自动和显式渠道，避免先筛选后丢掉冲突的一侧。
    const grouped=new Map(styles.map(style=>[style,{rows:[],facts:[],discrepancies:[],superseded:[]}]));
    for(const r of rows)if(allowedRow(r)&&(!businessDayOf(r)||businessDayOf(r)<=cutoffDay))
      grouped.get(styleOf(r))?.rows.push(r);
    const agg=aggregateSales(rows,{...options,cutoffDay});
    const unassigned=new Set(agg.discrepancies.filter(x=>!(x.styles||[x.style]).some(k=>grouped.has(k))));
    for(const k of ['facts','discrepancies','superseded'])for(const item of agg[k]){
      for(const style of item.styles||[item.style])grouped.get(style)?.[k].push(item);
    }
    const results=styles.map(style=>{
      const group=grouped.get(style),dates=options.actualSellableDays?.[style];
      const channels=new Set(group.rows.filter(r=>r.table==='M04'&&r.values.首次实际可售日&&r.values.可售依据).map(r=>r.values.渠道).filter(Boolean));
      if(dates&&typeof dates==='object')for(const ch of Object.keys(dates))channels.add(ch);
      if(options.channel){channels.clear();channels.add(options.channel)}
      if(channels.size){
        const assigned=new Set();
        const byLaunchChannel=[...channels].sort().map(channel=>{
          const filtered=group.rows.filter(r=>inChannel(r,channel,options));
          const refs=new Set(filtered.map(r=>r.id));
          const slice={rows:filtered,facts:group.facts.filter(f=>f.rawRefs?.every(k=>refs.has(k))),
            discrepancies:group.discrepancies.filter(f=>f.level==='unmapped_shop'||!f.refs.length||f.refs.some(k=>refs.has(k))),
            superseded:group.superseded.filter(f=>refs.has(f.id))};
          for(const issue of slice.discrepancies)assigned.add(issue);
          return outcomeForStyle(style,slice,{...options,channel,multipleLaunchChannels:channels.size>1},tz,cutoffDay);
        });
        for(const issue of group.discrepancies)if(!assigned.has(issue)){
          if(options.channel&&issue.refs?.length&&group.rows.some(r=>issue.refs.includes(r.id)&&channelOf(r.values,options)))continue;
          unassigned.add(issue);
          for(const outcome of byLaunchChannel)if(outcome.window&&issue.businessDay>=outcome.window.start&&issue.businessDay<outcome.window.endExclusive){
            (outcome.unassignedDiscrepancies??=[]).push(issue);
            outcome.eligible=outcome.launch.officialSampleEligible=false;
            outcome.completeness.discrepanciesCleared=false;
            outcome.exclusionReason=[outcome.exclusionReason,'差异的渠道归属待核'].filter(Boolean).join('；');
          }
        }
        if(byLaunchChannel.length===1)return byLaunchChannel[0];
        return {style,eligible:false,window:null,launch:{d0:null,officialSampleEligible:false,reason:'按渠道分别计算'},byLaunchChannel};
      }
      return outcomeForStyle(style,group,options,tz,cutoffDay);
    });
    if(unassigned.size)options.onUnassigned?.([...unassigned]);
    return results;
  }
  function compute120DayOutcome(style,rows,options={}){
    return computeOutcomes([style],rows,options)[0];
  }
  function outcomeForStyle(style,group,options,tz,outcomeCutoffDay){
    const refundBackfillCutoff=options.refundBackfillCutoff||outcomeCutoffDay;
    const styleRows=group.rows;
    const launch=resolveLaunchDay(style,styleRows,{...options,timeZone:tz,cutoffDay:outcomeCutoffDay});
    if(!launch.d0){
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
    const within=f=>[f.businessDay,...f.relatedDays||[]].some(d=>d>=windowStart&&d<windowEndExclusive);
    const agg={facts:group.facts.filter(within),discrepancies:group.discrepancies.filter(within),
      superseded:group.superseded.filter(within)};
    const salesFacts=agg.facts.filter(f=>f.table!=='C01');
    const afterSaleFacts=agg.facts.filter(f=>f.table==='C01');
    const totalsByBasis={},byChannel={};
    const channels=new Set(),salesBases=new Set();
    // 日历满窗不代表目标数据齐全。按目标口径统计，另列每个渠道、店铺和口径的覆盖。
    const target=options.targetBasis||'净售';
    const daySums=new Map(),dailyByChannel=new Map(),dailyShops=new Map();
    const addDay=(map,day,q)=>map.set(day,sumDec([map.get(day)||'0',q]));
    for(const f of salesFacts){
      if(f.status!=='ok'||f.qty==null)continue;
      const bk=f.table+':'+(f.basis||f.metricKind);
      totalsByBasis[bk]??={table:f.table,basis:f.basis,metricKind:f.metricKind,alreadyDeducted:f.alreadyDeducted,unit:f.unit,qty:'0',rows:0};
      totalsByBasis[bk].qty=sumDec([totalsByBasis[bk].qty,f.qty]);
      totalsByBasis[bk].rows++;
      const ck=JSON.stringify([f.channel,f.shop,bk]);
      byChannel[ck]??={channel:f.channel,shop:f.shop,table:f.table,basis:f.basis,qty:'0',rows:0};
      byChannel[ck].qty=sumDec([byChannel[ck].qty,f.qty]);byChannel[ck].rows++;
      channels.add(f.channel);salesBases.add(bk);
      if(!dailyByChannel.has(ck))dailyByChannel.set(ck,new Map());
      addDay(dailyByChannel.get(ck),f.businessDay,f.qty);
      if(target==='净售'?f.metricKind==='netSales':f.basis===target||bk===target){
        addDay(daySums,f.businessDay,f.qty);
        if(!dailyShops.has(f.shop))dailyShops.set(f.shop,new Map());
        addDay(dailyShops.get(f.shop),f.businessDay,f.qty);
      }
    }
    for(const [key,map] of dailyByChannel){
      byChannel[key].reportedDaysCount=map.size;
      byChannel[key].missingDaysCount=Math.max(0,observedCalendarDays-map.size);
    }
    const afterSaleTotals={},attributions=new Map();
    for(const f of afterSaleFacts){
      if(f.level==='reason_tag_count'||f.qty==null)continue;
      const k=f.basis||'售后';
      if(!attributions.has(k))attributions.set(k,new Map());
      const methods=attributions.get(k);
      methods.set(f.attribution,sumDec([methods.get(f.attribution)||'0',f.qty]));
    }
    const afterSaleByAttribution=[];
    for(const [basis,methods] of attributions){
      for(const [attribution,qty] of methods)afterSaleByAttribution.push({basis,attribution,qty});
      if(methods.size===1)afterSaleTotals[basis]=methods.values().next().value;
    }
    const expected=new Map(),coverageByShop=[],partialDays=[];
    for(const [shop,ch] of Object.entries(options.channelByShop||{})){
      if(launch.channel&&ch!==launch.channel)continue;
      const p=options.shopCalendar?.[shop]||{};
      assert((!p.from||validDay(p.from))&&(!p.through||validDay(p.through))&&
        (!p.from||!p.through||p.from<=p.through)&&(!p.closedDays||Array.isArray(p.closedDays)&&p.closedDays.every(validDay)),
        '店铺营业日历无效。');
      const closed=new Set(p.closedDays||[]);
      const days=new Set(),missing=[];
      for(let i=0;i<observedCalendarDays;i++){
        const d=addDays(windowStart,i);
        if(p.from&&d<p.from||p.through&&d>p.through||closed.has(d))continue;
        days.add(d);
        if(!dailyShops.get(shop)?.has(d))missing.push(d);
      }
      expected.set(shop,days);
      coverageByShop.push({shop,expected:days.size,reported:days.size-missing.length,missing});
    }
    const outsideSchedule=[];
    for(const [shop,reported] of dailyShops)for(const day of reported.keys())
      if(!expected.get(shop)?.has(day))outsideSchedule.push({shop,day});
    const coverageKnown=expected.size>0&&!outsideSchedule.length;
    const expectedShopDays=coverageByShop.reduce((n,x)=>n+x.expected,0);
    const reportedShopDays=coverageByShop.reduce((n,x)=>n+x.reported,0);
    const missingShopDays=expectedShopDays-reportedShopDays;
    let zeroSalesDays=0,positiveSalesDays=0,negativeNetDays=0,completeDaysCount=0,closedDaysCount=0;
    for(let i=0;i<observedCalendarDays;i++){
      const d=addDays(windowStart,i);
      const due=[...expected.keys()].filter(shop=>expected.get(shop).has(d));
      if(!due.length&&expected.size){closedDaysCount++;continue}
      if(!coverageKnown||!due.every(shop=>dailyShops.get(shop)?.has(d))){
        if(daySums.has(d))partialDays.push(d);
        continue;
      }
      completeDaysCount++;
      const c=cmpDec(daySums.get(d),'0');
      if(c===0)zeroSalesDays++;
      else if(c>0)positiveSalesDays++;
      else negativeNetDays++;
    }
    const reportedDays=[...daySums.keys()].sort();
    const missingDaysCount=expected.size?observedCalendarDays-completeDaysCount-closedDaysCount:observedCalendarDays-reportedDays.length;
    for(const x of Object.values(byChannel)){
      const days=expected.get(x.shop);
      if(days){
        x.expectedDaysCount=days.size;
        const map=dailyByChannel.get(JSON.stringify([x.channel,x.shop,x.table+':'+x.basis]));
        x.missingDaysCount=[...days].filter(d=>!map.has(d)).length;
      }
    }
    const unknownSkus=(options.expectedSkusByStyle instanceof Map?options.expectedSkusByStyle.get(style):options.expectedSkusByStyle?.[style])?.filter(
      sku=>!options.skuPeriods?.[sku]||options.skuPeriods[sku].channel&&options.skuPeriods[sku].channel!==launch.channel)||[];
    const missingCatalog=options.requireCompleteSkus&&!(options.expectedSkusByStyle instanceof Map?
      options.expectedSkusByStyle.get(style):options.expectedSkusByStyle?.[style])?.length;
    const exclusions=[launch.reason,missingCatalog&&'缺少可核对的尺码主档',!windowComplete&&'观察窗口未满',!coverageKnown&&'店铺范围未知或存在营业日历外的记录',
      !expectedShopDays&&'缺少应报店日',missingShopDays&&'存在未报店日',agg.discrepancies.length&&'仍有业务差异待核',
      options.requireCompleteSkus&&unknownSkus.length&&'部分尺码生效期未知，首次见到的日期仅供诊断'].filter(Boolean);
    const eligible=launch.startVerified&&!exclusions.length;
    launch.officialSampleEligible=eligible;
    const zeroDays=new Set(),inventorySignals=[],snapshots=[],promoDays=new Set();
    for(const r of inWindow){
      const v=r.values,d=businessDayOf(r);
      const domestic=r.table==='M01'&&sellingWarehouse(v,options);
      const available=domestic?v.可售量??v.库存量:r.table==='O01'?v.渠道可售:null;
      if(domestic||r.table==='O01')snapshots.push({day:d,at:v.快照时间||null,warehouse:v.仓代号||null,
        sku:v.SKU编码||v.渠道SKU||null,ref:r.id,available:available??null});
      if(available!=null&&cmpDec(available,'0')<=0){
        zeroDays.add(d);
        inventorySignals.push({day:d,at:v.快照时间||null,warehouse:v.仓代号||null,sku:v.SKU编码||v.渠道SKU||null,
          ref:r.id,quantity:available,scope:'snapshot_only',note:'局部零库存或断码线索，未证明全仓全码全天缺货。'});
      }
      if(r.table==='O02'&&v.销售折扣!=null&&cmpDec(v.销售折扣,'0')!==0)promoDays.add(d);
    }
    const inventoryDays=[];
    const warehouses=options.fulfillmentWarehouses||[];
    const byDay=new Map();
    for(const x of snapshots){
      if(!byDay.has(x.day))byDay.set(x.day,[]);
      byDay.get(x.day).push(x);
    }
    for(const [day,list] of byDay){
      if(!zeroDays.has(day))continue;
      const v={渠道:launch.channel,业务日:day};
      const skus=expectedSkus(options,style,v);
      const positive=list.filter(x=>x.available!=null&&cmpDec(x.available,'0')>0);
      const missing=[...new Set(list.filter(x=>x.available!=null&&cmpDec(x.available,'0')<=0).map(x=>x.sku).filter(Boolean))];
      const times=new Map();
      for(const x of list){
        if(!x.at||!x.warehouse||!x.sku||x.available==null||cmpDec(x.available,'0')>0)continue;
        if(!times.has(x.at))times.set(x.at,new Set());
        times.get(x.at).add(JSON.stringify([x.sku,x.warehouse]));
      }
      const complete=warehouses.length&&skus.length&&!unknownSkus.length;
      const allZeroAt=complete?[...times].filter(([at,seen])=>!positive.some(p=>p.at===at)&&
        skus.every(k=>warehouses.every(w=>seen.has(JSON.stringify([k,w]))))).map(([at])=>at):[];
      // 离散快照不能填补时间间隙。另有逐仓逐码全天履约记录并排除正库存反证，才确认全天。
      const proof=options.inventoryCoverage?.[style]?.[launch.channel]?.[day];
      const allDay=!!(allZeroAt.length&&proof?.confirmed===true&&proof.ref?.trim()&&!positive.length&&
        list.every(x=>x.available!=null&&skus.includes(x.sku)&&warehouses.includes(x.warehouse))&&
        skus.every(k=>warehouses.every(w=>Array.isArray(proof.zeroAllDay?.[k])&&proof.zeroAllDay[k].includes(w))));
      inventoryDays.push({day,zeroSkus:missing,positiveSkus:[...new Set(positive.map(x=>x.sku))],allZeroAt,
        scopeKnown:!!complete,allDayUnavailable:allDay?true:positive.length?false:null,
        timeCoverage:allDay?'verified_day':'snapshots_only',...(allDay?{proof:proof.ref}:{})});
    }
    return {
      style,eligible,exclusionReason:exclusions.join('；')||null,timeZone:tz,outcomeCutoffDay,refundBackfillCutoff,launch,
      window:{start:windowStart,endInclusive:windowEndInclusive,endExclusive:windowEndExclusive,
        effectiveEnd:observedCalendarDays?effectiveEnd:null,lengthDays:120,
        observedCalendarDays,remainingWindowDays,complete:windowComplete},
      completeness:{
        targetBasis:target,windowComplete,discrepanciesCleared:!agg.discrepancies.length,
        coverageComplete:!!(windowComplete&&coverageKnown&&expectedShopDays&&!missingShopDays&&(!options.requireCompleteSkus||!missingCatalog&&!unknownSkus.length)),
        maturity:windowComplete?'complete_120d':observedCalendarDays?'incomplete_window':'not_started',
        observedCalendarDays,
        reportedDaysCount:reportedDays.length,completeDaysCount,closedDaysCount,coverageKnown,
        expectedShopDays,reportedShopDays,missingShopDays,coverageByShop,outsideSchedule,partialDays,
        ...(options.requireCompleteSkus?{unknownSkus}:{}),
        missingDaysCount,
        zeroSalesDaysCount:zeroSalesDays,
        positiveSalesDaysCount:positiveSalesDays,
        negativeNetDaysCount:negativeNetDays,
        discrepancyCount:agg.discrepancies.length
      },
      totalsByBasis,
      afterSaleTotals,afterSaleByAttribution,
      byChannel:Object.values(byChannel),
      discrepancies:agg.discrepancies,
      supersededObservations:agg.superseded,
      evidence:{
        refundBackfillCutoff,
        channels:[...channels].sort(),
        salesBases:[...salesBases].sort(),
        promoDays:[...promoDays].sort(),
        zeroInventoryObservedDays:[...zeroDays].sort(),inventorySignals,inventoryDays,inventorySnapshots:snapshots,
        dailyFacts:agg.facts,rawFactCount:salesFacts.length
      }
    };
  }
  return {resolveTimeZone,instantToDay,instantToStamp,addDays,diffDays,sumDec,subDec,cmpDec,
    resolveObservations,salesCheck,aggregateSales,erpIssue,normalizeErpSalesFact,resolveLaunchDay,computeOutcomes,compute120DayOutcome};
}
if(typeof module!=='undefined')module.exports={makeMetrics};
