// 打标页始终是本机文件。助手版只嵌入款号、已核对标签和预览索引，不内嵌原表或原图。
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {makeStyleTags} from './tagging.js';
import vm from 'node:vm';
const get=async name=>(await readFile(new URL(name,import.meta.url),'utf8')).replace(/\r\n/g,'\n').trimEnd();
const js=v=>JSON.stringify(v).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
export async function uiSources(){
  return (await Promise.all(['vendor/fflate.js','xlsx-output.js','tagging.js','tagger.js'].map(get))).join('\n;\n');
}
async function page(body,run,assets=''){
  const ui=await uiSources(),css=await get('tagger.css');
  const license=[await get('../LICENSE'),'第三方组件许可与声明','fflate',await get('vendor/fflate.LICENSE'),assets]
    .join('\n\n').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const app=[ui,run].join('\n;\n');
  if(/<\/script/i.test(app))throw Error('打标页面内容无法安全内嵌。');
  new vm.Script(app,{filename:'tagger.js'});
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; img-src 'self' file: data: blob:; style-src 'unsafe-inline'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
<title>款式打标 · 灵策 Galaxy</title>
<style>html,body{margin:0;background:#fff;color:#141413;font-family:Arial,"Microsoft YaHei UI",sans-serif}body:has(.tgZoom:not([hidden])){overflow:hidden}#tagLoad{position:fixed;inset:0;background:#fffffff7;z-index:12;align-content:center;text-align:center;padding:22px}#tagLoad button{font:inherit;padding:10px 18px;background:#111;color:white;border:0;cursor:pointer}#tagLoad p{line-height:1.7}${css}</style>
</head><body><main id="tagPage"></main>${body}
<dialog id="tgLicense" aria-labelledby="tgLicenseTitle">
  <header><strong id="tgLicenseTitle">项目与第三方许可</strong><button type="button" autofocus>关闭</button></header>
  <pre id="notices" tabindex="0">${license}</pre>
</dialog>
<script>${app}</script>
</body></html>
`;
}
// 小批次直接使用命令行算好的建议，不必再为每一份网页打包权重。
async function onDemand(){
  const lock=JSON.parse(await get('模型/lock.json'));
  const checked=async file=>{
    const raw=await readFile(new URL('模型/'+file,import.meta.url));
    if(createHash('sha256').update(raw).digest('hex')!==lock[file])throw Error('本机图像组件校验未通过。');
    return raw;
  };
  const files=['ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm','vision.onnx'];
  const bins=[];
  for(const name of files)bins.push('<script type="application/octet-stream" id="bin-'+name+'">'+(await checked(name)).toString('base64')+'</script>');
  const code=[(await checked('ort.wasm.min.js')).toString('utf8'),await get('inference.js'),await get('browser-model.js'),
    await get('tagging.js'),await get('feature-vision.js'),await get('feature-stream.js'),
    'const GALAXY_FEATURES='+(await checked('款式特征.json')).toString('utf8')+';const GALAXY_WEIGHTS='+js(lock)+';'].join('\n;\n');
  const notice=(await Promise.all(['ort.LICENSE','ort.NOTICE','clip.LICENSE'].map(f=>get('模型/'+f)))).join('\n');
  return {bins:bins.join(''),code,notice};
}
export async function assistantTagPage(result,previews=new Map(),progress=null,references=new Map(),thumbs=new Map(),info={},manualOnly=false){
  const tags=makeStyleTags();
  const cards=result.cards.map(c=>{
    const {款号,款式角色,款式特征,补标原因,角色候选,标签依据,角色来源,特征来源,特征待核,特征待核原因,色款特征差异,图片状态}=c;
    const show=!!补标原因||!!特征待核||!manualOnly&&tags.eligible(c);
    const pics=show?(c.图片||[]).filter(p=>tags.allows(c,p.SHA256,'内部预览')).map(p=>({name:p.角度,src:thumbs.get(previews.get(p.路径)),hash:p.SHA256,bytes:p.字节})):[];
    if((补标原因||特征待核)&&!c.图片?.length)for(const src of references.get(c.款号)||[])pics.push({name:'参考图 · 类型待核',src:thumbs.get(src)});
    return {款号,款式角色,款式特征,补标原因,角色候选,标签依据,角色来源,特征来源,特征待核,...(特征待核原因?{特征待核原因}:{}),...(色款特征差异?{色款特征差异}:{}),图片状态,
      预选:info.proposals?.get(c.款号),
      图片权限:c.图片权限,
      图片:tags.inputs(c).map(({角度,图片类型,SHA256,宽,高,字节})=>({角度,图片类型,SHA256,宽,高,字节,路径:SHA256})),
      ...(pics.length?{previews:pics}:{}),...(c.图片?.length?{有图:true}:{}),
      ...(show&&c.款名?{款名:c.款名}:{}),
      ...(show&&c.色码.length?{颜色:[...new Set(c.色码.map(s=>s.颜色))].slice(0,6),skuCount:c.色码.length}:{})};
  });
  const batch={scope:result.scope,day:result.day,tagProof:result.tagProof,cards};
  const delayed=!!info.stats?.deferred;
  const extra=delayed||cards.some(c=>c.previews?.some(p=>p.hash&&!p.src));
  let assets='',loader='';
  if(extra){
    const ai=delayed?await onDemand():{code:'',bins:'',notice:''};
    const src=[ai.code,...await Promise.all(['vendor/zip-native.js','streams.js','image-check.js','tag-relink.js'].map(get))].join('\n;\n');
    new vm.Script(src,{filename:'tag-relink.js'});
    assets=await get('vendor/zipjs.LICENSE')+'\n'+ai.notice;
    loader=ai.bins+'<script type="application/octet-stream" id="tgRelink">'+Buffer.from(src).toString('base64')+'</script>';
  }
  return page(loader,`const batch=${js(batch)},saved=${js(progress)},edits=saved?makeStyleTags().read(batch,saved):new Map();
const tags=makeStyleTags(),manualOnly=${js(manualOnly)};
const first=batch.cards.find(c=>manualOnly?(c.补标原因&&!edits.get(c.款号)?.role||c.特征待核&&tags.featurePending(c,tags.current(c,edits))):tags.reviewable(c)&&!tags.done(c,tags.current(c,edits)));
mountStyleTagger(document.querySelector('#tagPage'),batch,{agent:true,manualOnly,edits,supply:tagWeightProvider(),cursor:first?.款号});`,assets);
}
export async function standaloneTagPage(worker,demo,notices,weights){
  new vm.Script(worker,{filename:'tag-reader.js'});
  const body=`<input type="file" id="tagInput" multiple accept=".csv,.tsv,.xlsx,.xls,.zip,.png,.jpg,.jpeg,.webp" hidden>
  <div id="tagLoad" role="status"><p>正在读取示例…</p><button type="button" hidden>知道了</button></div>
  <script type="application/octet-stream" id="tagEngine">${Buffer.from(worker).toString('base64')}</script>`;
  return page(body+weights,'const demoInputs='+js(demo)+';\n'+await get('tag-standalone.js'),notices);
}
