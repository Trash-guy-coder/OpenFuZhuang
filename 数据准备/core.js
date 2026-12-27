'use strict';
// 同一套规则用于离线页和命令行。仅处理已裁列、已脱敏的同一批资料。
function createKit(db) {
  // 清洗、取数和款式库共用这些判定条件。结果、原因和数量不能替代评审事件。
  function recordKeys(s,v){
    if(s.id==='B02')return ['SKU编码'];
    if(s.id==='D01'){
      const id=v.款号?'款号':'开发号';
      return v.评审事件号?[id,'评审事件号']:
        [id,'版次','评审时间','稿件代号','评审阶段','评审岗位','颜色','渠道'];
    }
    if(s.id==='S02.order'){
      const revision=['交期修订编号','修订序号','修订时间','修订原因'].find(k=>v[k]);
      const base=['采购单号','行号','交付批','交付节点'];
      // 仅有原因时作为并列说明保留，不据此判断先后或增加订量。
      return revision?[...base,revision]:base;
    }
    return s.keys||s.key.split('+').map(k=>k.split('（')[0]);
  }
  function reviewDay(v){
    return JSON.stringify(recordKeys({id:'D01'},v).map(k=>[k,k==='评审时间'?v[k].slice(0,10):v[k]??null]));
  }
  const fail = msg => { throw new Error(msg) };
  const netSalesBasis = /^(?:净售|净销|净销售|净售件数|净销件数|净销售件数|净售数量|净销数量|净销售数量)$/;
  const isNetSalesBasis = v => typeof v === 'string' && netSalesBasis.test(v.normalize('NFKC').replace(/\s+/g, ''));
  const getSource = id => db.sources.find(x => x.id === id);
  // 文件摘要中可能恰好出现连续 11 或 18 位数字。只在专用列识别完整十六进制摘要。
  const imageDigest=(field,v)=>field==='文件摘要'&&typeof v==='string'&&v.length===64&&/^[0-9a-f]+$/i.test(v);
  const unsafe = (s,code=false,field='') => {
    if(imageDigest(field,s))return false;
    if (/(?:https?:\/\/|www\.|[@＠]|手机|电话|联系人|收件人|收货地址|身份证|银行卡|底价|成本价|工价|供应价|微信|密码|secret|token|(?:成本|核价|报价|单价|毛利|利润).{0,5}[\d￥¥]|(?:^|\D)1[3-9]\d(?:[\s-]?\d){8}(?!\d))/i.test(s)) return true;
    if (code && /^\d{18}$/.test(s)) return /^\d{6}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{4}$/.test(s);
    return /(?:^|\D)\d{17}[\dxX](?!\d)/.test(s);
  };
  function decode(bytes) {
    if (bytes.byteLength > 8*1024*1024) fail('单表请控制在 8 MB 以内，按品牌和波段分批。');
    for (const name of ['utf-8','gb18030']) {
      try { return new TextDecoder(name,{fatal:true}).decode(bytes) } catch {}
    }
    fail('编码无法识别，请另存为 UTF-8 CSV。');
  }
  function parse(text) {
    const s = text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
    if (!s.trim() || s.includes('\0') || s.includes('\uFFFD')) fail('请提供有效表头和数据，检查文件编码。');
    if (s.length > 8*1024*1024) fail('表格过大，请缩小范围。');
    const split = s.split('\n',1)[0].includes('\t') ? '\t' : ',';
    const rows = [];
    let row=[], cell='', quoted=false, closed=false;
    for(let i=0; i<=s.length; i++) {
      const c = i===s.length ? '\n' : s[i];
      if (quoted) {
        if(c!=='"') cell+=c;
        else if(s[i+1]==='"') {cell+='"';i++}
        else {quoted=false;closed=true}
      } else if(c===split || c==='\n') {
        row.push(cell.trim()); cell=''; closed=false;
        if(row.length>40) fail('列过多，请只取清单列。');
        if(c==='\n') {
          if(row.some(x=>x!=='')) rows.push(row);
          row=[];
          if (rows.length>20001) fail('每表最多两万条，请缩小范围。');
        }
      } else if(c==='"' && !cell && !closed) quoted=true;
      else if (c==='"' || closed) fail('引号格式不完整，请检查分隔符或直接粘贴选区。');
      else cell+=c;
    }
    if(quoted) fail('引号未闭合，请重新导出。');
    return rows;
  }
  function stamp(v){
    const m=/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(v);
    if(!m) return null;
    const [,y,mo,d,h,mi,ss]=m;
    const time = new Date(Date.UTC(+y,+mo-1,+d,+(h||0),+(mi||0),+(ss||0)));
    const iso = time.toISOString().slice(0,19).replace('T',' ');
    const exp = [y,mo,d].map(x=>x.padStart(2,'0')).join('-')+' '+[h,mi,ss].map(x=>(x||'0').padStart(2,'0')).join(':');
    return exp===iso ? (h===undefined?iso.slice(0,10):iso) : null;
  }
  function headers(id,profile,columns) {
    const src=getSource(id), keys=[...src.required,...src.optional], dict=new Map();
    for (const k of keys) for (const a of [k,...(db.aliases[id][k]||[])]) dict.set(a.toLowerCase(),k);
    if(id==='B02') {
      const p=db.profiles.find(x=>x.id===profile);
      if(!p) fail('请先核实来源软件。');
      p.sku.forEach((x,i)=>dict.set(x,src.required[i]));
      const raw={jst:['i_id','sku_id'],wdt:['goods_no','spec_no']}[profile]||[];
      raw.forEach((x,i)=>dict.set(x,src.required[i]));
    }
    const names=columns.map((c,i)=>{
      const k=typeof c==='string' && dict.get(c.trim().toLowerCase());
      if(!k) fail(src.name+'第 '+(i+1)+' 列不在白名单。请只取清单列，核实含义后按标准列名重命名。');
      return k;
    });
    if(new Set(names).size!==names.length) fail(src.name+'有多列对应同一字段，请保留一列。');
    const missing=src.required.filter(x=>!names.includes(x));
    if (src.oneOf && !src.oneOf.some(x=>names.includes(x))) missing.push(src.oneOf.join('或'));
    if(missing.length) fail(src.name+'缺列，请补 '+missing.join('、')+'。');
    return names;
  }
  function run({scope,profile,asOf,sku,reviews,recordIds=null}) {
    if(!/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(scope||'') || unsafe(scope)) fail('请用字母开头的短代号区分品牌批次，例如 A-AW01。');
    if(!db.profiles.some(p=>p.id===profile)) fail('请选择商品资料来源。');
    if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+08:00$/.test(asOf)||!stamp(asOf.slice(0,19))) fail('批次截止时间请按上海时间填写，含秒和 +08:00。');
    const issues=[], stats={}, mapping={};
    const cutoff=asOf.slice(0,19).replace('T',' ');
    function normalize(id,rows){
      const src=getSource(id);
      if (!Array.isArray(rows)||rows.length<2) fail(src.name+'没有数据，请包含表头和至少一条记录。');
      if (rows.length>20001) fail('每表最多两万条，请缩小范围。');
      const names=headers(id,profile,rows[0]), keys=[...src.required,...src.optional];
      mapping[id]=Object.fromEntries(names.map((key,i)=>[key,rows[0][i]]));
      const stat=stats[id]={read:rows.length-1,kept:0,duplicates:0,held:0};
      const buckets=new Map(), valid=[], badKeys=new Set();
      const hold=(line,why)=>{stat.held++;issues.push({source:id,line,why})};
      for(let i=1;i<rows.length;i++){
        const row=rows[i], line=i+1;
        if(row.length!==names.length || row.some(v=>typeof v!=='string' && v!==null)) {
          hold(line,'列数或单元格类型异常，检查原记录'); continue;
        }
        const r=Object.fromEntries(keys.map(k=>[k,row[names.indexOf(k)]?.trim()||null]));
        if(Object.entries(r).some(([k,v])=>v && (v.length>800||unsafe(v,db.fields[k].type==='标识文本',k)||/^[=+@]|^-\D|[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v)))) {
          fail(src.name+'第 '+line+' 条疑含敏感内容、公式或过长字段。请在源表检查脱敏，整批未生成。');
        }
        const numKeys=['款号','开发号','SKU编码','条码','版次','稿件代号','评审事件号'];
        const errors=src.required.filter(k=>!r[k]).map(k=>'缺'+k);
        if(numKeys.some(k=>r[k]&&(/^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+|\.0+)$/i.test(r[k])||/[\n\t]/.test(r[k])))) errors.push('编号可能被转成数字，请用原始文本');
        if(id==='D01') {
          if(!r.款号&&!r.开发号) errors.push('缺款号或开发号');
          if(r.评审时间) {
            r.评审时间=stamp(r.评审时间);
            if(!r.评审时间||r.评审时间>cutoff) errors.push('评审时间无效或晚于批次截止');
          }
          if(r.结果) {
            r.原结果=r.结果;
            if(!Object.hasOwn(db.results,r.结果)) errors.push('结果未在词表登记');
            else r.结果=db.results[r.结果];
          }
        }
        const key=id==='B02'?r.SKU编码:((r.款号||r.开发号)&&r.版次&&r.评审时间?
          JSON.stringify(recordKeys(src,r).map(k=>[k,r[k]??null])):null);
        if(errors.length) {if(key) badKeys.add(key);hold(line,errors.join('，'));continue}
        const ref={line};
        if(id==='D01' && recordIds) ref.record=recordIds[i-1];
        if(!buckets.has(key)) buckets.set(key,[]);
        buckets.get(key).push({r,ref,raw:JSON.stringify(row)});
      }
      for(const [key,group] of buckets) {
        if (badKeys.has(key)||group.some(g=>g.raw!==group[0].raw)) {
          for(const g of group) hold(g.ref.line,'同一主键内容有冲突，请核对所有版本，不自动覆盖');
          continue;
        }
        stat.kept++;stat.duplicates+=group.length-1;
        valid.push({...group[0].r,来源:group.map(g=>g.ref)});
      }
      return valid;
    }
    const B02=normalize('B02',sku), D01=normalize('D01',reviews);
    const styleMap=new Map(), development=[], unmatched=[];
    for(const row of B02){
      if(!styleMap.has(row.款号)) styleMap.set(row.款号,{款号:row.款号,SKU编码:[],评审记录:[]});
      styleMap.get(row.款号).SKU编码.push(row.SKU编码);
    }
    const cards=[...styleMap.values()];
    let matched=0,missingWhy=0;
    for(const row of D01) {
      const line=row.来源[0].line;
      if(!row.原因) missingWhy++;
      if(!row.款号) development.push(line);
      else if(!styleMap.has(row.款号)) {
        unmatched.push(line);
        issues.push({source:'D01',line,why:'款号未在本批有效商品中找到，保留原评审，暂不配款'});
      } else {
        styleMap.get(row.款号).评审记录.push(line);
        matched++;
      }
    }
    for(const c of Object.values(stats)) if(c.read!==c.kept+c.duplicates+c.held) fail('行数未对齐。');
    if(D01.length!==matched+development.length+unmatched.length) fail('评审分组未对齐。');
    const manifest={standard:db.standard,version:db.version,scope,profile,asOf,timezone:db.timezone,
      reviewSource:recordIds?'feishu-bitable':'file-or-paste',usage:'仅限企业内部复核，禁止直接外发 AI',mapping,stats,
      status:!B02.length||!D01.length?'缺有效记录':issues.length?'待核对':'待业务抽查',
      matched,development:development.length,unmatched:unmatched.length,missingWhy};
    return {manifest,tables:{B02,D01},cards,development,unmatched,issues};
  }
  const approvedAnswer=status=>['已审','已审核','审核通过','通过','已通过','已批准'].includes(status);
  return {decode,parse,headers,run,stamp,unsafe,imageDigest,recordKeys,reviewDay,isNetSalesBasis,approvedAnswer};
}
if(typeof module!=='undefined') module.exports={createKit};
