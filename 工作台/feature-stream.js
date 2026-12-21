'use strict';
// 与清洗任务分开传递。先当前款，最多预读后两款。只缓存得分，不缓存原图。
function makeFeatureStream(tags,ai,scorer,session){
  let epoch=0,running=false,next=null;
  const memo=new Map();
  const message=why=>({features:[],used:0,model:scorer.model,why});
  async function one(job,c,live){
    const pics=[];
    for(const p of tags.inputs(c)){
      if(!live())return;
      const hash=p.SHA256,key=hash+'|'+p.角度;
      let scores=memo.get(key);
      if(!memo.has(key)){
        const item=await job.sourcePicture(p.路径);
        if(item.hash!==hash||item.style!==c.款号||item.view!==p.角度)throw Error('款图依据不一致。');
        if(!live())return;
        const pixels=await ai.pixels(item.blob);
        if(!live())return;
        scores=scorer.usable(pixels)?scorer.measure((await ai.classify(pixels)).vec,pixels,p.角度):null;
        if(memo.size>=360)memo.delete(memo.keys().next().value);
        memo.set(key,scores);
      }
      pics.push({kind:p.图片类型,hash,scores});
    }
    return scorer.combine(pics);
  }
  async function drain(){
    if(running)return;
    running=true;
    try{
      while(next){
        const msg=next,turn=epoch,job=session();
        next=null;
        const live=()=>turn===epoch;
        for(const {card,style} of msg.tasks.slice(0,3)){
          if(!live())break;
          const c=job?.result.cards[card];
          let value;
          try{
            if(!c||c.款号!==style||!tags.eligible(c)||msg.proof!==job.result.tagProof)throw Error();
            value=await one(job,c,live);
          }catch{value=message('识别不可用，请手动选择')}
          if(!live())break;
          self.postMessage({tagFeature:msg.token,style,card,value});
        }
      }
    }finally{running=false}
  }
  return msg=>{
    epoch++;
    next=msg.type==='tagPredict'?msg:null;
    if(next)return drain();
  };
}
if(typeof module!=='undefined')module.exports={makeFeatureStream};
