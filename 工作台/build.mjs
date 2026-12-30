// node 工作台/build.mjs。构建和使用都无需联网。
import {masthead} from '../数据准备/navigation.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import {standaloneTagPage,uiSources} from './tag-page.mjs';
// 本机三个入口选同一套示例。GitHub 附件从不含本地案例的独立目录构建。
const localCase=process.argv.includes('--local-case'),caseDir=localCase?'本地案例':'示例';
const url=n=>new URL(n,import.meta.url);
const get=async n=>(await readFile(url(n),'utf8')).replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').trimEnd();
const lock=JSON.parse(await get('vendor/lock.json'));
const models=JSON.parse(await get('模型/lock.json')),weights=[];
const viewNames=JSON.parse(await get('款式图片.schema.json')).properties.角度.enum;
const refs=JSON.parse(await get('模型/参照.json'));
if(refs.version!==3||refs.views.length!==viewNames.length+1||JSON.stringify(refs.viewNames)!==JSON.stringify(viewNames)){
  throw Error('图像模型参照和图片类型顺序不一致，请检查模型版本和图片标准。');
}
for(const [file,expected] of Object.entries(models)){
  const b=await readFile(url('模型/'+file));
  if(createHash('sha256').update(b).digest('hex')!==expected)throw Error('本地模型校验不通过 '+file);
  if(file.endsWith('.onnx')||file==='vocab.txt'||file.endsWith('.mjs')||file.endsWith('.wasm')){
    weights.push('<script type="application/octet-stream" id="bin-'+file+'">'+b.toString('base64')+'</script>');
  }
}
for(const lib of lock){
  for(const [name,hash] of Object.entries(lib.sha256)){
    const data=await readFile(url('vendor/'+name));
    if(createHash('sha256').update(data).digest('hex')!==hash)throw Error('本地库校验不通过 '+name);
  }
}
const db=await get('../数据准备/标准.json');
const localDemo=localCase&&JSON.parse(await get('本地案例/三表练习.json'));
const demo=localCase?localDemo.sheets:[];
if(!localCase)for(const name of ['商品色码','飞书评审','退回验货']){
  const path=(name==='退回验货'?'':'../数据准备/')+'示例/'+name+'.csv';
  demo.push({name:name+'.csv',text:await get(path)});
}
// 在三表练习中保留三份 CSV 的来源编号。首行引用与下载工作簿相同的五张款图。
const {unzipSync,zipSync}=createRequire(import.meta.url)('./vendor/fflate.js');
const drawings=unzipSync(await readFile(url('示例/分开交图示例/原图.zip')));
const raw=localCase?unzipSync(await readFile(url(caseDir+'/多视角/原图.zip'))):null;
const practice=localCase?raw:drawings,code=localCase?'JK001':'00127';
const drawn=Object.keys(practice).filter(n=>n.startsWith(code+'_'));
const csv=demo[0].text.split('\n');
const practiceBytes=await readFile(url(caseDir+'/三表练习.xlsx'));
if(localCase&&(localDemo.format!=='ofz-local-demo/1'||localDemo.sha256!==createHash('sha256').update(practiceBytes).digest('hex')))
  throw Error('本机练习已更改，请重新生成本机三表练习。');
const sample=unzipSync(practiceBytes);
if(drawn.length!==5||!csv[1].startsWith(code+',')||drawn.some((n,i)=>!Buffer.from(practice[n]).equals(sample['xl/media/image'+(i+1)+'.png'])))throw Error('请先重新生成三表练习并核对案例图');
demo[0].text=csv.map((line,i)=>line+','+drawn.map(n=>i===0?n.slice(6,-4):i===1?n:'').join(',')).join('\n');
for(const name of drawn)demo.push({name,png:Buffer.from(practice[name]).toString('base64')});
const lines=[];
for(const n of ['vendor/papaparse.js','vendor/xlsx.js','vendor/fflate.js','vendor/zip-native.js','vendor/sax.js','vendor/noble-hashes.js',
  '../数据准备/core.js','tagging.js','catalog.js','department-exports.js','journey-view.js','journey.js','streams.js','xlsx-images.js','intake.js','image-check.js','clean.js','album.js','comparison.js','tag-stream.js','rules.js','xlsx-output.js','output.js'])lines.push(await get(n));
lines.push(await get('模型/ort.wasm.min.js'),await get('inference.js'),await get('understand.js'),await get('linkage.js'),
  await get('browser-model.js'),await get('feature-vision.js'),await get('feature-stream.js'),
  'const GALAXY_FEATURES='+await get('模型/款式特征.json')+';',
  'const GALAXY_WEIGHTS='+JSON.stringify(models)+';');
const tagWorker=[...lines,'const GALAXY_DB='+JSON.stringify(JSON.parse(db))+';',await get('tag-reader.js')].join('\n;\n');
lines.push(await get('assistant.js'),await get('registry.js'),await get('metrics.js'),await get('freeze.js'),await get('vault.js'),await get('vision.js'),await get('session.js'));
lines.push('const GALAXY_REFERENCES='+await get('模型/参照.json')+';');
lines.push('const GALAXY_PHOTO_SCHEMA='+JSON.stringify(JSON.parse(await get('款式图片.schema.json')))+';');
lines.push('const GALAXY_DB='+JSON.stringify(JSON.parse(db))+';\nconst GALAXY_DEMO='+JSON.stringify(demo)+';',await get('worker.js'));
import {foldDesign,designerField,styleField} from '../数据准备/design-fields.mjs';
// 与部门派单共用列名规则。只内联这三个纯函数，不加载联网工具或设计批次。
lines.splice(-1,0,'const designFields=(()=>{const foldDesign='+foldDesign+';return {designerField:'+designerField+',styleField:'+styleField+'}})();');
const designerUI={css:await get('tagger.css'),license:await get('../LICENSE'),
  script:(await get('tagging.js'))+'\n;\n'+(await get('tagger.js'))};
if(/<\/script/i.test(designerUI.script))throw Error('打标网页不能内嵌结束标签。');
new vm.Script(designerUI.script,{filename:'designer-task.js'});
lines.splice(-1,0,'const DESIGNER_UI='+JSON.stringify(designerUI)+';',await get('designer-web.js'));
const worker=lines.join('\n;\n');
const notices=[];
for(const file of ['ort.LICENSE','bge.LICENSE','clip.LICENSE','ort.NOTICE'])notices.push(file+'\n'+await get('模型/'+file));
for(const lib of lock){
  const title=lib.name==='xlsx'?'SheetJS Community Edition -- https://sheetjs.com/\nCopyright (C) 2012-present   SheetJS LLC':lib.name;
  notices.push(title+'  '+lib.version+'\n\n'+await get('vendor/'+lib.name+'.LICENSE'));
}
const pics=Object.fromEntries(await Promise.all(['品牌款图模板','分图模板','合图双细节模板','分图双细节模板','款图练习'].map(async n=>[n,(await readFile(url('示例/'+n+'.xlsx'))).toString('base64')])));
pics['04_单款复盘演练']=(await readFile(url('../数据准备/示例/部门演练/04_单款复盘演练.xlsx'))).toString('base64');
pics['三表练习']=(await readFile(url(caseDir+'/三表练习.xlsx'))).toString('base64');
// 公开试用只从指定的 AI 示例表读取图片。内部品牌案例保留原来的独立目录和逐图核验。
const caseTitle=localCase?'合图与多视角案例':'示例款图';
const caseBook=await readFile(url(localCase?'本地案例/合图与多视角案例.xlsx':'示例/实拍/04_示例款图.xlsx'));
pics[caseTitle]=caseBook.toString('base64');
const embedded=unzipSync(caseBook);
const source=localCase?null:JSON.parse(await get('示例/实拍/照片来源.json'));
const credits=source?.styles.JK001;
if(!localCase){
  if(source.source!=='AI 生成'||!source.tool||credits?.images?.length!==5||new Set(credits.images.map(p=>p.sha256)).size!==5)
    throw Error('公开案例须提供 5 张不同示例图及来源');
  notices.push(['JK001 '+credits.title,source.source+' · '+source.tool,source.note,
    ...credits.images.map(p=>p.name+' · '+p.id),'示例编号、色码、标签和评审内容均为虚构。'].join('\n'));
}
const plates=['正反面平铺合图','模特上身多视角01','模特上身多视角02','设计细节图01','设计细节图02'].map((title,i)=>{
  const b=Buffer.from(embedded['xl/media/image'+(i+1)+(localCase?'.png':'.jpeg')]||[]);
  const match=localCase?b.equals(raw['JK001_'+title+'.png']):createHash('sha256').update(b).digest('hex')===credits.images[i].sha256;
  if(!b.length||!match)throw Error('示例与图片不一致 '+(i+1));
  if(Object.values(drawings).some(image=>b.equals(image)))throw Error('打标示例跨款重复使用图片 '+(i+1));
  return b.toString('base64');
});
for(const name of ['01_商品评审与款图','02_验货与商品日报'])pics[name]=(await readFile(url('示例/跨批练习/'+name+'.xlsx'))).toString('base64');
const compareUI=await get('compare-ui.js');
const picsScript='const GALAXY_CASE='+JSON.stringify({local:localCase,caseTitle,plates})+';\n'+(await get('batch-ui.js'))+'\n'+(await get('gallery.js'))+'\n'+compareUI;
const studioScript=(await get('journey-view.js'))+'\n'+(await get('library-ui.js'))+'\n'+(await get('matching-ui.js'));
const assistantUI=await get('assistant-ui.js');
const tagScript=await uiSources();
const adapter=await get('tag-adapter.js');
const quick=(await get('assistant.js'))+'\n'+(await get('quick-start.js'))+'\n'+(await get('batch-tools.js'));
new vm.Script(quick,{filename:'quick-start.js'});
const app='const GALAXY_PICS='+JSON.stringify(pics)+';\n'+"const GALAXY_NOTICES="+JSON.stringify([await get('../LICENSE'),...notices]).replace(/</g,'\\u003c')+';\n'+(await get('app.js')).replace('/*PHOTOS*/',()=>picsScript).replace('/*STUDIO*/',()=>studioScript+'\n'+assistantUI).replace('/*TAGGER*/',()=>tagScript+'\n;\n'+adapter);
new vm.Script(worker,{filename:'worker.js'});
new vm.Script(app,{filename:'app.js'});
if(/<\/script/i.test(app))throw Error('内联脚本结束标记无效');
const styles=[await get('theme.css'),await get('studio.css'),await get('collection.css'),await get('../数据准备/共用导航.css'),await get('tagger.css'),await get('quick-start.css'),await get('assistant.css')].join('\n');
const html=(await get('页面.html')).replace('/*THEME*/',()=>styles).replace('<!--MASTHEAD-->',()=>masthead('studio'))
  .replace('__WORKER__',()=>Buffer.from(worker).toString('base64')).replace('/*APP*/',()=>quick+'\n'+app)
  .replace('<!--WEIGHTS-->',()=>weights.join('\n'))+'\n';
await writeFile(url('../工作台.html'),html);
console.log('工作台.html',Buffer.byteLength(html),'bytes',localCase?'本机品牌案例':'公开 AI 示例');
// 单文件入口内置部门表、岗位分表及总表，不依赖旁边的 index.html，也不读取网络文件。
if(process.argv.includes('--standalone')){
  const std=JSON.parse(db);
  const specs=[...std.departments,...std.specialists,{name:'全部部门',file:'服装企业取数清单.xlsx',total:true}];
  const forms=await Promise.all(specs.map(async ({name:dept,label,file:name,parent,total})=>{
    const bytes=await readFile(url('../数据准备/'+(total?'':'部门清单/')+name));
    return {dept,label,parent,total,name,data:bytes.toString('base64')};
  }));
  // 单文件版与发布附件使用完全相同的部门包。只收清单和虚构演练，不遍历目录。
  const entries={'LICENSE':await readFile(url('../LICENSE')),
    '00_先看这里.txt':await readFile(url('../数据准备/部门使用说明.txt'))};
  for(const form of forms)entries[(form.total?'':'部门清单/')+form.name]=Buffer.from(form.data,'base64');
  for(const name of ['01_业务部门演练','02_财务演练_虚构','03_人事演练_虚构','04_单款复盘演练','05_客服与直播演练']){
    entries['虚构演练/'+name+'.xlsx']=await readFile(url('../数据准备/示例/部门演练/'+name+'.xlsx'));
  }
  const kit=Buffer.from(zipSync(entries,{level:0,mtime:new Date(2026,11,23)}));
  const all=forms.find(f=>f.total);
  Object.assign(all,{name:'OpenFuZhuang-部门清单与演练.zip',label:'全部清单与演练（ZIP）',data:kit.toString('base64')});
  if(process.argv.includes('--department-kit'))await writeFile(url('../OpenFuZhuang-Departments.zip'),kit,{flag:'wx'});
  const page=html.replace(masthead('studio'),()=>masthead('standalone'))
    .replace('<script>'+quick,()=>'<script>const GALAXY_FORMS='+JSON.stringify(forms)+';\n'+quick);
  if(page.includes('href="./index.html"')||!page.includes('const GALAXY_FORMS=')||!page.includes('data-do="departmentSheets"'))throw Error('单文件部门入口构建失败');
  await writeFile(url('../OpenFuZhuang.html'),page);
  console.log('OpenFuZhuang.html',Buffer.byteLength(page),'bytes');
}
const tagDemo=[{name:'示例款图.xlsx',data:pics[caseTitle]}];
for(const name of ['商品色码.xlsx','原图.zip']){
  tagDemo.push({name,data:(await readFile(url('示例/分开交图示例/'+name))).toString('base64')});
}
const standalone=await standaloneTagPage(tagWorker,tagDemo,notices.join('\n'),
  weights.filter(x=>!x.includes('id="bin-zh.onnx"')&&!x.includes('id="bin-vocab.txt"')).join('\n'));
await writeFile(url('../款式打标.html'),standalone);
console.log('款式打标.html',Buffer.byteLength(standalone),'bytes');
