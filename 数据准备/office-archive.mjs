// 桌面完整资料包。MCP 及标准报表继续使用各自的字段清单和交付格式。
import {randomBytes} from 'node:crypto';
import {designDepartment,designerValues,designPersonType,foldDesign,pictureAttachment} from './design-fields.mjs';
import {mkdir,writeFile,rename,rm,realpath,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {check,IntakeError} from './transport.mjs';
import {only,limits,locate,sameTable,archiveHeaders,archiveRows,archiveLimit} from './office-records.mjs';
import {home,rootDir} from './office-batch.mjs';
import {digest,cellValue,cellText,textBody,attachmentType} from './office-values.mjs';
import {fileLimit} from './office-assets.mjs';
import {fileTarget,discover,checkDirectory} from './office-file.mjs';
const uid=()=>randomBytes(12).toString('hex');
const error='资料范围或列选择已改变，请重新识别并确认。';
const platforms={feishu:'飞书',dingtalk:'钉钉',wecom:'企业微信'};
const aliases=[/^(ERP)?款号$/i,/^(颜色|色名|颜色名称)$/, /^(ERP)?SKU(编码)?$/i];
const write=(name,bytes)=>writeFile(name,bytes,{flag:'wx',mode:0o600});
const valid=x=>typeof x==='string'&&/^[A-Za-z0-9_][\w.-]{4,199}$/.test(x);
function documentTarget(source,address){
  let doc=address;
  if(!valid(doc)||source==='feishu'){
    const bad='请填写飞书 /docx/、钉钉 /i/nodes/ 或企微 /doc/ 正文地址，不支持知识库目录或外部网站。';
    let u;
    try{u=new URL(address)}catch{throw new IntakeError(bad)}
    check(u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&!u.hash&&
      [...u.searchParams.keys()].every(k=>['from','copy_link','open_in_browser','fromScene','scene','utm_source'].includes(k)),bad);
    const match=source==='feishu'&&/(^|\.)feishu\.cn$/.test(u.hostname)?/^\/docx\/([a-zA-Z0-9]+)\/?$/.exec(u.pathname):
      source==='dingtalk'&&u.hostname==='alidocs.dingtalk.com'?/^\/i\/nodes\/([\w-]+)\/?$/.exec(u.pathname):
      source==='wecom'&&u.hostname==='doc.weixin.qq.com'?/^\/(?:doc|docx)\/([\w-]+)\/?$/.exec(u.pathname):null;
    check(valid(match?.[1]),bad);doc=match[1];
  }
  return {source,where:{doc,...(source==='feishu'?{host:new URL(address).hostname}:{})},document:true,fields:[],excluded:0};
}
function sourceInfo(t){
  const w=t.where;
  if(t.whole)return {title:t.title,whole:true};
  if(t.document)return {address:w.host?'https://'+w.host+'/docx/'+w.doc:w.doc,sheet:''};
  return t.source==='feishu'?{address:'https://'+w.host+'/base/'+w.app+'?table='+w.table+'&view='+w.view,sheet:''}:
    {address:w.base||w.docid,sheet:w.table||w.sheet_title};
}
export async function planArchive(input,driver,connected,{signal,clock=Date.now,onStep=()=>{},department}={}){
  check(only(input,['scope','tables','allSheets'])&&(input.allSheets===undefined||input.allSheets===true)&&typeof input.scope==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(input.scope)&&
    Array.isArray(input.tables)&&input.tables.length&&input.tables.length<=limits.tables,error);
  const used=new Set();
  let file;
  let tables=input.tables.map(item=>{
    check(only(item,['source','address','sheet','document'])&&typeof item.source==='string'&&Object.hasOwn(platforms,item.source)&&
      connected.has(item.source)&&typeof item.document==='boolean'&&typeof item.address==='string'&&item.address.length<=2048,error);
    const {source,address,sheet=''}=item;
    if(input.allSheets){
      check(input.tables.length===1&&!item.document&&!sheet,error);
      file=fileTarget(source,address);
      return null;
    }
    check(!item.document||sheet==='',error);
    const t=item.document?documentTarget(source,address):locate({source,address,sheet});
    const key=t.document?source+':doc:'+t.where.doc:sameTable(t);
    check(!used.has(key),'同一张表或文档只需要选择一次。');used.add(key);
    return t;
  });
  if(file){
    onStep({index:0,rows:0,directory:true});
    const found=await discover(file,driver,signal);
    tables=found.tables;
    file.ignored=found.ignored;
  }
  for(const [index,t] of tables.entries()){
    signal?.throwIfAborted();
    onStep({index,rows:0,...(file?{sheets:tables.length}:{})});
    if(t.source==='feishu'&&driver.capabilities){
      const caps=driver.capabilities();
      check(t.document?caps.document:caps.table,t.document?'当前飞书应用缺少新版文档阅读权限。请开通 docx:document:readonly，或先移除此文档。':'飞书缺少表格读取权限。');
      t.broader=!!caps.broader;t.noMedia=!caps.media;
    }
    if(t.whole&&department===designDepartment)t.design=true;
    if(!t.document)Object.assign(t,await archiveHeaders(t,driver,{signal}));
  }
  check(!file||tables.some(t=>t.fields.length),'这份文件没有支持的业务列，请检查表格和字段权限。');
  return {archive:true,id:uid(),expiry:clock()+limits.ttl,scope:input.scope,tables,...(file?{file}:{})};
}
export function showArchive(plan){
  return {...plan,...(plan.file?{file:{source:plan.file.source,address:plan.file.address,ignored:plan.file.ignored}}:{}),tables:plan.tables.map(t=>({
    source:t.source,...sourceInfo(t),document:!!t.document,excluded:t.excluded,broader:!!t.broader,noMedia:!!t.noMedia,
    fields:t.fields.map(({name,type})=>({name,type})),maxColumns:limits.fields,groupSize:archiveLimit(t.source),
    keys:aliases.map(re=>{
      const hits=t.fields.filter(f=>['text','number','tag'].includes(f.type)&&re.test(f.name.replace(/\s/g,'')));
      return hits.length===1?t.fields.indexOf(hits[0]):-1;
    })
  }))};
}
function confirmArchive(plan,a,clock){
  check(plan?.archive&&clock()<plan.expiry&&only(a,['id','confirm','maps','download','allSheets','picturesOnly'])&&a.allSheets===(plan.file?true:undefined)&&a.id===plan.id&&a.confirm===true&&
    typeof a.download==='boolean'&&Array.isArray(a.maps)&&a.maps.length===plan.tables.length,error);
  check(a.picturesOnly===undefined||a.picturesOnly===true&&!a.download&&plan.department===designDepartment&&plan.file,error);
  return a.maps.map((given,i)=>{
    const t=plan.tables[i];
    const map=plan.file&&given?.columns==='all'?{...given,columns:t.fields.map((_,n)=>n)}:given;
    check(only(map,['columns','keys'])&&Array.isArray(map.columns)&&new Set(map.columns).size===map.columns.length&&
      (t.document||t.whole&&!t.fields.length?map.columns.length===0:map.columns.length>0)&&map.columns.every(n=>Number.isInteger(n)&&t.fields[n])&&
      Array.isArray(map.keys)&&map.keys.length===3&&map.keys.every(n=>n===-1||(map.columns.includes(n)&&
        ['text','number','tag'].includes(t.fields[n].type))),error);
    const selected=map.keys.filter(n=>n!==-1);
    check(new Set(selected).size===selected.length,'款号、颜色和 SKU 请使用不同的列。');
    const fields=map.columns.map(n=>t.fields[n]);
    check(fields.length<=limits.fields,error);
    return {fields,identity:map.keys.map(n=>t.fields[n]?.name||'')};
  });
}
function recordIdentity(row,identity){
  return identity.map(k=>{
    const value=k?row.values[k]:null;
    if(value==null||typeof value==='object'&&(!Array.isArray(value)||value.length!==1||typeof value[0]==='object'))return '';
    const text=cellText(value).trim();
    return text.length<=120&&!/〔|https?:\/\//i.test(text)?text:'';
  });
}
function associate(tables){
  const styles=new Map(),records=new Map();
  const group=(t,sub,id)=>JSON.stringify([t.source,t.where.app||t.where.base||t.where.docid,sub,id]);
  for(const t of tables)for(const row of t.rows){
    const [style,color,sku]=row.keys;
    if(style&&sku){
      const values=styles.get(sku)||new Map();values.set(JSON.stringify([style,color]),[style,color]);styles.set(sku,values);
    }
    records.set(group(t,t.where.table||t.where.sheet_id||t.where.sheet_title,row.id),[t.number,row.order]);
  }
  for(const t of tables)for(const r of t.rows){
    const [style,color,sku]=r.keys;
    const options=styles.get(sku);
    if(sku&&options?.size===1){
      const [[s,c]]=options.values();
      if((!style||s===style)&&(!color||!c||c===color)){
        if(!style||(!color&&c)){r.keys=[s,color||c,sku];r.basis='同品牌唯一 SKU'}
      }else r.issues.push({reason:'SKU 对应的款号或颜色冲突，保留原值'});
    }else if(options?.size>1)r.issues.push({reason:'同一 SKU 存在多组款色，未跨行补配'});
    for(const a of r.assets){
      a.keys=r.keys;a.basis=r.basis;
      if(!r.keys[0])r.issues.push({column:a.column,reason:'附件缺少可核对的款号，保留原行关联'});
    }
    for(const rel of r.relations){
      const target=t.source==='wecom'&&!t.where.sheet_id?rel.sheet:rel.external?'':rel.table;
      rel.matches=rel.ids.map(id=>target?records.get(group(t,target,id))||null:null);
      if(rel.matches.some(v=>!v))r.issues.push({column:rel.column,reason:'关联目标未能在本批唯一定位，未追读其他表'});
    }
  }
}
function normalize(table,rows,tasks){
  const seen=new Map();
  table.rows=rows.map((source,i)=>{
    const row={id:source.id,order:i+1,values:Object.create(null),keys:[],basis:'原行',tags:[],links:[],assets:[],relations:[],issues:[]};
    const issue=(reason,column='')=>row.issues.push({column,reason});
    for(const field of table.fields){
      row.values[field.name]=cellValue(field,source.values[field.name],{row,t:table,index:table.number,tasks,issue});
    }
    row.keys=recordIdentity(row,table.identity);
    if(!row.assets.length){
      const hash=digest(JSON.stringify(row.values));
      if(seen.has(hash)){row.duplicateOf=seen.get(hash);issue('所选列与本表第 '+row.duplicateOf+' 行相同，保留两行')}
      else seen.set(hash,row.order);
    }
    return row;
  });
}
async function download(tasks,tmp,driver,opts){
  const hashes=new Map(),known=new Map();
  let bytes=0,attempts=0;
  const dir=join(tmp,'附件');
  if(tasks.length)await mkdir(dir,{mode:0o700});
  for(const {row,asset,t,file} of tasks){
    opts.signal?.throwIfAborted();
    opts.onStep?.({index:t.number-1,rows:t.rows.length,attachments:attempts});
    const ref=JSON.stringify([t.number,file.row,file.field,file.token]);
    const fail=reason=>{asset.state=reason;row.issues.push({column:asset.column,reason})};
    if(t.noMedia){fail('飞书未授予素材下载权限');continue}
    if(known.has(ref)){Object.assign(asset,known.get(ref),{state:'复用相同附件'});continue}
    if(asset.size>fileLimit||attempts>=500||bytes+(asset.size||1)>256*1024*1024){fail('超过本批下载限制');continue}
    attempts++;
    let data,ext;
    try{
      data=await driver.asset(t,file,tmp,opts.signal);
      opts.signal?.throwIfAborted();
      ext=attachmentType(data,asset.name);
      if(asset.size&&asset.size!==data.length){fail('附件大小与原记录不符');continue}
      if(opts.picturesOnly&&!['.png','.jpg','.gif','.bmp','.webp'].includes(ext)){fail('附件不是可显示的款图，仅留索引');continue}
      if(file.image&&!['.png','.jpg','.gif','.bmp','.webp','.tif'].includes(ext)){fail('图片内容无法确认');continue}
    }catch{
      opts.signal?.throwIfAborted();
      fail('附件未取得，请核对原表、下载权限或工具版本');continue;
    }
    const sha=digest(data),existing=hashes.get(sha);
    if(!existing&&bytes+data.length>256*1024*1024){fail('超过本批下载限制');continue}
    const path=existing||'附件/'+sha+ext;
    if(!existing){await write(join(tmp,path),data);hashes.set(sha,path);bytes+=data.length}
    const proof={path,sha,size:data.length};
    known.set(ref,proof);Object.assign(asset,proof,{state:existing?'复用相同附件':'已保存'});
    if(ext==='.bin')row.issues.push({column:asset.column,reason:'附件类型未核实，以数据文件保存'});
  }
  return hashes.size;
}
export async function receiveArchive(plan,approval,driver,opts={}){
  const {signal,clock=Date.now}=opts;
  const maps=confirmArchive(plan,approval,clock);
  await checkDirectory(plan,driver,signal);
  const root=await rootDir(opts.root||home(),opts.existingRoot);
  const team=plan.department?await import('./office-department.mjs'):null;
  const name='资料_'+(team?team.department(plan.department).name+'_':'')+new Date().toISOString().replace(/\D/g,'').slice(0,14)+'_'+uid().slice(0,10);
  const tmp=join(root,'.未完成_'+name),folder=join(root,name);
  await mkdir(tmp,{mode:0o700});
  try{
    const tables=[],tasks=[],designers=new Map(),aliases=new Map(),ambiguous=new Set();
    // 平台若已在所选列返回标识，仅在本次读取内排除同名不同人的情况，标识不进入分工记录。
    function observe(name,identifier){
      if(typeof identifier!=='string'||!identifier)return;
      const k=foldDesign(name);
      if(aliases.has(k)&&aliases.get(k)!==identifier)ambiguous.add(k);
      aliases.set(k,identifier);
    }
    let count=0,cells=0;
    for(const [i,t] of plan.tables.entries()){
      signal?.throwIfAborted();
      const table={number:i+1,source:t.source,where:t.where,...maps[i],excluded:t.excluded,noMedia:!!t.noMedia,rows:[],
        ...(t.whole?{title:t.title,whole:true}:{}),available:t.fields.length};
      tables.push(table);
      const onPage=(rows,group,groups)=>opts.onStep?.({index:i,rows,group,groups,...(plan.file?{sheets:plan.tables.length}:{})});
      onPage(0);
      if(t.document){
        const notices=new Set();
        const body=textBody(await driver.asset(t,null,tmp,signal),s=>notices.add(s));
        signal?.throwIfAborted();
        const path='文档_'+table.number+'_'+platforms[t.source]+'.txt';
        await write(join(tmp,path),body);
        table.document={path,sha:digest(body),characters:body.length,notices:[...notices]};
      }else{
        table.audit={};
        const max=t.whole?Math.min(limits.batch-count,Math.floor((500000-cells)/Math.max(table.fields.length,1))):Math.min(limits.rows,limits.batch-count);
        const rows=await archiveRows(t,table.fields,driver,{signal,onPage,max,audit:table.audit});
        cells+=rows.length*table.fields.length;
        check(cells<=500000,'本批资料超过 50 万个单元格，请分批归档。');
        // 设计人只进入本机分工流程，不进入原始索引、通用清洗表、MCP 或回执。
        const people=table.fields.filter(f=>f.type==='designer');
        if(people.length){
          check(plan.department===designDepartment&&t.design===true,error);
          designers.set(table.number,rows.map(r=>people.flatMap(f=>{
            const raw=r.values[f.name];
            return designerValues(raw,{person:designPersonType(t.source,f.kind),observe});
          })));
          table.fields=table.fields.filter(f=>f.type!=='designer');
          table.available-=people.length;
        }
        count+=rows.length;normalize(table,rows,tasks);
      }
    }
    signal?.throwIfAborted();
    await checkDirectory(plan,driver,signal);
    if(team)team.checkBrands(tables);
    if(ambiguous.size)for(const lists of designers.values())for(const names of lists)
      if(names.some(n=>ambiguous.has(foldDesign(n))))names.push(null);
    aliases.clear();ambiguous.clear();
    associate(tables); // 设计开发的最终编号由部门清洗层再次核对尺码、转款和冲突。
    if(approval.download)await download(tasks,tmp,driver,opts);
    else if(approval.picturesOnly){
      const images=tasks.filter(({asset,t})=>!t.noMedia&&pictureAttachment(asset));
      for(const {asset} of images)asset.pictureRequested=true;
      await download(images,tmp,driver,{...opts,picturesOnly:true});
    }
    signal?.throwIfAborted();opts.onClean?.();
    const {publishArchive}=await import('./office-index.mjs');
    const clean=team?await team.cleanDepartment(tmp,tables,plan.scope,plan.department,signal,designers):null;
    const output=await publishArchive(tmp,tables,plan.scope,approval.download||!!approval.picturesOnly,signal,plan.file,clean,approval.picturesOnly);
    signal?.throwIfAborted();
    await rename(tmp,folder);
    const reportCounts={};
    for(const t of tables){
      const c=t.cleaning;
      if(c?.report)reportCounts[c.report]=(reportCounts[c.report]||0)+(c.stats?.ok||0);
    }
    return {...output,folder,...(team?{reportCounts}:{}),...(clean?.design?{design:clean.design}:{})};
  }catch(e){
    if(!(await lstat(tmp)).isSymbolicLink()&&await realpath(tmp)===tmp)await rm(tmp,{recursive:true,force:true,maxRetries:2});
    throw e;
  }
}
