// 复用全表读取器的分页、字段、目录检查。只选编号相关列，绝不把台账导出成中间表。
import {createHash} from 'node:crypto';
import {check} from './transport.mjs';
import {rootDir} from './office-batch.mjs';
import {archiveRows,limits,only} from './office-records.mjs';
import {checkDirectory} from './office-file.mjs';
import {cellValue} from './office-values.mjs';
import {designColumns,hasCodes} from './design-model.mjs';
import {feishuScope,keyHash} from './design-identifiers.mjs';
import {foldDesign,pictureColumn,pictureAttachment,designDepartment} from './design-fields.mjs';
import {previewCloudLedger,cloudLocator} from './design-ledger.mjs';
import {imageFile} from './design-pictures.mjs';

const changed='台账范围已变更，请重新选择飞书多维表格。';
const permitted=['sku','size','transfer','when','source','sourceKey','from','to','usingDay','shop','platform','product','record','sha','article'];
const supported=new Set(['text','number','tag','formula','lookup','date']);
const related=/^(?:原记录|原设计记录|原始设计记录|设计原记录|原始款式记录|款式原记录|原表记录|原稿记录|原始设计稿|对应设计记录|对应原记录)$/;
const originalScope=(t,f)=>feishuScope({source:t.source,where:{app:t.where.app,table:f.target}});
const originalScopes=j=>new Set(j.data.rows.map(r=>r.keys?.tableScope).filter(Boolean));
function fieldPlan(t,n,scopes){
  const all=t.fields,cols=designColumns(all.map(f=>f.name));
  const lists=[cols.styles,cols.devs,...permitted.map(k=>cols.keys[k])];
  const indices=new Set([...lists.flat(),...cols.brands.map(([i])=>i),...cols.metadata.name,...cols.metadata.category,...cols.metadata.color]);
  // 款名、品类只可生成待核候选。多值或链接无法解释时，不影响独立的编号证据。
  const optional=new Set([...cols.metadata.name,...cols.metadata.category].map(i=>all[i].id));
  const problem=!hasCodes(cols)?'没有款号或开发号列':lists.some(v=>v.length>1)?'同类编号或对照列重复':
    [...indices].some(i=>!optional.has(all[i].id)&&!supported.has(all[i].type))?'有编号或对照列的类型无法核实':'';
  const columns=problem?[]:all.filter((f,i)=>indices.has(i)&&supported.has(f.type));
  const references=problem?[]:all.filter(f=>f.type==='relation'&&/^tbl[a-z0-9]+$/i.test(f.target)&&
    related.test(foldDesign(f.name))&&scopes.has(originalScope(t,f)));
  const photos=problem?[]:all.filter(f=>f.type==='file'&&pictureColumn(f.name));
  return {n,t,problem,columns,optional,references,photos,download:!t.noMedia&&photos.length>0};
}
function selected(plan,scopes){
  check(plan.file?.source==='feishu'&&plan.department===designDepartment&&plan.tables.length&&
    plan.tables.every(t=>t.whole&&feishuScope(t)&&!t.document),changed);
  return plan.tables.map((t,i)=>fieldPlan(t,i+1,scopes));
}
export function ledgerPicker(j){
  const scopes=originalScopes(j);
  return {
  scope(plan){
    const fields=selected(plan,scopes);
    return {ledger:true,download:fields.some(s=>s.download),noMedia:fields.some(s=>s.photos.length&&!s.download),
      tables:fields.map(({n,t,columns,references,photos,problem,download})=>({n,title:t.title,problem,
        fields:[...columns,...references].map(f=>f.name),photos:download?photos.map(f=>f.name):[]}))};
  },
  approve(plan,o){
    check(only(o,['action','id','sheets','download'])&&o.action==='confirm'&&o.id===plan.id&&
      typeof o.download==='boolean'&&Array.isArray(o.sheets)&&o.sheets.length&&new Set(o.sheets).size===o.sheets.length,changed);
    const sheets=selected(plan,scopes).filter(s=>o.sheets.includes(s.n)&&!s.problem);
    check(sheets.length===o.sheets.length&&(!o.download||sheets.some(s=>s.download)),changed);
    return {id:plan.id,sheets:sheets.map(s=>s.n),download:o.download};
  }
  };
}

// 只接受可回指原文件、原子表和单条原记录的显式关联。绝不顺着关联打开别的表。
function sourceRelation(t,f,raw){
  if(raw==null||raw===''||Array.isArray(raw)&&!raw.length)return [];
  const row={id:'',assets:[],relations:[],tags:[],links:[]};
  let invalid=false;
  cellValue(f,raw,{row,t,index:1,tasks:[],issue:()=>{invalid=true}});
  const refs=row.relations;
  const one=Array.isArray(raw)?raw[0]:raw;
  const reported=one?.record_ids??one?.recordIds??one?.link_record_ids??one?.linkedRecordIds??one?.record_id??one?.recordId??one?.id??one;
  // 不把过滤无效标识后仅余一个编号的多值关联误当成唯一记录。
  check((!Array.isArray(raw)||raw.length===1)&&(!Array.isArray(reported)||reported.length===1)&&
    [one?.app_token,one?.appToken,one?.base_id].every(v=>v===undefined||v===t.where.app)&&
    !invalid&&refs.length===1&&refs[0].table===f.target&&refs[0].ids.length===1&&
    keyHash(refs[0].ids[0]),'台账的原记录关联无法唯一核实，请核对关联列或暂时取消选择这张子表。');
  return [originalScope(t,f)+':'+keyHash(refs[0].ids[0])];
}

function value(f,raw,ctx){
  let invalid=false;
  const row={id:ctx.id,assets:[],links:[],tags:[],relations:[]};
  let v=cellValue(f,raw,{...ctx,row,tasks:[],issue:()=>{invalid=true}});
  if(Array.isArray(v)){
    if(v.length===1)v=v[0];
    else if(!v.length)return '';
    else if(f.type==='text'&&v.every(a=>typeof a==='string')&&raw.every(a=>a?.type==='text'))v=v.join('');
    else invalid=true;
  }
  if(invalid||row.links.length||v!=null&&!['string','number'].includes(typeof v))return {invalid:true};
  if(f.type==='date'&&/^\d{13}$/.test(String(v)))return new Date(Number(v)+8*3600000).toISOString().slice(0,10);
  return v??'';
}
function collectFiles(t,photos,record,n){
  const row={id:record.id,assets:[],links:[],tags:[],relations:[]},tasks=[];
  let invalid=0;
  for(const f of photos)cellValue(f,record.values[f.name],{t,row,index:n,tasks,issue:()=>{invalid++}});
  return {invalid,tasks:tasks.filter(({asset})=>pictureAttachment(asset))
    .map(({asset,file})=>({t,file,size:asset.size}))};
}
async function loadPictures(preview,files,driver,{root,signal,progress}){
  const cached=new Map(),byRow=new Map(),photos=new Map();
  let missing=0,used=0,attempts=0,dir;
  for(const v of preview.choices.values()){
    signal.throwIfAborted();
    const entry=files.get(v.via);
    if(!entry)continue;
    if(!byRow.has(v.via)){
      const matches=new Map();
      missing+=entry.invalid;
      for(const {t,file,size} of entry.tasks){
        signal.throwIfAborted();
        const id=JSON.stringify([feishuScope(t),file.row,file.field,file.token]);
        if(!cached.has(id)){
          if(attempts>=500||size>32*1024*1024||used+(size||1)>256*1024*1024){missing++;continue}
          progress({pictures:++attempts});
          try{
            dir??=await rootDir(root);
            const bytes=await driver.asset(t,file,dir,signal);
            signal.throwIfAborted();
            const f=imageFile(bytes);
            if(!f||size&&size!==bytes.length||used+bytes.length>256*1024*1024){missing++;continue}
            if(!photos.has(f.key)){photos.set(f.key,bytes);used+=bytes.length}
            cached.set(id,f);
          }catch{signal.throwIfAborted();missing++;continue}
        }
        const f=cached.get(id);matches.set(f.key,f);
      }
      byRow.set(v.via,[...matches.values()]);
    }
    const pictures=byRow.get(v.via);
    if(pictures.length)v.pictures=pictures;
  }
  preview.photoBytes=photos;
  return {pictures:photos.size,missing};
}
export async function readFeishuLedger(j,plan,approval,driver,{root,clock=Date.now,signal,progress=()=>{}}){
  const valid=ledgerPicker(j).approve(plan,{action:'confirm',...approval});
  check(clock()<plan.expiry,changed);
  const sheets=selected(plan,originalScopes(j)).filter(s=>valid.sheets.includes(s.n));
  await checkDirectory(plan,driver,signal);
  const parts=[],files=new Map(),hash=createHash('sha256');
  let read=0,cells=0,empty=0,omittedCells=0;
  for(const [index,{n,t,columns,optional,references,photos,download}] of sheets.entries()){
    signal.throwIfAborted();
    const withPhotos=download&&valid.download,selection=[...columns,...references,...(withPhotos?photos:[])];
    const max=Math.min(limits.batch-read,Math.floor((500000-cells)/selection.length));
    const onPage=count=>progress({sheet:index+1,total:sheets.length,rows:read+count});
    onPage(0);
    const rows=await archiveRows(t,selection,driver,{signal,max,onPage});
    cells+=rows.length*selection.length;read+=rows.length;
    if(!rows.length){empty++;continue}
    const scope=feishuScope(t),part={id:'F01S'+String(n).padStart(2,'0'),sheet:n,scope,records:[],sources:[],data:[{n:1,c:columns.map(f=>f.name)}]};
    for(const [i,r] of rows.entries()){
      const record=keyHash(r.id);
      check(record,changed);
      const c=columns.map(f=>{
        const v=value(f,r.values[f.name],{id:r.id,t,index:n});
        if(v?.invalid&&optional.has(f.id)){omittedCells++;return ''}
        return v;
      });
      check(!c.some(v=>v?.invalid),'飞书台账表 '+n+' 读取序号 '+(i+1)+' 有多值、链接或无法核实的编号字段，未采用部分结果。请核对该行。');
      const targets=new Set(references.flatMap(f=>sourceRelation(t,f,r.values[f.name])));
      check(targets.size<=1,'台账原记录关联相互冲突，请核对原表。');
      part.sources.push([...targets][0]||'');
      part.records.push(record);part.data.push({n:i+2,c});
      if(withPhotos)files.set(cloudLocator(n,i+1),collectFiles(t,photos,r,n));
    }
    hash.update(JSON.stringify(part));parts.push(part);
  }
  await checkDirectory(plan,driver,signal);
  signal.throwIfAborted();
  check(parts.length,'所选台账子表均为空，请换一份已有编号的台账。');
  const preview=previewCloudLedger(j,parts,hash.digest('hex'),clock);
  const stats=valid.download?await loadPictures(preview,files,driver,{root,signal,progress}):{pictures:0,missing:0};
  if(stats.pictures||stats.missing)await checkDirectory(plan,driver,signal);
  signal.throwIfAborted();
  preview.view.cloud={selected:sheets.length,empty,read,omittedCells,omitted:plan.tables.length-sheets.length,
    download:valid.download,...stats};
  preview.until=clock()+10*60*1000;
  return preview;
}
