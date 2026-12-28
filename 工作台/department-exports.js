'use strict';
// 只识别有固定结构的导出。不会向下填充合并单元格，也不会把任意数字列当尺码。
function makeExportLayout(cat){
  const {catalog,fold,assert}=cat;
  const subtotal=/^(?:小计|合计|总计|汇总|总合计|grandtotal|subtotal|total)[：:]?$/i;
  const standardSize=/^(?:(?:x{0,4}s|m|l|x{1,5}l|[2-6]xl)(?:\(\d{2,3}\/\d{2,3}[abcy]?\))?|\d{2,3}\/\d{2,3}[abcy]?|\d{2,3}码|均码|f|xs\/s|s\/m|m\/l|l\/xl|xl\/xxl)$/i;
  const colText=x=>typeof x==='string'?fold(x):'';
  function ledger(part,i){
    const upper=part.data[i],lower=part.data[i+1],a=upper.c.map(colText),b=lower.c.map(colText);
    if(!['期初余额','本期发生额','期末余额'].every(v=>a.includes(v)))return false;
    if(!a.concat(b).some(x=>catalog.F02.aliases.科目编码.includes(x)))return false;
    const joined=Array.from({length:Math.max(a.length,b.length)},(_,j)=>lower.c[j]||upper.c[j]||'');
    for(const title of ['期初余额','本期发生额','期末余额']){
      const j=a.indexOf(title);
      if(a.lastIndexOf(title)>j+1||(a[j+1]&&a[j+1]!==title)||!/^借方(金额)?$/.test(b[j])||!/^贷方(金额)?$/.test(b[j+1]))return false;
      joined[j]=title+'借方';joined[j+1]=title+'贷方';
    }
    part.data[i+1]={...lower,c:joined};
    part.layout={type:'ledger',rows:[upper.n,lower.n]};
    return true;
  }
  function matrix(part,i,limits){
    const row=part.data[i],headers=row.c.map(colText),s=catalog.M07;
    const indexes=k=>headers.flatMap((x,j)=>s.aliases[k].includes(x)?[j]:[]);
    const required=['订货单号','款号','颜色'];
    if(required.some(k=>indexes(k).length!==1)||indexes('尺码').length||indexes('订货件数').length)return false;
    const extra=s.fields.filter(k=>!s.req.includes(k));
    const base=[...required,...extra].flatMap(indexes);
    const sizes=headers.flatMap((x,j)=>standardSize.test(x)?[j]:[]);
    if(sizes.length<2)return false;
    assert(extra.every(k=>indexes(k).length<=1),'订货横表有重名或同义的资料列，请核实后只保留一列。');
    const totals=headers.flatMap((x,j)=>/^(?:合计|总计|数量合计|合计数量|订货合计|合计件数|订货总数|total)$/.test(x)?[j]:[]);
    assert(totals.length<=1&&new Set(sizes.map(j=>headers[j])).size===sizes.length,'订货横表含重复尺码或多个总量列，请保留一套列。');
    const unknown=headers.map((x,j)=>j).filter(j=>!base.includes(j)&&!sizes.includes(j)&&!totals.includes(j));
    assert(!unknown.length&&!part.pics?.length,'订货横表另有未识别的列或图片。请保留 M07 清单列、各尺码及合计，或使用分码明细。');
    const width=base.length+2,count=(part.data.length-i-1)*sizes.length;
    assert(count<=limits.rows&&count*width<=limits.cells,'订货横表展开后超过单表限制，请按订货单分批导入。');
    const offset=part.offset||0;
    const data=[{n:row.n,c:[...base.map(j=>row.c[j]),'尺码','订货件数']}];
    const readInt=x=>{
      if(x==null||typeof x==='string'&&!x.trim())return null;
      const v=String(x).trim();
      return /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/.test(v)&&v.length<32?BigInt(v.split('.')[0].replace(/,/g,'')):undefined;
    };
    for(const raw of part.data.slice(i+1)){
      const fixed=base.map(j=>raw.c[j]);
      let problem='';
      if(raw.c.length!==headers.length)problem='订货横表列数不符，请检查对应行';
      const cells=sizes.map(j=>readInt(raw.c[j]));
      const total=totals.length?readInt(raw.c[totals[0]]):null;
      if(cells.includes(null)||cells.includes(undefined))problem='订货横表有空白或无效数量，零订货请明确填 0';
      else if(total!==null&&(total===undefined||cells.reduce((a,b)=>a+b,0n)!==total))
        problem='订货横表合计与尺码明细不符';
      if(fixed.some(x=>subtotal.test(colText(x))))problem='订货横表含汇总行，不能作为明细';
      for(const j of sizes){
        data.push({n:raw.n,c:[...fixed,String(row.c[j]).trim(),raw.c[j]],sourceColumn:j+1+offset,problem});
      }
    }
    part.data=data;part.locked='M07';
    part.layout={type:'sizes',row:row.n,rows:count/sizes.length,
      fixed:base.map(j=>j+1+offset),sizes:sizes.map(j=>({column:j+1+offset,size:String(row.c[j]).trim()})),
      ...(totals.length?{total:totals[0]+1+offset}:{})};
    return true;
  }
  return (part,limits)=>{
    if(part.locked||part.upstream||part.layout)return;
    for(let i=0;i<Math.min(12,part.data.length-1);i++){
      if(i<11&&i+2<part.data.length&&ledger(part,i))return;
      if(matrix(part,i,limits))return;
    }
  };
}

// 以十进制字符串精确计算，保持原始金额、原币和正负号。不用浮点误差掩盖差异。
function makeDepartmentChecks(add,note){
  const integer=new Set(('简历数 面试人数 入职人数 发放录用人数 计划招聘人数 原表销量 现有库存 参训人数 应训人数 通过人数 读取行数 写入行数 异常行数 跳过行数 新增会员数 成交会员数 活跃会员数 申请调拨总数 调出总数 调入总数 当前现货 渠道可售 已承诺量 不可售量 传入库存 净售件数 计划款数 计划件数 已订件数 订货件数 打样数量 销售件数 退货件数 净销售件数 履约总单数 已履约单数 待履约单数 已取消单数 商品访客数 商品浏览量 加购人数 支付人数 成交人数 支付件数 成交件数 需求件数 计划供给件数 期初可用件数 安全库存件数').split(' '));
  const past=new Set(['实际完成日','培训日','调拨日','订货日','实际回样日','封样日','实际完工日','快照日','检验日','报工日']);
  const moneyUnit=/^(?:[A-Za-z]{3}|人民币|美元|欧元|港币|港元|英镑|日元|澳元|新加坡元|加元|韩元|新台币|泰铢|瑞士法郎|澳门元|马来西亚林吉特|卢布|印尼盾|越南盾)$/;
  const isNumber=x=>typeof x==='string'&&x.length<=32&&/^-?\d+(?:\.\d+)?$/.test(x);
  const equal=(a,b)=>{
    const all=a.concat(b);
    if(!all.every(isNumber))return false;
    const n=all.reduce((max,x)=>Math.max(max,x.split('.')[1]?.length||0),0);
    const sum=list=>list.reduce((t,v)=>{
      const [int,frac='']=v.split('.');
      return t+BigInt(int+frac.padEnd(n,'0'));
    },0n);
    return sum(a)===sum(b);
  };
  const greater=(a,b)=>isNumber(a)&&isNumber(b)&&!equal([a],[b])&&(()=>{
    const [i,x='']=a.split('.'),[j,y='']=b.split('.'),n=Math.max(x.length,y.length);
    return BigInt(i+x.padEnd(n,'0'))>BigInt(j+y.padEnd(n,'0'));
  })();
  function completion(v){
    if(![v.完工数量,v.合格入库量,v.不合格入库量].every(isNumber))return '分项数量不全';
    return equal([v.合格入库量,v.不合格入库量],[v.完工数量])?'':'分项入库数量与完工量有差异';
  }
  const countUnit=u=>/^(?:件|件数|条|个|套|双|只|包|箱|匹|卷|pcs?)(?:\((?:pcs?|件|个|套)\))?$/i.test(
    String(u||'').normalize('NFKC').replace(/\s/g,''));
  const fractional=v=>v!=null&&!/^\d+(?:\.0+)?$/.test(v);
  function check(s,r,ctx){
    const v=r.values;
    const due=(a,b)=>a&&b&&a.slice(0,10)>b.slice(0,10);
    const message=t=>add(r,t),warn=t=>note(r,t);
    if(v.币种&&!moneyUnit.test(v.币种))message('请核实原币种，不能只用符号或金额单位');
    if(s.localOnly){
      if(Object.values(v).some(x=>/^(?:合计|小计|总计|总合计|汇总|subtotal|grand total|total)[：:]?$/i.test(x||'')))
        message('疑似汇总行，不能与明细重复计入');
      for(const k of ['品牌','市场','经营单元','部门','岗位','渠道','店铺','会员分组','品类','流量来源']){
        if(/^(?:全部|全部门店|所有门店|全部店铺|全部渠道|全店汇总|ALL)$/i.test(v[k]||''))message('分组包含全部范围，请将汇总与明细分开');
      }
    }
    if(r.errors.length)return;
    const pieces=s.id==='Q01'?['计划生产数量','完工数量','合格入库量','不合格入库量']:
      s.id==='Q03'?['汇报数量','合格数','不合格数']:null;
    if(pieces&&countUnit(v.单位)&&pieces.some(k=>fractional(v[k])))message('按件生产和报工的数量须为非负整数。');
    switch(s.id){
      case 'G01':
        if(/[%％]/.test(v.指标单位)&&[v.目标值,v.实际值].some(x=>!isNumber(x)))message('百分比指标须统一为百分数');
        break;
      case 'G02':
        if(v.期初可用件数&&BigInt(v.期初可用件数)+BigInt(v.计划供给件数)<BigInt(v.需求件数))warn('期初可用加计划供给低于预测需求');
        break;
      case 'G03':
        if(!v.实际完成日&&due(ctx.day,v.计划完成日))warn('已过计划日，缺实际完成日');
        if(/^(完成|已完成|已结项)$/.test(v.项目状态)&&!v.实际完成日)warn('完成状态缺实际日期');
        break;
      case 'F01':
        if(greater(v.实际数,v.预算数))warn('本行实际数高于预算数，核对预算版本');
        break;
      case 'F02':
        if(!equal([v.期初借方,v.本期借方,v.期末贷方],[v.期初贷方,v.本期贷方,v.期末借方]))message('借贷余额不平，请核对期间、币种和六列方向');
        break;
      case 'X03':
        if(greater(v.通过人数,v.参训人数))message('通过人数超过参训人数');
        if(greater(v.参训人数,v.应训人数))warn('参训人数高于计划，请核对临时参训情况');
        break;
      case 'I01':
        if(v.结束时间&&v.开始时间>v.结束时间)message('结束时间早于开始时间');
        if(/失败|中止|已终止|异常|failed|cancelled|error/i.test(v.运行状态||''))message('同步任务未成功，请回源复查');
        if(/^(?:逐行|等量|一对一|1:1|1：1)$/.test(v.同步模式||'')){
          const breakdown=[v.写入行数,v.异常行数,v.跳过行数].filter(Boolean);
          if(!equal([v.读取行数],breakdown)){
            if(breakdown.length===3||greater(v.写入行数,v.读取行数))message('逐行同步的读写数量不平，核对过滤和异常行');
            else warn('读写有差异，缺少异常或跳过行数，未将空值当作零');
          }
        }else if(v.读取行数!==v.写入行数)warn('同步有行数差异，未确认逐行口径，保留原数');
        if(greater(v.异常行数,'0'))warn('存在异常记录，请回同步平台核对');
        break;
      case 'W01':case 'W02':{
        if(v.调入仓===v.调出仓)message('调入仓与调出仓相同');
        const [out,received,planned]=s.id==='W01'?[v.调出数量,v.调入数量,v.调拨数量]:[v.调出总数,v.调入总数,v.申请调拨总数];
        if(greater(out,planned))message('实调数量超过申请量');
        if(greater(received,out)||greater(received,planned))message('调入数量超过调出或申请数量');
        if(greater(out,received))warn('调出大于调入，核实在途或收货差异');
        break;
      }
      case 'O01':
        if(v.渠道可售&&v.已承诺量&&v.不可售量&&!equal([v.当前现货],[v.渠道可售,v.已承诺量,v.不可售量]))message('现货与可售、已承诺、不可售之和不符');
        if(!v.快照时间)warn('未提供库存时点，只保留本次导出状态');
        if(greater('0',v.当前现货))warn('负现货原值保留，核实超卖或库存调整');
        break;
      case 'O02':
        if(v.销售折扣&&v.销售冲减&&!equal([v.商品总销售额,v.销售折扣,v.销售冲减],[v.净销售额])&&
           !equal([v.商品总销售额],[v.净销售额,v.销售折扣,v.销售冲减]))message('原币销售金额不平，请核对折扣和冲减符号');
        break;
      case 'M01':
        if(v.账面可用量&&v.已锁量&&v.次品库存量&&!equal([v.库存量],[v.账面可用量,v.已锁量,v.次品库存量]))warn('核对库存组成，账面可用与可售分开保留');
        break;
      case 'M05':
        if(greater(v.已订件数,v.计划件数))warn('已订件数超过本版计划，请核对追加');
        break;
      case 'M06':
        if(v.可订金额&&!equal([v.订货预算,v.预算调整].filter(Boolean),[v.已订金额,v.可订金额])){
          if(!v.预算调整)warn('可订余额有差异，请核实有无预算调整');
          else message('订货预算与已订、可订及调整金额不平');
        }
        if(greater('0',v.可订金额))warn('可订金额为负，请核实追加额度');
        break;
      case 'T01':
        if(v.打样数量==='0')message('打样数量为零，请核对样板单');
        if(v.封样日&&/未通过|未确认|未封样|不通过|待评审|退回/.test(v.样板状态||''))message('封样日期与样板状态不符');
        if(due(v.实际回样日,v.封样日))message('封样早于实际回样，请核对版次');
        if(due(v.实际回样日,v.要求回样日))warn('实际回样晚于要求日期');
        break;
      case 'T02':
        if(!/^(?:cm|mm|in|inch|inches|厘米|毫米|英寸|公分)$/i.test(v.单位))message('核实尺寸单位，保留厘米、毫米或英寸');
        if(v.基码===v.目标尺码&&!equal([v.档差],['0']))message('同一码的档差应为零');
        if(v.基码尺寸&&v.目标尺寸&&!equal([v.基码尺寸,v.档差],[v.目标尺寸]))message('基码尺寸加档差与目标尺寸不符');
        break;
      case 'S05':
        if(greater(v.净需求量,v.需求量))warn('净需求高于需求量，请核对安全库存与单位');
        break;
      case 'Q01':
        if(due(v.计划开工日,v.计划完工日))message('计划完工早于计划开工');
        if(greater(v.完工数量,v.计划生产数量))message('累计完工超过计划量，核实加单或分录');
        if(greater(v.合格入库量,v.完工数量)||greater(v.不合格入库量,v.完工数量))message('入库量超过完工量');
        if(completion(v))warn(completion(v));
        if(due(v.实际完工日,v.计划完工日)||!v.实际完工日&&due(v.快照日||ctx.day,v.计划完工日)&&greater(v.计划生产数量,v.完工数量))warn('已过计划完工日，请核对进度');
        break;
      case 'Q02':
        const counts=['检验数量','合格数','不合格数','样本量','样本不合格数'];
        if(counts.some(k=>v[k]!=null&&greater('0',v[k])))message('质检和抽检数量不能为负。');
        if((countUnit(v.单位)||!v.单位&&/成品/.test(v.检验环节))&&
          counts.some(k=>fractional(v[k])))message('按件或个数检验时，全检和抽检数量均须为整数。');
        if(v.样本量&&equal([v.样本量],[v.检验数量])&&v.样本不合格数!=null&&v.不合格数!=null&&
          !equal([v.样本不合格数],[v.不合格数]))message('全量抽检与检验不合格数不一致，请核对全检和抽检口径。');
        if(!equal([v.合格数,v.不合格数],[v.检验数量]))message('检验量与合格、不合格之和不符');
        if(greater(v.样本量,v.检验数量)||greater(v.样本不合格数,v.样本量)||v.样本不合格数&&!v.样本量)message('抽检样本量或样本不合格数异常');
        if(greater(v.不合格数,'0'))warn('检验含不合格项，保留原结论');
        break;
      case 'Q03':
        if(greater(v.合格数,v.汇报数量)||v.不合格数&&!equal([v.合格数,v.不合格数],[v.汇报数量]))message('工序合格数与汇报量不符');
        break;
      case 'R01':
        if(v.净销售件数&&!equal([v.销售件数],[v.退货件数,v.净销售件数]))message('销退件数与净售不平，检查是否重复扣退货');
        if(v.商品销售金额&&v.商品退货金额&&v.商品净销售金额&&!equal([v.商品销售金额],[v.商品退货金额,v.商品净销售金额]))message('销退金额与净额不平，核实退货符号');
        break;
      case 'R04':
        if(greater('0',v.现有库存))warn('现有库存为负，核实库存时点');
        break;
      case 'R03':{
        const known=[v.已履约单数,v.待履约单数,v.已取消单数].filter(isNumber);
        if(known.some(x=>greater(x,v.履约总单数)))message('履约分项超过总单数');
        if(isNumber(v.履约总单数)&&[...known,v.履约总单数].every(x=>!fractional(x))){
          const n=x=>BigInt(x.split('.')[0]),sum=known.reduce((a,x)=>a+n(x),0n),total=n(v.履约总单数);
          if(sum>total||known.length===3&&sum!==total)message('履约状态合计与总单数不符');
        }
        break;
      }
      case 'E01':
        if(['支付金额','成交金额'].some(k=>greater('0',v[k])))message('商品支付或成交金额为负，请核实金额口径');
        if(greater(v.商品访客数,v.商品浏览量))message('访客人数超过浏览次数，请核对 UV 与 PV');
        break;
    }
  }
  // 同单单头和色码、同日门店的两种口径可以互相核对，但不能相加。
  // 按批次已去重的可用行索引。分批收货或只交部分门店时不据此改数。
  function compare(list,groupBy,tuple){
    if(list('W01').length&&list('W02').length){
      const items=groupBy(list('W01'),r=>r.values.调拨单号);
      for(const head of list('W02')){
        const v=head.values,lines=items.get(v.调拨单号);
        if(!lines)continue;
        const consistent=lines.every(o=>o.values.调出仓===v.调出仓&&o.values.调入仓===v.调入仓);
        note(head,'同批有调拨明细，单头与色码不能重复合计');
        if(!consistent)note(head,'调出或调入仓与同号调拨明细不一致');
        else if(lines.every(o=>o.values.单位==='件')){
          for(const [total,k] of [['申请调拨总数','调拨数量'],['调出总数','调出数量'],['调入总数','调入数量']]){
            const values=lines.map(o=>o.values[k]);
            if(v[total]&&values.every(isNumber)&&!equal([v[total]],values))note(head,total+'与同批色码合计有差异，核实范围和在途数量');
          }
        }
      }
    }
    if(list('R01').length&&list('R02').length){
      const key=r=>tuple(r.values,['门店代号','业务日','SKU编码','渠道']);
      const gross=new Map(list('R01').map(r=>[key(r),r]));
      for(const net of list('R02')){
        const sale=gross.get(key(net));
        if(!sale)continue;
        const v=sale.values;
        const consistent=equal([v.销售件数],[v.退货件数,net.values.净销售件数]);
        const msg=consistent?'同店同日同色码已有销退和净售，两表勿重复合计':'同店同日同色码的销退与净售件数不平，核实渠道和退货口径';
        note(sale,msg);note(net,msg);
      }
    }
  }
  return {integer,past,check,compare,completion};
}
if(typeof module!=='undefined')module.exports={makeExportLayout,makeDepartmentChecks};
