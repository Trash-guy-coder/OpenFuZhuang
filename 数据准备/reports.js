'use strict';
// 浏览器与 Node 共用。只读裁好列的授权报表，不采集网页。
function channelTools(db,kit){
  const check=(ok,msg)=>{if(!ok)throw Error(msg)};
  const money=new Set(['金额','成交金额','归因金额','消耗']);
  const counts=new Set(['访客数','件数','成交订单数','观看人数','观看人次','展示次数','点击次数']);
  const label=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=60&&!kit.unsafe(s)&&!/手机|地址|姓名|人员|买家|单号|快递|邮箱|客户|密码|附件|链接|昵称|[=+@/\r\n\\]/.test(s);
  function validate(c){
    const s=db.reports[c.source]?.[c.report];
    check(s?.required&&/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(c.account||'')&&typeof c.account==='string'&&!kit.unsafe(c.account),'请选择支持的报表并填写字母开头的店铺或账号代号。');
    const allowed=['source','report','scope','account',...(!s.api?['file','columns']:[]),...(c.source==='qianchuan'?['restricted']:[]),...(c.report==='A03'?['plan','ids','type']:[]),...(c.source==='qianchuan'&&s.api?['date']:[])];
    check(Object.keys(c).every(k=>allowed.includes(k)),'配置包含无关字段。请勿在配置里填写密钥和链接。');
    if(c.source==='qianchuan')check(c.restricted===true,'投放数据需单独获得授权，并保存在受限目录。');
    if(c.report==='A03'){
      const id=x=>typeof x==='string'&&/^[1-9]\d{0,18}$/.test(x)&&BigInt(x)<=9223372036854775807n;
      check(id(c.plan)&&['IMAGE','VIDEO'].includes(c.type)&&Array.isArray(c.ids)&&c.ids.length>0&&c.ids.length<=20&&new Set(c.ids).size===c.ids.length&&c.ids.every(id),'计划和素材 ID 请填数字文本，一批选同一类型的 1 至 20 个不同素材。');
    }
    if(c.date!==undefined)check(typeof c.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(c.date)&&kit.stamp(c.date)===c.date,'请使用有效业务日 YYYY-MM-DD。');
    if(!s.api){
      check(typeof c.file==='string'&&/^[^\\/:*?"<>|\x00-\x1f]{1,110}\.(csv|tsv|xlsx)$/i.test(c.file)&&!c.file.startsWith('.')&&!/^(CON|NUL|PRN|AUX|COM\d|LPT\d)\./i.test(c.file),'请填写同目录的 CSV、TSV 或 XLSX 文件名。');
      if(c.columns!==undefined)check(c.columns&&typeof c.columns==='object'&&!Array.isArray(c.columns)&&Object.entries(c.columns).every(([k,v])=>Object.hasOwn({...s.columns,...s.optional},k)&&label(v)&&!/(订单数|笔数|人数)/.test(k==='件数'?v:'')&&!(k==='观看人数'&&v.includes('人次'))&&!(money.has(k)&&/万元|角|分[)）]|千元|美元|美金|%/.test(v))),'请核对自定义列名、件数、人数及金额单位。');
    }
    return s;
  }
  function parse(c,rows){
    const s=validate(c);
    check(!s.api&&rows.length>=2&&rows.length<=20001,'请提供一个表头和 1–20000 行记录。');
    const format=x=>x.trim().toLowerCase().replace(/（/g,'(').replace(/）/g,')');
    const names=rows[0].map(format),map={};
    const account=c.report==='M02'?'店铺':'账号代号';
    check(names.every(Boolean)&&new Set(names).size===names.length,'空表头或重复列，请先确认列名。');
    for(const [key,aliases] of Object.entries({...s.columns,...s.optional})){
      const chosen=(c.columns?.[key]?[c.columns[key]]:aliases).map(format);
      const cols=names.map((v,i)=>chosen.includes(v)?i:-1).filter(i=>i>=0);
      check(cols.length<=1,key+' 对应多列，请只留一列。');
      check(cols.length||!s.required.includes(key)&&!c.columns?.[key],'缺少 '+key+'。请按清单导出或核对原列名。');
      if(cols.length)map[key]=cols[0];
    }
    check(Object.keys(map).length===names.length&&new Set(Object.values(map)).size===names.length,'存在未映射的列或重复映射。请先裁列，排除个人资料、合计和无关指标。');
    const entries=[],groups=new Map();
    rows.slice(1).forEach((row,i)=>{
      check(row.length===names.length,'第 '+(i+2)+' 行列数不一致。');
      const values={[account]:c.account,统计口径:s.basis},errors=[];
      for(const [k,j] of Object.entries(map)){
        const raw=row[j],id=db.fields[k].type==='标识文本';
        check(typeof raw==='string'||!id&&(counts.has(k)||money.has(k))&&typeof raw==='number'&&Number.isFinite(raw),'编号须为原始文本，拒绝已转成数字的 ID。');
        let v=String(raw).trim();
        check(v.length<180&&!kit.unsafe(v,id)&&(v==='--'||!/^[-=+@]|[\x00-\x1F]/.test(v)),'第 '+(i+2)+' 行有疑似敏感内容、负数或公式，整批停止。');
        if(!v||['--','—','暂无'].includes(v)){
          if(s.required.includes(k))errors.push('缺'+k);
          values[k]=null; continue;
        }
        if(id&&(!/^[\p{L}\d_-]+$/u.test(v)||/^\d+[Ee]\d+$/.test(v)||/合计|汇总|总计/.test(v)))errors.push(k+'请核对原始编号');
        if(money.has(k)||counts.has(k)){
          if(money.has(k))v=v.replace(/^[￥¥]\s*/,'');
          if(/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(v))v=v.replace(/,/g,'');
          if(!(money.has(k)?/^\d+(?:\.\d{1,2})?$/:/^\d+$/).test(v))errors.push(k+'数值或单位错误');
        }
        if(k==='业务日'||k.endsWith('时间')){
          if(k==='业务日')v=v.replace(/ 00:00:00$/,'').replace(/^(\d{4})(\d\d)(\d\d)$/,'$1-$2-$3');
          const t=kit.stamp(v);
          if(!t||(k==='业务日')!==(t.length===10))errors.push(k+'日期或时间不完整');
          else v=t;
        }
        values[k]=v;
      }
      if(values.下播时间&&values.开播时间&&values.下播时间<=values.开播时间)errors.push('下播时间需晚于开播，跨午夜须带日期');
      const key=JSON.stringify(s.key.split('+').map(k=>values[k]));
      const entry={values,ref:String(i+2),errors};entries.push(entry);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(entry);
    });
    for(const group of groups.values())if(group.length>1)for(const r of group)r.errors.push('业务编号重复，核对范围，不自动累加');
    return entries;
  }
  return {validate,parse};
}
if(typeof module!=='undefined')module.exports={channelTools};
