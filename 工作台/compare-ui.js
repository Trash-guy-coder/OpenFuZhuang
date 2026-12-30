// 只显示当前页的封面和选中行的对照图。预览与“按款看图”的选图、入库动作相互独立。
let compareToken=0,compareState=null,compareTimer=0,compareLargeURL='',viewSet=[],viewAt=0;
const compareURLs=new Map();
const comparisonAvailable=()=>!!(batch.media.placements||batch.media.count||library?.photos);
const canCompare=r=>r.zone==='common'&&!r.redacted&&!r.skip&&!r.frozen&&!r.upstream;
function releaseCompareZoom(){
  if(compareLargeURL)URL.revokeObjectURL(compareLargeURL);
  compareLargeURL='';viewSet=[];
}
function clearRowPictures(){
  clearTimeout(compareTimer);
  if(compareState)worker?.postMessage({type:'compareStop'});
  ++compareToken;compareState=null;
  for(const url of compareURLs.values())URL.revokeObjectURL(url);
  compareURLs.clear();releaseCompareZoom();
}
function requestCompare(args){
  const token=compareToken;
  compareState={mode:args.mode,args};
  // 输入搜索词或连续切换时只解码停留的那一页。
  compareTimer=setTimeout(()=>{
    if(token===compareToken)worker.postMessage({type:'compare',token,...args});
  },args.mode==='rows'?65:0);
}
function mountComparison(){
  if($('supplementImages'))requestCompare({mode:'supplement',pos:batch.supplementPos||0});
  else if($('sheetImages'))requestCompare({mode:'sheet',part:batch.part,pos:batch.samples?.[batch.part]||0});
  else if($('cardImages'))requestCompare({mode:'card',card:batch.card});
}
function sampleStep(delta){
  const display=compareState?.manifest;
  const area=$('sheetImages')||$('supplementImages');
  if(!display||!area)return;
  const pos=display.pos+delta;
  if(pos<0||pos>=display.total)return;
  if($('supplementImages'))batch.supplementPos=pos;
  else{batch.samples??={};batch.samples[batch.part]=pos}
  clearRowPictures();
  area.innerHTML='<p class="hint">正在读取图片…</p>';
  for(const el of document.querySelectorAll('[data-example]'))el.textContent='…';
  mountComparison();
}
function rowPlates(r){
  if(!canCompare(r))return '';
  if(!comparisonAvailable()){
    if(!batch.demo&&(r.values.款号||r.link||r.unbound)){
      return '<p class="hint missingPhoto">暂无对照图。导入带图 XLSX，或在「核对字段」添加同款原图。</p>';
    }
    return '';
  }
  return '<div id="rowImages" class="compareBlock" aria-live="polite"></div>';
}
function galleryStep(offset){
  if(!compareState?.args||!$('rowImages'))return;
  const args={...compareState.args,offset};
  clearRowPictures();$('rowImages').textContent='正在读取同款图片…';requestCompare(args);
}
function compareCaption(p){
  if(p.line)return (p.here?'本行':p.line)+(p.count>1?' · '+fmt(p.count)+' 处':'')+' · '+(p.view||p.label);
  if(p.path||p.thumb||p.type)return imageTitle(p.type,p.number,p.view);
  const col=p.field==null?'':colName(p.field+1)+' · ';
  return col+(p.label||p.view||'原表图片');
}
function compareGrid(g){
  return `<div class="compareGrid rowPlates" style="--count:${g.pics.length}">${g.pics.map(p=>{
    const title=esc(compareCaption(p));
    const op=p.path&&!g.total?'rowPlate':'compareOpen';
    const attrs=p.path?' data-i="'+p.card+'" data-image="'+esc(p.path)+'"':'';
    return `<figure><button type="button" class="rowPlate" data-do="${op}" data-ref="${p.key}" title="${title}" aria-label="放大${title}"${attrs} disabled>
      <img alt="${title}" data-compare="${p.key}" ${p.path?'data-row-picture="'+esc(p.path)+'"':''}></button>
      <figcaption>${title}</figcaption></figure>`;
  }).join('')}</div>`;
}
function sampleArrows(m,unit){
  return m.total>1?`<div class="sampleNav">${btn('samplePrev',icon('left',16),'small','aria-label="上一'+unit+'"'+(m.pos?'':' disabled'))}
    <span>${fmt(m.pos+1)} / ${fmt(m.total)}</span>
    ${btn('sampleNext',icon('arrow',16),'small','aria-label="下一'+unit+'"'+(m.pos<m.total-1?'':' disabled'))}</div>`:'';
}
function drawComparison(m){
  const sheet=$('sheetImages');
  if(sheet){
    const g=m.groups[0];
    if(!g){
      const master=['D05','B02'].includes(selected(batch.part)?.table);
      sheet.innerHTML=`<p class="hint compareNone">${master?'本表暂无可预览的图片。请检查图片列、原款号及本地文件。':'本表没有可直接预览的图片。清洗后可根据配款结果对照图片。'}</p>`;
      return;
    }
    if($('exampleHeader'))$('exampleHeader').textContent='原表第 '+fmt(m.line)+' 行';
    for(const el of document.querySelectorAll('[data-example]'))el.textContent=m.examples[el.dataset.example]||'—';
    const arrows=sampleArrows(m,'行有图记录');
    sheet.innerHTML=`<div class="sampleHeading"><span>${m.line?'原表第 '+fmt(m.line)+' 行':'图片预览'}</span>
      <strong>${m.style?esc(m.style):'原表图片'}</strong>${m.specs.length?`<span>${esc(m.specs.join(' / '))}</span>`:''}
      <span>${g.pics.length} 张图片 · 可预览时点图放大</span>${arrows}</div>${compareGrid(g)}`;
    return;
  }
  for(const p of m.covers){
    const box=$('records')?.querySelector('[data-cover="'+p.id+'"]');
    if(!box)continue;
    const alt=[p.style,p.source,compareCaption(p)].filter(Boolean).join(' · ');
    box.innerHTML=`<img alt="${esc(alt)}" title="${esc(alt)}" data-compare="${p.key}">`;
  }
  const supplement=$('supplementImages'),block=supplement||$('rowImages')||$('cardImages');
  if(!block)return;
  const nav=supplement&&m.total>1?`<div class="line"><b>按款核对补图</b>${sampleArrows(m,'组图片')}</div>`:'';
  block.innerHTML=nav+m.groups.map(g=>{
    const name=g.name;
    const label=[name,g.raw&&!supplement?'':m.style,(g.total||g.pics.length)+' 张'].filter(Boolean).join('　/　');
    const note=g.raw?'仅作对照':m.pending?m.why+' · 待核':m.library?'仅供对照，不随本批导出':
      m.why&&m.why!=='原款号'?m.why+' · 款级参考':'点图放大';
    const prev=g.offset>0,next=g.offset+g.pics.length<g.total;
    const turn=(offset,t)=>btn('galleryStep',t,'small','data-i="'+offset+'"');
    const foot=prev||next?`<div class="sampleNav">${prev?turn(Math.max(0,g.offset-meta.maxPerStyle),'上一组'):''}
      <span>${g.offset+1}–${g.offset+g.pics.length} / ${g.total}</span>${next?turn(g.offset+g.pics.length,'下一组'):''}</div>`:'';
    return `<div class="compareGroup"><div class="rowPlatesHeader"><strong>${esc(label)}</strong><span class="hint">${g.duplicates?`已去重 ${fmt(g.duplicates)} 张 · `:""}${esc(note)}</span></div>${compareGrid(g)}${foot}</div>`;
  }).join('')+(m.hint?`<p class="hint missingPhoto">${esc(m.hint)}</p>`:'');
  block.hidden=!block.innerHTML;
}
function onCompare(data){
  if(!compareState||data.compare!==compareToken)return;
  if(data.manifest){
    compareState.manifest=data.manifest;drawComparison(data.manifest);return;
  }
  if(data.hit){
    const area=$('rowImages');
    if(!area)return;
    const hint=document.createElement('p');
    hint.className='hint photoEvidence';
    hint.textContent='与 '+data.hit.style+' 的'+data.hit.view+'原图一致，尚未配款。请在「处理未配款」中核实。';
    area.append(hint);
    return;
  }
  if(data.failed){
    const box=$('sheetImages')||$('rowImages')||$('cardImages')||$('supplementImages');
    if(box)box.innerHTML='<p class="hint">图片预览暂不可用，请核对原始文件。</p>';
    return;
  }
  if(data.zoom){
    if(!$('dialog').open||!$('compareLarge')||viewSet[viewAt]?.key!==data.zoom)return;
    if(compareLargeURL)URL.revokeObjectURL(compareLargeURL);
    if(!data.blob){compareLargeURL='';$('compareLabel').textContent='大图读取失败，请重新核对原文件。';return}
    compareLargeURL=URL.createObjectURL(data.blob);$('compareLarge').src=compareLargeURL;return;
  }
  const images=document.querySelectorAll('img[data-compare="'+data.key+'"]');
  if(data.suggest){
    for(const img of images){
      const caption=img.closest('figure')?.querySelector('figcaption');
      if(!caption||!img.closest('#sheetImages'))continue;
      const hint=document.createElement('small');
      hint.textContent='建议 · '+data.suggest;
      hint.title='本机模型对这张图的类型建议，未自动修改整列。';
      caption.append(hint);
    }
    return;
  }
  if(!data.blob){
    for(const img of images){
      const button=img.closest('button');
      if(button&&data.permissionPending){
        button.title='请先核对逐图授权中的内部预览权限。';
        button.setAttribute('aria-label','图片预览授权待核');
      }
      img.replaceWith(button?(data.permissionPending?'预览授权待核':'预览失败'):'—');
    }
    return;
  }
  const url=URL.createObjectURL(data.blob);
  compareURLs.set(data.key,url);
  for(const img of images){
    img.src=url;
    const b=img.closest('button');
    if(b)b.disabled=false;
  }
}
function openCompare(key){
  const m=compareState?.manifest;
  if(!m)return;
  const group=m.groups.find(g=>g.pics.some(p=>p.key===key));
  if(!group)return;
  const title=[group.name,group.raw&&!m.line?'':m.style,m.line?'原表第 '+m.line+' 行':''].filter(Boolean).join('　/　');
  modal(title,`<div id="compareViewer"><button type="button" class="largePlate" data-do="plateZoom" aria-pressed="false" aria-label="放大或缩小对照图"><img id="compareLarge" alt=""></button>
    <div class="plateFoot"><div aria-live="polite"><h3 id="compareLabel"></h3><p class="hint">${m.library&&!group.raw?'库内缩略图，仅供对照':'点图放大，按 Esc 返回'}</p></div>
      <div class="plateTurn">${btn('compareTurn',icon('left',20),'','data-i="-1" aria-label="上一张"')}<span id="comparePosition"></span>
      ${btn('compareTurn',icon('arrow',20),'','data-i="1" aria-label="下一张"')}</div></div></div>`);
  $('dialog').classList.add('lookModal');
  viewSet=group.pics;viewAt=viewSet.findIndex(p=>p.key===key);turnCompare(0);
}
function turnCompare(delta){
  const img=$('compareLarge');
  if(!img||!viewSet.length)return;
  viewAt=(viewAt+delta+viewSet.length)%viewSet.length;
  const p=viewSet[viewAt],small=compareURLs.get(p.key);
  img.parentNode.setAttribute('aria-pressed','false');img.parentNode.scrollTo(0,0);
  if(small)img.src=small;else img.removeAttribute('src');
  img.alt=compareCaption(p);$('compareLabel').textContent=img.alt;
  $('comparePosition').textContent=photoNo(viewAt+1)+' / '+photoNo(viewSet.length);
  for(const b of document.querySelectorAll('#compareViewer .plateTurn button'))b.disabled=viewSet.length<2;
  worker.postMessage({type:'compareZoom',token:compareToken,key:p.key});
}
