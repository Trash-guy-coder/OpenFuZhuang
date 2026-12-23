'use strict';
// 规范列与人工规则优先。离线语义模型、表内样本和整表必填项共同产生建议，不代替来源核实。
function makeUnderstanding(db,cat,ai=null){
  const {fold,headersOf,catalog,safeLabel,unsafeValue,conflict,verify,own}=cat;
  const sensitive=/人事|证件|身份证|工资|地址|联系|买家|员工|隐私|绩效|薪资|银行|账号|投放|成本|进价|核价|毛利|佣金|供货价|零售价|净利|利润|单价|费率|扣费|退款额|退货率|广告|溢价|成本价|单号|顾客|口令|密码|明细链接|备注|条形码|条码|流水|二维码|电话|经手人|经办|应付|应收|实收款|订单|收件|运费|收款|成本|密钥|支付方式|折扣|cost|salary|price|commission|customer|order|secret|token|user|phone|address/i;
  const generic=/^(货号|编码|编号|代码|名称|数量|规格|代号|商品编码|款|id|code|name|号|单号|金额|结果|日期|号码|品号|类别|类型|单位|款式|备注|说明|其他|项目|未命名|列\d*|[a-z]|条目编号|明细编号|明细序号|行编号|行号|条目号|顺序码|外部码)$/i;
  const specHead=/^(?:(?:销售|商品|货品|商品销售|尺码|sku|单品|颜色|服装|原始|款式|颜色及尺码|尺码及颜色)?规格(?:信息|属性|值|描述|名称|详情|原文)?|sku属性|商品属性|色码组合|色尺|(?:颜色|色别|花色|色号|色名|色)[、,\/+|_\-及与和]*尺(?:码|寸|号)?|尺(?:码|寸|号)[、,\/+|_\-及与和]*颜色)$/i;
  const size=/^(?:[2-9]?x{0,5}[sl]|m|f|均码|均号|通码|one\s?size|free|[1-9]\d{1,2}(?:码|cm)?|(?:1[0-9]\d)\/(?:\d{2,3})[a-c]?)$/i;
  const pattern={
    款号:/母款|大货款|原款|品款|款式代|款型号|版款|主款|款色父|父款|款式货|内部款|款式号|款码|款番|款.*(?:编号|货号|代码|代字|编码)|style[_-]?(?:id|code|no)|spu/i,
    SKU编码:/sku(?:货号|码|代码|编码|id|code)?|单件.*码|单品.*(?:号|码|编)|子货号|规格.*(?:码|编号)|子款编码|颜色尺码编码|色码货号|唯一码|细码/i,
    款名:/款名|品名|宝贝名|商品题|产品题|产品名|货品名|款式名|商品名|推广名|产品标题|宝贝标题|商品标题|款式标题|商品全称|product.?title/i,
    颜色:/色别|色泽|配色|颜色|色彩|花色|色名|色款|color|colour/i,
    尺码:/码段|尺寸号|尺号|尺码|穿着码|尺别|码数|号型|size/i,
    品类:/产品类别|货品类|商品类|类目|大类|分类|品种|category/i,
    开发号:/研发.*(?:号|码)|设计稿号|开发.*(?:号|码)/,
    版次:/稿次|版本|第几版|改版轮|样衣版次|版数|轮次|版序/,
    评审时间:/[审稿评版会].*(?:日期|时间|日$)|过会时刻/,
    结果:/结论|通过与否|是否通过|是否过稿|过会状态|审定结果|评选结果|评稿判定/,
    原因:/评语|原因|评审意见|理由|意见|原话|审核反馈|改版建议|评审反馈/,
    仓代号:/库房.*(?:号|编|码|标识)|仓(?:储|库)?.*(?:编号|编码|代码|标识)/,
    货主代号:/货主.*(?:号|码|编)/,
    库存量:/实物存量|账面库存|实库存|实存|库存数量|结存数量|仓内存量|实际库存|仓储.*余数|库存.*余量|在库数量/,
    可售量:/可卖|可供销售|可售/,
    快照时间:/盘存.*(?:日|时间|时点)|库存.*(?:日期|时点|时间)|快照.*(?:时间|日)|盘点时间|截数时点/,
    实退量:/退回.*(?:件数|数量|到仓)|退件总数/,实检量:/实检|验货件数|检验数量/,可复架量:/再上架|重新上架|复架数量/,
    检验批:/检验批号|质检批|验货批/,
    供方代号:/供应商.*(?:编码|编号|代码)|合作厂编号/,订量:/采购数量|订货件数|订购量/,
    首诺日:/首次.*承诺.*(?:日|期)|原承诺日/,预计日:/预计.*日|预计到仓|预计交期/,
    生效日:/生效起|起始日|开始生效|启用日/,失效日:/失效日|停用日|结束生效/,
    来源编号:/外部系统编号|来源.*(?:编码|ID)|原系统编号/i,
    来源:/来源系统|系统名称|所属平台/,店铺:/店铺编码|门店代号|店铺号|店号|店铺代号|商铺代码|shopcode/i,
    业务日:/数据日期|业务发生日|统计日|交易日/,商品代号:/平台商品(?:编码|编号|id)|宝贝id/i
  };
  const denied=/^(\d+|小计|合计|汇总|标题|总计|商品详情|备注说明|数据|单位金额|保留字段)$/;
  const allowML=k=>!!pattern[k]&&!['金额','件数','统计口径'].includes(k);
  function split(value){
    if(typeof value!=='string'||value.length>100||unsafeValue(value))return null;
    const raw=value.trim().replace(/^(?:颜色分类|颜色|色名|花色|尺码|尺寸|规格|码数)\s*[:：]\s*/,'')
      .replace(/(?:\s|[,，;；／/|+、])*(?:颜色分类|颜色|色名|花色|尺码|尺寸|码数)\s*[:：]\s*/g,'|');
    // 国内号型的斜杠属于尺码，不能当分隔符。保留其原写法。
    if(/[\uE000\uE001]/.test(raw))return null;
    const protectedRaw=raw.replace(/(^|[^\d])(1\d\d)\s*([/／])\s*(\d{2,3}[A-C]?)(?![\dA-Za-z])/gi,
      (_,pre,h,bar,chest)=>pre+h+(bar==='/'?'\uE000':'\uE001')+chest);
    const parts=protectedRaw.split(/\s*[,，;；／/|+、_-]\s*|\s+/).filter(Boolean)
      .map(v=>v.replace(/\uE000/g,'/').replace(/\uE001/g,'／'));
    if(parts.length!==2)return null;
    const [a,b]=parts;
    const yes=x=>size.test(x.normalize('NFKC'));
    if(yes(a)===yes(b))return null;
    const [c,z]=yes(a)?[b,a]:[a,b];
    if(!/^[\p{L}\p{N}·#]{1,16}$/u.test(c)||/^\d+$/.test(c)||/^(?:未知|暂无|无|其他|待定|默认|标准|通用|常规|单件|套装|短款|长款|加绒|薄款|厚款|男女款|男款|女款|包邮|预售)$|^[零一二两三四五六七八九十\d]+(?:件|盒|袋|套|箱|对|包|条|双|个|组|克|斤|米)/.test(c.normalize('NFKC')))return null;
    return [c,z];
  }
  function splitPart(p){
    if(p.derived||p.locked)return;
    for(let i=0;i<Math.min(12,p.data.length-1);i++){
      const head=headersOf(p,i),names=head.map(fold);
      if(head.length>98||head.length<3)continue;
      const cols=names.flatMap((l,j)=>specHead.test(l)?[j]:[]);
      if(cols.length!==1||names.some(l=>/^(?:原色|原码|颜色名称|颜色|色名|尺码|尺码名称|尺码值|颜色分类|颜色值|color|size)$/.test(l)))continue;
      if(!names.some(l=>/款|货号|商品编|单品|货码|款式|style|spu|sku|品号|规格编码|单件/.test(l)))continue;
      const j=cols[0],first=p.data.slice(i+1,i+42).map(r=>r.c[j]).filter(Boolean);
      if(!first.length||first.filter(split).length<Math.max(1,first.length*.6))continue;
      const derived={h:i,from:j,at:head.length,parsed:0,bad:0};
      for(let k=i;k<p.data.length;k++){
        const r=p.data[k];
        if(k===i){r.c.push('颜色','尺码');continue}
        if(r.c.length!==head.length){
          if(r.c.length===head.length+2)r.c.push('');
          continue;
        }
        const pair=split(r.c[j]);
        if(pair)derived.parsed++;else derived.bad++;
        r.c.push(...(pair||['','']));
      }
      p.derived=derived;break;
    }
  }
  const shape=(p,h,j)=>{
    const vals=p.data.slice(h+1,h+33).map(v=>v.c[j]).filter(x=>x!==undefined&&x!==''&&x!==null);
    const clean=vals.filter(v=>(typeof v==='number'||typeof v==='string'&&!unsafeValue(v,true)||v?.date)).map(v=>String(v?.date||v).trim());
    if(!clean.length||clean.length<vals.length)return null;
    const share=test=>clean.filter(x=>test(x)).length/clean.length;
    return {n:clean.length,unique:new Set(clean).size/clean.length,
      sizes:share(v=>size.test(v.normalize('NFKC'))&&!/^\d+$/.test(v)),
      dates:share(v=>/^(?:19|20)\d\d(?:\d{4}|[-年./]\d{1,2}[-月./]\d{1,2}日?)(?:[T ].*)?$/.test(v)),
      result:share(v=>own(db.results,v)),num:share(v=>/^-?\d+(?:\.\d+)?$/.test(v)),
      rich:share(v=>/[\u4e00-\u9fff]/.test(v)&&v.length>3),code:share(v=>v.length<=40&&!/\s/.test(v)&&/[A-Z0-9]/i.test(v)),
      colors:share(v=>v.length<16&&/红|桔|橙|黄|绿|青|蓝|紫|黑|白|灰|粉|咖|棕|杏|米|驼|褐|色|khaki|black|red|white|blue|green/i.test(v)),
      distinct:new Set(clean).size};
  };
  function inspect(p,h){
    const labels=headersOf(p,h);
    return labels.map((safe,j)=>{
      const label=fold(safe);
      if(!label||sensitive.test(label)||generic.test(label)||denied.test(label)||specHead.test(label)||cat.viewFor(label)||/图片|相片|主图|库存金额|成分|数量单位|占比|物料|面料|辅料|缸号|版型|仓位|货位|快递|打款|收款|色卡|供应价|售价|底价|报价|编号类型|平台sku|商品条码/.test(label))return null;
      if(!/[\p{L}]/u.test(label)||label.length>32)return null;
      const data=shape(p,h,j);
      if(!data)return null;
      return {j,label,data};
    }).filter(Boolean);
  }
  function score(k,item,ranks){
    if(!allowML(k))return 0;
    const {label,data:d}=item;
    const type=db.fields[k]?.type||'';
    const headTest=pattern[k].test(label);
    if((type.startsWith('日期')&&d.dates<.55)||(!type.startsWith('日期')&&d.dates>.8&&/时间|日期/.test(label)))return 0;
    if(/非负数|数值|十进制/.test(type)&&d.num<.7)return 0;
    if(k==='尺码'&&/色码|编码|商品码|货码/.test(label)||k==='颜色'&&/编码|色号|尺码|色码/.test(label)||k==='款名'&&/编码|货号|编号/.test(label))return 0;
    if(k==='结果'&&d.result<.35&&!headTest||k==='原因'&&d.result>.5)return 0;
    if(k==='首诺日'&&!headTest||k==='预计日'&&!headTest||k==='库存量'&&/可售|可卖|在途|预占|可用|锁定|冻结|预售|次品|差异/.test(label))return 0;
    if(k==='可售量'&&!headTest||k==='订量'&&!/订|购/.test(label)||k==='店铺'&&/批号|商品|货品/.test(label))return 0;
    if(k==='SKU编码'&&/条码|条形|国标|平台sku|商品id|spu|母款|色号|采购/.test(label))return 0;
    if(k==='款号'&&/色号|货主|sku|开发|样衣|设计稿|平台|商品id|外部|链接/.test(label))return 0;
    if(d.sizes>.75&&['款号','SKU编码','颜色'].includes(k)&&!headTest)return 0;
    const a=ranks?.find(x=>x[0]===k)?.[1]||0,top=ranks?.[0]?.[1]||0;
    if(!headTest&&(!a||a<.695||a<top-.038||ranks[0][0]==='不使用'))return 0;
    if(!headTest&&['款号','SKU编码','商品代号','来源编号','供方代号','货主代号','仓代号','开发号','检验批'].includes(k)&&(!/(编|号|码|id|code|货|款|sk|代|字)/.test(label)||d.code<.5))return 0;
    let v=(a||.64)*.85+(headTest?.23:0);
    if(k==='颜色')v+=d.colors*.18;
    if(k==='尺码')v+=d.sizes*.2;
    if(k==='款名')v+=d.rich*.1;
    if(k==='结果')v+=d.result*.16;
    if(k==='SKU编码')v+=d.unique*.055+d.code*.04;
    if(k==='款号')v+=(1-d.unique)*.09+d.code*.035;
    if(type.startsWith('日期'))v+=.06;
    if(!headTest&&ranks[0][0]===k)v+=.065;
    return Math.min(.99,v);
  }
  function expand(p,h,s,items,vectors,base){
    const plan=base||cat.auto(p,h,s.id),labels=headersOf(p,h);
    const used=new Set(cat.columnIndexes(s,plan.map,labels));
    const proposals=[];
    for(const k of s.fields){
      if(own(plan.map,k)||plan.amb?.includes(k)||!allowML(k))continue;
      for(const item of items){
        if(used.has(item.j)||conflict(k,labels[item.j],s))continue;
        const v=score(k,item,vectors.get(item.label));
        if(v>=.69)proposals.push({k,j:item.j,rank:Math.round(v*100),model:vectors.has(item.label)});
      }
    }
    const add=[];
    for(const one of proposals.sort((a,b)=>b.rank-a.rank)){
      if(used.has(one.j)||own(plan.map,one.k))continue;
      if(proposals.some(x=>x!==one&&(x.j===one.j||x.k===one.k)&&Math.abs(x.rank-one.rank)<5))continue;
      plan.map[one.k]=one.j;used.add(one.j);add.push(one);
    }
    const have=s.req.filter(k=>own(plan.map,k)||own(plan.fixed,k)).length;
    const firm=have-add.filter(x=>s.req.includes(x.k)).length;
    const other=s.either.length&&!s.either.some(k=>own(plan.map,k))?1:0;
    const value=have*12+firm*4+Object.keys(plan.map).length-(s.req.length-have+other)*10+(have===s.req.length&&!other?18:0);
    return {plan,add,value,have,firm};
  }
  function brandRule(p,history){
    if(!history?.size||p.locked)return null;
    const hits=[];
    for(let h=0;h<Math.min(12,p.data.length-1);h++){
      const labels=headersOf(p,h);
      if(!labels.some(Boolean))continue;
      const saved=history.get(signature(labels));
      if(!saved)continue;
      const plan={...cat.auto(p,h,saved.table),map:{...saved.map},photos:{...saved.photos},use:true,fixed:{}};
      if(verify(p,plan).some(x=>!x.startsWith('待选')))continue;
      plan.origin='库内规则';hits.push(plan);
    }
    return hits.length===1?hits[0]:null;
  }
  const signature=labels=>JSON.stringify(labels.map(v=>v.trim()));
  function remember(p,plan){
    const s=catalog[plan.table];
    if(!s||s.zone!=='common'||!plan.use||p.locked||verify(p,plan).length)return null;
    const labels=headersOf(p,plan.header);
    if(labels.some(x=>!x||unsafeValue(x,true)||sensitive.test(x)&&!Object.keys(plan.map).some(k=>k==='采购单号'&&x===k)))return null;
    return {table:s.id,head:signature(labels),map:{...plan.map},photos:{...plan.photos}};
  }
  async function understand(p,history,forcedHeader,forcedTable){
    if(p.locked)return cat.auto(p);
    splitPart(p);
    if(forcedHeader===undefined&&!forcedTable){
      const saved=brandRule(p,history);
      if(saved)return saved;
    }
    const initial=cat.auto(p,forcedHeader,forcedTable),base=catalog[initial.table];
    const labels=headersOf(p,initial.header);
    if(base&&(base.source||base.zone!=='common'||base.localOnly))return initial;
    const containsSKU=base?.id==='D05'&&!forcedTable&&
      (p.derived||labels.some(x=>pattern.SKU编码.test(fold(x)))&&labels.some(x=>/色|尺|码数|color|size/.test(fold(x))));
    if(base?.id==='D05'&&!containsSKU){
      if(fold(labels[initial.map.款号])==='货号'&&!forcedTable){
        initial.confirm=true;initial.origin='请核对货号是否代表款号';
      }
      return initial;
    }
    if(base&&!containsSKU&&!verify(p,initial).length&&!p.derived&&
      (base.id!=='B02'||own(initial.map,'款名')||!labels.some(x=>pattern.款名.test(x)||/全称|销售名|展示名|叫法|全名/.test(x))))return initial;
    if(base?.id==='M02'&&initial.map.统计口径===undefined)return initial;
    let h=forcedHeader??p.derived?.h??initial.header;
    if(!base&&forcedHeader===undefined&&!p.derived){
      let highest=-1;
      for(let i=0;i<Math.min(p.data.length-1,12);i++){
        const ls=headersOf(p,i);
        const rank=ls.reduce((n,l)=>n+(l&&l.length<24&&/[\p{L}]/u.test(l)?1:0)+(l&&Object.values(pattern).some(re=>re.test(l))?4:0),0);
        if(rank>highest){highest=rank;h=i}
      }
    }
    const items=inspect(p,h);
    const hs=headersOf(p,h);
    if(!hs.length||hs.some(l=>/人事|工资|银行|成本|单款毛利|提成|净收入|银行卡|投流|投放|广告|薪酬/.test(l))&&!base)return initial;
    const names=items.filter(x=>!base||!Object.values(initial.map).includes(x.j)).map(x=>x.label);
    let vec=new Map(),fallback=false;
    if(ai&&names.length)try{vec=await ai.language(names)}catch{fallback=true}
    const ids=['B02','D01','M01','C03','B01','S02.order'];
    if(base&&!ids.includes(base.id))ids.push(base.id);
    const candidates=[];
    for(const s of (forcedTable?[catalog[forcedTable]]:ids.map(i=>catalog[i]))){
      if(!s||s.source||s.zone!=='common'||s.id==='D05')continue;
      const next=expand(p,h,s,items,vec);
      if(next.add.length&&next.have>=Math.min(s.req.length,3)&&next.have+1>=s.req.length||
        next.have===s.req.length&&s.id===base?.id)candidates.push(next);
    }
    candidates.sort((x,y)=>y.value-x.value);
    let chosen=candidates[0];
    if(chosen&&candidates[1]&&chosen.value-candidates[1].value<5)chosen=null;
    if(chosen&&base&&base.id!==chosen.plan.table&&!verify(p,initial).length&&!(containsSKU&&chosen.plan.table==='B02'))chosen=null;
    const plan=chosen?.plan||initial;
    if(containsSKU&&plan.table==='D05'){plan.confirm=true;plan.origin='含疑似色码列，请核对资料类型'}
    if(chosen?.add.length){
      plan.insight=chosen.add;plan.origin=chosen.add.some(x=>x.model)?'中文模型建议':'字段特征建议';
      plan.confirm=true;
    }
    if(p.derived&&p.derived.h===plan.header&&[plan.map.颜色,plan.map.尺码].some(j=>j>=p.derived.at)){
      // 只有明确的款号及 SKU、整列都能唯一拆分且色码有清楚语义才可自动通过。
      // 可疑词、无单位数字、少数拆不开的行或陌生列建议仍要求核实。
      const d=p.derived;
      const unambiguous=plan.table==='B02'&&!plan.confirm&&!plan.amb?.length&&!verify(p,plan).length&&
        plan.map.颜色===d.at&&plan.map.尺码===d.at+1&&d.parsed===p.data.length-d.h-1&&
        p.data.every((r,i)=>{
          if(i<=d.h)return true;
          const c=r.c[d.at],sizeValue=r.c[d.at+1],raw=r.c[d.from];
          const labeled=/^(?:颜色分类|颜色|色名|花色)\s*[:：]/.test(raw.trim())&&/(?:尺码|尺寸|码数)\s*[:：]/.test(raw)||
            /^(?:尺码|尺寸|码数)\s*[:：]/.test(raw.trim())&&/(?:颜色分类|颜色|色名|花色)\s*[:：]/.test(raw);
          if(/[:：]/.test(raw)){
            if(!labeled)return false;
            const firstColor=/^(?:颜色分类|颜色|色名|花色)/.test(raw.trim());
            const firstValue=raw.split(/[:：]/)[1].trim();
            if(!firstValue.startsWith(firstColor?c:sizeValue))return false;
          }
          return (labeled||(/(?:红|橙|黄|绿|蓝|紫|黑|白|灰|粉|咖|棕|杏|驼|褐|青|色)$/.test(c)&&!/^\d+$/.test(sizeValue)))&&
            !/随机|任选|混发|待定|未知|多色|其他|默认|无色/.test(c);
        });
      if(unambiguous)plan.origin='已自动拆分明确色码';
      else{plan.origin=plan.origin||'规格拆分';plan.confirm=true}
    }
    if(fallback)plan.aiUnavailable=true;
    return plan;
  }
  return {understand,splitSpec:split,splitPart,remember,signature};
}
if(typeof module!=='undefined')module.exports={makeUnderstanding};
