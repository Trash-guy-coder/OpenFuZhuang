import {db,studio as st,XLSX} from '../工作台/node.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {digest,cellText} from './office-values.mjs';
import {check} from './transport.mjs';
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
export async function cleanDepartment(tmp,tables,scope,id,signal){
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
    if(plan){
      parts.push(part);plans[part.id]=plan;
      t.cleaning={mode:'部门标准',report:plan.table,name:titles.get(plan.table),part:part.id};
      summary.matched++;summary.standardRows+=t.rows.length;
    }else{
      t.cleaning={mode:'基础清洗，待核资料类型',sheet:'子表'+t.number};
      summary.basic++;summary.basicRows+=t.rows.length;
      summary.trimmed+=basic(general,part,t);
    }
  }
  if(parts.length){
    const result=st.clean(parts,plans,{scope,day});
    check(result.stats.read===summary.standardRows,'部门清洗行数未对上，已停止交付。');
    for(const k of ['ok','hold','dupe','skip'])summary[k]=result.stats[k];
    for(const t of tables)if(t.cleaning.part)t.cleaning.stats=result.sources.find(s=>s.part===t.cleaning.part)?.stats;
    for(const zone of Object.keys(result.zones)){
      check(Object.hasOwn(st.zoneNames,zone),'清洗结果分区无法核实。');
      await save(st.zoneNames[zone]+'.xlsx',st.excel(result,zone));
    }
  }
  if(summary.basic)await save('基础清洗待核.xlsx',XLSX.write(general,{type:'buffer',bookType:'xlsx',compression:true}));
  check(summary.basicRows+summary.standardRows===tables.reduce((n,t)=>n+t.rows.length,0),'清洗与原表计数不一致。');
  return {summary,proofs};
}
