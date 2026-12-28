'use strict';
// 工作台只理解用户主动提交的短句。表头、图片名、单元格和模型输出都不能触发操作。
function makeDeskAssistant(){
  const capabilities={
    summary:'整理这批资料',issues:'查需要核对的记录',unbound:'查未配款',missing:'找缺图的款',duplicates:'查重复记录',
    tags:'看款式打标',journey:'查看款式历程',reviews:'看过稿记录',cards:'按款看图',evidence:'核对配款依据',delivery:'查看导出结果',columns:'核对字段',
    progress:'保存或恢复进度',officeGuide:'了解办公表授权取数',photoGuide:'了解交图方式',goodsGuide:'分清款号和货号',templates:'找交图模板',departments:'看部门导出清单',sample:'试用示例',help:'看看能做什么'
  };
  // 完整短句用于中文语义近邻，只有用户再次选中建议才会继续。
  const anchors={
    issues:['找出有问题的数据','哪些记录需要我处理','还有什么错漏要核实','还差什么没填好'],
    unbound:['哪些记录没有对应到款号','找出归属不明的商品'],
    missing:['哪几件衣服还没拍照','列出没有图片的商品','找还没交产品图的款式','给摄影师准备还要拍摄的款式名单'],
    duplicates:['查找重复记录','哪些行被合并了','内容录了两遍'],
    tags:['给衣服打标签','还有哪些款要选角色和特征'],
    journey:['查看款式历程','核对交期变更','复盘品牌经验'],
    reviews:['设计稿没通过的理由','查看评审意见和修改记录'],
    cards:['我要看这个款的图片','查款式档案和尺码'],
    delivery:['把结果做成表格','整理好的文件在哪儿下载'],
    columns:['原表的列应该怎么选','帮我对一下表头'],
    progress:['没做完想下次接着做','如何恢复以前的工作'],
    templates:['有空白的交图表格吗','给我收集款图的模板'],
    departments:['要各个部门交哪些资料','不同岗位该导出哪些表']
  };
  // 岗位和软件只用来查内置清单，绝不从岗位推断文件权限或口径。
  function guide(s){
    const jobs=[
      ['技术版样',/版师|纸样|版样|板房|版房|工艺单|技术中心|技术与版样|打样|封样|放码|档差/,{T02:/放码|档差/}],
      ['生产质量',/生产与?质量|生产进度|生产订单|委外进度|质检|品控|验货单|报工|工序|mes\b|qms\b/,{Q03:/工序|报工/,Q01:/生产进度|生产订单|委外进度|mes\b/}],
      ['客服售后',/客服|售后|高频问题/,{C05:/高频问题/}],['直播投放',/直播|主播|场控|投放|千川|讲解要点/,{L05:/讲解要点/}],
      ['多品牌海外',/多品牌|海外|跨境|shopify/,{O02:/销售|净售|sales/}],
      ['数字化与信息',/数字化|信息部|信息技术|信息中心|(?<![a-z0-9])it(?![a-z0-9])|数据中台|同步任务|dataworks|crm|会员经营/,{I02:/crm|会员/}],
      ['经营管理',/总经办|经营管理|经营目标|产销协同|s&op|项目督办|项目里程碑/,{G02:/产销协同|s&op/,G03:/督办|里程碑/}],
      ['人事行政',/人事|行政|人力资源|招聘|培训|北森|(?<![a-z0-9])hr(?![a-z0-9])/,{X03:/培训/,X02:/招聘|北森/}],
      ['仓储物流',/仓库|仓储|物流|云仓|调拨|wms/,{W02:/调拨.{0,6}汇总|汇总.{0,6}调拨/,W01:/调拨/}],
      ['线下零售',/门店|线下|(?<!新)零售|有赞|银豹|pos机|自提/,{R04:/银豹|服装销售统计/,R03:/自提|履约/,R02:/净售|净销售/}],
      ['设计开发',/设计|花型|趋势|色彩|图案|面料企划/,{D06:/花型|趋势|色彩|图案|面料企划/}],
      ['生产采购',/生产|采购|跟单|外协|工厂|供应链|供应商|备料|物料需求|pmc/,{S05:/备料|物料需求|pmc/}],
      ['商品运营',/otb|订货会|企划|波段|商品部|商品岗|商品专员|商品运营|买手/,{M06:/otb/,M07:/订货会/,M05:/企划|波段/}],
      ['财务',/财务|会计|出纳|预算|科目余额|总账|用友|金蝶/,{F02:/科目余额|总账/,F01:/预算/}],
      ['电商新零售',/电商|新零售|天猫|抖店|抖音|京麦|京东|唯品会|生意参谋/],
      ['商品运营',/运营/]
    ];
    const vendor=/聚水潭/.test(s)?'jst':/快麦/.test(s)?'km':/旺店通/.test(s)?'wdt':/没有erp|没上erp|不用erp|只有wps|只有excel/.test(s)?'generic':'';
    const matches=jobs.filter(([,re])=>re.test(s));
    const depts=[...new Set(matches.map(([k])=>k))];
    const wants=/要什么|要哪些|要哪张|需[要不]|导哪|导什么|要交|要给|怎么导|先导|导出.{0,6}(?:什么|哪|资料|清单)|交(?:哪|什么)|从哪|准备|要做啥|做什么|做啥|怎么开始|怎么用|第一步|第一张表|先做|怎么取|去哪里|清单|怎么整理|拿哪|拿什么|要提[供交]|收集/.test(s);
    const simple=depts.some(k=>s===k||s===k+'中心')||/^(?:(?:我是|我们是|我做|公司用|用|我用|我们用|只用))?(?:聚水潭|快麦|旺店通|设计(?:开发|师)?|企划|运营|商品运营|电商运营|商品|客服|售后|采购|生产|跟单|直播(?:投放)?|仓储|仓库|物流|财务|人事|行政|hr|it|版房|板房|技术版样|总经办|质检|海外|数字化|门店|线下零售|电商|电商与新零售|多品牌与海外|技术与版样|生产与质量|供应链采购|商品企划与运营|shopify|有赞|银豹|crm|otb|放码|调拨|订货会)(?:部门|部|岗|的)?[?。！!]*$/.test(s);
    const first=/没(?:有)?(?:自有|自己的)?工厂|没(?:有|上)erp|只有wps|只有excel|第一次.{0,5}(?:用|开始)|新手.{0,5}开始|从哪(?:里|儿)?(?:开始|入手)|先导哪张/.test(s);
    if(!simple&&!first&&!(wants&&(depts.length||vendor||/erp|部门|岗位|导哪|什么表|什么资料/.test(s))))return null;
    const unclear=depts.length>1&&/和|还有|以及|、|或/.test(s)||!depts.length&&!vendor&&!first&&/我是|岗位|部门/.test(s);
    if(unclear)return {kind:'departments',dept:'',vendor};
    const dept=depts[0]||'商品运营';
    if(dept==='商品运营'&&s.includes('商品企划与运营')&&!/波段|品类|预算|订货会/.test(s))
      return {kind:'departments',dept,vendor,report:'B02'};
    const report=Object.entries(matches[0]?.[2]||{}).find(([,re])=>re.test(s))?.[0];
    return {kind:'departments',dept,vendor,...(dept&&report?{report}:{})};
  }
  function interpret(input){
    const raw=String(input??'').normalize('NFKC').trim();
    if(!raw)return {kind:'help'};
    if(raw.length>200||/[\t\n\r]/.test(raw))return {kind:'table'};
    const s=raw.toLowerCase().replace(/\s+/g,'');
    if(/(?:https?:|www\.|[<>@]|密码|口令|密钥|手机号|电话|身份证|收货地址|买家|薪资|工资|验证码|cookie|token|secret|password|[\x00-\x1f]|(?:^|\D)1[3-9]\d{9}(?:\D|$))/.test(s))return {kind:'private'};
    if(/(?:删除|清空|发到|发给|发往|发送|上传|外发|联网|(?<!企业)微信|邮件|改写|覆盖|执行命令|把.+(?:改成|设为|改为|标成|标为|认定为)|(?:选为|定为|设置成|设为|标为|改成|改为)(?:利润|引流|动销|基础|质感|图案|结构)款|批量修改|自动(?:确认|通过|批准|决定)|全部(?:确认|批准)|都(?:设为|改为|标为)|[;]|^=|^(?:cmd|powershell|node|python)\b)/.test(s))return {kind:'unsupported'};
    if(/^(?:取消|停下|不用了|算了|不了|停)[!。?]*$|(?:不要|不用|别|取消|禁止|先不|不想|暂不)(?:再|帮我|自动|给我|把|直接|去|做|生成|清洗|下载|导出|查|看|找|打|保存|处理|整理|确认|补|改|选|用|跑|试)/.test(s))return {kind:'stop'};
    if(/飞书|钉钉|企业微信|企微|办公表|办公取数|mcp/.test(s)&&/连接|接入|登录|读取|拉取|获取|授权|直接导入|批量取|对接|同步|办公取数|mcp/.test(s)&&!/聊天|消息|通讯录|抓取|全盘|口令|附件/.test(s))return {kind:'officeGuide'};
    if(/企业微信|企微/.test(s)&&/聊天|消息|通讯录|抓取|附件/.test(s))return {kind:'unsupported'};
    const sample=/示例|演示|样例|例子|用案例|试一遍|试试看|先体验|练习一下|(?:试试|试用|演练).{0,4}(?:单款复盘|款式复盘)|单款复盘演练/.test(s);
    const follow=/这[一件个]*款|该款|它的|这一件|刚才那款|这件|这一款|上面那款|这个款/.test(s);
    const broad=/整批|全批|这批|本批|汇总|所有|全部|哪些|哪几|哪一款/.test(s);
    const move=/下(?:一)?款|下一件/.test(s)?1:/上(?:一)?款|上一件/.test(s)?-1:0;
    const quoted=raw.match(/(?:款号|款式|编号|sku(?:编码)?)?\s*[「“"'【]([^“”「」"'【】]{1,60})[」”"'】]/i)?.[1];
    // 只抽取明确编号。相似命中仅供查看，永远不作业务配款依据。
    const numbered=raw.replace(/第\s*\d+\s*版|\d+\s*(?:个|件|张|批|次|款式|行|条|份|天|列|万行)/g,'');
    const terms=numbered.match(/[a-z\d][a-z\d_.\/-]{0,79}/gi)||[];
    const codes=terms.map(x=>x.replace(/[.\/-]+$/,'')).filter(x=>
      !/^(?:sku|excel|xlsx?|csv|zip|wps|ai|json|[vV]\d{1,2}|html|erp|demo|pdf|ok|spu|s|m|l|xl)$/i.test(x)&&
      (/\d/.test(x)||terms.length===1&&(/^[a-z]{2,}$/i.test(raw)||/款号|编码|查|货号|搜索/.test(s))));
    const marked=raw.match(/(?:查找|查询|查|找|看|搜索)\s*(?:款号|sku(?:编码)?|货号)\s*(?:为|是|[:#])?\s*([\u3400-\u9fffa-z0-9][\u3400-\u9fffa-z0-9_.\/-]{0,59})[?。!]?$/i)?.[1];
    const code=quoted||(marked&&!/评审|过稿|照片|图|细节|颜色|尺码|原因|的|问题|有没有|怎么|为什|多少|历程|复盘|交期|首诺|货期/.test(marked)?marked:'')||codes[0]||'';
    const more=!quoted&&codes.length>1&&new Set(codes).size>1;
    const out=kind=>({kind,...(broad?{broad:true}:{}),...(sample?{sample:true}:{}),...(code?{code}:{}),...(follow?{follow:true}:{}),...(move?{move}:{})});
    if(/(?:图|照|拍).{0,8}(?:最多|几张|张数|角度|怎么交|怎么(?:起名|命名|放|传)|格式|文件名|能合|可[以否]合|合在一起|能不能合|必填|必须交|必须传)|(?:一款|每款|需[要不]|可以放|最多|至少|怎么交|怎样交|图片怎么|需要几).{0,7}(?:张图|张照|款图|平铺图|上身照)|交图要求|图片命名|正反面.{0,5}(?:合图|合一|分开)|(?:只|没有|没带)(?:有)?(?:图片|款图)(?:可以|能|怎么(?:办|导))/.test(s)&&
      !/这款|哪个款|本批|这批|哪些|哪几|查|缺图|帮我找|已配|有几张|多少张/.test(s)&&!code)return out('photoGuide');
    if(/只有货号|没有款号|没款号|货号.{0,5}(?:是款号|和款号|当款号|算款号|是什么|怎么选|怎么填|能用|能不能)|款号.{0,4}(?:和货号|是什么|怎么填)|sku(?:是|和)款号/.test(s))return out('goodsGuide');
    const how=guide(s);
    if(how&&!/过稿|审稿|评审原因|细节图|复核标签|查询|查款|利润率|销量|预测|补货量|退货率|打标|要我确认|我需要核对/.test(s))return how;
    if(/利润率|毛利|销售额|净利|手价|销量|卖得|退货率|投产比|成本|工资|总金额|营收|预测|推荐补单|补货量|爆款|改价|调用接口|下单|利润多少|给.*定价|生成图片|生成款图|帮我设计/.test(s))return {kind:'outside'};
    const businessProgress=/(?:生产|大货|打样|样衣|采购|交期|货期|出货|发货|委外|工厂|做货|质检)进度/.test(s);
    if(businessProgress&&(code||follow||/查|看|跟踪|追踪|状态/.test(s)))
      return more?{kind:'multiple'}:{...out('journey'),tab:'all',topic:'production'};
    if(/款式历程|款式复盘|单款复盘|品牌经验|过稿复盘|复盘评审|业务模式|(?:交期|货期)(?:核对|变更|修订|改了|改到|是|记录)|核对(?:交期|货期)|首诺|原承诺日|预计到货日|到货记录|验收记录|合格了多少|追溯转款/.test(s))
      return more?{kind:'multiple'}:{...out('journey'),tab:/首诺|交期|货期|原承诺日|到货|验收记录|合格了多少/.test(s)?'plan':/品牌经验|评审|过稿|单款复盘/.test(s)?'review':'all'};
    if(/模板|空白表|交图规范|怎么交图/.test(s)&&!/缺图|补图/.test(s))return out('templates');
    if(/部门|岗位|取数清单|导出清单|下载清单|准备哪些|给我什么表|导什么|导哪些|要什么表/.test(s))return out('departments');
    if(!businessProgress&&!code&&/(?:核对|打标|工作|本批|上次|保存|恢复)?进度|下次|继续上次|恢复上次|接着做|接着上次|还没做完|没做完/.test(s))return out('progress');
    if(/表头|列名|对应哪列|来源列|列规则|哪一列|核对字段|货号是|哪列|缺什么字段|列怎么|列对应/.test(s))return out('columns');
    const category=/上身|模特/.test(s)?'模特上身多视角':/平铺/.test(s)?'平铺图':/细节|特写/.test(s)?'设计细节图':'';
    if(more)return {kind:'multiple'};
    const labels=[...new Set(s.match(/引流款|动销款|利润款|基础款|图案款|结构款|质感款/g)||[])];
    const hasReview=follow&&/还要改哪里|还有什么要改/.test(s)||/评审|过稿|审稿|退稿|改稿|改版|否决|没过|未过|不过的|未通过|没通过|不通过|通过原因|通过理由|为什么通过|通过了|审核意见|改后再看|驳回|被毙|没选上|差在哪|过了没|原因呢|理由呢|哪版过|为什么过|过没过|(?:^|[^a-z0-9])v\d{1,2}(?:呢|的意见|版|[?。!])?$|第[一二两三四五六七八九十0-9]+版/.test(s);
    const missingPhoto=/(?:缺|无|少|补|漏|未(?:交|拍|配|有|上传|提供|匹配)|没(?:收到|拍|交|传|配|有|带)?)(?!通过|过稿|选上|打标).{0,10}(?:款图|平铺图|上身图|细节图|产品图|商品图|主图|原图|实拍图|图(?!案)|照片|拍照)|(?:款图|平铺图|上身图|细节图|图(?!案)|照片).{0,7}(?:不齐|缺|没交|未交|没有|缺失|没配|未提供)|还没拍|交齐.{0,5}图(?!案)/.test(s);
    if(missingPhoto){
      if(hasReview||labels.length)return {...out('missing'),category,...(labels.length?{labels}:{}),...(hasReview?{withReviews:true}:{}),unsupportedCombo:true};
      if(!broad&&(follow||code||move||category&&/有没有|有吗/.test(s)))return {...out('cards'),category};
      return {...out('missing'),category};
    }
    if(/配款依据|配款证据|匹配依据|绑定依据|根据什么配|依据什么配|怎么(?:关联|配上|匹配|绑定|配的|对应)|为什么(?:配到|配给|配上|归到|绑到)|怎么知道.{0,7}款|查配款|关联了|对应了哪些表|关联哪些表|哪些表.{0,4}这款|配到哪款|配到哪一款|属于哪一款|这(?:一)?行(?:怎么|为什么|对应|属于|没配)/.test(s))
      return {...out('evidence'),row:/这(?:一)?[行条]|当前(?:行|记录)/.test(s)};
    if(/未配款|没配款|配不[上到]|找不到款|没[关绑]联|没(?:有)?(?:对|配|匹配|绑|挂|关|归属).{0,8}款|匹配不上|未绑定|未匹配|没匹配|未关联|没有对应|没对上|没绑|没挂上/.test(s))return out('unbound');
    if(/重复|查重|去重了|录了两遍|折叠|重了几|合并了/.test(s))return out('duplicates');
    if(hasReview){
      const verdict=/改后再看|改稿|改版/.test(s)?'revise':/不通过/.test(s)?'rejected':/未通过|没通过|未过|没过|不过|否决|驳回|退稿|被毙|没选上/.test(s)?'negative':
        /已通过|通过了|通过的|为什么通过|通过原因|通过理由/.test(s)?'passed':'';
      const edition=s.match(/(?:^|[^a-z0-9])v(\d{1,2})(?![a-z0-9])/)?.[1]||s.match(/第([一二三四五六七八九十]|\d{1,2})版/)?.[1];
      const index=' 一二三四五六七八九十'.indexOf(edition);
      return {...out('reviews'),verdict,...(labels.length?{labels}:{}),...(code&&/开发号/.test(s)?{development:true}:{}),...(edition?{edition:'v'+(index>0?index:edition)}:{})};
    }
    if(/标签|打标|补标|待标|标注|角色|款式特征|识别特征|辨认特征|引流款|动销款|利润款|基础款|图案款|结构款|质感款/.test(s)){
      if((code||follow||move)&&!/打标|补标|标注|开始核|我要选/.test(s))return {...out('cards'),tags:true};
      const missingRole=/(?:缺|没|未|待补|不确定).{0,6}角色|角色.{0,4}待补/.test(s);
      return {...out('tags'),labels,missingRole,open:!(labels.length||missingRole||/(?:还|哪些|几|多少|什么|怎么|如何|有没有|能否|可以吗|[?])/.test(s))};
    }
    if(/待核|待办|异常|核对这批|继续处理|要处理什么|处理哪些|还要处理|要改什么|还有什么要改|哪些没弄好|出错|哪[里儿]错|错误|什么错|问题|不对|错了|不合格|有毛病|需要我|待确认|先处理|下一步|哪些需要|缺陷|怎么做|怎么办|差什么|卡在|哪里有错|查错|哪些要|还要做|待处理|要我|剩下|还剩|还差啥|漏填|需要人来|有什么要|还差什么/.test(s))return out('issues');
    if(/导出|下载|交付|打包|生成(?:一份)?(?:excel|结果)|给我(?:一份)?(?:excel|结果)|保存结果|做成表格|拿结果|出表/.test(s))
      return {...out('delivery'),format:/zip|资料包|打包/.test(s)?'zip':'xlsx'};
    if(/怎么用|新手|开始用|你会|能做什么|能干什么|帮助|教我|^你好|^hello|^help$/.test(s))return out('help');
    if(!code&&!follow&&!move&&/(?:所有|本批|全部|有哪些|哪些|列出|给我).{0,5}(?:款号|货号|款式)(?:清单|列表|目录|一览|呢)?[?。!]*$/.test(s))
      return {...out('cards'),list:true};
    if(/清洗|整理|导入|处理这批|总结|概[况览]|汇总|统计|多少(?:条|行|款|张|个)|有几(?:件|款|行|条|张)|配款率|匹配率|绑定率|绑定款|按款号|自动配|对账|配好了|数据质量|是否可用|合并表|按款整理|匹配图片|^配图$|^配款$/.test(s)&&!code&&!move&&!follow)
      return out('summary');
    if(move||follow||code||/看图|款图|上身|平铺|细节|图片|照片|找款|查款|sku|款式档案|款号|尺码|颜色|色码/.test(s)){
      return {...out('cards'),category,skus:/sku|色码|规格编码/.test(s)};
    }
    if(sample)return {kind:'sample',sample:true};
    if(/自动|开始|^继续$|^试试$|^可以$|确认/.test(s))return out('summary');
    return {kind:'unknown'};
  }
  function followChoice(text){
    const s=String(text??'').trim().normalize('NFKC').replace(/\s+/g,'');
    if(/^(?:嗯|好的?|对的?|是的?|继续|可以|就这个|就这么做|是,?继续|没错)[!。]?$/.test(s))return 'yes';
    const choice=s.match(/^(?:请|麻烦)?(?:先)?(?:帮我)?(?:打开|看|选|看看|查|查看|核对)?第([一二两三四五六1-6])(?:个|件|条|组|款|项|条记录|个款|款衣服)(?:呢|吧|的)?[?。!]?$/);
    if(!choice)return null;
    const v=choice[1];
    return (Number(v)||' 一二三四五六'.indexOf(v.replace('两','二')))-1;
  }
  function suggest(ranked){
    if(!Array.isArray(ranked))return '';
    const safe=ranked.filter(x=>Array.isArray(x)&&Object.hasOwn(anchors,x[0])&&Number.isFinite(x[1]))
      .sort((a,b)=>b[1]-a[1]);
    return safe[0]?.[1]>=.63&&safe[0][1]-(safe[1]?.[1]||0)>=.024?safe[0][0]:'';
  }
  function verdictMatches(result,filter){
    if(!filter)return true;
    if(filter==='passed')return result==='通过';
    if(filter==='rejected')return result==='不通过';
    if(filter==='revise')return result==='改后再看';
    return ['改后再看','不通过'].includes(result);
  }
  // “货号”不是固定的款号别名。只给唯一、未占用的普通商品色码列提供人工确认入口。
  function goodsColumn(labels,plan){
    if(plan?.table!=='B02'||!plan.use||Object.hasOwn(plan.map,'款号')||Object.hasOwn(plan.fixed,'款号')||plan.amb?.includes('款号'))return -1;
    const columns=labels.flatMap((v,j)=>String(v).trim()==='货号'?[j]:[]);
    if(columns.length!==1)return -1;
    const j=columns[0];
    return Object.values(plan.map).includes(j)||plan.photos?.[j]?-1:j;
  }
  const categories=['平铺图','设计细节图','模特上身多视角'];
  function hasNoImage(card,category=''){
    if(card.图片状态==='待核')return false;
    if(category)return categories.includes(category)&&!card.图片?.some(p=>p.图片类型===category);
    return card.图片状态==='缺图'||(!card.图片状态&&!card.图片?.length);
  }
  const verdictLabels={negative:'未通过（改后再看 / 不通过）',rejected:'不通过',revise:'改后再看',passed:'通过'};
  const roleSet=new Set(['引流款','动销款','利润款']);
  function filterReviews(result,task,tagEdits=new Map(),tagsApi=null,card=null){
    const development=task.development&&task.code;
    const events=card?card.评审.map(e=>({...e,款号:card.款号})):
      result.rows.filter(r=>r.zone==='common'&&r.table==='D01'&&r.status==='ok'&&!r.frozen&&!r.redacted&&(!development||r.values.开发号===development))
        .map(r=>({评审阶段:r.values.评审阶段,评审岗位:r.values.评审岗位,颜色:r.values.颜色,版次:r.values.版次,时间:r.values.评审时间,结果:r.values.结果,原因:r.values.原因,证据:r.id,款号:r.link?.款号,开发号:r.values.开发号}));
    const byVerdict=events.filter(e=>verdictMatches(e.结果,task.verdict)&&(!task.edition||String(e.版次).toLowerCase()===task.edition));
    const conditions=[];
    if(task.verdict)conditions.push('评审：'+(verdictLabels[task.verdict]||task.verdict));
    if(task.edition)conditions.push('版次：'+task.edition.toUpperCase());
    if(!task.labels?.length)return {status:'ok',events,matched:byVerdict,conditions,gaps:[]};
    if(task.labels.length>1){
      return {status:'ambiguous',events,matched:[],conditions:[...conditions,'标签：'+task.labels.join('、')],gaps:[],
        reason:'同时包含多个标签条件（'+task.labels.join('、')+'）与评审条件，未猜测“同时满足”还是“任一满足”。请拆开查询。',
        split:['先查「未通过的评审」',...task.labels.map(l=>'或查「哪些是'+l+'」')]};
    }
    const target=task.labels[0],isRole=roleSet.has(target);
    conditions.push('正式标签：'+target);
    const cards=(card?[card]:(result.cards||[])).map(c=>tagsApi?tagsApi.project(c,tagEdits):c);
    const matchedStyles=new Set();
    let unconfirmed=0;
    for(const c of cards){
      const confirmedFeature=!c.特征待核&&['原表','人工补标'].includes(c.特征来源)&&Array.isArray(c.款式特征)&&c.款式特征.includes(target);
      const hit=isRole?c.款式角色===target:confirmedFeature;
      if(hit)matchedStyles.add(c.款号);
      else if(isRole?!c.款式角色:(!!c.特征待核||(!c.特征来源&&!c.特征留空)))unconfirmed++;
    }
    const unbound=byVerdict.filter(e=>!e.款号).length;
    const matched=byVerdict.filter(e=>e.款号&&matchedStyles.has(e.款号));
    const gaps=[];
    if(!cards.length)gaps.push('本批缺少可核对款卡（未导入商品色码表或款图主表）');
    if(unbound)gaps.push('另有 '+unbound+' 条符合评审条件的记录未绑定正式款号，未纳入交集');
    if(unconfirmed)gaps.push('另有 '+unconfirmed+' 款尚未确认'+(isRole?'款式角色':'款式特征')+'（模型建议或草稿不计入正式标签）');
    const status=!matched.length&&(gaps.length>0)?'incomplete':'ok';
    return {status,events,matched,conditions,gaps,matchedStyles:[...matchedStyles]};
  }
  return {capabilities,anchors,interpret,followChoice,suggest,verdictMatches,filterReviews,categories,hasNoImage,goodsColumn};
}
if(typeof module!=='undefined')module.exports={makeDeskAssistant};
