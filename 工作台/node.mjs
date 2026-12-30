import {readFileSync,writeFileSync,mkdirSync,lstatSync,readdirSync,linkSync,unlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
export const db=JSON.parse(readFileSync(new URL('../数据准备/标准.json',import.meta.url),'utf-8'));
const kit=require('../数据准备/core.js').createKit(db);
const Papa=require('./vendor/papaparse.js'),XLSX=require('./vendor/xlsx.js'),fflate=require('./vendor/fflate.js');
const sha=async b=>createHash('sha256').update(b).digest('hex');
const zip=require('./vendor/zip-native.js'),GalaxyHash=require('./vendor/noble-hashes.js'),GalaxySax=require('./vendor/sax.js');
const {createReviewWorkbook}=require('./xlsx-output.js');
const photoSchema=JSON.parse(readFileSync(new URL('款式图片.schema.json',import.meta.url),'utf-8'));
const deps={photoSchema,createReviewWorkbook,Papa,XLSX,fflate,sha,zip,GalaxyHash,GalaxySax};
const cat=require('./catalog.js').makeCatalog(db,kit);
const streams=require('./streams.js').makeStreams(cat,{...deps,createSha256:()=>createHash('sha256')});
const intake=require('./intake.js').makeIntake(db,kit,cat,deps,streams,require('./xlsx-images.js').makeXlsxReader);
const engine=require('./clean.js').makeCleaner(db,kit,cat);
const checker=require('./image-check.js').makeImageCheck(cat,deps,streams);
export const probeImage=checker.probe;
const album=require('./album.js').makeAlbum(cat,engine,deps,streams,checker);
const comparison=(parts,plans,session,book)=>require('./comparison.js').makeComparison(cat,engine,album,checker,parts,plans,session,book);
const output=require('./output.js').makeOutput(db,cat,engine,deps);
import * as designFields from '../数据准备/design-fields.mjs';
const mapping=require('./rules.js').makeRules(db,cat,engine,sha,designFields);
const learned=require('./understand.js').makeUnderstanding(db,cat);
const registry=require('./registry.js').makeRegistry(db,cat,engine,learned,deps);
const metrics=require('./metrics.js').makeMetrics(db,cat);
const freeze=require('./freeze.js').makeFreeze(db,cat,engine,registry,metrics,deps);
const visionEval=require('./vision-eval.js').makeVisionEvaluator(cat);
export const vaultFor=store=>require('./vault.js').makeVault(registry,cat,deps,store);
export const studio={...cat,...intake,...engine,...output,...mapping,...album,...learned,registry,metrics,freeze,visionEval,comparison};
export const {loadBatch,defaults}=studio;
export const unzip=b=>fflate.unzipSync(b);
export function workbook(sheets,opts={}){
  const book=XLSX.utils.book_new();
  for(const [name,matrix] of Object.entries(sheets))XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(matrix),name);
  return XLSX.write(book,{type:'buffer',bookType:'xlsx',...opts});
}
export {Papa,XLSX,fflate,sha};

// 每个品牌使用一个专用目录。临时文件写完并刷盘后用硬链接发布，不替换其他进程先写入的记录。
export function openFreezeDirectory(directory){
  if(typeof directory!=='string'||!directory.trim())throw Error('请指定本机冻结目录。');
  const dir=resolve(directory);
  mkdirSync(dir,{recursive:true,mode:0o700});
  if(!lstatSync(dir).isDirectory())throw Error('请选择独立的本机冻结目录。');
  const digest=s=>createHash('sha256').update(s).digest('hex');
  const name=key=>digest(key)+'.json';
  const bad='冻结记录损坏或与文件名不符，请从备份核对恢复。';
  function read(file){
    const path=join(dir,file);
    if(!lstatSync(path).isFile())throw Error(bad);
    const text=readFileSync(path,'utf8');
    let data;
    try{data=JSON.parse(text)}catch{throw Error(bad)}
    const record=data?.record,key=record?.manifest?.snapshotKey;
    if(data?.format!=='ofz-freeze-store/1'||typeof key!=='string'||name(key)!==file||
        !record.contentHash||data.checksum!==digest(JSON.stringify(record)))throw Error(bad);
    return record;
  }
  return freeze.createFreezeStore({
    storage:'directory',
    has(key){return !!lstatSync(join(dir,name(key)),{throwIfNoEntry:false})},
    get(key){return this.has(key)?read(name(key)):undefined},
    keys(){return readdirSync(dir).filter(f=>f.endsWith('.json')).sort().map(f=>read(f).manifest.snapshotKey)},
    set(key,record){
      const item={format:'ofz-freeze-store/1',checksum:digest(JSON.stringify(record)),record};
      const tmp=join(dir,'.'+randomUUID()+'.tmp');
      writeFileSync(tmp,JSON.stringify(item),{flag:'wx',flush:true,mode:0o600});
      try{linkSync(tmp,join(dir,name(key)))}
      catch(e){
        if(e.code==='EEXIST')throw Error('冻结记录已存在，禁止覆盖。');
        throw e;
      }finally{unlinkSync(tmp)}
    }
  });
}
