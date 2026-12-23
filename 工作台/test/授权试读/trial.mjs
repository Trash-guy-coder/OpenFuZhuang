// 用六列的虚构表核对真实读取。表头中有一个本批专用列名，选错表不进入记录请求。
import {randomBytes} from 'node:crypto';
import {samples} from '../../../数据准备/生成试读表.mjs';
import {identify,selectionFor,fetchApproved,headers} from '../../../数据准备/office-records.mjs';
import {prepare,present} from '../../../数据准备/office-batch.mjs';
import {studio as st,fflate} from '../../node.mjs';
import {createReviewWorkbook} from '../../xlsx-output.js';

export const sources=['feishu','dingtalk','wecom'];
const fields=['颜色','稿版','仓代号'];
const scope='Trial101';
export const trialCode=()=>Array.from(randomBytes(10),n=>String.fromCharCode(65+n%26)).join('');
export class TrialError extends Error{}
function ensure(ok,code){if(!ok)throw new TrialError(code)}

export function makeSheets(code=trialCode()){
  ensure(/^[A-Z]{10}$/.test(code),'setup');
  const result={};
  for(const [i,book] of samples().entries()){
    const source=sources[i], [head,...lines]=book.rows;
    const {report,proposed}=identify(head.map((name,j)=>({id:'f'+j,kind:'text',name})));
    ensure(report===['B02','D01','C03'][i]&&lines.length===101,'setup');
    // 不增列。将一个必读列改为专用列名，确认后还会复核该列的编号、名称和类型。
    const marker=fields[i]+'试读'+code;
    const columns=head.map(n=>n===fields[i]?marker:n);
    const map=Object.fromEntries(Object.entries(proposed).map(([key,n])=>[key,n===fields[i]?marker:n]));
    const bookOut=createReviewWorkbook(fflate);
    const rows=[columns,...lines];
    bookOut.sheet(book.title,rows,columns.map(n=>n===marker?30:24));
    result[source]={source,report,map,columns,marker,rows,title:book.title,
      name:book.name.replace('.xlsx','_授权试读.xlsx'),bytes:bookOut.finish()};
  }
  return result;
}

export async function inspect(sheet,input,driver,options={}){
  const {source,report,map,columns}=sheet;
  const plan=await prepare({scope,tables:[{source,report,address:input.address,sheet:input.sheet||''}]},driver,options);
  const t=plan.tables[0];
  ensure(t.fields.length===columns.length&&columns.every(name=>t.fields.some(f=>f.name===name)),'wrongTable');
  selectionFor(scope,t,t.fields,map);
  const {address,sheet:tab}=present(plan).tables[0];
  const preview={id:plan.id,source,address,tab:tab||'',columns,expiry:plan.expiry};
  return {plan,preview,sheet};
}

function matches(expected,actual,key){
  if(key==='款式特征')return expected.split('、').sort().join()===String(actual).split('、').sort().join();
  if(key==='过稿时间'&&expected.endsWith(':00')&&actual===expected.slice(0,-3))return true;
  if(typeof expected==='number')return /^\d+(\.0+)?$/.test(String(actual))&&Number(actual)===expected;
  return String(expected)===actual;
}

// 核对全表，允许平台调整行序。错误只返回固定代码，不把内容或记录 ID 带出本机。
function verifyContent(sheet,rows){
  ensure(rows.length===101,'count');
  const {source,columns,map}=sheet;
  const lookup=new Map(sheet.rows.slice(1).map(row=>[row[source==='wecom'?2:0],row]));
  let heldAt;
  for(const [i,row] of rows.entries()){
    const {values:v,labels,reasonSide}=row;
    const id=source==='wecom'?v.SKU编码:v.款号;
    const expected=lookup.get(id);
    ensure(expected,'content');
    lookup.delete(id);
    for(const [key,name] of Object.entries(map)){
      const col=columns.indexOf(name);
      let actual=v[key];
      if(key==='款式角色'||key==='款式特征')actual=labels[key];
      if(key==='通过原因'||key==='未过原因'){
        const side=key==='通过原因'?'yes':'no';
        actual=reasonSide===side?v.原因:'';
      }
      ensure(col>=0&&matches(expected[col],actual,name),'content');
    }
    if(source==='wecom'&&id==='OFZ101-A')heldAt=i+1;
  }
  ensure(lookup.size===0,'content');
  return heldAt;
}

export async function readSheet(checked,driver,{signal,onPage,clock=Date.now}={}){
  const {plan,sheet}=checked,t=plan.tables[0];
  ensure(clock()<plan.expiry,'expired');
  let pages=0,verified=false,heldAt;
  const data=await fetchApproved(scope,t,t.fields,sheet.map,driver,{
    signal,max:101,onPage:n=>{pages++;onPage?.(n,pages)},
    checkRows:rows=>{heldAt=verifyContent(sheet,rows);verified=true}
  });
  const held=sheet.source==='wecom'?1:0;
  ensure(verified&&pages>=2&&data.run.read===101&&data.run.kept===101-held&&data.run.held===held,'count');
  ensure(!held||data.held[0].序号===heldAt,'content');
  // 仅保留已经逐格对过的虚构值和序号。丢弃在线记录编号、表格位置和含来源的摘要。
  const {source,report,read,kept}=data.run;
  const safe={
    run:{scope,source,report,read,kept,held,extraFields:data.run.extraFields},
    rows:data.rows,origin:data.origin.map(({序号})=>({序号})),held:data.held.map(({序号,原因})=>({序号,原因}))
  };
  return {safe,counts:{read,kept,held,pages}};
}

export async function joint(verified){
  if(!sources.every(s=>verified[s]))return null;
  const files=sources.map(s=>({name:s+'_核对.json',bytes:Buffer.from(JSON.stringify(verified[s]))}));
  const parts=await st.loadBatch(files);
  const r=st.clean(parts,st.defaults(parts),{day:'2026-09-30',scope});
  const missing=r.cards.filter(c=>!c.款式角色);
  const {read,ok,hold}=r.stats,{bound,unbound}=r.binding;
  ensure(read===303&&ok===302&&hold===1&&bound===201&&unbound===0&&r.cards.length===101&&
    missing.length===1&&missing[0].款号==='OFZ101','joint');
  for(const row of r.rows.filter(r=>r.link)){
    const style=row.values.款号||row.values.SKU编码?.replace(/-A$/,'');
    ensure(row.link.款号===style,'joint');
  }
  return {read,kept:ok,held:hold,bound,unbound,styles:r.cards.length,rolesImported:100,pending:1};
}

// 撤权后只检查列。访问失败可能来自断网、账号失效或表被删除，不能自动判作撤权成功。
export async function recheck(table,driver,signal){
  const fields=await headers(table,driver,{signal});
  return fields.length>0;
}
