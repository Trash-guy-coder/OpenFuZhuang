import {db,studio as st,XLSX} from '../工作台/node.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {feishuScope} from './design-identifiers.mjs';
import {digest,cellText} from './office-values.mjs';
import {check} from './transport.mjs';
import {designDepartment,designReport} from './design-fields.mjs';
import {designRows,makeDesignData} from './design-model.mjs';
import {snapshotBook} from './design-workbooks.mjs';
import {matchStats} from './design-identifiers.mjs';
const teams=[...db.departments].sort((a,b)=>a.center-b.center).concat(db.specialists);
const titles=new Map(db.sources.map(x=>[x.id,x.name]));
export const departments=teams.map((d,i)=>({
  id:'team'+(i+1),name:d.label||d.name,special:!!d.parent,examples:d.ids.slice(0,2).map(id=>titles.get(id)).join('、')
}));
export function department(id){
  const i=departments.findIndex(d=>d.id===id);
  check(i>=0,'请重新选择部门。');
  return {...departments[i],ids:teams[i].ids};
}
function value(v,f){
  if(v==null)return '';
  if(f.type==='date'&&/^\d{13}$/.test(String(v))){
    const date=new Date(Number(v)+8*3600000).toISOString().slice(0,19).replace('T',' ');
    return date.endsWith(' 00:00:00')?date.slice(0,10):date;
  }
  if(typeof v==='number'||typeof v==='boolean')return v;
  if(f.type==='text'&&Array.isArray(v)&&v.every(x=>typeof x==='string'))return v.join('');
  return cellText(v);
}
export function checkBrands(tables){
  const seen=new Map();
  for(const t of tables)for(const f of t.fields){
    const name=st.fold(f.name);
    const kind=/^(品牌|品牌名|品牌名称|brand|brandname)$/.test(name)?'name':/^(品牌代号|品牌编码|品牌编号|品牌代码|brandcode|brandid|brand_id)$/.test(name)?'code':'';
    if(!kind)continue;
    for(const r of t.rows){
      const v=String(value(r.values[f.name],f)).trim();
      if(!v)continue;
      check(!seen.has(kind)||seen.get(kind)===v,'文件内有多个品牌，已停止跨表合并。请改选同一品牌的文件。');
      seen.set(kind,v);
    }
  }
}
function partFor(t){
  const id='F'+String(t.number).padStart(2,'0')+'S01';
  const data=[{n:1,c:t.fields.map(f=>f.name)}];
  for(const r of t.rows)data.push({n:r.order+1,c:t.fields.map(f=>value(r.values[f.name],f))});
  return {id,format:t.source||'office',sheet:t.title,data,hash:digest(JSON.stringify(data))};
}
function match(part,team){
  const choices=[];
  for(const id of team.ids){
    if(id==='C05'||id==='L05')continue;
    const p=st.auto(part,0,id);
    // 图片列在资料索引中按原记录管理，清洗器不把文件名当成款图。
    p.photos={};
    if(p.amb.length||st.verify(part,p).length)continue;
    const spec=st.catalog[id];
    if(Object.entries(p.map).some(([k,i])=>i>=0&&st.conflict(k,part.data[0].c[i],spec)))continue;
    choices.push(p);
  }
  return choices.length===1?choices[0]:null;
}
function basic(book,part,t){
  const data=[['读取序号','核对提示',...part.data[0].c]];
  let changed=0;
  for(const [i,row] of t.rows.entries()){
    const cells=part.data[i+1].c.map(x=>{
      if(typeof x!=='string')return x;
      const clean=x.replace(/\r\n?/g,'\n').trim();
      if(clean!==x)changed++;
      return clean.length>32000?clean.slice(0,31950)+'…〔完整值见资料库〕':clean;
    });
    data.push([row.order,row.issues.length?'请看资料索引':'待核资料类型',...cells]);
  }
  const sheet=XLSX.utils.aoa_to_sheet(data);
  sheet['!autofilter']={ref:sheet['!ref']};
  XLSX.utils.book_append_sheet(book,sheet,'子表'+t.number);
  return changed;
}
// 只从当前授权的清洗批次取记录键和附件证据，不读取文件内容或打开链接。
export function designSource(t,part,owners,index,day){
  index.issue??=1;index.tag??=1;index.link??=1;
  const tableScope=feishuScope(t);
  const online=t.rows.map(r=>({...r,tableScope,assetLines:(r.assets||[]).map(()=>++index.line),issueLines:(r.issues||[]).map(()=>++index.issue),
    tagLines:(r.tags||[]).map(()=>++index.tag),linkLines:(r.links||[]).map(()=>++index.link)}));
  return designRows({...part,sheet:t.number},0,{owners,online,day,force:!!owners});
}
export function recoverDesign(tables,day){
  const index={line:1};
  const parts=tables.filter(t=>t.rows.length).map(t=>designSource(t,partFor(t),null,index,day));
  return makeDesignData(parts);
}
export async function cleanDepartment(tmp,tables,scope,id,signal,designers=new Map()){
  const designParts=[],rosters=[],index={line:1};
  const team=department(id);
  const parts=[],plans={},general=XLSX.utils.book_new();
  const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const summary={team:team.name,matched:0,standardRows:0,basic:0,basicRows:0,trimmed:0,ok:0,hold:0,dupe:0,skip:0,files:[]};
  const proofs={};
  const folder=join(tmp,'部门清洗');
  await mkdir(folder,{mode:0o700});
  async function save(name,bytes){
    signal?.throwIfAborted();
    await writeFile(join(folder,name),bytes,{flag:'wx',mode:0o600});
    proofs['部门清洗/'+name]={size:bytes.length,sha:digest(bytes)};
    summary.files.push(name);
  }
  for(const t of tables){
    signal?.throwIfAborted();
    if(!t.rows.length){t.cleaning={mode:t.fields.length?'空表':'未读取'};continue}
    const part=partFor(t),plan=match(part,team);
    const roster=id===designDepartment?designSource(t,part,designers.get(t.number),index,day):null;
    if(roster)designParts.push(roster);
    if(plan){
      parts.push(part);plans[part.id]=plan;
      t.cleaning={mode:'部门标准',report:plan.table,name:titles.get(plan.table),part:part.id};
      summary.matched++;summary.standardRows+=t.rows.length;
    }else if(roster){
      rosters.push({t,roster,part});
      t.cleaning={mode:'款式清洗',report:designReport,name:'款式分工与打标',part:part.id};
    }else{
      t.cleaning={mode:'基础清洗，待核资料类型',sheet:'子表'+t.number};
      summary.basic++;summary.basicRows+=t.rows.length;
      summary.trimmed+=basic(general,part,t);
    }
  }
  if(parts.length){
    const result=st.clean(parts,plans,{scope,day});
    check(result.stats.read===summary.standardRows,'部门清洗行数未对上，已停止交付。');
    const pending=(result.reconciliation?.total||0)+result.rows.filter(r=>r.productionReview&&r.values.合格入库量&&r.values.不合格入库量).length;
    if(pending)summary.businessReview=pending;
    for(const k of ['ok','hold','dupe','skip'])summary[k]=result.stats[k];
    for(const t of tables)if(t.cleaning.part)t.cleaning.stats=result.sources.find(s=>s.part===t.cleaning.part)?.stats;
    for(const zone of Object.keys(result.zones)){
      check(Object.hasOwn(st.zoneNames,zone),'清洗结果分区无法核实。');
      await save(st.zoneNames[zone]+'.xlsx',st.excel(result,zone,undefined,zone==='common'?{day,office:true}:null));
    }
  }
  const design=makeDesignData(designParts);
  if(design){
    const seen=new Set(),byRef=new Map(design.rows.map(r=>[r.ref,r]));
    design.rosterOnly=!parts.length;
    summary.numbering=matchStats(design);
    for(const t of tables){
      for(const row of t.rows){
        const r=byRef.get('F'+String(t.number).padStart(2,'0')+'S01-'+(row.order+1));
        if(!r)continue;
        row.keys??=['','',''];row.issues??=[];
        if(!r.item){
          if(r.blocked){
            if(row.basis==='同品牌唯一 SKU')row.keys[0]='';
            row.issues.push({reason:'编号依据冲突，请设计经理核对'});
          }
          continue;
        }
        if(r.style)row.keys[0]=r.style;
        else row.development=r.dev;
        row.basis=r.basis;
        row.issues=row.issues.filter(a=>a.reason!=='附件缺少可核对的款号，保留原行关联');
        for(const a of row.assets||[]){a.keys=row.keys;a.basis=r.basis;if(!r.style)a.development=r.dev}
      }
    }
    // 「待核」页按最终原因排序，前面的行若已消除缺号问题，后面的行号也须重新计算。
    let issue=1;
    for(const t of tables){
      if(!t.fields.length)issue++;
      for(const row of t.rows){
        const r=byRef.get('F'+String(t.number).padStart(2,'0')+'S01-'+(row.order+1));
        const issues=row.issues.map(()=>++issue);
        if(r){r.keys.issueLines=issues;if(r.item)r.keys.held=0}
      }
    }
    for(const {t,roster,part} of rosters){
      if(!roster.rows.some(r=>byRef.get(r.ref).item)){
        t.cleaning={mode:'基础清洗，待核编号',sheet:'子表'+t.number};
        summary.basic++;summary.basicRows+=t.rows.length;
        summary.trimmed+=basic(general,part,t);
        continue;
      }
      const stats={read:roster.rows.length,ok:0,hold:0,dupe:0,skip:0};
      for(const r of roster.rows){
        const s=byRef.get(r.ref);
        if(!s.item)stats.hold++;else if(seen.has(s.item))stats.dupe++;else{seen.add(s.item);stats.ok++}
      }
      t.cleaning.stats=stats;summary.matched++;summary.standardRows+=stats.read;
      for(const k of ['ok','hold','dupe','skip'])summary[k]+=stats[k];
    }
    if(rosters.length)await save(design.styles.length?'设计款式.xlsx':'设计编号待核.xlsx',snapshotBook(design));
  }
  if(summary.basic)await save('基础清洗待核.xlsx',XLSX.write(general,{type:'buffer',bookType:'xlsx',compression:true}));
  check(summary.basicRows+summary.standardRows===tables.reduce((n,t)=>n+t.rows.length,0),'清洗与原表计数不一致。');
  return {summary,proofs,...(design?{design}:{})};
}
