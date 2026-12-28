'use strict';
// 所有视图只从清洗后可用的普通业务行生成。主表定义款色码，不算一次业务决定。
function makeJourney(){
  const allowed=r=>r.zone==='common'&&r.status==='ok'&&!r.redacted&&!r.frozen&&!r.upstream&&!r.skip&&!r.liveReview;
  const key=(v,fields)=>JSON.stringify(fields.map(k=>v[k]??null));
  const split=s=>s.split(' ');
  const pick=(v,fields)=>Object.fromEntries(fields.filter(k=>v[k]!=null&&v[k]!=='').map(k=>[k,v[k]]));
  const unique=values=>[...new Set(values.filter(Boolean))];
  const dayOf=(v,fields)=>fields.find(k=>v[k])||'';
  // 允许多种模式并存。表名只能证明本次收到了这类业务，不能反推企业组织或合同。
  const route={
    A:['档口与买手','同一货号可能来自不同档口。先对供方和到货批，不能按图并款。'],
    B:['设计与外协','保留未过稿和样衣适用色。确认转款后衔接采购，外协无需补车间报工。'],
    C:['电商与仓配','同一时点核可售。场报不能分摊到款，实退也不等于可复架。'],
    D:['门店零售','按渠道分开看销退和履约。调拨前仍需确认货权和可调量。'],
    E:['海外业务','按品牌分批。地点按来源店铺隔离，保留原币和原市场。'],
    F:['自有版房或生产','按实际分工核版次、生产和检验。自有版房不代表自有工厂。']
  };
  const definitions={
    D06:['企划','','企划编号 企划主题 花型编号 色号 料号 季节 波段 品类'],
    G02:['供需计划','','计划期 版次 渠道 颜色 尺码 SKU编码 需求件数 计划供给件数 期初可用件数 安全库存件数'],
    D01:['评审','评审时间','评审事件号 稿件代号 版次 评审阶段 评审岗位 季节 波段 系列 穿着场景 颜色 渠道 结果 原因 原因类型 转款状态 转款确认日'],
    D02:['成衣尺寸','','版次 尺码 部位 量法 标准值 实测值 允差 单位'],
    T01:['样衣','封样日 实际回样日','打样单号 打样阶段 版次 版型号 样衣号 颜色 样衣尺码 样板状态 放行范围 打样数量 打样方式 供方代号 要求回样日 实际回样日 封样日 转款状态 转款确认日'],
    T02:['放码','','版型号 版次 部位 基码 目标尺码 档差 单位'],
    S04:['样衣流转','业务时间','样衣号 流转号 版次 动作 去向代号 应还日'],
    S03:['面辅料','','版次 用料行号 部位 料号 色号 供料方式 单耗 单位 含损标记 缸号 用量口径 生产批次 用料范围 分母口径 结批状态 领料量 补领量 退料量 可回用余料 合格成衣件数'],
    S05:['备料','','需求批次 料号 需求日 需求量 物料可用量 预计入量 净需求量 色号 单位'],
    M04:['商品决定','业务时间','决策号 颜色 渠道 结果 原因 批准量 上新日 首次实际可售日 可售依据 预售开始日'],
    M07:['订货','订货日','订货单号 原订货单号 轮次 门店代号 颜色 尺码 订货件数 季节 波段'],
    'S02.order':['交期','修订时间','采购单号 行号 交付批 交付节点 供方代号 交付点代号 实际加工厂代号 SKU编码 订量 单位 首诺日 预计日 交期修订编号 修订序号 修订原因 采购状态'],
    'S02.receipt':['收退','业务时间','收退单号 收退行号 采购单号 行号 交付批 SKU编码 动作 数量 单位 合格量 原收货行号 实到点代号 实际加工厂代号'],
    Q01:['生产','快照日 实际完工日','生产单号 SKU编码 供方代号 生产方式 计划完工日 实际完工日 完工数量 合格入库量 不合格入库量 单位'],
    Q02:['质检','检验日','检验单号 检验批 检验环节 SKU编码 检验数量 合格数 不合格数 样本量 样本不合格数 单位'],
    Q03:['工序','报工日','生产单号 汇报单号 工序 汇报数量 合格数 不合格数 单位'],
    M01:['库存','快照时间','仓代号 货主代号 SKU编码 库存量 已锁量 可售量 待验量 单位'],
    W01:['调拨','调拨日','调拨单号 调出仓 调入仓 SKU编码 调拨数量 调出数量 调入数量 单位'],
    L02:['直播过款','开始时间','账号代号 场次号 过款序号 结束时间 讲法摘要'],
    E01:['转化','业务日','平台 店铺 商品代号 流量来源 商品访客数 支付人数 支付件数 成交件数'],
    'ERP-SKU':['经营','业务日','ERP来源 店铺 渠道 SKU编码 日期口径 销售日期 发货日期 支付日期 退款日期 退货日期 观察日 销售件数 销售数量 净销售件数 净销售数量 发货总量 赠品数量 支付件数 退货量 退款件数 退款数量 单位 销售口径确认'],
    M02:['经营','业务日','店铺 商品代号 SKU编码 统计口径 件数 观察日'],
    'compass-M02':['经营','业务日','店铺 商品代号 统计口径 件数 观察日'],
    'sycm-M02':['经营','业务日','店铺 商品代号 统计口径 件数 观察日'],
    R01:['门店销退','业务日','门店代号 渠道 经营方式 SKU编码 销售件数 退货件数 净销售件数'],
    R02:['门店净售','业务日','门店代号 渠道 经营方式 SKU编码 净销售件数 退货件数'],
    C01:['售后','业务日','店铺 动作 件数 观察日 原因分类 归因方式'],
    C03:['退回验货','','仓代号 检验批 SKU编码 实退量 实检量 可复架量 异常量 现象'],
    C04:['尺码反馈','','期间 版次 尺码 部位 来源 现象 件数 复核结果']
  };
  for(const d of Object.values(definitions)){d[1]=d[1]?split(d[1]):[];d[2]=split(d[2])}
  function profile(rows){
    const map=new Map();
    const add=(code,label,t)=>{
      if(!map.has(code))map.set(code,{signals:new Set(),tables:new Set()});
      const obj=map.get(code);obj.signals.add(label);obj.tables.add(t);
    };
    let events=0,decisions=0,transferred=0;
    for(const r of rows){
      if(!allowed(r))continue;
      const v=r.values,t=r.table;
      if(definitions[t])events++;
      if(t==='D01'||t==='M04')decisions++;
      if(!v.款号&&v.开发号&&r.link)transferred++;
      if(t==='S01'&&[v.供方类型,v.供料方式].some(s=>/^(档口|买手|档口现货|档口拿货|市场拿货|现货采购|批发档口)$/.test(s)))add('A','拿货',t);
      if(['D01','D06','D02'].includes(t))add('B','研发设计',t);
      if(t==='T01'||t==='S04')add('B','版样',t);
      if([v.供方类型,v.供料方式,v.打样方式,v.生产方式].some(s=>/^(合作工厂|成衣外发|外发|外协|外发打样|委外打样|委外|委托加工|包工包料|来料加工|外发加工|委外加工)$/.test(s)))add('B','委外协作',t);
      if(t==='L01'||t==='compass-L01'||t==='L02')add('C','直播',t);
      if(['E01','compass-M02','sycm-M02'].includes(t))add('C','电商商品',t);
      if(/^(云仓|第三方仓|第三方云仓|外包仓|委外仓)$/.test(v.仓库类型))add('C','第三方仓',t);
      if(/^R0[1-4]$/.test(t)){
        const type=[v.经营方式,v.渠道].find(x=>/^(直营|加盟|联营|代理)(店|门店)?$/.test(x));
        add('D',type?type.slice(0,2):'门店业务',t);
      }
      if(t==='O01'||t==='O02')add('E',t==='O01'?'地点库存':'原币销售',t);
      if(/^(自有版房|自有板房|内部版房|自有打样|内部打样|自制样衣)$/.test(v.打样方式))add('F','内部打样',t);
      if(/^(自有工厂|自制|自产|自产自销|厂内生产|自有车间|自有生产)$/.test(v.生产方式))add('F','自有生产',t);
    }
    const modes=[...map].sort(([a],[b])=>a.localeCompare(b)).map(([code,x])=>{
      let [title,tip]=route[code];
      const signals=[...x.signals];
      if(code==='B'&&!x.signals.has('委外协作'))title='设计与版样';
      if(code==='C'||code==='F')title=signals.join(' · ');
      return {code,title,signals,tables:[...x.tables].sort(),tip};
    });
    return {events,decisions,transferred,modes};
  }
  const kind={
    审美:/^(审美|审美偏好|设计审美|风格|版型|色彩|视觉|设计风格)$/,
    商业:/^(商业|商业取舍|商品|成本|价格|渠道|利润|货盘|商品企划)$/,
    生产:/^(生产|生产限制|工艺|供应链|交期|面辅料|产能|品质|质量)$/
  };
  const clue={
    审美:/风格|廓形|领型|立领|撞色|配色|显瘦|显胖|版型|图案|印花|刺绣|质感|气质|显肩|比例|设计感/,
    商业:/成本|报价|毛利|定价|客单|渠道|预算|价位|价格带|重复|同质化|货盘|利润|滞销/,
    生产:/交期|货期|产能|工艺|色差|等布|等唛|面料|起订|缸差|缩率|大货|车缝|起球|断线|掉色/
  };
  function topic(v){
    const raw=v.原因||v.修订原因;
    if(!raw)return {归类:'原因未说明'};
    const given=Object.keys(kind).find(k=>kind[k].test(v.原因类型||''));
    const hints=Object.keys(clue).filter(k=>k!==given&&clue[k].test(raw));
    // 商业决定的通过或否决只表示该次决策，不能反证审美。关键词不写成正式标签。
    return {归类:given||'原因未分类',...(hints.length?{线索:hints}:{})};
  }
  const label=r=>r.link?.款号||null;
  const identity=r=>r.values.开发号?'开发号 · '+r.values.开发号:
    label(r)?'款号 · '+label(r):'待核 · '+r.id;
  const compare=(a,b)=>a<b?-1:a>b?1:0;
  const groupKeys=['采购单号','行号','交付批','SKU编码','单位'];
  const nodeKeys=[...groupKeys,'交付节点'];
  const purchaseKey=v=>key(v,groupKeys.slice(0,3));
  const cancelled=v=>/^(已撤单|撤单|取消|已取消|作废|已作废|已撤销|已取消采购)$/.test(v.采购状态||'');
  const activeOrder=v=>!v.采购状态||/^(已下单|已确认|已审核|采购中|生产中|待交付|待收货|部分收货|执行中|正常)$/.test(v.采购状态);
  const liveKey=v=>key(v,['账号代号','场次号']);
  function liveIndex(rows){
    const sessions=new Map();
    for(const r of rows)if(['L01','compass-L01'].includes(r.table)&&!r.errors?.length&&(!r.status||r.status==='ok')){
      const id=liveKey(r.values),s=sessions.get(id),v=r.values;
      if(!s)sessions.set(id,{start:v.开播时间,end:v.下播时间});
      else if(s.start!==v.开播时间||s.end!==v.下播时间)s.conflict=true;
    }
    return sessions;
  }
  function liveReview(v,sessions){
    const s=sessions.get(liveKey(v));
    if(!s)return '场次待匹配';
    if(s.conflict)return '同账号场次起止时间不一致';
    if(v.开始时间<s.start||s.end&&v.结束时间>s.end)return '过款区间不在对应场次内';
    return s.end?'':'场次缺少下播时间，待核';
  }
  function schedule(records){
    const revisions=records.filter(r=>{
      const v=r.values;
      return v.交期修订编号||v.修订序号||v.修订时间||v.修订原因;
    });
    const versions=revisions.length?revisions:records;
    const finish=(r,reason)=>({当前预计日:r?.values.预计日||null,判定:reason,当前证据:r?.id||null});
    if(records.length===1)return finish(records[0],records[0].values.预计日?'原表单条':'未给预计日');
    if(revisions.length&&records.some(({values:v})=>!v.交期修订编号&&!v.修订序号&&!v.修订时间&&!v.修订原因&&v.预计日&&v.预计日!==v.首诺日))
      return finish(null,'另有预计日缺少修订顺序，待核');
    if(versions.length===1)return /^\d{1,12}$/.test(versions[0].values.修订序号||'')||versions[0].values.修订时间?finish(versions[0],'唯一带序号或时间的修订'):finish(null,'改期仅有说明或编号，无法确定先后');
    // 序号必须可比较且唯一。不能取最大预计日，改期也可能提前。
    const sequenced=versions.every(r=>/^\d{1,12}$/.test(r.values.修订序号||''));
    const timed=versions.every(r=>r.values.修订时间);
    if(sequenced){
      const sorted=versions.slice().sort((a,b)=>Number(a.values.修订序号)-Number(b.values.修订序号));
      let prior='';
      for(let i=0;i<sorted.length;i++){
        const v=sorted[i].values;
        if(i&&Number(v.修订序号)===Number(sorted[i-1].values.修订序号))return finish(null,'同序号有多条修订，待核');
        if(v.修订时间){
          if(prior&&compare(prior.slice(0,v.修订时间.length),v.修订时间)>0)return finish(null,'修订时间与序号矛盾，待核');
          prior=v.修订时间;
        }
      }
      return finish(sorted.at(-1),'按修订序号');
    }
    if(timed){
      const sorted=versions.slice().sort((a,b)=>compare(a.values.修订时间,b.values.修订时间));
      const last=sorted.at(-1).values.修订时间;
      if(sorted.slice(0,-1).some(r=>last.startsWith(r.values.修订时间)))return finish(null,'末次修订时间不能区分，待核');
      return finish(sorted.at(-1),'按修订时间');
    }
    return finish(null,'缺少可排序的修订依据，仅列原记录');
  }
  // 数量按原十进制相加。发生冲回、退补不明或未给合格量时，保留流水，不把签收猜成验收。
  function exactSum(values){
    const places=values.reduce((n,s)=>Math.max(n,(s.split('.')[1]||'').length),0);
    const sum=values.reduce((total,x)=>{
      const [int,frac='']=x.split('.');
      return total+BigInt(int+frac.padEnd(places,'0'));
    },0n);
    if(!places)return String(sum);
    const digits=String(sum).padStart(places+1,'0');
    return (digits.slice(0,-places)+'.'+digits.slice(-places)).replace(/0+$/,'').replace(/\.$/,'');
  }
  function delivery(orders,receipts,quarantine){
    const groups=new Map(),received=new Map(),nodes=new Map();
    const push=(m,k,r)=>{if(!m.has(k))m.set(k,[]);m.get(k).push(r)};
    for(const r of orders){
      // 先按原采购行、交付批和节点分组，不能因 SKU 改动变成两笔订单。
      push(groups,key(r.values,['采购单号','行号','交付批','交付节点']),r);
      const k=key(r.values,groupKeys);
      if(!nodes.has(k))nodes.set(k,new Set());
      nodes.get(k).add(r.values.交付节点);
    }
    for(const r of receipts)push(received,key(r.values,groupKeys),r);
    const summary=[];
    for(const records of groups.values()){
      const first=records[0],v=first.values,k=key(v,groupKeys);
      const deadlines=unique(records.map(r=>r.values.首诺日)),q=unique(records.map(r=>r.values.订量));
      const suppliers=unique(records.map(r=>r.values.供方代号));
      const holds=[...new Set([...(quarantine.get('*')||[]),...(quarantine.get(purchaseKey(v))||[]),...(first.purchaseHolds||[])])];
      const stopped=records.some(r=>cancelled(r.values));
      const confirmed=records.some(r=>r.cancelConfirmed&&cancelled(r.values));
      const uncertain=holds.length>0||deadlines.length>1||q.length!==1||suppliers.length!==1||
        records.some(r=>key(r.values,groupKeys)!==k||!activeOrder(r.values)&&!cancelled(r.values));
      const forecast=stopped?{当前预计日:null,当前证据:null,判定:confirmed?'已确认撤单，不计当前敞口':'撤单待核，暂停判断'}:uncertain?{当前预计日:null,当前证据:null,判定:'采购行有冲突或待核，暂停判断'}:schedule(records);
      const samples=received.get(k)||[];
      let note='本批未见对应收退记录',known=null,byPromise=null,last=null;
      const firstDate=deadlines.length===1?deadlines[0]:null;
      if(!/^(合格入仓|合格入库|验收入库|验收入仓)$/.test(v.交付节点))note='该节点不能用仓库收货代替';
      else if(nodes.get(k).size>1&&[...nodes.get(k)].filter(n=>/^(合格入仓|合格入库|验收入库|验收入仓)$/.test(n)).length>1)note='多个验收节点，不能复用收货数量';
      else if(samples.length){
        const steps=new Set(samples.map(r=>r.values.动作).filter(x=>x!=='补交'));
        if(steps.size>1)note='同批存在多种收货或退冲动作，先核对是否为同一批货的不同环节';
        else if(samples.every(({values:x})=>/^(收货|验收|入库|采购入库|补交)$/.test(x.动作)&&/^\d+(\.\d+)?$/.test(x.合格量||''))){
          known=exactSum(samples.map(r=>r.values.合格量));
          if(firstDate)byPromise=exactSum(samples.filter(r=>r.values.业务时间.slice(0,10)<=firstDate).map(r=>r.values.合格量));
          for(const {values:x} of samples)if(/[1-9]/.test(x.合格量)&&(!last||last<x.业务时间))last=x.业务时间;
          note='合格量按本批收退业务时间统计，首诺含当天。不能据此判定整单完结';
        }else note='存在退冲、未知动作或合格量缺失，回查原收退行';
      }
      const points=unique(records.map(r=>r.values.交付点代号)),arrivals=unique(samples.map(r=>r.values.实到点代号));
      const factories=unique([...records,...samples].map(r=>r.values.实际加工厂代号));
      const locations=records.filter(r=>r.values.交付点代号);
      const point=points.length===1?points[0]:points.length>1?schedule(locations).当前证据:null;
      const agreed=points.length>1?locations.find(r=>r.id===point)?.values.交付点代号||null:point;
      const review=[!agreed?(points.length?'交付点修订顺序待核':'未注明交付点，仅计供方'):'',
        agreed&&arrivals.some(x=>x!==agreed)?'约定和实到不一致，请跟单核对':'',factories.length>1?'多家加工厂，分批归属待核':''].filter(Boolean);
      const paused=uncertain||stopped;
      summary.push({款号:label(first),...pick(v,nodeKeys),供方代号:suppliers.length===1?suppliers[0]:null,
        交付点代号:agreed,实到点代号:arrivals,实际加工厂代号:factories.length===1?factories[0]:null,交付点提示:review.join('、'),
        交付点记录:locations.map(r=>({证据:r.id,交付点代号:r.values.交付点代号})),
        订量:q.length===1?q[0]:null,首诺日:firstDate,...forecast,
        计入当前订量:confirmed?'0':paused?null:q[0],待核证据:holds,
        ...(paused?{已核部分合格量:known}:{}),
        本批首诺日内合格量:paused?null:byPromise,本批合格量:paused?null:known,末次合格记录时间:paused?null:last,
        验收说明:paused?(confirmed?'撤单保留历史收退。':'待核期间仅列已核部分，暂停完整判定。')+note:note,变更及原单证据:records.map(r=>r.id),收退证据:samples.map(r=>r.id)});
    }
    return summary;
  }
  // 统一按 28 位小数转为整数，除法只在最后一步四舍五入。
  function materialUsage(rows){
    const groups=new Map(),result=[];
    const scaled=s=>BigInt(s.split('.')[0]+(s.split('.')[1]||'').padEnd(28,'0')),scale=10n**28n;
    const fmt=(n,d,places=6)=>{
      const a=n<0n?-n:n,q=(a*10n**BigInt(places)*2n+d)/(2n*d);
      const s=q.toString().padStart(places+1,'0');
      return (n<0n&&q?'-':'')+(s.slice(0,-places)+'.'+s.slice(-places)).replace(/0+$/,'').replace(/\.$/,'');
    };
    const nums=['领料量','补领量','退料量','可回用余料'];
    for(const r of rows)if(r.table==='S03'&&allowed(r)){
      const id=key(r.values,['款号','版次','用料行号']);
      if(!groups.has(id))groups.set(id,new Map());
      const v=r.values;
      groups.get(id).set(JSON.stringify([v.用量口径||'',v.生产批次||'']),r);
    }
    for(const g of groups.values())for(const r of g.values()){
      const v=r.values;
      if(v.用量口径!=='实耗')continue;
      const find=type=>g.get(JSON.stringify([type,v.生产批次||'']))||g.get(JSON.stringify([type,'']));
      const plan=find('计划'),approved=find('核定');
      const q={款号:v.款号,版次:v.版次,用料行号:v.用料行号,部位:v.部位,料号:v.料号,生产批次:v.生产批次||null,单位:v.单位,
        计划单耗:plan?.values.单耗??null,核定单耗:approved?.values.单耗??null,实耗单耗:v.单耗??null,
        净耗料量:null,复算单耗:null,较计划增加:null,较计划偏差百分比:null,较核定增加:null,较核定偏差百分比:null,
        计划证据:plan?.id||null,核定证据:approved?.id||null,实耗证据:r.id,提示:''};
      result.push(q);
      const notes=[];
      let comparable=true;
      if(nums.some(k=>v[k]!=null)||v.合格成衣件数!=null){
        if(!v.生产批次||v.结批状态!=='已结批'||v.分母口径!=='合格成衣件数'||!v.单位||!v.含损标记||
          !/^\d+$/.test(v.合格成衣件数||'')||BigInt(v.合格成衣件数)===0n||!nums.every(k=>v[k]!=null)){
          notes.push('需已结批、完整领退料及正数合格成衣件数');comparable=false;
        }else{
          const [a,b,c,d]=nums.map(k=>scaled(v[k])),net=a+b-c-d;
          if(net<0n){notes.push('净耗料量为负，请核对余料是否重复扣减');comparable=false}
          else{
            q.净耗料量=fmt(net,scale,28);
            q.复算单耗=fmt(net,scale*BigInt(v.合格成衣件数));
            if(q.实耗单耗!=null&&scaled(q.实耗单耗)!==scaled(q.复算单耗)){notes.push('原表与复算单耗不一致');comparable=false}
            q.实耗单耗??=q.复算单耗;
          }
        }
      }
      if(!v.生产批次)notes.push('批次未注明，仅列原表对比');
      if(v.结批状态&&v.结批状态!=='已结批'){notes.push('未结批，不定稿');comparable=false}
      for(const [type,base] of [['计划',plan],['核定',approved]]){
        const b=base?.values;
        if(!comparable||b?.单耗==null||q.实耗单耗==null)continue;
        const missing=['料号','部位','单位','含损标记','用料范围','分母口径'].filter(k=>!b[k]||!v[k]);
        if(missing.length){notes.push(type+'口径不可比，缺少'+missing.join('、'));continue}
        if(['料号','部位','单位','含损标记','色号','用料范围','分母口径'].some(k=>(b[k]||'')!==(v[k]||''))){
          notes.push(type+'口径不可比');continue;
        }
        const ref=scaled(b.单耗),diff=scaled(q.实耗单耗)-ref;
        q['较'+type+'增加']=fmt(diff,scale,28);
        if(ref>0n)q['较'+type+'偏差百分比']=fmt(100n*diff,ref,2);
      }
      q.提示=notes.join('、');
    }
    return result;
  }
  function report(rows){
    const events=[],orders=[],receipts=[],quarantine=new Map(),paths=new Set();
    const covered=new Set(),missing=new Set();
    for(const r of rows){
      const t=r.table,d=definitions[t],v=r.values;
      if(!d)continue;
      if(!allowed(r)){
        if(r.status==='hold'&&(t==='S02.order'||t==='S02.receipt')){
          const keys=groupKeys.slice(0,3);
          const id=keys.every(k=>v[k])?key(v,keys):'*';
          if(!quarantine.has(id))quarantine.set(id,[]);
          quarantine.get(id).push(r.id);
        }
        continue;
      }
      if(t==='S02.order')orders.push(r);
      if(t==='S02.receipt')receipts.push(r);
      const [stage,dates,fields]=d,time=dayOf(v,dates);
      const event={证据:r.id,表:t,环节:stage,款号:label(r),开发号:v.开发号||null,
        ...(v.款号&&!label(r)?{未配原款号:v.款号}:{}),...(r.link?{配款:r.link}:{}),
        日期:time?v[time]:null,...(time?{日期字段:time}:{}),原表:pick(v,fields)};
      if(t==='Q01'&&r.productionReview)event.合格率待核=r.productionReview;
      if(t==='M02')event.统计范围=v.SKU编码?'SKU 明细':'商品汇总或未分码';
      if(t==='G02')event.统计范围=v.SKU编码||v.尺码||v.颜色?'款色码明细':'整款或未分码';
      if(t==='C01')event.统计范围=v.原因分类?'原因标注次数，不作为退件总数':'原表动作件数';
      if(t==='M07')event.统计范围=v.轮次?'按轮次保留，不累计':'轮次未标明';
      if(t==='D01'||t==='M04'){
        const path=identity(r);
        if(t==='D01'){
          paths.add(path);
          (v.原因?covered:missing).add(path);
        }
        Object.assign(event,{路径:path,...topic(v)});
        if(r.originalResult&&r.originalResult!==v.结果)event.原结果=r.originalResult;
      }else if(t==='S02.order'&&v.修订原因)Object.assign(event,topic(v));
      events.push(event);
    }
    // 预计到货、首诺、计划上新日期都不是事件实际发生时间。日期不明的记录单列。
    events.sort((a,b)=>compare(a.日期||'~',b.日期||'~'));
    const plan=delivery(orders,receipts,quarantine);
    return {format:'openfuzhuang-history/1',...profile(rows),
      experience:{paths:paths.size,withReasons:covered.size,withoutReasons:paths.size-covered.size,hasMissing:missing.size},
      timeline:events,delivery:plan,materials:materialUsage(rows)};
  }
  function write(files,data){
    const utf=s=>new TextEncoder().encode(s);
    const page=typeof journeyPage==='function'?journeyPage:require('./journey-view.js').journeyPage;
    const lines=items=>utf(items.map(x=>JSON.stringify(x)).join('\n')+'\n');
    files['本批业务.json']=utf(JSON.stringify({format:data.format,modes:data.modes,events:data.events,decisions:data.decisions,
      transferred:data.transferred,experience:data.experience,口径:'本批普通可用记录。业务提示可并存。开发路径只对设计评审按开发号、已配款号或单独记录归组。关键词未确认。'},null,2)+'\n');
    if(data.events){
      files['款式历程.jsonl']=lines(data.timeline);
      files['款式复盘.html']=utf(page(data));
    }
    if(data.materials.length)files['用料核对.jsonl']=lines(data.materials);
    if(data.delivery.length)files['交期核对.jsonl']=lines(data.delivery);
    if(data.decisions)files['品牌经验.jsonl']=lines(data.timeline.filter(e=>e.路径));
  }
  return {profile,report,write,materialUsage,purchaseKey,cancelled,activeOrder,liveIndex,liveReview};
}
if(typeof module!=='undefined')module.exports={makeJourney};
