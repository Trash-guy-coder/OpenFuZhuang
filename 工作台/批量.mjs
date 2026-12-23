import {writeFile,mkdir,readdir,lstat} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {Writable} from 'node:stream';
import {localFile} from './local-file.mjs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {studio as st,loadBatch,defaults} from './node.mjs';
const usage=[
  '灵策 Galaxy  本地批量清洗',
  'node 工作台/批量.mjs --scope BrandA --day 2026-09-30 --out 新目录 文件1.csv 文件2.xlsx 核对.json',
  '另可使用 --rules 列规则.json 或 --set F01S01.店铺=Store7。--set 可多次指定。',
  '陌生表头、规格拆分先在浏览器核对并另存列规则。这里仅按已确认的规则和本批确定性编号配款。',
  '若业务行必须全部配款，请加 --require-bound。未配时仍出核对包，返回 2。',
  '可在文件后列出图片 ZIP，或用 --photo-dir 指定本机款图目录。--require-photos 可在纯色码表核对缺图。',
  '只有款号的图片可用 --bare-view 正面平铺图 或其他已确认类型。',
  '默认只交图片索引。已获原图授权时添加 --originals 输出独立的 originals.zip（含原始元数据）。',
  '只读取显式指定的本地文件。每个授权分区独立打包。存在待核行时返回 2，导出仍会保留定位。'
].join('\n');
export async function addDirectory(dir,out,depth=0,prefix=''){
  if(depth>12||/^(?:\\\\|\/\/)/.test(resolve(dir)))throw Error('请指定本机且层级合理的款图目录。');
  const info=await lstat(resolve(dir));
  if(info.isSymbolicLink()||!info.isDirectory())throw Error('仅接受普通本地文件夹。');
  for(const entry of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
    if(entry.name.startsWith('.')||entry.isSymbolicLink())continue;
    const path=join(dir,entry.name);
    if(entry.isDirectory())await addDirectory(path,out,depth+1,prefix+entry.name+'/');
    else if(entry.isFile()&&/\.(jpe?g|webp|png)$/i.test(entry.name)){
      if(out.length>=st.limits.images+st.limits.files+st.limits.files)throw Error('图片文件过多，请分批。');
      out.push({...await localFile(path),path:prefix+entry.name});
    }
  }
}
export async function run(args){
  const {values:v,positionals:paths}=parseArgs({args,allowPositionals:true,strict:true,options:{
    scope:{type:'string'},day:{type:'string'},out:{type:'string'},'photo-dir':{type:'string'},'bare-view':{type:'string'},originals:{type:'boolean'},'require-photos':{type:'boolean'},'require-bound':{type:'boolean'},rules:{type:'string'},set:{type:'string',multiple:true},help:{type:'boolean'}
  }});
  if(v.help)return {code:0,message:usage};
  if(!v.scope||!v.day||!v.out||!paths.length||paths.length>st.limits.files*2+st.limits.images)throw Error(usage);
  const options={scope:v.scope,day:v.day,rules:[],bareView:v['bare-view']||'',requirePhotos:!!(v['require-photos']||v['photo-dir']||v.originals)};
  st.context(options);
  const input=[];
  for(const path of paths)input.push(await localFile(path));
  if(v['photo-dir'])await addDirectory(v['photo-dir'],input);
  const parts=await loadBatch(input);
  let plans=defaults(parts);
  if(v.rules){
    for(const part of parts)st.splitPart(part);
    const raw=await localFile(v.rules,512*1024);
    let config;
    try{config=JSON.parse(Buffer.from(await raw.blob.arrayBuffer()).toString('utf8').replace(/^\uFEFF/,''))}catch{throw Error('列规则 JSON 格式错误。')}
    const applied=await st.applyRecipe(parts,plans,config,v.scope);
    if(parts.some(p=>!p.locked&&!applied.matched.includes(p.id)))throw Error('未能对齐所有非连接器表头。请在工作台复核并另存规则。');
    plans=applied.plans;options.rules=applied.rules;
  }
  setDefaults(plans,v.set);
  const job=await st.organize(parts,plans,options);
  return writeBatch(job,v);
}
export function setDefaults(plans,terms){
  for(const term of terms||[]){
    const m=/^(F\d{2}S\d{2})\.([^=]+)=(.+)$/u.exec(term);
    if(!m||!Object.hasOwn(plans,m[1])||!st.catalog[plans[m[1]].table]?.defaults.includes(m[2])||Object.hasOwn(plans[m[1]].fixed,m[2]))throw Error('固定值格式错误、重复或字段不允许整表指定。');
    plans[m[1]].fixed[m[2]]=m[3].trim();
  }
}
export async function writeBatch({result:r,volume},v){
  const out=resolve(v.out);
  if(v.out.startsWith('\\\\')||v.out.startsWith('//'))throw Error('请使用授权的本机输出目录。');
  await mkdir(out,{recursive:false,mode:0o700});
  const summary=[];
  for(const [z,s] of Object.entries(r.zones)){
    const file=z+'.zip';
    const bytes=await st.bundle(r,z,v.onWorkbook,v.onJourney);
    await writeFile(join(out,file),bytes,{flag:'wx',mode:0o600});
    summary.push({zone:z,file,stats:s});
  }
  const p=r.photos?.stats;
  const original=v.originals&&p?.photos?'originals.zip':null;
  if(original){
    const sink=Writable.toWeb(createWriteStream(join(out,original),{flags:'wx',mode:0o600}));
    await volume(0,sink);
  }
  await writeFile(join(out,'完成.json'),JSON.stringify({version:st.version,scope:r.scope,day:r.day,stats:r.stats,packages:summary,
    ...(r.zones.common?{binding:r.binding,styleTags:st.tags.counts(r.cards)}:{}),...(p?{photos:p,original}:{} )},null,2)+'\n',{flag:'wx',mode:0o600});
  const b=r.binding,unready=r.stats.hold||p&&(p.review||p.missing||p.unmatched)||v['require-bound']&&b.unbound;
  const coverage=b.eligible?'已配款 '+b.bound+' / '+b.eligible+' 条，未配 '+b.unbound+' 条。':'';
  return {code:unready?2:0,message:'读取 '+r.stats.read+' 条，可用 '+r.stats.ok+' 条，待核 '+r.stats.hold+' 条，折叠 '+r.stats.dupe+' 条。'+coverage+'已生成 '+summary.length+' 个分区包。'+(p?'图片 '+p.photos+' 张，缺图 '+p.missing+' 款，待核 '+p.review+' 款，未配款 '+p.unmatched+' 处。'+(original?'已另存原图包。':'仅交付图片索引。'):'')};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{const r=await run(process.argv.slice(2));console.log(r.message);process.exitCode=r.code}
  catch(e){
    const reason=e.code==='EEXIST'?'输出目录已存在，请改用新的受限目录。':e.code?'请检查命令参数、本地路径和文件权限。':/[\u4e00-\u9fff]/.test(e.message)?e.message:'无法读取或生成当前批次。';
    console.error(reason);process.exitCode=1;
  }
}
