// 本机核对材料。限定预览和建议数量，完整待核清单逐行写出，不把原图、文件路径或明细传给助手。
import {open,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {studio as st} from './node.mjs';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const options={flag:'wx',mode:0o600};
export const save=(folder,name,data)=>writeFile(join(folder,name),data,options);
export const json=(folder,name,data)=>save(folder,name,JSON.stringify(data,null,2)+'\n');

// 复核和重放共用相同的候选证据，防止把临时建议套到另一行。
export function proposals(parts,plans,job,selection){
  const {result:r}=job;
  const index=st.linker.candidates(r.rows);
  const extra=st.linker.hints(parts,plans,selection?{rows:selection}:r,st.splitSpec,selection?.length||50);
  const comparison=st.comparison(parts,plans,job);
  return async row=>{
    if(!row.unbound||row.blocked||row.zone!=='common'||row.status!=='ok'||row.frozen||row.redacted)return [];
    const exact=await comparison.exact(row);
    const ranked=index.suggest(row,extra.get(row.id),exact?[exact]:[]);
    return ranked.sort((a,b)=>Number(b.style===exact?.style)-Number(a.style===exact?.style)).slice(0,3)
      .map(({style,rank,proof})=>({style,rank,proof,identical:style===exact?.style}));
  };
}
export async function reviewRows(folder,parts,plans,job,report,choices){
  if(!job)return;
  const r=job.result;
  const fp=folder?await open(join(folder,'待核.jsonl'),'wx',0o600):null;
  let buf='',count=0,suggested=0,recommend;
  async function flush(){
    if(fp&&buf)await fp.writeFile(buf);
    buf='';
  }
  const record=value=>{
    count++;
    if(value.zone==='common'&&report.examples.length<8)report.examples.push({at:value.at,reason:value.reason});
    if(fp)buf+=JSON.stringify(value)+'\n';
  };
  try{
    for(const row of r.rows){
      if(row.status!=='hold'&&!row.unbound&&!row.businessReview)continue;
      const line={at:row.id,table:row.table,zone:row.zone,
        reason:row.status==='hold'?row.errors.join(' / '):[row.unbound,row.businessReview].filter(Boolean).join(' / '),
        status:row.status==='hold'?'hold':row.blocked?'conflict':row.unbound?'unbound':'business'};
      if(fp&&row.zone==='common'&&row.unbound&&!row.blocked&&!row.redacted&&!row.frozen&&suggested<50&&r.cards.length){
        recommend??=proposals(parts,plans,job);
        const list=await recommend(row);
        if(list.length){
          line.suggestions=list;
          choices.links.push({id:row.id,candidates:list,style:'',approved:false,...(st.linker.identity(row)?.[0]==='开发号'?{confirmDevelopment:false}:{})});
        }
        suggested++;
      }
      record(line);
      if(buf.length>=128*1024)await flush();
    }
    for(const item of r.reconciliation?.items||[]){
      record({at:item.refs[0],status:'reconciliation',zone:'common',table:item.table,refs:item.refs,owner:item.owner,
        reason:'商品运营核对合计与分码'+(item.quantityDiff!=='0'?'，差 '+item.quantityDiff+' 件':'')+
          (item.amountDiff!=null&&item.amountDiff!=='0'?'，金额不平':'')+(item.scopeConflict?'，归属不一致':'')});
      if(buf.length>=128*1024)await flush();
    }
    for(const item of r.photos?.issues||[]){
      record({at:item.位置,status:'image',zone:'common',reason:item.问题});
      if(buf.length>=128*1024)await flush();
    }
    await flush();
    report.issueCount=count;
    report.candidateRowsExamined=suggested;
  }finally{await fp?.close()}
}

// 只处理已校验图片。候选图最多识别 12 张，核对页最多 48 张，优先待核记录。
// 助手可按编号给出选择，不能仅凭相似度改变归属。
export async function visuals(folder,parts,plans,job,models,report,choices,settings){
  const show=!!(folder&&settings.previews),r=job?.result;
  const comparison=st.comparison(parts,plans,job);
  const sections=[],cache=new Map(),references=new Map(),thumbs=new Map(),stats={included:0,failed:0,queued:job?.queue?.size||0,examined:0,hints:[]};
  const render=async (title,why,items)=>{
    if(!show||!items.length)return;
    const html=items.map(p=>`<figure><a href="${p.path}"><img alt="${esc(p.name)}" src="${p.path}"></a><figcaption>${esc(p.name)}</figcaption></figure>`).join('');
    sections.push(`<section><h2>${esc(title)}</h2><p>${esc(why)}</p><div class="strip">${html}</div></section>`);
  };
  async function prepare(key,read,name,classify=false){
    if(cache.has(key))return {...cache.get(key),name};
    if(!models.available())return null;
    let img;
    try{img=settings.prepared?.get(key)||await models.picture(await read(),classify)}catch{}
    if(!img){stats.failed++;return null}
    const out={name,suggestion:img.suggestion};
    if(show&&stats.included<48){
      const file='预览-'+String(++stats.included).padStart(2,'0')+'.jpg';
      await save(folder,file,img.jpeg);
      out.path=file;
      thumbs.set(file,'data:image/jpeg;base64,'+Buffer.from(img.jpeg).toString('base64'));
    }
    cache.set(key,out);
    return out;
  }
  // 模型只建议图片类型。原图经取证后，选择必须再按原件摘要重放。
  for(const [ref,rec] of job?.queue||[]){
    if(stats.examined>=12)break;
    stats.examined++;
    let image;
    try{image=await job.sourcePicture(ref)}catch{stats.failed++;continue}
    const permit=job.rights?.(image.hash,image.style,r.day);
    const infer=!rec.view&&!settings.noModel&&st.tags.permitted(permit,'本机识别');
    const file=(show&&st.tags.permitted(permit,'内部预览')||!show&&infer)?await prepare(image.hash,()=>image.blob,ref,infer):null;
    const decision={ref,hash:image.hash,style:image.style||'',view:image.view||'',approved:false};
    if(file?.suggestion){
      decision.suggestion=file.suggestion;
      stats.hints.push({ref,kind:file.suggestion.kind,confirmed:false});
    }
    if(file?.path){
      decision.preview=file.path;
      if(image.style&&!image.view){
        if(!references.has(image.style))references.set(image.style,[]);
        const list=references.get(image.style);
        if(list.length<st.maxPerStyle&&!list.includes(file.path))list.push(file.path);
      }
      const note=file.suggestion?'类型建议为'+file.suggestion.kind+'，仅供复核。':'请核实款号和图片类型。';
      await render([ref,decision.style,'未收录'].filter(Boolean).join('　/　'),note,[file]);
    }
    choices.photos.push(decision);
  }
  if(show&&(parts.media?.loose.length||parts.some(p=>p.pics?.length))){
    const drawn=new Set();
    async function draw(msg,id,why){
      const page=comparison.page(msg),m=page.manifest;
      for(const g of m.groups){
        const target=g.raw?id:g.name+m.style;
        if(drawn.has(target)||stats.included>=48)continue;
        drawn.add(target);
        const pics=[];
        for(const p of g.pics){
          if(stats.included>=48)break;
          const key=p.path||id+'-'+p.key;
          const res=await prepare(key,()=>page.preview(p.key),p.type?p.type+' '+p.number:p.label||p.view||'原表图片');
          if(res?.path)pics.push(res);
        }
        const identical=g.raw?choices.links.find(x=>x.id===id)?.candidates?.find(x=>x.identical):null;
        const note=identical?'与 '+identical.style+' 的原图一致，尚未配款。':m.pending?m.why+'，该行仍待核':'';
        await render([id,m.style,g.name].filter(Boolean).join('　/　'),[why,note].filter(Boolean).join('　'),pics);
      }
    }
    if(models.available()){
      if(r){
        let n=0;
        for(const row of r.rows){
          if(n>=48||stats.included>=48)break;
          if(row.zone!=='common'||row.status!=='hold'&&!row.unbound)continue;
          const facts=[];
          if(!row.redacted&&!row.frozen&&!row.upstream&&!row.skip){
            for(const field of ['SKU编码','颜色','尺码','实退量','实检量','可复架量']){
              const v=row.values[field];
              if(v!=null&&String(v).length<=32&&!st.unsafeValue(String(v),true))facts.push(field+' '+v);
            }
          }
          await draw({mode:'rows',rows:[row.id],active:row.id},row.id,[...facts,row.errors.join(' / ')||row.unbound].join('　'));
          n++;
        }
        for(const [i,card] of r.cards.entries()){
          if(stats.included>=48)break;
          if(card.图片?.length)await draw({mode:'card',card:i},'款式核对','同款不同颜色和尺码共用。');
        }
      }else{
        for(const part of parts){
          if(stats.included>=48)break;
          await draw({mode:'sheet',part:part.id,pos:0},part.id,'字段仍需确认，原图仅作对照。');
        }
      }
    }
    if(sections.length){
      await save(folder,'看图核对.html',reviewPage(sections,report,stats));
    }
  }
  report.pictures={...stats,view:sections.length?'看图核对.html':null};
  return {thumbs,previews:new Map([...cache].flatMap(([key,img])=>img.path?[[key,img.path]]:[])),references};
}
function reviewPage(sections,report,stats){
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Galaxy · 看图核对</title>
<style>body{font:14px/1.65 system-ui,"Microsoft Yahei";color:#181818;max-width:1200px;margin:0 auto;padding:26px}header{border-bottom:2px solid;padding:10px 0 22px}b{letter-spacing:3px}h1{font-size:30px;margin:14px 0 0}section{padding:18px 0 25px;border-bottom:1px solid #ddd}h2{font-size:17px;overflow-wrap:anywhere;margin:0}p{margin:5px 0 14px;color:#595959}.strip{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(162px,100%),1fr));gap:12px}figure{margin:0}img{width:100%;height:210px;background:#f6f6f5;object-fit:contain}figcaption{text-align:center;font-size:13px}@media(max-width:560px){.strip{grid-template-columns:1fr 1fr}body{padding:15px}img{height:152px}}</style></head>
<body><header><b>GALAXY</b>　/　本机核对　　${esc(report.day)}<h1>看图核对</h1>
<p>${esc(report.scope)}　·　预览 ${stats.included} 张，优先展示待核记录。点图放大。完整问题见待核清单，原图仍保留在原文件中。</p></header>
<main>${sections.join('\n')}</main></body></html>`;
}
