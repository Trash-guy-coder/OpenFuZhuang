// 只在需要时加载本地权重。无 Python 时仍然可以识别表头、色码、文件名和编号。
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {windowsPixels,toRGBA} from './agent-pixels.mjs';
import {makeInference} from './inference.js';
import {makeFeatureVision} from './feature-vision.js';
import {makeUnderstanding} from './understand.js';
import {db,studio as st} from './node.mjs';

const require=createRequire(import.meta.url);
const model=f=>new URL('./模型/'+f,import.meta.url);
const helper=fileURLToPath(new URL('./助手预览.py',import.meta.url));
let inference,styleVision;
function local(){
  if(inference)return inference;
  const lock=JSON.parse(readFileSync(model('lock.json'),'utf8'));
  function verified(f){
    const b=readFileSync(model(f));
    if(!Object.hasOwn(lock,f)||createHash('sha256').update(b).digest('hex')!==lock[f])throw Error('离线模型文件校验未通过。');
    return b;
  }
  verified('ort.wasm.min.js');
  const loader='ort-wasm-simd-threaded.mjs';
  verified(loader);
  const ref=JSON.parse(verified('参照.json').toString('utf8'));
  styleVision=makeFeatureVision(JSON.parse(verified('款式特征.json').toString('utf8')));
  if(JSON.stringify(ref.viewNames)!==JSON.stringify(st.views))throw Error('离线模型参照与款图标准不一致。');
  return inference=makeInference(require(fileURLToPath(model('ort.wasm.min.js'))),ref,async name=>new Uint8Array(verified(name)),undefined,model(loader).href);
}
export function assistantModels({noModel=false,python}={}){
  const usage={language:noModel?'disabled':'unused',vision:noModel?'disabled':'unused',previews:'unused'};
  const engine=makeUnderstanding(db,st,noModel?null:{language:async names=>{
    try{
      const vec=await local().language(names);usage.language='local';return vec;
    }catch{usage.language='unavailable';throw Error('中文模型不可用，已改用字段特征。')}
  }});
  let command;
  function invoke(cmd,flag,input){
    if(cmd==='windows')return windowsPixels(flag,input);
    return spawnSync(cmd,['-I','-B',helper,flag],{input,windowsHide:true,timeout:flag==='--batch'?45000:15000,maxBuffer:(flag==='--batch'?12:2)*1024*1024,stdio:['pipe','pipe','pipe']});
  }
  function available(){
    if(command===undefined){
      // 不从表格、配置或文件名中读取程序名，不运行安装命令。
      const choices=python?[python]:process.platform==='win32'?['windows','py']:['python3','python'];
      command=choices.find(cmd=>invoke(cmd,'--probe',Buffer.alloc(0)).stdout?.toString()==='galaxy-preview-1')||null;
      usage.previews=command?command==='windows'?'windows':'pillow':'unavailable';
    }
    return !!command;
  }
  async function picture(blob,wantClass=false,feature=''){
    if(!available())return null;
    const classify=wantClass&&!noModel&&usage.vision!=='unavailable';
    const res=invoke(command,classify?'--vision':'--preview',Buffer.from(await blob.arrayBuffer()));
    return res.status===0?analyze(res.stdout,classify,feature):null;
  }
  async function analyze(bytes,classify,feature){
    const pixels=classify?224*224*4:0;
    if(!bytes||bytes.length<=pixels+4)return null;
    const jpeg=bytes.subarray(pixels);
    if(jpeg.readUInt16BE(0)!==0xffd8||jpeg.readUInt16BE(jpeg.length-2)!==0xffd9)return null;
    let suggestion,scores;
    if(classify){
      try{
        const session=local(),rgba=bytes.subarray(0,pixels);
        if(feature&&!styleVision.usable(rgba))return {jpeg,scores:null};
        const {v,vec}=await session.classify(rgba);
        if(feature)scores=styleVision.measure(vec,rgba,feature);
        usage.vision='local';
        const view=st.views[v[0][0]];
        // 类型建议不用于推断款号或自动写入。相近视角只给三类中的大类。
        if(view)suggestion={kind:st.photoKind(view),view,gap:Math.round(10000*(v[0][1]-v[1][1]))};
      }catch{usage.vision='unavailable'}
    }
    return {jpeg,suggestion,scores};
  }
  // 一次只解码当前小组。每张结果都带序号和长度，坏图占空位，不会挤掉后一款。
  async function featureBatch(items){
    if(!items.length)return [];
    if(noModel||!available()||usage.vision==='unavailable')return [];
    if(items.length===1)return [await picture(items[0].blob,true,items[0].view)];
    const bytes=items.reduce((n,p)=>n+p.blob.size,0);
    if(items.length>12||bytes>32*1024*1024)throw Error('本机预处理小组过大。');
    const buffer=Buffer.alloc(4+4*items.length+bytes);
    let offset=buffer.writeUInt32LE(items.length);
    for(const {blob} of items){
      offset=buffer.writeUInt32LE(blob.size,offset);
      buffer.set(new Uint8Array(await blob.arrayBuffer()),offset);offset+=blob.size;
    }
    const res=invoke(command,'--batch',buffer);
    if(res.status!==0||!res.stdout)throw Error('本机图片预处理不可用。');
    const frames=splitFrames(res.stdout,items.length),out=[];
    for(const [i,frame] of frames.entries()){
      if(!frame){out.push(null);continue}
      if(command==='windows')toRGBA(frame);
      out.push(await analyze(frame,true,items[i].view));
    }
    return out;
  }
  return {engine,usage,picture,featureBatch,available,combine:pics=>styleVision.combine(pics)};
}

export function splitFrames(raw,count){
  const images=[];
  let off=0;
  for(let i=0;i<count;i++){
    if(off+8>raw.length||raw.readUInt32LE(off)!==i)throw Error('图片预处理的顺序不符。');
    const n=raw.readUInt32LE(off+4);off+=8;
    if(n&&(n<=224*224*4+4||n>2*1024*1024||off+n>raw.length))throw Error('图片预处理的长度不符。');
    images.push(n?raw.subarray(off,off+n):null);
    off+=n;
  }
  if(off!==raw.length)throw Error('图片预处理的数量不符。');
  return images;
}

// 预算按整款。提取像素时可分组，聚合打标前必须收齐同款的全部图。
// 单次最多 12 张、合计 16 MiB，超过 16 MiB 的单图单独处理。不累积原图。
export async function preselect(job,models,{all=false,enabled=true,previews=false,edits=new Map()}={}){
  const {cards}=job.result,proposals=new Map(),prepared=new Map();
  const stats={...st.tags.featureCounts(cards,edits),analyzed:0,suggested:0,uncertain:0,images:0,deferred:0,failed:0};
  if(!enabled)return {stats,proposals,prepared};
  let group=[],size=0,budget=0;
  function finish(task){
    let value;
    if(!task.failed)try{value=models.combine(task.pics)}catch{}
    if(!value){
      stats.failed++;
      proposals.set(task.style,{model:'clip-style/1',features:[],used:0,why:'本机识别不可用，请手动选择',...(task.basis?{basis:task.basis}:{})});
      return;
    }
    proposals.set(task.style,{...value,...(task.basis?{basis:task.basis}:{})});
    stats.analyzed++;
    if(value.features.length)stats.suggested++;else stats.uncertain++;
  }
  async function flush(){
    if(!group.length)return;
    const valid=[];
    if(models.usage.vision!=='unavailable')for(const item of group){
      const {p,task}=item;
      try{
        const src=await job.sourcePicture(p.路径);
        if(src.hash!==p.SHA256||src.style!==task.style||src.view!==p.角度)continue;
        item.index=valid.length;valid.push(src);
      }catch{}
    }
    let outputs;
    if(valid.length&&models.featureBatch)try{outputs=await models.featureBatch(valid)}catch{}
    if(!outputs){
      // 组合解码不可用时按图隔离处理，仍逐张核对原件。
      outputs=[];
      for(const src of valid){
        try{outputs.push(await models.picture(src.blob,true,src.view))}
        catch{outputs.push(null)}
      }
    }
    for(const {p,index,task} of group){
      const img=index===undefined?null:outputs[index];
      if(img?.scores===undefined)task.failed=true;
      else{
        if(previews&&st.tags.permitted(job.rights?.(p.SHA256,task.style,job.result.day),'内部预览')&&prepared.size<48&&img.jpeg)prepared.set(p.路径,{jpeg:Buffer.from(img.jpeg)});
        stats.images++;
        task.pics.push({kind:p.图片类型,hash:p.SHA256,scores:img.scores});
      }
      if(--task.remaining===0)finish(task);
    }
    group=[];size=0;
  }
  for(const c of cards){
    const v=st.tags.current(c,edits);
    if(!st.tags.eligible(c)||!st.tags.featurePending(c,v)||v.review)continue;
    if(!models.available()||models.usage.vision==='unavailable'){
      finish({style:c.款号,failed:true});
      continue;
    }
    const inputs=st.tags.inputs(c);
    if(!all&&(stats.deferred||budget+inputs.length>48)){stats.deferred++;continue}
    budget+=inputs.length;
    const task={style:c.款号,remaining:inputs.length,pics:[],failed:false,basis:st.tags.basis(c)};
    for(const p of inputs){
      if(group.length>=12||size+p.字节>16*1024*1024)await flush();
      group.push({p,task});size+=p.字节;
    }
  }
  await flush();
  return {stats,proposals,prepared};
}
