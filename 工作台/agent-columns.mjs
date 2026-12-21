// 本机一次性列名确认页。仅使用核实过的题型，绝不依据表内数据或模型自动作答。
const html=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const letter=n=>n>26?letter(Math.floor((n-1)/26))+String.fromCharCode(65+(n-1)%26):String.fromCharCode(64+n);

export function columnQuestions(sheets,choices,plans){
  const questions=[];
  if(choices.links.length||choices.photos.length)return [];
  for(const s of sheets){
    if(!s.errors.length)continue;
    const opts=s.ambiguous||[],p=plans[s.part];
    // 复杂映射不能被一道简短问题代签。保留原来的人工复核方式。
    if(s.zone!=='common'||p.confirm||!opts.length||s.split||
       s.errors.some(e=>!e.startsWith('请确认多义列 · ')&&!opts.some(o=>e==='待选 · '+o.field)))return [];
    if(!choices.sheets.some(c=>c.part===s.part&&!c.approved))return [];
    const used=new Set([...s.columns,...s.images,...s.tagColumns].map(c=>c.column));
    for(const item of opts){
      const goods=item.reason==='货号含义未确定';
      const columns=item.choices.filter(c=>!used.has(c.column)&&c.label&&Number.isInteger(c.column)&&c.column>0);
      if(goods?columns.length!==1:columns.length<2)return [];
      questions.push({part:s.part,table:s.table,header:s.header,rows:s.rows,field:item.field,
        question:goods?'同一款换颜色或尺码，「货号」还一样吗？':'哪一列是「'+item.field+'」？',
        options:columns.map(c=>({column:c.column,label:letter(c.column)+' 列 · '+c.label})),goods});
    }
  }
  return questions;
}

function wireQuestions(){
  const form=document.querySelector('#questions'),status=document.querySelector('#status');
  const submit=document.querySelector('#save'),sections=[...form.querySelectorAll('fieldset')];
  const picks=()=>sections.map(s=>s.querySelector('input:checked'));
  function refresh(){
    const items=picks(),remaining=items.filter(x=>!x||!x.value).length;
    const seen=new Set();
    let conflict=false;
    for(const [i,item] of items.entries()){
      if(!item?.value)continue;
      const key=sections[i].dataset.part+'-'+item.value;
      if(seen.has(key))conflict=true;
      seen.add(key);
    }
    submit.disabled=!!remaining||conflict;
    status.textContent=conflict?'同一列只能用于一个字段，请调整选择。':
      items.some(x=>x&&!x.value)?'不确定的列请先查原表。没有核实前不会生成确认结果。':
      remaining?'还有 '+remaining+' 处未确认。':'已选完。请确认列位置正确，再保存给助手。';
  }
  form.addEventListener('change',refresh);
  form.addEventListener('submit',e=>{
    e.preventDefault();refresh();
    if(submit.disabled)return;
    const doc=JSON.parse(document.querySelector('#proof').textContent);
    const selected=picks();
    for(const [n,s] of sections.entries()){
      const item=doc.sheets.find(x=>x.part===s.dataset.part);
      item.select[s.dataset.field]=Number(selected[n].value);
      item.approved=true;
    }
    const url=URL.createObjectURL(new Blob([JSON.stringify(doc,null,2)+'\n'],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='列确认结果.json';
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    status.textContent='已请求下载「列确认结果.json」。把文件位置告诉本机助手，用原来的资料重新整理。';
  });
  refresh();
}
export function questionPage(questions,choices){
  const panels=questions.map((q,i)=>{
    const positions=q.options.map(o=>`<label><input type="radio" name="q${i}" value="${o.column}"><span>${q.goods?'一样，用作款号　':''}${html(o.label)}</span></label>`).join('');
    const a=Number(q.part.slice(1,3)),b=Number(q.part.slice(-2));
    return `<fieldset data-part="${html(q.part)}" data-field="${html(q.field)}">
      <legend>第 ${a} 份文件 · 表 ${b}　${html(q.part)}　/　表头第 ${q.header} 行　·　${q.rows} 行明细</legend>
      <h2>${html(q.question)}</h2>
      ${positions}<label><input type="radio" name="q${i}" value=""><span>${q.goods?'不一样，或还不能确定':'还不能确定'}</span></label>
      <p>${q.goods?'如果每个色码有自己的货号，请先找到整款共用的编号和对应表。':'请按 Excel 或 WPS 顶部的列字母核对。每个字段只选一列。'}</p></fieldset>`;
  }).join('');
  // 明确挑出程序写入的字段，不把原始行或未识别的属性带进页面。
  const proof={format:choices.format,proof:choices.proof,links:[],photos:[],sheets:choices.sheets.map(
    ({part,table,mapping,select,approved})=>({part,table,mapping,select,approved}))};
  const data=JSON.stringify(proof).replace(/</g,'\\u003c');
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>确认列名 · OpenFuZhuang</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#181817;font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif}
header{padding:15px 20px;background:#111;color:white;text-align:center;font-weight:650}
main{max-width:710px;padding:18px 20px 40px;margin:auto}h1{font-size:26px;margin:12px 0}h2{font-size:19px;line-height:1.5;margin:8px 0 15px}
fieldset{min-width:0;margin:24px 0;border:1px solid #c9c9c5;padding:16px}
legend,p{font-size:14px;color:#585855;overflow-wrap:anywhere}
label{display:flex;gap:10px;align-items:center;padding:13px 10px;border:1px solid #ddd;cursor:pointer;margin-top:9px;overflow-wrap:anywhere}
label:has(:checked){background:#f4f4ef;border-color:#111}input{accent-color:#111;width:17px;height:17px;flex-shrink:0}
button{font:inherit;background:#151515;color:white;border:none;padding:13px 24px;cursor:pointer}
button:disabled{color:#666;background:#eee;cursor:default}#status{color:#2c2c2a}
</style><header>OpenFuZhuang　·　本机核对</header>
<main><h1>确认 ${questions.length} 处列名</h1>
<p>请对照这批原表作答。只保存你选的列位置，原表不变。资料和确认文件请留在本机。</p>
<form id="questions">${panels}<p role="status" id="status"></p><button type="submit" id="save" disabled>保存给助手</button></form>
</main><script type="application/json" id="proof">${data}</script><script>(${wireQuestions.toString()})()</script></html>`;
}
