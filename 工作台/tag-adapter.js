// 只从本批已通过核对的款卡建立队列。重新清洗后仅保留仍属于本款的改动。
const styleTags=makeStyleTags();
let tagEditor;
function tagFile(){
  if(!batch.result||!batch.tagEdits.size)return undefined;
  return styleTags.file(batch.result,batch.tagEdits,batch.tagCursor);
}
function reconcileTags(){
  if(!batch.result||!batch.tagEdits.size&&!batch.tagCursor)return;
  const live=new Map(batch.result.cards.filter(styleTags.reviewable).map(c=>[c.款号,c]));
  if(!live.has(batch.tagCursor))batch.tagCursor='';
  const keep=new Map();
  for(const [code,v] of batch.tagEdits){
    const c=live.get(code);
    if(!c)continue;
    const updated={...v,role:c.补标原因?v.role:c.款式角色};
    // 换图、撤回配图或补进原表标签后，旧图上确认的建议不能套到新证据。
    if((v.review||v.empty&&!c.特征待核)&&(!styleTags.eligible(c)||v.basis!==styleTags.basis(c))){
      updated.features=c.款式特征;delete updated.empty;delete updated.review;delete updated.basis;
    }
    if(v.resolved&&!c.特征待核)delete updated.resolved;
    styleTags.update(c,keep,updated);
  }
  batch.tagEdits=keep;
}
function tagEntry(){
  const cards=batch.result?.cards;
  if(!cards?.length||batch.media.only)return '';
  const stat=styleTags.counts(cards,batch.tagEdits),ai=styleTags.featureCounts(cards,batch.tagEdits);
  const total=cards.filter(styleTags.reviewable).length,pending=stat.pending+ai.only;
  if(!total)return '';
  const title=stat.pending&&ai.only?fmt(pending)+' 款待打标':stat.pending?fmt(stat.pending)+' 款待补角色':ai.only?fmt(ai.only)+' 款待核特征':'已完成 '+fmt(total)+' 款打标';
  const desc=[stat.pending&&ai.only?fmt(stat.pending)+' 款待补角色':'',ai.pending?fmt(ai.pending)+' 款可看图核对特征':'',stat.imported?'保留原表已有的 '+fmt(stat.imported)+' 款角色':'同款不同颜色、尺码只标一次',
    stat.conflicts?'待补中有 '+fmt(stat.conflicts)+' 款角色冲突':'',stat.unknown?fmt(stat.unknown)+' 款原值待确认':'',
    stat.marked&&stat.pending?'已补 '+fmt(stat.marked)+' 款':''].filter(Boolean).join('。');
  return `<section class="tagEntry"><div><h2>${title}</h2><p>${desc}。</p></div>
    <div class="tagActions">${btn('assignTags','分配设计师打标')}${btn('styleTags',(pending?'款式打标':'复查打标')+' '+icon('arrow'),'primary')}</div></section>`;
}
function tagNames(){
  const names=new Map();
  for(const r of batch.result.rows){
    const title=rowTitle(r),code=r.values?.款号;
    if(code&&title&&['ok','dupe'].includes(r.status)&&!names.has(code))names.set(code,title);
  }
  return names;
}
function startTags(group){
  if(tagEditor||!batch.result?.cards.some(styleTags.reviewable))return;
  const room=document.createElement('dialog');
  room.id='tagRoom';room.setAttribute('aria-label','款式打标');
  room.addEventListener('close',()=>{
    tagEditor?.dispose();tagEditor=null;room.remove();
    if(batch.result){
      render();
      if(group)showDesigners();
      else document.querySelector('[data-do="styleTags"]')?.focus({preventScroll:true});
    }
  },{once:true});
  document.body.append(room);
  batch.tagEdits=new Map(batch.tagEdits);
  tagEditor=mountStyleTagger(room,batch.result,{
    exportTable:()=>tagWorkbook(group?[group]:undefined),edits:batch.tagEdits,worker,titles:tagNames(),owner:group?.name,indices:group?.indices,
    change:()=>{batch.saved=false;batch.kept.delete('common')},
    cursor:group?group.first||batch.design.cursors.get(group.name):batch.tagCursor,
    cursorChanged:code=>{if(group)batch.design.cursors.set(group.name,code);else batch.tagCursor=code},
    close:()=>room.close()
  });
  room.showModal();room.scrollTop=0;
  const heading=room.querySelector('h1');heading.tabIndex=-1;heading.focus({preventScroll:true});
}

// 一个款卡下的所有颜色、尺码和商品共用一个任务。标签始终保留在原批次的同一个 Map。
function designerGroups(){
  const {assignments,away}=batch.design,groups=new Map(),manager={name:'设计经理',manager:true,reasons:new Map()};
  for(const [i,c] of batch.result.cards.entries()){
    if(!styleTags.reviewable(c))continue;
    const {owner,reason}=assignments.get(c.款号)||{};
    let group=manager;
    if(owner&&!away.has(owner)){
      if(!groups.has(owner))groups.set(owner,{name:owner});
      group=groups.get(owner);
    }else manager.reasons.set(c.款号,reason||'设计师已离职，已转交');
    (group.indices??=[]).push(i);
    if(!styleTags.done(c,styleTags.current(c,batch.tagEdits))){
      group.first??=c.款号;group.pending=(group.pending||0)+1;
    }
  }
  return [...groups.values(),...(manager.indices?[manager]:[])];
}
async function assignTags(files=[]){
  const proof=batch.result.tagProof;
  if(!files.length&&batch.design?.proof===proof)return showDesigners();
  const data=await rpc('designers',{proof,files:fileList(files)},'正在按款号分配设计师');
  batch.design={...data,proof,away:new Set(),cursors:new Map(),extra:!!files.length};
  showDesigners();
}
function showDesigners(message=''){
  const state=batch.design;
  if(!state||state.proof!==batch.result?.tagProof)return;
  const groups=designerGroups(),manager=groups.find(g=>g.manager),staff=groups.length-Number(!!manager);
  const pending=groups.reduce((n,g)=>n+(g.pending||0),0);
  const person=(g,i)=>{
    const why=g.manager?[...new Set(g.reasons.values())].join('、'):'';
    return `<section class="teamLine${g.manager?' forManager':''}">
      <div><h3>${esc(g.name)}</h3><p>${fmt(g.indices.length)} 款 · ${g.pending?fmt(g.pending)+' 款待标':'已完成'}</p>${why?`<p class="hint">${esc(why)}</p>`:''}</div>
      <div class="tagActions">${g.manager?'':btn('leaveDesigner','已离职，转经理','quiet small',`data-i="${i}"`)}
      ${btn('designerSheet','Excel','quiet small',`data-i="${i}"`)}
      ${btn('designerTag',g.pending?'本机打标':'复查打标','small',`data-i="${i}"`)}
      ${g.pending?btn('designerWeb','下载打标网页','primary small',`data-i="${i}"`):''}</div></section>`;
  };
  const total=state.assignments.size;
  modal('分配设计师打标',`<div class="designTasks">
    <div class="teamLead"><b>${fmt(total)} 款 · ${fmt(staff)} 位设计师</b><span>设计经理 ${fmt(manager?.indices.length||0)} 款</span></div>
    <p>${staff?'同款只分一次。':'当前没有能直接分给设计师的款。'}${state.roster?'已按在职名单核对。':state.hasStatus?'已按表内状态核对，离职可一键转交。':'表内没写在职状态，离职可一键转交。'}</p>
    <div class="teamTools">${btn('designerMap',state.extra?'更换对照表':'导入设计师对照表','small')}
    ${btn('designerTemplate','下载对照模板','quiet small')}
    ${state.extra?btn('designerReset','只用原表','quiet small'):''}</div>
    <input id="designerFile" type="file" accept=".xlsx,.xls,.csv,.tsv" multiple hidden>
    <input id="designerResults" type="file" accept=".json,.xlsx" multiple hidden>
    <p class="hint">用「款号、设计师」两列即可，可加「在职状态」。可同时选一份单列「在职设计师」名单，名单外统一交经理。</p>
    ${state.extra?`<p class="hint">对照表匹配 ${fmt(state.matched)} 行，未匹配 ${fmt(state.other)} 行。更换对照表会重新分配。</p>`:''}
    ${message?notice(message):''}
    <div class="teamList">${groups.map(person).join('')}</div>
    ${state.away.size?`<div class="teamTools"><span>已转交</span>${[...state.away].map((name,i)=>btn('backDesigner','恢复 '+esc(name),'small',`data-i="${i}"`)).join('')}</div>`:''}
    <div class="teamTools">${pending?btn('designerWebZip','下载全部打标网页','primary'):''}${btn('designerCollect','收回打标结果',pending?'':'primary')}${btn('designerZip','下载全部 Excel','quiet small')}</div>
    <p id="tagExportStatus" role="status" hidden></p>
    <p class="hint">解压后，每人只发自己的网页。双击打开，按数字打标、空格下一款。收回时可同时选择多份结果文件或 Excel。图片仅供内部打标。</p></div>`);
  $('dialog').classList.add('wideModal');
}
const designerProof=(g,code)=>JSON.stringify([batch.result.tagProof,g.name,code]);
async function tagWorkbook(groups,pack=false,web=false){
  const status=$('tagExportStatus');
  if(status){status.hidden=false;status.textContent=web?'正在生成打标网页…':'正在生成带图打标表…'}
  try{
    return await rpc(web?'tagWeb':'tagExcel',{proof:batch.result.tagProof,groups,pack,tags:tagFile()},web?'正在生成打标网页':'正在生成带图打标表');
  }finally{if(status)status.hidden=true}
}
async function downloadDesigner(groups,pack,web=false){
  try{
    const bytes=await tagWorkbook(groups,pack,web);
    if(pack)download(bytes,(web?'打标网页-':'按设计师分配-')+batch.day+'.zip','application/zip');
    else if(web)download(bytes,'打标任务-'+groups[0].name+'.html','text/html;charset=utf-8');
    else download(bytes,'打标任务-'+groups[0].name+'.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }catch(e){if(!e.cancelled)showDesigners(e.message)}
}
function designerAction(op,i){
  if(op==='assignTags')return assignTags();
  const state=batch.design;
  if(!state||state.proof!==batch.result?.tagProof)return;
  const groups=designerGroups(),g=groups[i];
  switch(op){
    case 'designerMap':return $('designerFile').click();
    case 'designerCollect':return $('designerResults').click();
    case 'designerReset':delete batch.design;return assignTags();
    case 'designerTemplate':{
      const book=createReviewWorkbook(fflate);
      book.sheet('设计师对照',[['款号','设计师'],...[...state.assignments.keys()].map(k=>[k,''])],[24,22],[],false,[0,1]);
      return download(book.finish(),'款号与设计师对照.xlsx');
    }
    case 'leaveDesigner':state.away.add(g.name);return showDesigners('已将 '+fmt(g.indices.length)+' 款转给设计经理，打标进度保留。');
    case 'backDesigner':state.away.delete([...state.away][i]);return showDesigners();
    case 'designerTag':close();return startTags(g);
    case 'designerWeb':return downloadDesigner([g],false,true);
    case 'designerWebZip':return downloadDesigner(groups.filter(g=>g.pending),true,true);
    case 'designerSheet':return downloadDesigner([g],false);
    case 'designerZip':return downloadDesigner(groups,true);
  }
}
async function designerFiles(el){
  const files=[...el.files];el.value='';
  if(!files.length)return;
  try{
    if(el.id==='designerFile')return await assignTags(files);
    const keys=[];
    for(const g of designerGroups())for(const i of g.indices){
      const code=batch.result.cards[i].款号;
      keys.push([code,designerProof(g,code)]);
    }
    const {edits,count}=await rpc('designerReturn',{files:fileList(files),keys,proof:batch.result.tagProof,tags:tagFile()},'正在核对打标结果');
    if(count){
      batch.tagEdits=edits;batch.saved=false;batch.kept.delete('common');render();
    }
    showDesigners(count?'已收回 '+fmt(count)+' 款打标。':'没有新的打标内容。');
  }catch(e){if(!e.cancelled)showDesigners(e.message)}
}
