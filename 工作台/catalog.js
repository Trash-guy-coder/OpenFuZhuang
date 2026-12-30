'use strict';
// 所有平台共用取数标准。方案里只保存列的位置，源值留在当前会话。
function parseNamedSpec(spec){
  if(typeof spec!=='string'||!spec.trim())return {group:[],pairs:[],duplicate:false,complete:false};
  const group=spec.replace(/[：＝]/g,c=>c==='：'?':':'=')
    .replace(/(?:^|[;；|｜,，])\s*\d+:\d+:(?=(?:颜色(?:分类)?|尺码|尺寸)\s*:)/g,';')
    .split(/[;；,，|｜\r\n]+|\s*\/\s*(?=(?:颜色(?:分类)?|尺码|尺寸|colou?r|size)\s*[:=])|\s+(?=(?:颜色(?:分类)?|尺码|尺寸|colou?r|size)\s*[:=])/i)
    .map(x=>x.trim()).filter(Boolean);
  const pairs=[];
  for(const term of group){
    const m=/^(颜色分类|颜色|尺码|尺寸|colou?r|size)\s*[:=]\s*([^:=;；,，|｜\r\n]+)$/i.exec(term);
    if(m)pairs.push([/^(?:颜色|colou?r)/i.test(m[1])?'颜色':'尺码',m[2].trim()]);
  }
  const duplicate=new Set(pairs.map(t=>t[0])).size!==pairs.length;
  const complete=group.length===2&&pairs.length===2&&!duplicate&&pairs[0][0]!==pairs[1][0];
  return {group,pairs,duplicate,complete};
}
function makeCatalog(db, kit) {
  const tags=(typeof makeStyleTags==='function'?makeStyleTags:require('./tagging.js').makeStyleTags)(db.exampleImageRights);
  const assert=(ok,msg)=>{ if(!ok) throw new Error(msg); };
  const plain=x=>!!x && Object.getPrototypeOf(x)===Object.prototype;
  const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  const fold=s=>String(s??'').normalize('NFKC').trim().toLowerCase().replace(/[ \t\u3000]+/g,'');
  const combinedNames=new Set(['商品类型','单品类型','货品类型','商品性质','商品种类','货品种类','规格类型','是否组合装','组合装','是否组合商品',
    '是否套件','是否赠品','赠品标记','是否套装','组合装标记','是否组合','组合商品标记','combine','iscombine','is_combined','isgift','is_gift','issuit','is_suit','组合装商品编码','combine_sku_id']);
  function needsItemReview(headers,row){
    return headers.some((k,i)=>{
      if(!combinedNames.has(k))return false;
      const raw=row[i];if(raw===undefined||raw==null||raw==='')return false;
      if(typeof raw==='object')return true;
      const v=fold(raw);
      if(/^(?:0|否|无|非组合装|非套件|非赠品|false|no|n|普通|普通商品|单品|普通单品|正常|正常品|非组合商品)$/.test(v))return false;
      return /^(?:组合装商品编码|combine_sku_id|combine|组合商品标记)$/.test(k)||/组合|套件|套装|赠品|礼盒/.test(v)||/^(?:是否|is|组合装|赠品标记)/.test(k);
    });
  }
  // 导表只携带逐字段摘要。业务编码和内部 ID 不互相替代。
  const brandFields=['name','code','id','system'];
  function brandField(raw){
    const k=fold(raw);
    if(/^(品牌|品牌名|品牌名称|brand|brandname|brand_name)$/.test(k))return 'name';
    if(/^(编号体系|款号体系|商品编号体系|编码体系|编码体系代号)$/.test(k))return 'system';
    if(/^(品牌代号|品牌编码|品牌编号|品牌代码|品牌码|brandcode|brand_no|brand_code)$/.test(k))return 'code';
    if(/^(品牌id|品牌内部id|brandid|brand_id)$/.test(k))return 'id';
    return '';
  }
  function proofHash(value){
    const hash=typeof GalaxyHash!=='undefined'?GalaxyHash:require('./vendor/noble-hashes.js');
    return Array.from(hash.sha256(new TextEncoder().encode(JSON.stringify(value))),b=>b.toString(16).padStart(2,'0')).join('');
  }
  function brandProof(identity){
    const result={};
    for(const k of brandFields){
      const key=k+'Hash',raw=identity[k],hash=identity[key];
      if(raw){
        result[key]=proofHash([k,raw]);
        assert(!hash||result[key]===hash,'品牌或编号体系交接信息冲突，请核对原表。');
      }else if(hash)result[key]=hash;
    }
    return result;
  }
  const compact=s=>String(s??'').normalize('NFKC').replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g,'');
  const idPattern=/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/;
  const personal=/收件|收货人|收货地址|发货地址|地址|街道|门牌|买家|姓名|真人|人名|用户名|私人|身份证|执照号|联系人|手机号?|座机|电话|联系方|传真|邮箱|邮件地址|QQ号|微信号|旺旺|昵称|会员|顾客|用户(?:名|ID|编号)|订单号(?!码)|订单编号|物流单|快递单|运单|面单|证件|工资|薪资|薪酬|绩效|人事档案|考勤|工号|员工|人员|银行卡|银行账号|开户|收款账|客户|头像|链接|附件|录音|负责人|设计师姓名|个人|原聊天|聊天记录|密钥|口令|密码|验证码|secret|token|cookie|bearer|password|e[-_ ]?mail|phone|full.?name|address|recipient|buyer|mobile|openid|unionid|user.?id|id.?card|contact|passw(?:or)?d|access.?key/i;
  const price=/成本|毛利|净利|利润|核价|底价|单价|报价|工价|渠道费|净收入|拿货价|进货价|成本价|cost|profit/i;
  const formula=/^[=+@]|^-(?!\d+(?:\.\d+)?$)/;
  const badchars=/[\x00-\x08\x0b\x0c\x0e-\x1f\u007f\u202a-\u202e\u2066-\u2069\uFFFD]/;
  const hasPrivate=(raw,isId=false)=>{
    const t=compact(raw);
    if(kit.unsafe(t,isId)||badchars.test(raw)||/(?:[a-z]+:\/\/|www\.|mailto:|data:|file:|收件|地址[：:]|住址|门牌|真实姓名|姓名[：:]|抖音号[：:]|身份证|银行卡|账号密码|验证码|微信号|工号[：:]|买家昵称|客户姓名|快递单号|收货人|[\u4e00-\u9fff]{2,}(?:省|市|区|县|镇).{1,30}(?:路|巷|街|号楼)\d*|(?:\D|^)\d{3,4}[- ]\d{7,8}(?:\D|$))/i.test(t))return true;
    return /(?:^|\D)1[3-9]\d{9}(?!\d)|(?:^|\D)\d{6}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dxX](?!\d)/.test(t.replace(/[ \-().]/g,''));
  };
  function unsafeValue(v,id=false,field=''){
    if(kit.imageDigest(field,v))return false;
    const t=compact(v).trim();
    return String(v).length>1200||hasPrivate(v,id)||formula.test(t)&&!/^--?$/.test(t)||/^[\s\uFEFF]*[＝＋＠]/.test(v);
  }
  // 用于手写交接说明和人工摘录，避免链接、凭据、身份和整段对话进入看板或业务记录。
  function unsafeNote(value){
    const t=compact(value).trim();
    return unsafeValue(value)||/[\r\n]|[\\@]|(?:^|\s)\/\/|(?:[a-z0-9-]+\.)+(?:[a-z]{2,})(?=\b|\/)|(?:^|[^a-z])(?:sk-|ghp_|cli_|bearer\b|cookie|token|secret|password|authorization|(?:api|access|app)[ _-]?key)|密码|口令|密钥|凭据|验证码|身份证|手机号|电话号码|联系(?:人|方式)|微信号|订单号|客户(?:姓名|名称|编号|手机|电话)|买家(?:昵称|姓名|账号|编号)|聊天(?:原文|记录)|(?:姓名|手机|电话|微信|地址|买家|用户|客服|顾客|客户|卖家|昵称|账号|工号|QQ)\s*[:：]/i.test(t);
  }
  // 只放行完整匹配的汇总标题。会员卡号、买家订单、个人绩效等明细仍隔离。
  const aggregateHeads=new Set(['采购订单编号','采购订单号','生产订单号','生产订单编号','支付买家数','成交买家数','成交客户数',
    ...Object.entries(db.aliases.I02||{}).flatMap(([k,names])=>[k,...names]).filter(v=>v.includes('会员'))].map(fold));
  function safeLabel(s) {
    const raw=String(s??'').trim();
    if(raw==='成本价'||aggregateHeads.has(fold(raw))&&!badchars.test(raw))return raw;
    return raw && raw.length<=70 && !badchars.test(raw) && !personal.test(fold(raw)) &&
      !formula.test(compact(raw)) && !/[\r\n<>\\@]/.test(raw) &&
      !hasPrivate(raw.replace(/企业微信/g,'企微'),true) ? raw : '';
  }
  const extras={
    B02:{尺码:['原始尺码','尺码值','size'],颜色:['原始颜色','原色名称','颜色值','color','colour'],品类:['商品分类'],
      款号:['商品款号','主款号','商家款号','货品款号','款式货号','SPU编码','style_no','style code'],
      SKU编码:['商家SKU编码','商家SKU号','货品SKU编码','SKU code','SKU货号']},
    D01:{版次:['版号'],评审时间:['审核时间','评稿时间'],结果:['评稿结果'],原因:['评审意见','通过原因','未过原因','通过理由','未通过原因','不通过原因','不过原因','未过理由','过稿与否原因','已确认转写','已确认语音转写','评审语音转写（已确认）','原因原话']},
    M01:{仓代号:['仓库编码','仓库代号'],货主代号:['货主编码'],库存量:['实物库存'],可售量:['可售库存'],快照时间:['库存快照时间']},
    C03:{仓代号:['仓库编码','仓库代号'],SKU编码:['商家SKU编码'],检验批:['检验批号','验货批号'],
      实退量:['实退件数','实退数量'],实检量:['实检件数','实检数量'],可复架量:['可复架件数','可复架数量']},
    'S02.order':{供方代号:['供应商编码'],订量:['订购数量'],首诺日:['首次承诺日']},
    M03:{成本:['成本价']},
    S03:{料号:['物料编码','面辅料编码']},
    B01:{生效日:['生效日期'],失效日:['失效日期']},
    L02:{场次号:['直播场次ID'],过款序号:['过款顺序']}
  };
  const zoneNames={common:'业务资料',finance:'财务受限',ads:'投放受限',staff:'人事行政受限'};
  const zoneFor=id=>({M03:'finance',X01:'staff',L03:'ads',A02:'ads',A03:'ads'})[id]||'common';
  // 前五项沿用旧索引代码。类型供业务归组，角度只记录明确给出的信息，序号没有方向含义。
  const views=['正面平铺图','背面平铺图','设计细节图','模特上身正面','模特上身背面','正反面平铺合图','模特上身侧面','模特上身多视角','平铺图'];
  const photoKinds=['平铺图','模特上身多视角','设计细节图'];
  const photoOrder=[5,0,1,8,7,3,6,4,2].map(i=>views[i]);
  const maxPerStyle=6,detailLimit=2;
  const photoKind=v=>photoKinds[[0,0,2,1,1,0,1,1,0][views.indexOf(v)]]||'';
  // 同款按去重后的原图计数。没有必填角度，合图占一张，细节另受分类上限约束。
  function photoProblem(angles){
    const details=angles.filter(v=>v===views[2]).length;
    if(details>detailLimit)return '设计细节图已满 '+detailLimit+' 张';
    return angles.length>maxPerStyle?'款图已满 '+maxPerStyle+' 张':'';
  }
  const repeatable=v=>photoKind(v)===photoKinds[1]||v===photoKinds[2];
  const compatibleView=(a,b)=>a===b||!!photoKind(a)&&photoKind(a)===photoKind(b)&&[a,b].includes(photoKind(a));
  const exactView=(a,b)=>a===photoKind(a)?b:a;
  const legacyViews=['平铺正面','平铺反面','模特上身正面','模特上身反面'];
  const canonicalView=v=>views.includes(v)?v:legacyViews.includes(v)?views[[0,1,3,4][legacyViews.indexOf(v)]]:'';
  const legacyView=v=>legacyViews[[0,1,-1,2,3][views.indexOf(v)]]||'';
  const viewList=[
    ['平铺正','平铺正面','正面平铺','正平铺','平拍正面','平铺前面','平铺前片','flatfront'],
    ['平铺反','平铺背','平铺反面','平铺背面','反面平铺','背面平铺','反平铺','平拍反面','平拍背面','平铺后片','flatback'],
    ['设计细节','细节','款式细节','设计特写','设计局部','细节特写','局部特写','工艺特写','工艺细节','设计细节特写','款式细节特写','衣服细节','设计亮点','设计点细节','局部细节','detail','details','designdetail','closeup'],
    ['模特上身正面','模特正面上身','模特正面','上身正面','正面上身','正面模特','正面模特上身','模特正','modelfront'],
    ['模特上身反面','模特上身背面','模特反面上身','模特背面上身','模特反面','模特背面','上身反面','上身背面','反面上身','背面上身','反面模特','背面模特','反面模特上身','背面模特上身','模特反','模特背','modelback'],
    ['正反合','正背合','前后合','正反面合','正背面合','正面背面平铺','正面平铺反面平铺','正面平铺背面平铺','flatfrontback','flatlayfrontback','flatboth','frontbackflatlay'],
    ['上身侧面','侧面上身','模特侧面上身','侧面模特','模特上身侧面','模特上身侧身','模特上身侧','模特侧面','模特侧身','模特侧','模特侧视','模特上身侧视','模特上身斜侧面','模特斜侧面','上身侧身','modelside','modelprofile'],
    ['模特上身多视角','模特上身多角度','模特多角度','上身多视角','多视角上身','多角度上身','模特多视角','模特上身','上身','模特','真人上身','模特试穿','模特展示','模特穿搭','穿着效果','上身效果','modelview','model','onmodel','multiview','modelmultiview'],
    ['平铺','平拍','平铺展示','flat','flatlay']
  ];
  viewList[2].push('细节合集','设计细节合集','细节拼','设计细节拼','款式细节合集','细节组合','细节展示','刺绣特写','工艺局部','面料细节','细节放大','局部细节展示','细部特写');
  viewList[5].push('平铺正背合拍','平铺正反组合','正背合并','正反合并','正反组合','正反面组合','正反面同框','前后平铺组合');
  viewList[7].push('模特多视','实穿展示','上身展示','模特实拍','模特上身实拍','真人试穿','试穿上身');
  function viewFor(raw){
    const key=fold(raw).replace(/图片?|照片|相片|文件名|文件路径|本地路径|本地|[()【】._\-\/+、·&]/g,'').replace(/(?:第)?(?:0?[1-9]|[一二三四五六七八九])(?:张)?$/,'');
    if(/^(?:(?:平铺|平拍)(?:正反|正背|前后)|(?:正反|正背|前后)(?:面)?(?:平铺|平拍))(?:面)?(?:合|合一|合并|合集|同框|拼接|拼|合成|合在一起)?$/.test(key))return views[5];
    const i=viewList.findIndex(a=>a.includes(key));
    return views[i]||'';
  }
  const pictureTable=id=>id==='B02'||id==='D05';
  const rawTitle=/^(?:商品主图|商品图片|产品主图|产品图片|主图|货品图片|款图|款式图|商品图|产品图|设计稿图|图片|照片|封面图|主图图片|正面图|背面图|反面图|image|photo)(?:0?[1-9])?$/;
  const genericImage=label=>!!safeLabel(label)&&rawTitle.test(fold(label));
  const catalog={};
  for(const s of [...db.sources,db.sideTable]){
    const keys=s.id==='B02'?['SKU编码']:s.id==='D01'?s.key.split('+').slice(2):s.key.split('+').map(k=>k.split('（')[0]);
    catalog[s.id]={id:s.id,title:s.name,base:s.id,dept:s.group||'店铺对照',check:s.check,key:s.key,keys,
      grain:s.grain||'同平台和店铺的一条商品与平台 SKU 对照',
      req:s.required,fields:[...new Set([...s.required,...s.optional])],either:s.oneOf||[],
      defaults:db.fixed[s.id]||[],zone:s.zone||zoneFor(s.id),alias:db.aliases[s.id]||{},
      ...(s.localOnly?{localOnly:true,anchors:s.anchors}:{})};
  }
  // 本地款图清单与业务取数标准分开，原图、文件名与链接不进入普通字段。
  catalog.D05={id:'D05',base:'D05',title:'款式图片',dept:'设计开发',key:'款号',keys:['款号'],req:['款号'],
    grain:'同款最多 '+maxPerStyle+' 张，细节最多 '+detailLimit+' 张',check:'同款色码共用，空位可留空。正背可合可分。用原款号，图片可嵌表或另交原图。',fields:['款号'],
    either:[],defaults:[],zone:'common',alias:{款号:[...db.aliases.B02.款号,'款式编码','款式编号','款式货号','货号','款式号','style_no']}};
  // 桌面单品销售有自己的粒度，店铺编码不能映射为线下门店。
  const erpBase=['ERP来源','店铺','业务日','日期口径','SKU编码','观察日','销售口径确认'];
  const erpKeys=['ERP来源','店铺','业务日','日期口径','SKU编码','仓代号','渠道','观察日'];
  catalog['ERP-SKU']={id:'ERP-SKU',base:'ERP-SKU',title:'ERP 单品销售汇总',dept:'商品运营',
    check:'核实来源、店铺和 SKU。观察日按报表截至日填写。核清各列日期及净售定义后填“已核实”。',grain:'一来源、店铺、仓、SKU、业务日和观察版本',
    key:erpKeys.join('+'),keys:erpKeys,req:erpBase,zone:'common',either:[],defaults:['ERP来源','观察日','销售口径确认'],
    fields:[...erpBase,...'仓代号 款号 渠道 单位 销售日期 发货日期 支付日期 退货日期 退款日期 发货总量 赠品数量 销售件数 销售数量 净销售件数 净销售数量 支付件数 退款件数 退款数量 退货量'.split(' ')],
    localOnly:true,anchors:[['日期口径','店铺','SKU编码','业务日']],alias:{}};
  for(const [source,list] of Object.entries(db.reports)){
    for(const [base,s] of Object.entries(list)){
      const account=base==='M02'?'店铺':'账号代号';
      const id=s.api?base:source+'-'+base;
      const req=[...new Set(s.api?s.required:[account,...s.required,'统计口径'])];
      const fields=[...new Set([...req,...(s.api?s.optional:Object.keys(s.optional))])];
      catalog[id]={id,base,title:db.connectors.find(c=>c.id===source).name+' · '+s.name,dept:'经营报表',
        check:s.hint,key:s.key,keys:s.key.split('+'),grain:s.basis||s.name,req,fields,either:[],defaults:s.api?[]:[account],
        zone:zoneFor(base),alias:s.api?{}:{...s.columns,...s.optional},source,basis:s.basis||'',api:!!s.api};
    }
  }
  for(const s of Object.values(catalog)){
    s.aliases=Object.fromEntries(s.fields.map(k=>[k,[...new Set([k,...(s.alias[k]||[]),...(extras[s.id]?.[k]||[])].map(fold))]]));
    assert(s.fields.every(k=>db.fields[k])&&s.keys.every(k=>s.fields.includes(k)),'标准字段不完整 '+s.id);
  }
  function namesFor(s,headers){
    const names={...s.aliases};
    if(s.id==='R01'&&headers.includes('商品支付件数')&&headers.includes('商品退货件数')){
      names.净销售件数=[...names.净销售件数,'商品销售件数'];
    }
    if(s.id==='B02'){
      const pairs=[...db.profiles.slice(0,3).map(p=>p.sku),['i_id','sku_id'],['goods_no','spec_no']];
      if(headers.some(h=>names.SKU编码.includes(h)))names.款号=[...names.款号,'款式编码','款式编号','款式号'];
      for(const [a,b] of pairs){
        if(headers.includes(fold(a))&&headers.includes(fold(b))){
          names.款号=[...names.款号,fold(a)];
          names.SKU编码=[...names.SKU编码,fold(b)];
        }
      }
    }
    return names;
  }
  function headersOf(part,h){
    const c=part.data[h]?.c||[];
    return c.map(cell=>typeof cell==='string'?safeLabel(cell):'');
  }
  // 先查原始表头，再丢弃受限列。已识别的财务及人事汇总不能改选成普通资料。
  function exportBoundaries(part,h,labels,s){
    const headings=new Set(labels.filter(Boolean).map(fold)),errors=[];
    const hit=(t,k)=>catalog[t].aliases[k].some(x=>headings.has(x));
    for(const t of ['X02','X03','F01','F02','G01','M06']){
      const doc=catalog[t];
      if(doc.zone!==s.zone&&doc.anchors.some(keys=>keys.every(k=>hit(t,k)))){
        errors.push('出现'+zoneNames[doc.zone]+'表头，请单独导出对应报表，不能跨区改选');
        break;
      }
    }
    const personalDetail=/^(?:(?:候选人|应聘人|求职者|学员|员工|会员|顾客|客户|买家|收货人|收件人|用户|面试者|参训人|导购|店员|个人)(?:id|编号|编码|名称|姓名|手机号?|电话|账号|卡号|昵称|地址|工号|代码)?|姓名|姓名拼音|手机号?|联系方式|身份证(?:号码?)?|工号|收货地址|邮箱|订单号|订单编号|工资|薪资|身份证件号|简历id|(?:customer|user|member|employee|candidate)(?:name|id|number|email|mobile|phone)?|e-?mail|phone|mobile|shipping(?:name|street|address\d*|phone)|billing(?:name|street|address\d*|phone))$/;
    if(['X02','X03','I02','O02','R01','R02','R03','R04','E01'].includes(s.id)&&
       part.data[h].c.some(x=>typeof x==='string'&&personalDetail.test(fold(x).replace(/[_·\-（）()]/g,'')))){
      errors.push('请在原系统按岗位、门店或商品汇总后重新导出，不能使用个人或订单明细');
    }
    if(['C05','L05','C02'].includes(s.id)&&part.data[h].c.some(x=>typeof x==='string'&&
      (personalDetail.test(fold(x))||/聊天|会话内容|买家|收件|昵称|顾客姓名|客户名称|旺旺|微信号|订单号|身份证|手机号|电话号码|联系方式|录音|弹幕/.test(fold(x)))))
      errors.push('请只交匿名整理结果，去掉聊天、个人和订单明细');
    if(s.id==='C02'&&['草拟答复','线索','出现次数'].some(k=>hit('C05',k)))
      errors.push('待审问题不能作已审答复，请主管审核后单独整理 C02');
    if(s.id==='W01'&&!hit('W01','调拨数量')&&hit('W02','申请调拨总数'))errors.push('单头总数不能分摊到色码，请取调拨明细数量');
    if(s.id==='R01'&&headings.has('商品销售件数')&&!hit('R01','销售件数'))errors.push('商品销售件数可能已扣退货，请核实口径并按净售或正销明细导出');
    return errors;
  }
  function examplesFor(part,plan,labels,row){
    const s=catalog[plan.table],mapped=new Set(Object.values(plan.map));
    const blocked=s&&(s.zone!=='common'||exportBoundaries(part,plan.header,labels,s).length);
    return labels.map((name,i)=>{
      if(!name||!mapped.has(i)||!s)return '';
      if(blocked)return '受限列';
      const j=Object.keys(plan.map).find(k=>plan.map[k]===i);
      const line=row||part.data.slice(plan.header+1,plan.header+4).find(r=>r.c[i]!=null&&r.c[i]!=='');
      const v=line?.c[i];
      if(v==null)return '';
      if(plain(v))return typeof v.date==='string'?v.date:'回源检查';
      if(typeof v==='number'&&db.fields[j]?.type==='标识文本')return '数字型编号';
      if(unsafeValue(v,db.fields[j]?.type==='标识文本',j)||conflict(j,name,s))return '回源检查';
      return String(v).slice(0,42);
    });
  }
  function reasonLabel(name){
    const key=fold(name);
    if(['通过原因','通过理由'].includes(key))return '通过原因';
    if(['未过原因','未通过原因','不通过原因','不过原因','未过理由'].includes(key))return '未过原因';
  }
  function reasonPair(labels){
    const positions=key=>labels.map((v,i)=>reasonLabel(v)===key?i:-1).filter(i=>i>=0);
    const yes=positions('通过原因'),no=positions('未过原因');
    return yes.length===1&&no.length===1?[yes[0],no[0]]:null;
  }
  function columnIndexes(s,map,labels){
    return Object.entries(map).flatMap(([k,j])=>s.id==='D01'&&k==='原因'&&j===-1?reasonPair(labels)||[]:[j]);
  }
  function suggest(headers,s){
    const raw=headers.map(fold), aliases=namesFor(s,raw), map={},ambiguous=[];
    for(const k of s.fields){
      const found=raw.map((v,i)=>v&&aliases[k].includes(v)?i:-1).filter(j=>j>=0);
      if(found.length===1)map[k]=found[0];
      if(found.length>1){
        if(s.id==='D01'&&k==='原因'&&found.length===2&&reasonPair(headers))map[k]=-1;
        else ambiguous.push(k);
      }
    }
    const hits=s.req.filter(k=>own(map,k)||ambiguous.includes(k)).length;
    const need=s.req.filter(k=>!s.defaults.includes(k)&&!(s.basis&&k==='统计口径'));
    const core=need.filter(k=>own(map,k)||ambiguous.includes(k)).length;
    let score=hits*11+Object.keys(map).length*2+core/need.length*9;
    if(need.length===core)score+=13;
    if(s.either.length&&!s.either.some(k=>own(map,k)))score-=10;
    if(s.basis){
      const signature={'sycm-M02':'支付件数','compass-M02':'成交件数','compass-L01':'成交金额','qianchuan-L03':'消耗'}[s.id];
      if(!raw.some(k=>k.includes(signature))||s.id==='qianchuan-L03'&&!raw.some(k=>['计划id','广告计划id','广告id','素材id','账号代号'].includes(k)))score=-1;
      else if(s.base==='M02'&&raw.some(k=>catalog.E01.aliases.平台.includes(k)))score=-1;
      else if(!raw.includes('统计口径'))score+=8;
    }
    if(!s.source&&s.base==='M02'&&raw.includes('统计口径'))score+=14;
    if(core<2 && hits<3)score=-1;
    // 扩展表要求同表出现成组特征，避免把只有日期、款号的旧表误选成新资料。
    if(s.localOnly){
      const has=k=>own(map,k)||ambiguous.includes(k);
      if(s.id==='O01'&&has('海外地点')&&has('渠道可售')&&s.either.some(has)&&!has('当前现货')){
        score=41; // 缺当前值时请补列，不能拿待更新值代替。
      }else if(s.id==='R02'&&raw.includes('商品销售件数')&&has('SKU编码')&&has('门店代号')&&!raw.some(v=>catalog.R01.aliases.销售件数.includes(v))){
        // 可能是已扣退货的件数。只推荐表种，不代替用户选择净售列。
        score=Math.max(score,47);
      }else if(!s.anchors.some(set=>set.every(has)))score=-1;
      else if(score>=0){
        if(s.id==='R02'&&raw.some(v=>catalog.R01.aliases.销售件数.includes(v)))score=-1;
        else if(s.id==='W02'&&raw.some(v=>catalog.W01.aliases.SKU编码.includes(v)))score=-1;
        else if(s.id==='E01'&&has('平台')&&has('商品代号')&&has('商品访客数'))score+=40;
        else if(s.id==='E01'&&raw.some(k=>/支付件数|成交件数/.test(k)))score-=12;
        else if(need.length===core)score+=16;
      }
    }
    if(s.id==='D05'&&core===1&&(headers.length===1||headers.some(v=>tags.label(v)||viewFor(v)||/主图|款图|款式图|图片|照片/.test(v))||
      raw.every(k=>s.aliases.款号.includes(k)||['款名','款式名称','商品名称','品类','产品名称','款式名','款式品类','商品名','季节','波段'].includes(k)))){
      const skuFields=namesFor(catalog.B02,raw).SKU编码;
      score=raw.some(v=>skuFields.includes(v))?19:headers.some(viewFor)?49:19;
    }
    if(raw.includes('日期口径')&&raw.includes('sku编码')&&raw.includes('店铺')){
      if(s.id==='ERP-SKU')score=200;
      else if(['R01','R02','M02'].includes(s.id))score=-1;
    }
    return {map,ambiguous,score};
  }
  function auto(part,h,forced){
    let top=-1, table='', map={}, amb=[], header=h??0;
    const candidates=part.locked?[catalog[part.locked]]:forced!==undefined?[catalog[forced]]:Object.values(catalog);
    for(let i=h??0;i<(h===undefined?Math.min(12,part.data.length-1):h+1);i++){
      const headers=headersOf(part,i);
      for(const s of candidates){
        if(!s)continue;
        const a=suggest(headers,s);
        if(a.score>top||forced!==undefined||part.locked){
          top=a.score;table=s.id;map=a.map;amb=a.ambiguous;header=i;
          if(part.locked)break;
        }
      }
      if(part.locked)break;
    }
    const photos={};
    if(pictureTable(table)&&!part.locked)headersOf(part,header).forEach((label,j)=>{
      const view=viewFor(label);if(view)photos[j]=view;
    });
    const origin=part.layout?.type==='sizes'?'订货横表按原尺码列展开':part.layout?.type==='ledger'?'合并借贷双层表头':'';
    return {use:!part.evidenceOnly,table,header,map,fixed:{},amb,photos,...(origin?{origin}:{})};
  }
  function defaults(parts){return Object.fromEntries(parts.map(p=>[p.id,auto(p)]))}
  function codeOk(t){return typeof t==='string' && idPattern.test(t)&&!unsafeValue(t,true)}
  function context(s){
    const day=kit.stamp(String(s?.day||''));
    assert(day&&day.length===10&&day===s.day,'请选择本批次的截止日。');
    assert(typeof s.scope==='string'&&/^[\p{L}\d_-]{1,32}$/u.test(s.scope)&&!unsafeValue(s.scope,true),'批次代号用 1 至 32 个汉字、字母、数字、短横或下划线。');
  }
  function conflict(k,name,s) {
    const n=fold(name);
    if(!n)return '此列未命名或涉及个人资料';
    if(price.test(n)&&(s.zone!=='finance'||!['成本','净收入','渠道费'].includes(k)))return '经营敏感列应在财务受限表处理';
    if(aggregateHeads.has(n)&&!s.aliases[k]?.includes(n))return '汇总或生产单据列不能改作其他字段';
    if(k==='当前现货'&&/new|新值|新\)|可售|available|incoming|committed/.test(n))return '只取现货当前值，不能用改库存的新值或可售量';
    if(k==='渠道可售'&&/unavailable|不可售/.test(n))return '可售与不可售必须分开';
    if(k==='可售量'&&/实际可用数|可用库存|available_num|totalavailablestock/.test(n))return '实际可用与可售量分开';
    if(k==='调拨数量'&&catalog.W02.aliases.申请调拨总数.includes(n))return '整单调拨总量不能作为色码数量';
    if(k==='销售件数'&&/商品销售件数|净销|净售|退货/.test(n))return '不能把已扣退货的数量作为正售件数';
    if(k==='净销售件数'&&/退货|销售数量|正售|正销|支付件数/.test(n)&&!s.aliases[k]?.includes(n))return '请核实净售口径';
    if(k==='件数'&&/笔数|订单数|人数|人次|单量|次数|金额|访客/.test(n))return '请用商品件数，不能用订单或人数';
    if((k==='观看人数'&&/人次|次数/.test(n))||(k==='观看人次'&&/人数/.test(n)))return '观看人数与人次要分开';
    if(db.fields[k]?.type==='十进制金额'&&/万|千元|角|分(?:\)|$)|美金|美元|%|率$|件数|订单数|笔数/.test(n))return '请使用正确的金额单位';
    if(s.id==='sycm-M02'&&/成交件数|成交金额/.test(n)||s.id==='compass-M02'&&/支付件数|支付金额/.test(n))return '请核实是否选择了对应的平台和统计口径';
    if(['SKU编码','款号','商品代号','平台SKU'].includes(k)&&/单号|人员|姓名|电话|地址|邮箱|金额|数量|条码|原规格|规格名称/.test(n))return '请使用原始编号列';
    if(k==='可售量'&&/实物库存/.test(n))return '不能把实物库存当可售量';
    return '';
  }
  function verify(part,p){
    if(!p||typeof p.use!=='boolean')return ['请确认是否使用本表'];
    if(!p.use)return [];
    if(part.evidenceOnly)return ['对账辅助页仅供核对，不能导入为业务明细'];
    if(!Number.isInteger(p.header)||p.header<0||p.header>=Math.min(12,part.data.length-1))return ['请选择表头行并保留至少一条记录'];
    const s=own(catalog,p.table)?catalog[p.table]:null;
    if(!s)return ['请选择资料类型'];
    if(part.locked&&(part.locked!==s.id||p.header!==0))return [part.layout?'横表展开后不能改换资料类型':'上游批次禁止改换口径'];
    if(!plain(p.map)||!plain(p.fixed))return ['映射规则无效'];
    const labels=headersOf(part,p.header),errors=exportBoundaries(part,p.header,labels,s);
    if(s.id==='R02'&&labels.some(x=>fold(x)==='商品销售件数')&&!own(p.map,'净销售件数'))errors.push('请核实商品销售件数已扣退货后选作净销售件数');
    if(s.id==='W02'&&labels.some(x=>catalog.W01.aliases.SKU编码.includes(fold(x))))errors.push('调拨主表含色码列，请选明确的调拨明细或单独导出单头');
    if(s.id==='R02'&&labels.some(x=>catalog.R01.aliases.销售件数.includes(fold(x))))errors.push('销退分列时请选择门店商品销退，不能重复扣退货');
    if(p.confirm)errors.push('请确认建议的列对应和规格拆分');
    const all=[...Object.keys(p.map),...Object.keys(p.fixed)];
    if(new Set(all).size!==all.length)errors.push('同一字段只能选择原列或整表固定值之一');
    const used=columnIndexes(s,p.map,labels);
    if(p.photos!==undefined&&!plain(p.photos))errors.push('图片列对应无效');
    else for(const [key,view] of Object.entries(p.photos||{})){
      const j=Number(key);
      if(!pictureTable(s.id)||part.locked||!/^(0|[1-9]\d?)$/.test(key)||!labels[j]||price.test(fold(labels[j]))||!canonicalView(view))
        errors.push('图片对应规则无效，请检查原表或重新导入本批资料');
      used.push(j);
    }
    if(new Set(used).size!==used.length)errors.push('一列不能重复用于多个目标字段');
    for(const [k,j] of Object.entries(p.map)){
      if(part.derived&&j>=part.derived.at&&(part.derived.h!==p.header||s.id!=='B02'||k!==(j===part.derived.at?'颜色':'尺码')))errors.push('拆分列只用于本表的颜色或尺码');
      if(s.id==='D01'&&k==='原因'&&j===-1&&reasonPair(labels))continue;
      if(!s.fields.includes(k)||!Number.isInteger(j)||!labels[j]) {errors.push('映射已过期或包含隔离列');continue}
      const msg=conflict(k,labels[j],s);
      if(msg)errors.push(k+' · '+msg);
    }
    for(const [k,v] of Object.entries(p.fixed)){
      if(!s.defaults.includes(k)||typeof v!=='string'||!v.trim()||v.trim()!==v||v.length>64||unsafeValue(v,true))errors.push('整表固定值无效，请用不含个人信息的代号或单位');
      if(s.basis&&!codeOk(v))errors.push('渠道账号请使用字母开头的内部代号');
      const original=suggest(labels,s);
      if(s.fields.includes(k)&&(original.map[k]!==undefined||original.ambiguous.includes(k)))errors.push(k+'已有原列，不能用固定值覆盖');
    }
    if(part.locked){
      const initial=auto(part);
      if(!Object.keys(initial.map).every(k=>p.map[k]===initial.map[k])||Object.keys(initial.map).length!==Object.keys(p.map).length||!part.layout&&Object.keys(p.fixed).length)errors.push(part.layout?'订货横表的原列映射不可覆盖':'上游原始列映射不可覆盖');
    }
    for(const k of s.req){
      if(s.basis&&k==='统计口径')continue;
      if(!all.includes(k))errors.push('待选 · '+k);
    }
    if(s.either.length&&!s.either.some(k=>all.includes(k)))errors.push('待选 · '+s.either.join('或'));
    if(s.basis&&own(p.map,'统计口径')&&!part.locked)errors.push('渠道报表已固定口径，请改用对应的标准表或取消该列映射');
    if(p.amb?.some(k=>s.fields.includes(k)&&!all.includes(k)))errors.push('请确认多义列 · '+p.amb.filter(k=>!all.includes(k)).join('、'));
    return [...new Set(errors)];
  }
  // 工作台可先看缺列的普通资料。只放行缺字段本身，逐行校验、规则保存及其他入口依然严格。
  function missingForReview(part,p,errors=verify(part,p)){
    const s=catalog[p?.table];
    if(!errors.length||!p?.use||s?.zone!=='common'||part.locked||part.upstream||part.evidenceOnly||
       p.confirm||!errors.every(x=>x.startsWith('待选 · ')))return [];
    if(!Object.keys(p.map).length&&!(pictureTable(s.id)&&part.pics?.length))return [];
    return errors.map(x=>x.slice('待选 · '.length));
  }
  return {missingForReview,brandFields,brandField,brandProof,proofHash,parseNamedSpec,needsItemReview,tags,recordKeys:kit.recordKeys,reviewDay:kit.reviewDay,approvedAnswer:kit.approvedAnswer,reasonLabel,assert,plain,own,fold,compact,unsafeValue,unsafeNote,hasPrivate,safeLabel,codeOk,context,headersOf,examplesFor,
    views,photoKinds,photoOrder,photoKind,maxPerStyle,detailLimit,photoProblem,repeatable,compatibleView,exactView,viewFor,canonicalView,legacyView,pictureTable,genericImage,catalog,zoneNames,defaults,auto,suggest,conflict,verify,reasonPair,columnIndexes};
}
if(typeof module!=='undefined')module.exports={makeCatalog,parseNamedSpec};
