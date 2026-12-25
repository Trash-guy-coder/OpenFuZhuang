// 只向本批本机页面提供经过筛选的业务字段，不发出任何网页请求。
import {readFile,lstat,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {cellText,cleanURL,digest} from './office-values.mjs';
import {check} from './transport.mjs';

export const browserFile='查看本批资料.html';
const platform={feishu:'飞书',dingtalk:'钉钉',wecom:'企业微信'};
const assetPath=/^附件\/([0-9a-f]{64})\.(jpg|png|gif|webp|bmp|tif|pdf|txt|zip|xlsx|docx|pptx|psd|bin)$/;
const pictures={jpg:'jpeg',png:'png',gif:'gif',webp:'webp',bmp:'bmp'};
const changed='本批文件已移动或更改，请打开结果文件夹核对。';
// 图片引用从归档附件生成。浏览器只能拿到会话内的随机编号。
export function savedPictures(assets){
  const files=new Map();
  for(const a of assets||[]){
    const m=typeof a?.path==='string'&&assetPath.exec(a.path);
    if(!m||m[1]!==a.sha||!pictures[m[2]]||!Number.isSafeInteger(a.size)||a.size<1||a.size>32*1024*1024)continue;
    files.set(a.sha,{path:a.path,key:a.sha,size:a.size,image:pictures[m[2]]});
  }
  return [...files.values()];
}
export function ordinaryLink(value){
  const safe=cleanURL(value);
  if(!safe||value!==safe)return '';
  const u=new URL(safe);
  if(!u.hostname.includes('.')||!/[a-z]$/i.test(u.hostname)||u.port||
     /(^|\.)(localhost|internal|local|lan|home|onion)\.?$/i.test(u.hostname))return '';
  return safe;
}
export function reportModel({summary:s,tables}){
  const files=new Map(),issues=[];
  let ordinal=0,labels=0;
  const model={day:s.day,team:s.cleaning?.team||'',files:[],issues,tables:[]};
  for(const t of tables){
    const rowName=t.title||platform[t.source]+' '+t.number;
    const title=platform[t.source]+' · '+rowName;
    const table={num:t.number,title,columns:t.fields.map(f=>f.name),rows:[],
      mode:t.cleaning?.name||t.cleaning?.mode||'',excluded:t.excluded||0};
    model.tables.push(table);
    if(t.document){
      if(t.document.path==='文档_'+t.number+'_'+platform[t.source]+'.txt'){
        table.doc=t.document.path;table.docHash=t.document.sha;
      }
      for(const reason of t.document.notices)issues.push([t.number,'','正文',reason]);
      continue;
    }
    if(!t.fields.length)issues.push([t.number,'','','没有可归档字段，仅保留子表目录']);
    for(const r of t.rows){
      const row={n:r.order,v:table.columns.map(k=>Object.hasOwn(r.values,k)?cellText(r.values[k]):'')};
      labels+=r.tags.length;
      if(r.tags.length)row.labels=r.tags.map(a=>[a.column,a.label]);
      if(r.links.length)row.links=r.links.map(a=>[a.column,a.title,ordinaryLink(a.url),a.url,ordinal++]);
      for(const a of r.assets){
        const match=typeof a.path==='string'&&assetPath.exec(a.path);
        if(!match||match[1]!==a.sha||!Number.isSafeInteger(a.size)||a.size<1||a.size>32*1024*1024)continue;
        if(!files.has(a.sha)){
          files.set(a.sha,model.files.length);
          model.files.push({path:a.path,name:a.name,key:a.sha,size:a.size,image:pictures[match[2]]||'',refs:[]});
        }
        const n=files.get(a.sha);
        model.files[n].refs.push([t.number,r.order,a.column]);
        (row.files??=[]).push([a.column,n]);
      }
      for(const i of r.issues)issues.push([t.number,r.order,i.column||'',i.reason]);
      table.rows.push(row);
    }
  }
  check(ordinal===s.links&&labels===s.tags&&model.files.length===s.files&&model.issues.length===s.issues&&
    model.tables.reduce((n,t)=>n+t.rows.length,0)===s.read,'资料索引计数不一致，请先核对本批文件。');
  return model;
}

export async function viewHtml(model){
  const [css,js]=await Promise.all(['office-view.css','office-view.js'].map(name=>readFile(new URL(name,import.meta.url),'utf8')));
  const nonce=randomBytes(18).toString('base64');
  const safe=JSON.stringify(model).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; object-src \'none\'; connect-src \'none\'; base-uri \'none\'; form-action \'none\'; img-src file: data:; style-src \'nonce-'+nonce+'\'; script-src \'nonce-'+nonce+'\'">'+
    '<title>本批资料 · OpenFuZhuang</title><style nonce="'+nonce+'">body{background:#fff;margin:0;padding:0 14px}'+css+'</style>'+
    '<main class="ofzView" id="localView"></main><script id="localData" type="application/json" nonce="'+nonce+'">'+safe+'</script>'+
    '<script nonce="'+nonce+'">'+js+'</script></html>';
}

// 传入的必须是本批资料库中的附件条目。文件名由本机生成的内容摘要限定。
export async function readPicture(folder,file){
  const match=assetPath.exec(file?.path||'');
  check(match&&match[1]===file.key&&file.image&&pictures[match[2]]===file.image,changed);
  const path=join(folder,file.path);
  const info=await lstat(path);
  check(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&info.size===file.size&&info.size<=32*1024*1024&&await realpath(path)===path,changed);
  const bytes=await readFile(path);
  check(digest(bytes)===file.key,changed);
  return 'data:image/'+file.image+';base64,'+bytes.toString('base64');
}
export async function readDocument(folder,table){
  check(/^文档_\d+_(飞书|钉钉|企业微信)\.txt$/.test(table?.doc||'')&&typeof table.docHash==='string',changed);
  const path=join(folder,table.doc),info=await lstat(path);
  check(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&info.size<=6*1024*1024&&await realpath(path)===path,changed);
  const bytes=await readFile(path);
  check(digest(bytes)===table.docHash,changed);
  return bytes.toString('utf8');
}
export async function loadReport(output){
  check(output?.summary?.archive&&output.proof.library,changed);
  const path=join(output.folder,'资料库.json'),info=await lstat(path);
  check(info.isFile()&&!info.isSymbolicLink()&&info.size===output.proof.library.size&&info.size<96*1024*1024&&await realpath(path)===path,changed);
  const bytes=await readFile(path);
  check(digest(bytes)===output.proof.library.sha,changed);
  return reportModel(JSON.parse(bytes));
}
