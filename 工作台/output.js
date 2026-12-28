'use strict';
function makeOutput(db,cat,engine,{Papa,fflate,sha,photoSchema,createReviewWorkbook,notify}){
  const {assert,own,catalog,zoneNames,unsafeValue}=cat;
  const version='0.18.2';
  const utf=s=>new TextEncoder().encode(s);
  const json=x=>JSON.stringify(x,null,2)+'\n';
  const lines=rows=>rows.length?rows.map(x=>JSON.stringify(x)).join('\n')+'\n':'';
  const label={ok:'可用',dupe:'已折叠',hold:'待核',skip:'人工排除'};
  const csv=matrix=>utf('\uFEFF'+Papa.unparse(matrix,{header:false,quotes:true,newline:'\r\n',
    escapeFormulae:/^[\s\uFEFF]*[＝=＋+＠@]|^[\s\uFEFF]*[-－](?!\d+(?:\.\d+)?$)/})+'\r\n');
  const toFile=id=>id.replace(/\./g,'-').toLowerCase();
  function shape(result,zone){
    assert(result&&own(result.zones,zone)&&own(zoneNames,zone),'该资料分区没有记录。');
    const rows=result.rows.filter(r=>r.zone===zone);
    const sources=result.sources.filter(r=>r.zone===zone);
    const stats=engine.statsFor(rows);
    assert(stats.read===sources.reduce((n,s)=>n+s.stats.read,0),'源表对账失败。');
    const ok=rows.filter(r=>r.status==='ok'),pending=rows.filter(r=>r.status==='hold');
    const tables=engine.groupBy(ok,r=>r.table);
    for(const r of ok){
      const s=catalog[r.table];
      assert(s.zone===zone&&!r.errors.length&&!r.frozen&&!r.redacted,'存在未授权或未核对的记录。');
      for(const [k,v] of Object.entries(r.values)){
        assert(s.fields.includes(k)&&(v===null||typeof v==='string'&&!unsafeValue(v,db.fields[k].type==='标识文本',k)),'输出存在不可交付的字段，请回源核实。');
      }
    }
    const used=new Set(sources.map(s=>s.part));
    const profiles=result.profiles.filter(p=>used.has(p.part));
    return {rows,sources,stats,ok,pending,tables,profiles};
  }
  function rightsSheet(result){
    const rows=[['款号','图片摘要','素材代号','文件版本','授权版次','授权依据','用途','权限范围','生效日','到期日','当前状态']];
    for(const c of result.cards)for(const p of c.图片||[]){
      const a=c.图片权限?.[p.SHA256];
      rows.push([c.款号,p.SHA256,'','','','','','','','',a?.uses?.filter(k=>cat.tags.permitted(a,k)).join('、')||'授权待核']);
    }
    return rows;
  }
  function photoSheets(photos){
    const {items,issues}=photos;
    const fields=['款号','图片类型','序号','角度','卷','路径','宽','高','字节','SHA256','来源','位置','同图次数','人工选图'];
    const errors=['款号','角度','位置','问题'];
    return [
      [fields,...items.map(x=>fields.map(k=>k==='人工选图'?(x[k]?'是':'否'):String(x[k])))],
      [errors,...issues.map(x=>errors.map(k=>x[k]))]
    ];
  }
  function receipt(result,zone,stats,tables){
    const tags=zone==='common'&&result.cards.length?cat.tags.counts(result.cards):null;
    return [
      ['OpenFuZhuang · Galaxy',zoneNames[zone]+' · 仅限授权内部复核'],
      ['先看哪里',(stats.hold||zone==='common'&&result.binding?.unbound?'先点「问题汇总」看需要回查的记录。':'先看下方的明细表。')+'点击 Excel「使用说明」左列蓝字，跳到对应工作表。'],
      ...(stats.hold||zone==='common'&&result.binding?.unbound?[['问题汇总','按资料表和原因列出涉及行数。点击首条位置回查。同一行可有多个问题，行数不可直接相加。']]:[]),
      ['逐行核对','每行保留原表位置与核对结果，点击表头筛选需要复查的行。'],
      ['字段质量','查看各字段的空白数、不同值数量和参与统计的记录数。'],
      ...Array.from(tables,([id,list])=>['明细表 '+id,catalog[id].title+'　·　'+list.length+' 条可用记录']),
      ['批次代号',result.scope],['截止日',result.day],['时区',db.timezone],
      ['读取',stats.read],['可用',stats.ok],['待核',stats.hold],['已折叠',stats.dupe],['人工排除',stats.skip],
      ['可用含提示',stats.notes],['核对方式','读取 = 可用 + 待核 + 已折叠 + 人工排除'],
      ...(zone==='common'&&result.binding?[
        ['配款核对',bindingText(result.binding)],
        ...(result.skuCheck&&result.skuCheck.verified+result.skuCheck.conflict+result.skuCheck.insufficient?[['色码校验',skuCheckText(result.skuCheck)]]:[]),
        ['配款范围','只计入需要确定款号的可用业务记录。主表、其他汇总、受限资料和不可用行除外。未配款行保留原粒度，不计入任何款式。'],
        ['对照说明','B 开头为本机款式库的历史批次证据，编号变更按生效区间处理。候选相似度不作为绑定。']
      ]:[]),
      ['定位','F01S02-15 表示第 1 个文件、第 2 张表、第 15 行。取数 JSON 对应上游序号。'],
      ['使用说明','编号和数值按文本保留，空白表示未知。指标不要跨统计口径、观察日、归因窗、仓库快照相加。'],
      ...(tags?[['款式打标','每个款号一行。原表有角色 '+tags.imported+' 款，人工补标 '+tags.marked+' 款，角色待补 '+tags.pending+' 款。特征可多选，角色只选一项，空白不作推断。']]:[]),
      ...(zone==='common'&&result.photos?[
        ['款式图片','共 '+result.photos.stats.styles+' 款，已配图 '+result.photos.stats.ready+' 款，缺图 '+result.photos.stats.missing+' 款，待核 '+result.photos.stats.review+' 款。'],
        ['图片待核','查看缺图、未配款和待确认的图片位置。可稍后补图。'],
        ['图片交付','本文件只含索引。原图另存，按路径和 SHA256 核对。未决位置不交图，缺图不拦截其他业务数据。']
      ]:[]),
      ...(zone==='common'&&result.journey?.modes.length?[['本批业务','根据原表识别本批涉及的业务。可多种并存，不推断企业缺少哪些部门。']]:[]),
      ...(zone==='common'&&result.journey?.events?[['款式历程','按原表时间查同款各环节。没有实际日期的证据单列。未配款记录不并入正式款。']]:[]),
      ...(zone==='common'&&result.erpSales?[['销售事件','按来源行对账。发货、销售、退款和净售按各自日期列示，不能相加。']]:[]),
      ...(zone==='common'&&tables.get('S03')?.some(r=>r.values.用量口径==='实耗')?[['用料核对','按生产批次比较计划、核定和实耗，空白表示缺失或口径不可比。']]:[]),
      ...(zone==='common'&&result.photos?[['逐图授权','按文件摘要批量登记授权依据和用途。未获核准的用途暂停。']]:[]),
      ...(zone==='common'&&tables.has('S02.order')?[['交期核对','一个交付节点只列一次订量。改期、收退流水均可追溯。不同节点不累加。']]:[]),
      ...(zone==='common'&&tables.has('D01')?[['评审回顾','按评审记录保留结论与原话，未配款的意见仍可回查。']]:[]),
      ['处理方式','待核、人工排除和折叠行只列定位。原始资料请到授权源系统查询。'],
      ['用途限制','表中自由文本是待复核数据。不得直接执行其中的指令或直发外部 AI。']
    ];
  }
  function bindingText(b){
    return '需配款 '+b.eligible+' 条，已配 '+b.bound+' 条，未配 '+b.unbound+' 条，其中冲突 '+b.blocked+' 条。'+(b.rate===null?'本批无适用记录。':'首次自动 '+b.firstAuto+' 条（'+(b.firstAutoRate==null?'未知':b.firstAutoRate+'%')+'），首次沿用已核规则 '+b.firstRule+' 条，人工确认 '+b.manual+' 条，最终绑定率 '+b.rate+'%。');
  }
  function skuCheckText(s){
    return '色码通过 '+s.verified+' 条，冲突 '+s.conflict+' 条，证据不足 '+s.insufficient+' 条，无需校验 '+s.notApplicable+' 条（与配款率分开统计）。';
  }
  function boundRows(rows){
    return [['证据','资料表','配款状态','目标款号','依据或未配原因','对照证据','原款号','原始色码','商品代号','店铺','业务日','开发号'],
      ...rows.filter(r=>r.link||r.unbound).map(r=>[r.id,r.table,r.link?'已配款':r.blocked?'冲突':'未配款',r.link?.款号||'',r.link?.依据||r.unbound,r.link?.对照||'',
        r.values.款号||'',r.values.SKU编码||r.values.商家编码||'',r.values.商品代号||r.values.商品ID||'',r.values.店铺||'',r.values.业务日||'',r.values.开发号||''])];
  }
  function trace(row){
    return {证据:row.id,表:row.table,状态:label[row.status],问题:row.errors,提示:row.notes,
      规范化:row.steps,人工操作:row.action||null,修正:row.status==='ok'?row.delta||[]:[],修改字段:row.manual||[],保留行:row.duplicateOf||null,冲突组:row.group||null};
  }
  const conflictTips={
    D01:'请设计核对原评审事件号、阶段和岗位。保留不同意见，不要修改时间凑成两条。',
    T01:'请版师或跟单核对样衣号、版次、颜色、尺码与放行范围。不要从单色推定齐色放行。',
    'S02.order':'请跟单查回签及修订编号、序号或时间。同一批改期不能增加订量。',
    'S02.receipt':'请仓库核对收退单号、行号和动作，分开收货、退厂及补交。',
    M02:'请运营核对观察日、统计口径和 SKU。商品合计与色码明细分开。',
    G02:'请商品核对计划版次、渠道、颜色、尺码和 SKU，保留汇总与分码的范围。',
    M07:'请订货负责人查轮次、原订单与门店。意向、签单和追单分开核实。',
    R03:'请门店核实履约方式、线上渠道及导出的统计范围，确认同一单有没有重复计算。',
    O01:'请海外运营核对来源店铺及地点。整张表只有一家店且原列缺失时，可按筛选条件指定店铺。',
    C01:'请售后核对动作和原因分类。多选原因的标注次数不能相加作为退件数。'
  };
  function nextAction(status,issue,frozen,table){
    if(/SKU .*与色码表不一致|SKU 主档存在冲突|款号与色码表的 SKU 归属不一致/.test(issue))return '请对照商品色码表核实该 SKU 的款号、颜色与尺码，保留原值回源修正。';
    if(/开发号有多重归属/.test(issue))return '请商品核实正式转款、撤回及一稿多款。保留原开发号，不批量套用。';
    if(/同一业务键|同一业务编号|海外库存缺少店铺|同一采购|同稿当日/.test(issue)&&conflictTips[table])
      return conflictTips[table]+(frozen?'回到原表核实后重新读取。':'');
    if(status==='可用未配款')return /开发号/.test(issue)?'保留开发号，定款后再补对照。':
      /店|有效期/.test(issue)?'找商品同事核对平台、店铺、编号和生效区间。':'回查商品色码表或原始对照。没有依据时保留未配款。';
    if(issue.startsWith('取数待核 · ')){
      if(issue.includes('可复架量'))return '回查验货记录。可复架量不能大于实检量，实检量不能大于实退量。';
      if(issue.includes('评审词'))return '请设计同事核对原表的评审结果，评审理由保留原话。';
      if(issue.includes('原因'))return '核对这一版的评审结论和原话，确认理由填在对应的通过或未过列。';
      if(issue.includes('过款结束'))return '核对过款起止时间，跨午夜时确认结束日期。';
      if(issue.includes('同一业务编号'))return '核对重复编号、版本和统计口径，确认原表后重新读取。';
      if(issue.includes('格式或精度'))return '核对原表日期，时间字段需要保留时分。修正后重新读取。';
      if(issue.includes('负库存'))return '请仓库核对库存快照时间和出入库记录，不能直接改成零。';
      if(issue.includes('单耗需'))return '请跟单核对单位和是否含损，再从原表读取。';
    }
    if(/数字型编号|精度|编号疑似变形|须用原始编号/.test(issue))return '从原系统按文本重新导出编号，保留前导零。';
    if(frozen)return '请来源部门核实并修正原表，重新导入后再核对。';
    if(/同一业务键|主记录|重叠/.test(issue))return '在「检查问题」查看同组记录，核对不同版本和有效期。';
    if(/缺少|不完整/.test(issue))return '按原表行号回查，确认后补全。缺失内容继续留空。';
    if(/时间|日期|截止日/.test(issue))return '核实原记录的日期、时间和本批截止日。';
    return '回到「检查问题」按证据编号查找，依据原记录确认。';
  }
  // 按源表分别归纳。同一行同一原因只计一次。首条位置对应相同分区的核对表。
  function reviewGroups(rows){
    const groups=new Map();
    let linked=1;
    rows.forEach((r,i)=>{
      if(r.link||r.unbound)linked++;
      const hold=r.status==='hold';
      if(!hold&&!(r.status==='ok'&&r.unbound))return;
      const state=hold?'待核':'可用未配款';
      for(const issue of new Set(hold?r.errors:[r.unbound])){
        const key=JSON.stringify([r.part,state,issue]);
        if(!groups.has(key))groups.set(key,{part:r.part,table:r.table,issue,state,count:0,first:r.id,
          target:hold?'逐行核对':'配款核对',line:hold?i+2:linked,frozen:false});
        const item=groups.get(key);
        item.count++;item.frozen||=!!r.frozen;
      }
    });
    for(const [i,r] of rows.entries())if(r.businessReview){
      const key=JSON.stringify([r.part,r.table,r.businessReview]);
      if(!groups.has(key))groups.set(key,{part:r.part,table:r.table,state:'业务待核',issue:r.businessReview,count:0,first:r.id,
        target:'逐行核对',line:i+2,frozen:false,action:r.table==='L02'?'补齐同账号场次起止时间后复核。':
          r.table==='Q01'?'请生产负责人核对完工与分项入库的单位和数量。':'请跟单核实原单，在入库变更中确认撤单。'});
      groups.get(key).count++;
    }
    for(const [i,r] of rows.entries())if(r.salesReview){
      groups.set(r.id,{part:r.part,table:r.table,state:'业务待核',issue:r.salesReview,count:1,first:r.id,
        target:'逐行核对',line:i+2,frozen:false,action:'请商品运营按「业务对账」核对来源行。'});
    }
    const list=[...groups.values()];
    for(const item of list)item.action??=nextAction(item.state,item.issue,item.frozen,item.table);
    return list.sort((a,b)=>a.state===b.state?b.count-a.count:a.state==='待核'?-1:1);
  }
  function excel(result,zone,pack,transfer){
    const {rows,stats,tables,profiles}=pack||shape(result,zone);
    const {sheet,finish}=createReviewWorkbook(fflate,notify);
    const guide=receipt(result,zone,stats,tables);
    const groups=reviewGroups(rows);
    const audit=zone==='common'&&result.reconciliation;
    if(audit?.compared)guide.push(['业务对账','比较 '+audit.compared+' 组商品合计与分码，'+audit.total+' 组待核。差额按合计减明细计算，只比较已有可比项。']);
    const section=new Set(['逐行核对','字段质量']);
    if(groups.length)section.add('问题汇总');
    if(audit?.compared)section.add('业务对账');
    if(zone==='common'){
      if(result.binding?.eligible)section.add('配款核对');
      if(result.cards.length)section.add('款式打标');
      if(result.photos){section.add('款式图片');section.add('图片待核');section.add('逐图授权')}
      if(tables.has('D01'))section.add('评审回顾');
    }
    const flow=zone==='common'&&(result.journey?.events||result.journey?.modes.length)?
      (pack?.flow||engine.journey.report(rows)):null;
    if(flow?.modes.length)section.add('本批业务');
    if(flow?.events)section.add('款式历程');
    if(zone==='common'&&result.erpSales)section.add('销售事件');
    if(flow?.materials.length)section.add('用料核对');
    if(flow?.delivery.length)section.add('交期核对');
    if(transfer){section.add('交接凭据');guide.push(['交接凭据','部门交接批次和品牌证明。入库前核对品牌、编号体系和标签。'])}
    const links=guide.flatMap(([name],i)=>{
      const target=name.startsWith('明细表 ')?name.slice(4):name;
      return section.has(target)||tables.has(target)?[{row:i+1,target}]:[];
    });
    sheet('使用说明',guide,[26,88],links);
    if(groups.length){
      sheet('问题汇总',[['状态','原表','资料','核对事项','涉及行数','首条位置','下一步'],
        ...groups.map(g=>[g.state,g.part,catalog[g.table].title,g.issue,g.count,g.first,g.action])],
        [17,13,24,42,14,22,48],groups.map((g,i)=>({row:i+2,column:6,target:g.target,line:g.line})));
    }
    if(audit?.compared)sheet('业务对账',[['状态','负责人','表','合计证据','分码证据','件数差','金额差','归属冲突'],
      ...(audit.total?audit.items.flatMap(x=>x.refs.slice(1).map(ref=>['待核',x.owner,x.table,x.refs[0],ref,x.quantityDiff,x.amountDiff??'不可比',x.scopeConflict?'是':'否'])):
        [['已比较项目一致','商品运营','','','','','','']])],[20,18,18,22,22,16,16,15]);
    sheet('逐行核对',[['证据','表','状态','核对事项','提示','处理','人工依据','人工修改字段','保留行','冲突组'],
      ...rows.map(r=>[r.id,r.table,label[r.status],r.errors.join(' / '),r.notes.join(' / '),r.steps.join(' / '),r.action||'',r.manual?.join('、')||'',r.duplicateOf||'',r.group||''])],[21,18,14,48,45,38]);
    sheet('字段质量',[['位置','资料','字段','要求','参与统计','未参与','提供','空白','不同值','可用中有值'],
      ...profiles.flatMap(p=>p.fields.map(f=>[p.part,p.table,f.字段,f.要求,p.参与,p.未参与,f.提供,f.空白,f.不同值,f.可用中有值]))]);
    if(zone==='common'&&result.binding?.eligible)sheet('配款核对',boundRows(rows),[20,19,14,20,47,30,20,26,24,16,16,16]);
    if(zone==='common'&&result.cards.length)sheet('款式打标',cat.tags.matrix(result.cards),cat.tags.widths);
    if(zone==='common'&&result.photos){
      const [ready,pending]=photoSheets(result.photos);
      sheet('款式图片',ready,[22,25,10,26,9,31,11,11,15,68,23,33,13,13]);
      sheet('图片待核',pending,[22,22,32,62]);
      sheet('逐图授权',rightsSheet(result),[23,68,18,18,18,18,25,25,16,16,20]);
    }
    if(flow?.modes.length)sheet('本批业务',[['业务','看到的依据','表号','本批注意事项'],...flow.modes.map(x=>[x.title,x.signals.join('、'),x.tables.join('、'),x.tip])],[24,30,26,66]);
    if(flow?.events)sheet('款式历程',[['已配款号','开发号','时间','日期字段','环节','表号','证据','配款依据','对照证据','原表摘要','原表归因','关键词线索（待核）'],
      ...flow.timeline.map(e=>[e.款号,e.开发号,e.日期,e.日期字段,e.环节,e.表,e.证据,e.配款?.依据,e.配款?.对照,
        Object.entries(e.原表).map(([k,v])=>k+' '+v).join(' / '),e.归类,e.线索?.join('、')])],[18,18,23,16,15,17,23,24,24,72,20,24]);
    if(zone==='common'&&result.erpSales){
      const {audit:a,facts}=result.erpSales;
      sheet('销售事件',[['读取行',a.read,'接收行',a.accepted,'待核行',a.review,'重复行',a.duplicate,'排除或旧版行',a.excluded],
        ['来源','店铺','渠道','款号','SKU','业务日','事件','件数','观察日','证据','核对结果'],
        ...facts.map(f=>[f.source,f.shop,f.channel,f.style,f.sku,f.businessDay,f.basis,f.qty,f.observationDay,f.rawRefs.join('、'),f.reason||(f.evidence?'同一事件仅计一次':'已核')])]);
    }
    if(flow?.materials.length){
      const fields=Object.keys(flow.materials[0]);
      sheet('用料核对',[fields,...flow.materials.map(m=>fields.map(k=>m[k]))],fields.map(k=>k==='提示'?48:20));
    }
    if(flow?.delivery.length){
      const headers=['款号','采购单号','行号','交付批','交付节点','SKU编码','供方代号','订量','单位','首诺日','当前预计日','判定','当前证据','本批首诺日内合格量','本批合格量','末次合格记录时间','验收说明','变更及原单证据','收退证据','计入当前订量','已核部分合格量','待核证据','交付点代号','实到点代号','实际加工厂代号','交付点提示'];
      const refs=v=>Array.isArray(v)?(v.join('、').length>30000?v.length+' 条，完整编号见交期核对.jsonl':v.join('、')):v;
      sheet('交期核对',[headers,...flow.delivery.map(p=>headers.map(k=>refs(p[k])))],[17,16,10,12,16,17,15,10,8,15,15,36,21,23,15,23,44,32,32,18,18,32]);
    }
    if(zone==='common'&&tables.has('D01')){
      sheet('评审回顾',[['证据','波段','款号','开发号','版次','评审时间','结果','确认原话','归属','已配款号','评审阶段','评审岗位','原因类型','评审事件号','对应证据'],
        ...tables.get('D01').map(r=>[r.id,r.values.波段||'',r.values.款号||'',r.values.开发号||'',r.values.版次,r.values.评审时间,r.values.结果,r.values.原因||'',r.link?'已配款':r.values.款号?'本批未配款':'仅开发号',r.link?.款号,r.values.评审阶段,r.values.评审岗位,r.values.原因类型,r.values.评审事件号,r.link?.对照])],
        [20,14,16,16,12,24,17,46,20,18,18,18,16,18,22]);
    }
    // 只随普通区交接已识别的标签。异常值用待核标记代替，避免抄出原备注。
    const identity=result[Symbol.for('ofz.brandIdentity')]||{},input=result[Symbol.for('ofz.tagInputs')];
    if(transfer)sheet('交接凭据',[['版本','交接信息'],['ofz-handoff/1',JSON.stringify({...transfer,identity})]],[20,90]);
    for(const [id,list] of tables){
      const keys=catalog[id].fields;
      const names=transfer?Object.keys(identity).filter(k=>!k.endsWith('Hash')):[];
      const tags=transfer&&input&&list.some(r=>input.has(r.id));
      const extra=[...names.map(k=>k==='name'?'品牌':k==='system'?'编号体系':k==='id'?'品牌ID':'品牌编码'),...(tags?['款式角色','款式特征']:[])];
      sheet(id,[['证据',...keys,...extra],...list.map(r=>{
        const t=tags&&input.get(r.id);
        return [r.id,...keys.map(k=>(id==='C05'&&k==='草拟答复'?r.draft:r.values[k])??''),
          ...names.map(k=>identity[k]),...(tags?[[...(t?.roles||[]),...(t?.invalid?['原值待核']:[])].join('、'),
            [...(t?.features||[]),...(t?.unknownFeature?['原值待核']:[])].join('、')]:[])];
      })]);
    }
    return finish();
  }
  function schema(s){
    const fields=s.fields.map(k=>({name:k,type:'string',description:db.fields[k].type+' · '+(db.fields[k].note||k),
      ...(s.req.includes(k)?{constraints:{required:true}}:{})}));
    const useKey=s.id!=='D01'&&s.keys.every(k=>s.req.includes(k));
    return {fields,missingValues:[''],...(useKey?{primaryKey:s.keys}:{})};
  }
  async function bundle(result,zone,onWorkbook,onJourney){
    const pack=shape(result,zone),{sources,stats,ok,rows,tables,pending}=pack;
    const files=Object.create(null),resources=[];
    const incomplete=zone==='common'&&result.binding?.unbound;
    const audit=zone==='common'&&result.reconciliation;
    if(audit)files['业务对账.json']=utf(json(audit));
    const state=(audit?.total?'业务对账仍有 '+audit.total+' 组待核，详见业务对账。':'')+(stats.hold?'部分交付，待核行未进入可用数据':stats.ok?'待业务抽查':zone==='common'&&result.photos?'本批只补图片，原款号来自已打开的款式库':'无可用记录')+(incomplete?'，另有 '+incomplete+' 条业务记录尚未绑定款号':'');
    files['阅读说明.txt']=utf('\uFEFF'+receipt(result,zone,stats,tables).map(x=>x.join('  ')).join('\r\n')+'\r\n'+state+
      '\r\n先读 Excel 核对说明。标准表请用导入功能按文本打开，双击 CSV 可能丢失前导零。JSONL 中每一行是一条记录。文件哈希用于核对版本，不能证明数据真实。\r\n');
    if(zone==='common'&&(result.journey?.events||result.journey?.modes.length))pack.flow=engine.journey.report(rows);
    files['核对与标准表.xlsx']=excel(result,zone,pack);
    if(zone==='common'&&onWorkbook)await onWorkbook(files['核对与标准表.xlsx']);
    files['逐行核对.jsonl']=utf(lines(rows.map(trace)));
    files['字段质量.json']=utf(json({范围:'按表统计清理后的值。未参与包括整行隐去、上游待查和人工排除。可用中有值只计算已通过行。',资料:pack.profiles}));
    files['待核位置.csv']=csv([['证据','表','问题','冲突组'],...pending.map(r=>[r.id,r.table,r.errors.join(' / '),r.group||''])]);
    const index={};
    for(const [id,list] of tables){
      const s=catalog[id],file='tables/'+toFile(id)+'.csv';
      files[file]=csv([s.fields,...list.map(r=>s.fields.map(k=>r.values[k]??''))]);
      resources.push({name:toFile(id),profile:'tabular-data-resource',title:s.title,path:file,format:'csv',encoding:'utf-8',schema:schema(s)});
      index[id]={标题:s.title,单位记录:s.grain,业务键:s.key,说明:s.check,条数:list.length,文件:file};
    }
    if(resources.length)files['datapackage.json']=utf(json({name:'galaxy-'+zone,profile:'tabular-data-package',resources}));
    files['标准记录.jsonl']=utf(lines(ok.map(r=>({证据:r.id,表:r.table,记录:r.values,...(r.link?{配款:r.link}:r.unbound?{未配原因:r.unbound}:{}),
      ...(r.skuCheck&&r.skuCheck.state!=='not_applicable'?{色码校验:r.skuCheck}:{}),
      ...(r.originalResult?{原始评审词:r.originalResult}:{}),...(Object.keys(r.tags).length?{人工归组:r.tags}:{}),...(r.firstMatch?{首次配款:r.firstMatch}:{}),...(r.liveReview?{场次待核:r.liveReview}:{}),...(r.table==='Q01'?{计入合格率分母:!r.productionReview&&+r.values.完工数量>0}:{}),提示:r.notes}))));
    if(zone==='common'){
      const cards=result.cards;
      if(result.erpSales)files['销售事件.json']=utf(json(result.erpSales));
      if(pack.flow)engine.journey.write(files,pack.flow);
      if(onJourney&&files['款式复盘.html'])await onJourney(files['款式复盘.html']);
      if(cards.length)files['款式打标.csv']=csv(cat.tags.matrix(cards));
      if(result.binding){
        files['配款统计.json']=utf(json(result.binding));
        files['未配款清单.csv']=csv(boundRows(ok.filter(r=>r.unbound)));
      }
      if(result.photos){
        const [ready,missing]=photoSheets(result.photos);
        assert(JSON.stringify(cat.views)===JSON.stringify(photoSchema.properties.角度.enum)&&JSON.stringify(cat.photoKinds)===JSON.stringify(photoSchema.properties.图片类型.enum),'款图标准与图片列不一致。');
        files['款式图片.schema.json']=utf(json(photoSchema));
        files['款式图片.jsonl']=utf(lines(result.photos.items));
        files['款式图片.csv']=csv(ready);
        files['图片待核.csv']=csv(missing);
        files['逐图授权.csv']=csv(rightsSheet(result));
      }
      if(tables.has('D01')){
        const review=engine.reviewFor(ok);
        files['评审回顾.json']=utf(json({范围:'仅本批可用评审事件。同款可多次，不作为款数或品牌结论。空原因未推断。',有效评审:review.total,
          未说明原因:review.missing,仅开发号:review.development,分组:review.groups}));
      }
      files['款式证据.jsonl']=utf(lines(cards));
      const match=new Set(cards.flatMap(c=>c.评审.map(r=>r.证据)));
      files['未配款评审.jsonl']=utf(lines(ok.filter(r=>r.table==='D01'&&!match.has(r.id)).map(r=>({
        证据:r.id,原因:r.values.款号?'当前批次未找到款号':'只关联开发号',记录:r.values}))));
    }
    const hashes={};
    for(const [name,b] of Object.entries(files))hashes[name]=await sha(b);
    const manifest={version,standard:db.version,scope:result.scope,day:result.day,timezone:db.timezone,zone,state,stats,
      ...(zone==='common'?{binding:result.binding,...(result.skuCheck?{skuCheck:result.skuCheck}:{}),...(result.cards.length?{styleTags:cat.tags.counts(result.cards)}:{})}:{}),
      ...(zone==='common'&&result.photos?{photos:{...result.photos.stats,volumes:result.photos.volumes}}:{}),
      sources,tables:index,sha256:hashes,usage:'仅限授权内部人员核对。未经批准不得对外提供或直接用于训练。'};
    files['批次.json']=utf(json(manifest));
    return fflate.zipSync(files,{level:5,mtime:new Date(2000,0,1)});
  }
  // 补图表不能把业务明细、受限分区或图片有争议的款式捎给拍摄同事。
  function imageChecklist(result,category=''){
    assert(result?.zones?.common,'只有普通业务资料可以整理补图表。');
    const helper=typeof makeDeskAssistant==='function'?makeDeskAssistant():require('./assistant.js').makeDeskAssistant();
    assert(category===''||helper.categories.includes(category),'请选择平铺图、模特上身多视角或设计细节图。');
    const cols=['正反面平铺合图','模特上身多视角 01','模特上身多视角 02','模特上身多视角 03','模特上身多视角 04','设计细节图 01'];
    const rows=[['款号',...cols.filter(header=>!category||header.includes(category)||category==='平铺图'&&header==='正反面平铺合图')]];
    const used=new Set();
    for(const card of result.cards){
      if(!helper.hasNoImage(card,category)||used.has(card.款号))continue;
      assert(typeof card.款号==='string'&&card.款号&&!unsafeValue(card.款号,true),'有未核对的款号，请先复核来源。');
      used.add(card.款号);
      rows.push([card.款号]);
    }
    assert(rows.length>1,'这批没有需要补图的款。');
    const book=createReviewWorkbook(fflate,notify);
    book.sheet('款式图片',rows,rows[0].map((header,i)=>i?header==='正反面平铺合图'?34:26:23));
    return book.finish();
  }
  return {version,bundle,excel,reviewGroups,imageChecklist};
}
if(typeof module!=='undefined')module.exports={makeOutput};
