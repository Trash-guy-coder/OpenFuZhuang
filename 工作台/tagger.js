'use strict';
// 模型从活动页面移开。首次真正使用某个模型时才为它创建 Blob，避免开页就占用大量浏览器临时空间。
function collectLocalWeights(){
  const files=new Map();
  for(const node of document.querySelectorAll('script[id^="bin-"]')){
    files.set(node.id.slice(4),node);node.remove();
  }
  window.addEventListener('pagehide',e=>{if(!e.persisted)files.clear()},{once:true});
  return name=>{
    const source=files.get(name);
    if(!source||source instanceof Blob)return source;
    const blob=new Blob([source.textContent],{type:'text/plain'});
    files.set(name,blob);
    return blob;
  };
}
function tagWeightProvider(){
  const read=collectLocalWeights();
  return worker=>worker.addEventListener('message',({data})=>{
    if(data.weight)worker.postMessage({asset:data.weight,value:read(data.weight)});
  });
}
// 工作台、独立打标页和助手交付页共用一个交互。所有按钮和快捷键走同一入口。
function mountStyleTagger(root,batch,settings={}){
  const tags=makeStyleTags(),edits=settings.edits||new Map();
  const $=s=>root.querySelector(s),$$=s=>[...root.querySelectorAll(s)];
  const plain=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const graphic=(path,n=18)=>`<svg aria-hidden="true" width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  const back=graphic('M20 12H4m6-6-6 6 6 6'),next=graphic('M4 12h16m-6-6 6 6-6 6');
  const downloadIcon=graphic('M4 15v5h16v-5M12 3v12m-5-5 5 5 5-5'),checkIcon=graphic('M5 12l4 4L19 6',16);
  const closeIcon=graphic('M5 5l14 14M19 5 5 19',21),plus=graphic('M8 4H4v4m12-4h4v4M4 16v4h4m8 0h4v-4M8 12h8m-4-4v8',20);
  const btn=(action,text,cls='',attrs='')=>`<button type="button" class="${cls}" data-tag="${action}" ${attrs}>${text}</button>`;
  const labelKey=(k,t,single=false)=>btn(k,`<kbd>${k}</kbd><span>${t}</span><i>${single?'':checkIcon}</i>`,'tgChoice',`aria-keyshortcuts="${k}" aria-label="${t}" ${single?'role="radio" aria-checked="false"':'aria-pressed="false"'}`);
  const keyset=(keys,first,single)=>keys.map((t,i)=>labelKey(first+i,t,single)).join('');
  const num=n=>n.toLocaleString('zh-CN'),id=n=>String(n).padStart(2,'0');
  const task=settings.task,queue=[];
  const scoped=settings.indices,localBatch=scoped?{...batch,cards:scoped.map(i=>batch.cards[i])}:batch;
  const allowed=scoped&&new Set(localBatch.cards.map(c=>c.款号));
  const ownEdits=()=>allowed?new Map([...edits].filter(([k])=>allowed.has(k))):edits;
  batch.cards.forEach((c,i)=>{if(allowed&&!allowed.has(c.款号))return;if(c.补标原因||c.特征待核||!settings.manualOnly&&tags.eligible(c))queue.push(i)});
  const at=i=>batch.cards[queue[i]],n=queue.length;
  const cursor=()=>at(Math.min(pos,n-1))?.款号||'';
  let pos=Math.max(0,queue.findIndex(i=>batch.cards[i].款号===settings.cursor));
  let completed=0,modified=false,disposed=false,token='',last=0,imgs=[],photo=0,noticeTimer,delay,working=false;
  const urls=new Set(),life=new AbortController();
  const helper=document.getElementById('tgRelink');
  // 内嵌工作台已有帮助菜单，只有独立页和助手交付页在“更多”中提供许可。
  const license=document.getElementById('tgLicense');
  let matched=new Set(),reader,reading=false;
  const guesses=new Map(),manual=new Set();
  const available=!settings.manualOnly&&queue.some(i=>tags.eligible(batch.cards[i]));
  let enabled=available,prediction='',predictionTimer,predictId=0;
  const source=()=>settings.worker||reader;
  const on=(target,event,fn,extra={})=>target.addEventListener(event,fn,{...extra,signal:life.signal});
  if(license)on(license.querySelector('button'),'click',()=>license.close());
  const selected=i=>tags.current(at(i),edits);
  const isDone=i=>enabled||selected(i).review?.draft||at(i).特征待核?tags.done(at(i),selected(i)):!!selected(i).role;
  const recount=()=>{completed=0;for(let i=0;i<n;i++)if(isDone(i))completed++};
  const common=settings.agent?'给助手的打标结果':'打标进度';
  const menu=`<div class="tgTools">${btn('options','更多 '+graphic('M6 9l6 6 6-6',16),'tgText','aria-expanded="false" aria-label="更多操作"')}
    <div class="tgMenu" hidden>${available?btn('auto','暂停 AI 预选','','aria-pressed="true"'):''}${btn('load','读取打标进度')}${settings.agent?btn('excel','导出 Excel'):btn('save','保存打标进度')}${license?btn('license','项目与第三方许可','','aria-haspopup="dialog"'):''}<p>进度文件保留选项和当前位置，只用于同一批资料。</p></div></div>`;
  root.classList.add('tagger');
  root.innerHTML=`<div class="tgBar">
      <div class="tgLead">${settings.close?btn('exit',back+'<span>'+(scoped?'返回分配':'返回清洗')+'</span>','tgText','aria-label="'+(scoped?'返回分配':'返回清洗')+'"'):task?'<b>OpenFuZhuang</b>':'<b>GALAXY</b>'}<span class="tgSlash">/</span><h1>款式打标${settings.owner?" · "+plain(settings.owner):""}</h1></div>
      <div class="tgActions">${settings.pick?btn('import','导入表格','tgText'):helper?btn('relink','补看原图','tgText'):''}${menu}
      ${task?btn('reply',downloadIcon+'下载打标结果','tgBlack'):settings.agent?btn('save',downloadIcon+'保存给助手','tgBlack'):btn('excel',downloadIcon+'导出 Excel','tgBlack')}</div>
      <input type="file" accept=".json" hidden class="tgFile"><input type="file" accept=".xlsx,.zip,.png,.jpg,.jpeg,.webp" hidden multiple class="tgExtras"></div>
    <div class="tgLayout">
      <section class="tgGallery" aria-label="款式图片">
        <div class="tgStage">
          <div class="tgBlank"></div>
          <button type="button" class="tgShow" data-tag="zoom" aria-label="放大当前款图" hidden><img alt=""><span>${plus}</span></button>
          <div class="tgPicLabel"></div>
        </div>
        <div class="tgRail">${btn('prevSet','‹','','hidden aria-label="上一组图片"')}<div class="tgThumbs" aria-label="切换款图"></div>${btn('nextSet','›','','hidden aria-label="下一组图片"')}</div>
      </section>
      <section class="tgPanel" aria-label="标签选择">
        <div class="tgTrack"><div><strong class="tgPosition"></strong><span class="tgCount" aria-live="polite"></span></div>
          <div class="tgLine"><i></i></div></div>
        <div class="tgContent">
          <div class="tgInfo"><div class="tgContext"></div><h2 class="tgCode" aria-live="polite"></h2><p class="tgMeta"></p><p class="tgIssue"></p></div>
          <section class="tgGroup"><div><h3 id="tgFeatures">款式特征</h3><span>可多选</span></div>
            <div class="tgFeatures" role="group" aria-labelledby="tgFeatures" aria-describedby="tgAi">${keyset(tags.features,1,false)}</div>
            <div id="tgAi" class="tgAi" aria-live="polite" hidden><b></b><span></span></div></section>
          <section class="tgGroup"><div><h3 id="tgRole">款式角色</h3><span class="tgRoleType">单选</span>${btn('clear','清除角色','tgClear')}</div>
            <div class="tgRoles" role="radiogroup" aria-labelledby="tgRole">${keyset(tags.roles,7,true)}</div></section>
        </div>
        <section class="tgEnd" hidden><h2></h2><p></p>${btn('pending','继续补标 '+next,'tgBlack')}${task?btn('reply',downloadIcon+'下载打标结果','tgBlack'):''}</section>
        <div class="tgFoot"><div class="tgNav">${btn('v',back+'上一款 <kbd>V</kbd>','','aria-keyshortcuts="V"')}${btn('space','<span>下一款</span> <kbd>空格</kbd>'+next,'tgBlack','aria-keyshortcuts="Space"')}</div>
        <div class="tgHint"><span></span>${task?btn('skip','跳过这款','tgText'):''}${btn('pending','跳到待补','tgText')}</div>${task?'<p class="tgDraft"></p>':''}</div>
      </section>
    </div>
    <div hidden class="tgZoom" role="dialog" aria-modal="true" aria-label="放大看图"><img alt=""><div>${btn('picPrev',back,'','aria-label="上一张"')}<b></b>${btn('picNext',next,'','aria-label="下一张"')}${btn('shrink',closeIcon,'','aria-label="关闭大图"')}</div></div>
    <div hidden class="tgMessage" role="status"></div>`;
  const hint=msg=>{
    const t=$('.tgMessage');t.hidden=false;t.textContent=msg;
    clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>t.hidden=true,3600);
  };
  let offset=0,totalImages=0,repeat=0,chunk=0;
  function release(){
    offset=totalImages=repeat=0;
    $('[data-tag="prevSet"]').hidden=$('[data-tag="nextSet"]').hidden=true;
    clearTimeout(predictionTimer);prediction='';
    source()?.postMessage({type:'tagCancel'});
    clearTimeout(delay);token='';
    if(settings.worker)settings.worker.postMessage({type:'tagStop'});
    reader?.postMessage({type:'tagStop'});
    for(const u of urls)URL.revokeObjectURL(u);
    urls.clear();imgs=[];photo=0;
    $('.tgShow img').removeAttribute('src');$('.tgZoom img').removeAttribute('src');
    $('.tgZoom').hidden=true;$('.tgShow').hidden=true;$('.tgThumbs').replaceChildren();
    $('.tgPicLabel').textContent='';$('.tgBlank').hidden=false;
  }
  function focusImage(index){
    if(!imgs.length)return;
    photo=(index+imgs.length)%imgs.length;
    const p=imgs[photo],name=p.name||'款图',alt=at(pos).款号+' · '+name;
    const img=$('.tgShow img');
    if(p.src){
      img.onerror=()=>{if(img.getAttribute('src')===p.src){p.src=null;p.failed=true;focusImage(photo)}};
      img.alt=alt;img.src=p.src;
    }else img.removeAttribute('src');
    $('.tgShow').hidden=!p.src;$('.tgBlank').hidden=!!p.src;
    $('.tgBlank').textContent=p.denied?'这张图尚未获得内部预览授权':p.failed?'这张图暂时无法读取':'正在读取款图…';
    $('.tgPicLabel').textContent=name+'　'+id(offset+photo+1)+' / '+id(totalImages||imgs.length)+(repeat?' · 已去重 '+repeat+' 张':'');
    $$('.tgThumbs button').forEach((b,i)=>b.setAttribute('aria-pressed',String(i===photo)));
    if(!$('.tgZoom').hidden){
      const big=$('.tgZoom img');big.alt=alt;
      if(p.src)big.src=p.src;else big.removeAttribute('src');
      $('.tgZoom b').textContent=p.src?name+'　'+(offset+photo+1)+' / '+(totalImages||imgs.length):$('.tgBlank').textContent;
      for(const b of $$('.tgZoom [data-tag^="pic"]'))b.disabled=imgs.length<=1;
    }
  }
  function startPhotos(list,message){
    imgs=list;
    $('.tgThumbs').innerHTML=imgs.map((p,i)=>btn('photo','<img alt="" hidden><span>'+id(i+1)+'</span>','',`data-index="${i}" aria-label="${plain(p.name||'款图')} 第 ${i+1} 张"`)).join('');
    $('.tgGallery').classList.toggle('tgNoPics',!imgs.length);
    if(!imgs.length){$('.tgBlank').textContent=message||'这款暂无图片，可先跳过';return}
    imgs.forEach((p,i)=>{if(p.src)thumb(i,p.src)});
    focusImage(0);
  }
  function thumb(i,url){
    const b=$$('.tgThumbs button')[i],img=b.querySelector('img');
    img.src=url;img.hidden=false;b.querySelector('span').hidden=true;
    img.onerror=()=>{img.hidden=true;b.querySelector('span').hidden=false};
  }
  function pictures(c,from=0){
    release();
    $('.tgBlank').textContent='正在读取款图…';
    if(task){
      chunk=6;totalImages=c.photos.length;offset=from;
      const pics=c.photos.slice(offset,offset+chunk).map(i=>({src:task.picture(i),name:'同款图片'}));
      $('[data-tag="prevSet"]').hidden=!offset;
      $('[data-tag="nextSet"]').hidden=offset+pics.length>=totalImages;
      return startPhotos(pics,c.note||'暂无图片，可先跳过');
    }
    if(!settings.worker){
      const pics=(c.previews||[]).filter(p=>(!p.hash||tags.allows(c,p.hash,'内部预览'))&&(matched.has(p.hash)||p.src?.startsWith('data:image/jpeg;base64,'))).map((p,i)=>({...p,key:i+1}));
      startPhotos(pics,c.有图?'点「补看原图」选择本批带图表格、图片 ZIP 或原图。':'这款暂无图片，可先跳过');
      const refs=pics.flatMap(p=>matched.has(p.hash)?[{key:p.key,hash:p.hash}]:[]);
      if(refs.length){
        token='tag-'+(++last)+'-'+performance.now();
        delay=setTimeout(()=>reader.postMessage({type:'tagPhoto',token,refs}),45);
      }
      return;
    }
    token='tag-'+(++last)+'-'+performance.now();
    delay=setTimeout(()=>settings.worker.postMessage({type:'tagPhoto',token,card:queue[pos],style:c.款号,offset:from}),45);
  }
  function receivePhoto({data}){
    if(!token||data.tagPhoto!==token)return;
    if(data.error)return startPhotos([],'款图读取失败，请核对本机原图。');
    if(data.pics){
      offset=data.offset||0;totalImages=data.total||data.pics.length;repeat=data.duplicates||0;
      if(!offset)chunk=data.pics.length;
      $('[data-tag="prevSet"]').hidden=!offset;
      $('[data-tag="nextSet"]').hidden=offset+data.pics.length>=totalImages;
      return startPhotos(data.pics,data.hint);
    }
    const i=imgs.findIndex(p=>p.key===data.key);
    if(i<0)return;
    if(data.blob){
      const url=URL.createObjectURL(data.blob);urls.add(url);
      imgs[i].src=url;thumb(i,url);
      if(imgs[photo]?.failed&&!imgs[photo].src)return focusImage(i);
    }else{imgs[i].failed=true;imgs[i].denied=data.denied}
    if(i===photo)focusImage(i);
  }
  function guess(i){
    const c=at(i);
    if(!c||!enabled||manual.has(c.款号)||!tags.eligible(c)||selected(i).review||selected(i).empty||selected(i).features.length)return null;
    return c.预选||guesses.get(queue[i]);
  }
  function predict(){
    clearTimeout(predictionTimer);
    const worker=source();
    if(!enabled||!worker||pos>=n)return;
    const tasks=[];
    for(let i=pos;i<Math.min(n,pos+3);i++){
      const c=at(i),v=selected(i);
      if(!tags.eligible(c)||v.review||v.empty||v.features.length||manual.has(c.款号)||guess(i))continue;
      if(settings.agent&&!tags.inputs(c).every(x=>matched.has(x.SHA256)))continue;
      tasks.push({card:queue[i],style:c.款号,...(settings.agent?{inputs:tags.inputs(c),rights:c.图片权限}:{})});
    }
    if(!tasks.length)return;
    prediction='feature-'+(++predictId)+'-'+performance.now();
    predictionTimer=setTimeout(()=>worker.postMessage({type:'tagPredict',token:prediction,proof:batch.tagProof,tasks}),75);
  }
  function receivePrediction({data}){
    if(!prediction||data.tagFeature!==prediction||disposed||!enabled||!data.value||data.style!==batch.cards[data.card]?.款号)return;
    if(guesses.size>=192)guesses.delete(guesses.keys().next().value);
    guesses.set(data.card,data.value);
    if(queue[pos]===data.card)refresh();
  }
  if(settings.worker){on(settings.worker,'message',receivePhoto);on(settings.worker,'message',receivePrediction)}
  if(helper)on($('.tgExtras'),'change',e=>{
    const files=[...e.target.files];e.target.value='';
    if(!files.length||reading)return;
    const button=$('[data-tag="relink"]');
    function ready(msg){reading=false;button.disabled=false;button.textContent='补看原图';hint(msg)}
    if(!reader){
      const raw=Uint8Array.fromBase64?Uint8Array.fromBase64(helper.textContent):Uint8Array.from(atob(helper.textContent),b=>b.charCodeAt(0));
      const script=URL.createObjectURL(new Blob([raw],{type:'text/javascript'}));
      reader=new Worker(script);URL.revokeObjectURL(script);
      settings.supply?.(reader);
      on(reader,'message',receivePrediction);
      on(reader,'message',e=>{
        const d=e.data;
        if(d.tagPhoto)return receivePhoto(e);
        if(d.problem)return ready(d.problem);
        if(d.progress){button.textContent='核对 '+Math.round(d.progress[0]*100/d.progress[1])+'%';return}
        if(d.matched){
          matched=new Set(d.matched);
          if(pos<n&&d.found){pictures(at(pos));refresh();predict()}
          ready(d.found?'匹配到 '+num(d.found)+' 张原图，已有标签保留。':'未找到对应原图，请选同批次、未经修改的图片。');
        }
      });
      on(reader,'error',()=>{reader.terminate();reader=null;matched.clear();ready('读取失败，请用新版 Edge 或 Chrome 打开。')});
    }
    reading=true;button.disabled=true;button.textContent='核对中…';
    const wanted=batch.cards.flatMap(c=>[...(c.previews||[]).flatMap(p=>p.hash&&tags.allows(c,p.hash,'内部预览')?[[p.hash,p.bytes]]:[]),...tags.inputs(c).map(p=>[p.SHA256,p.字节])]);
    reader.postMessage({type:'index',files,wanted});
  });
  function refresh(){
    const end=pos>=n,all=completed===n,remaining=n-completed;
    $('.tgPosition').textContent=n?'第 '+id(Math.min(pos+1,n))+' / '+id(n)+' 款':'共 '+num(batch.cards.length)+' 款';
    $('.tgCount').textContent=n?'已标 '+num(completed)+' 款　·　待补 '+num(remaining)+' 款':'已从表格读取';
    $('.tgLine i').style.width=(n?100*completed/n:100)+'%';
    $('.tgContent').hidden=end;$('.tgEnd').hidden=!end;
    $('[data-tag="v"]').disabled=pos===0;
    $('[data-tag="space"]').hidden=end;
    $('.tgNav').hidden=!n;
    $('.tgHint [data-tag="pending"]').hidden=all||end;
    $('.tgHint span').textContent=!n?'原表角色已保留。':(end?'可按 V 回看。':!at(pos).补标原因?'沿用原表角色。':selected(pos).role?'已选角色，可切换。':'可以先跳过。')+(settings.close?'选择已保留在本批。':settings.agent?'完成后保存给助手。':'离开前请保存进度。');
    if(task){
      $('[data-tag="skip"]').hidden=end;
      $('.tgHint span').textContent=end?'按 V 可回看上一款':'1–4 选特征，7–9 选角色，空格下一款';
      $('.tgBar [data-tag="reply"]').hidden=end;
      for(const b of $$('[data-tag="reply"]'))b.disabled=!completed;
    }
    if(end){
      $('.tgEnd h2').textContent=!n?'无需补标':all?'全部标完':'这轮已看完';
      $('.tgEnd p').textContent=(!n?'原表里的每款都有明确角色。':all?'已完成 '+num(completed)+' 款。':'还有 '+num(remaining)+' 款未选角色或特征待确认，未确认的建议不会写入。')+
        (settings.close?'返回清洗即可随本批交付。':settings.agent?'保存打标结果后，让助手用原批次合并。':'导出 Excel 查看全部款号。');
      if(task){
        $('.tgEnd p').textContent=(all?'已完成 '+num(n)+' 款。':'还有 '+num(remaining)+' 款待补。')+
          (completed?'下载后，把结果文件发回给分配人即可。'+(all?'':'只交回已完成的款。'):'请先补标，再下载结果。');
        $('.tgEnd [data-tag="reply"]').hidden=!completed;
      }
      $('.tgEnd button').hidden=all;return;
    }
    const c=at(pos),v=selected(pos),s=guess(pos),r=v.review,lock=!c.补标原因;
    const pending=r?.draft||s?.features;
    const displayed=pending||v.features;
    const status=$('.tgAi');
    let title='',why='',kind='';
    if(task&&c.保留特征){title='特征已保留';why='只需选款式角色';kind='original'}
    else if(r?.draft){title='待确认';why='已调整预选，确认后写入';kind='draft'}
    else if(r){
      title='已复核';why=r.suggested.length?'AI 原建议为'+r.suggested.join('、'):'本款已人工核对';kind='reviewed';
    }else if(v.empty){title='已留空';why='本款暂不标特征，可重新选择';kind='empty'}
    else if(c.特征待核&&v.resolved){title='已人工确认';why='已核对原表待核特征，可重新选择';kind='reviewed'}
    else if(c.特征来源==='原表'&&v.features.length===c.款式特征.length&&v.features.every((k,j)=>k===c.款式特征[j])){
      title='原表';why='沿用原表特征，可手动调整';kind='original';
    }else if(c.特征待核){
      title=task?'待确认':'原表待核';
      why=(c.特征待核原因||'特征不在四个标准标签内')+(task?'，空格确认':'，请手动核对后按空格确认');
      kind='uncertain';
    }
    else if(v.features.length||manual.has(c.款号)){title='手动';why='已保留你的选择';kind='manual'}
    else if(enabled&&tags.eligible(c)){
      if(s){title=s.features.length?'AI 预选':'手动选择';why=s.why;kind=s.features.length?'proposed':'uncertain'}
      else if(settings.agent&&!tags.inputs(c).every(x=>matched.has(x.SHA256))){
        title='等候原图';why='补看原图后可在本机识别';kind='missing';
      }else{title='本机识别中';why='可先选角色或手动标特征';kind='loading'}
    }else if(!tags.eligible(c)&&c.图片?.length){
      title='手动选择';why=c.图片状态==='待核'?'款图仍待核对':!c.图片.some(p=>tags.allows(c,p.SHA256,'本机识别'))?'图片用途未核准本机识别，请检查 D03 授权清单':'缺少清晰的整款图';kind='uncertain';
    }
    status.hidden=!title;status.dataset.state=kind;
    status.querySelector('b').textContent=title;status.querySelector('span').textContent=why;
    const confirm=!!v.role&&(!!(r?.draft||s?.used)||!!(c.特征待核&&!v.resolved&&v.features.length));
    const blank=canLeaveEmpty()||confirm&&!displayed.length;
    $('[data-tag="space"] span').textContent=blank?'留空并下一款':confirm?'确认并下一款':'下一款';
    if(task&&c.保留特征)$('.tgHint span').textContent='按 7–9 选角色，空格下一款';
    if(task&&lock&&!blank)$('.tgHint span').textContent='角色已保留，按 1–4 选特征，空格确认';
    if(blank)$('.tgHint span').textContent='按空格保留空白，不再重复提示。';
    else if(r?.draft||s?.features.length)$('.tgHint span').textContent=!v.role?'选角色后按空格确认，直接翻页可跳过。':'按空格确认特征，未确认不写入。';
    else if(v.role&&enabled&&!isDone(pos))$('.tgHint span').textContent='可先跳过，再回到待补款。';
    $$('.tgFeatures button').forEach((b,i)=>{
      const k=tags.features[i],present=displayed.includes(k);
      if(task)b.disabled=c.保留特征;
      b.setAttribute('aria-pressed',String(present));
      b.classList.toggle('tgPredicted',!!pending&&present&&(r?.suggested||s?.features)?.includes(k));
    });
    $('.tgRoleType').textContent=lock?(task?'已保留':'已从原表读取'):'单选';
    $$('.tgRoles button').forEach((b,i)=>{b.disabled=lock;b.setAttribute('aria-checked',String(v.role===tags.roles[i]))});
    $('.tgClear').hidden=!v.role||lock;
  }
  function canLeaveEmpty(){
    if(pos>=n)return false;
    const c=at(pos),v=selected(pos);
    if(c.特征待核)return !!v.role&&!v.features.length&&!v.empty&&!v.resolved;
    if(!enabled)return false;
    return !!v.role&&tags.featurePending(c,v)&&!v.review&&(guess(pos)?.used===0||manual.has(c.款号));
  }
  function draw(){
    refresh();
    settings.cursorChanged?.(cursor());
    if(pos>=n){
      release();startPhotos([],n?'已浏览 '+num(n)+' 款':'每款都有角色');return;
    }
    const c=at(pos);
    $('.tgContext').textContent=task?('我的任务　/　'+settings.owner):[settings.demo?'演示批次':batch.scope,c.补标原因||'只需核对特征'].filter(Boolean).join('　/　');
    $('.tgCode').textContent=c.款号;
    const colors=c.颜色||[...new Set((c.色码||[]).map(x=>x.颜色).filter(Boolean))];
    const skuCount=c.skuCount||c.色码?.length||0;
    const info=[c.款名||settings.titles?.get(c.款号),colors.slice(0,3).join('、')+(colors.length>3?' 等 '+num(colors.length)+' 色':''),skuCount?num(skuCount)+' 个 SKU':''].filter(Boolean);
    const meta=$('.tgMeta');meta.textContent=info.join('　·　');meta.hidden=!info.length;
    const issue=$('.tgIssue');
    const diffText=c.色款特征差异?.length?(c.色款特征差异.some(d=>d.尺码)?'尺码差异　':'色款差异　')+c.色款特征差异.map(d=>[d.颜色,d.尺码].filter(Boolean).join(' ')+'（'+d.特征.join('、')+'，'+d.证据+'）').join('；'):'';
    const roleText=c.角色候选?'请核实原表中的 '+c.角色候选.join('、')+(c.标签依据?'（'+c.标签依据.slice(0,3).join('、')+'）':''):'';
    issue.textContent=[roleText,diffText].filter(Boolean).join('　');
    issue.hidden=!issue.textContent;
    pictures(c);predict();
  }
  function step(dir){
    const move=Math.max(0,Math.min(n,pos+dir));
    if(move===pos)return;
    pos=move;
    draw();
  }
  function change(k){
    if(pos>=n)return;
    const c=at(pos),before=selected(pos),was=isDone(pos),s=guess(pos);
    const after=tags.decide(c,before,s,k);
    if(before===after||task&&c.保留特征&&/^[1-4]$/.test(k))return;
    if(/^[1-4]$/.test(k)&&!after.review)manual.add(c.款号);
    tags.update(c,edits,after);
    completed+=Number(isDone(pos))-Number(was);
    modified=true;settings.change?.(edits);
    refresh();
  }
  function setMenu(show){
    $('.tgMenu').hidden=!show;
    $('[data-tag="options"]').setAttribute('aria-expanded',String(show));
  }
  function save(bytes,name,type){
    const url=URL.createObjectURL(new Blob([bytes],{type}));
    const a=document.createElement('a');
    a.download=task?name.slice(0,-5)+'-'+settings.owner+'-'+batch.day+'.json':'Galaxy-'+batch.scope+'-'+batch.day+'-'+(settings.owner?settings.owner+'-':'')+name;a.href=url;
    root.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  async function excel(){
    working=true;
    try{
      hint('正在生成 Excel…');
      await new Promise(r=>setTimeout(r,30));
      let bytes;
      if(settings.exportTable)bytes=await settings.exportTable();
      else{
        const book=createReviewWorkbook(fflate);
        book.sheet('款式打标',tags.matrix(localBatch.cards.map(c=>tags.project(c,edits))),tags.widths);
        bytes=book.finish();
      }
      if(disposed)return;
      save(bytes,scoped?'打标任务.xlsx':'款式打标.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      if(!settings.agent&&![...edits.values()].some(v=>v.review?.draft))modified=false;
      hint('已生成 '+num(localBatch.cards.length)+' 款的 Excel。'+(completed<n?'未确认的建议未写入。':''));
    }catch(e){if(!disposed)hint(e.message||'导出未完成，请先保存打标进度。')}finally{working=false}
  }
  function action(k,button){
    if(disposed||working)return;
    const zoom=$('.tgZoom');
    if(!zoom.hidden&&!['shrink','picPrev','picNext'].includes(k))return;
    if(k==='options')return setMenu($('.tgMenu').hidden);
    setMenu(false);
    if(/^[1234789]$/.test(k)||k==='clear')return change(k);
    switch(k){
      case 'auto':
        enabled=!enabled;button.textContent=enabled?'暂停 AI 预选':'恢复 AI 预选';
        button.setAttribute('aria-pressed',String(enabled));recount();draw();return;
      case 'space':change(canLeaveEmpty()?'empty':'confirm');return step(1);
      case 'v':return step(-1);
      case 'skip':if(task)return step(1);return;
      case 'reply':{
        if(!task||!completed)return;
        const data=task.reply();
        if(!data.changes.length)return hint('请先完成一款的打标。');
        save(JSON.stringify(data)+'\n','打标结果.json','application/json');
        modified=completed<n;
        return hint('已下载 '+num(data.changes.length)+' 款结果，请将文件发回给分配人。');
      }
      case 'pending':
        for(let i=1;i<=n;i++){
          const j=((pos>=n?-1:pos)+i)%n;
          if(!isDone(j)){pos=j;draw();return}
        }
        return;
      case 'prevSet':return pictures(at(pos),Math.max(0,offset-chunk));
      case 'nextSet':return pictures(at(pos),offset+imgs.length);
      case 'photo':return focusImage(Number(button.dataset.index));
      case 'picPrev':return focusImage(photo-1);
      case 'picNext':return focusImage(photo+1);
      case 'zoom':
        if(imgs[photo]?.src){zoom.hidden=false;focusImage(photo);$('[data-tag="shrink"]').focus()}
        return;
      case 'shrink':zoom.hidden=true;$('.tgShow').focus({preventScroll:true});return;
      case 'load':$('.tgFile').click();return;
      case 'relink':$('.tgExtras').click();return;
      case 'save':
        save(JSON.stringify(tags.file(localBatch,ownEdits(),cursor()))+'\n',common+'.json','application/json');
        modified=false;hint('已生成'+common+'，下次可从「更多」读取。');return;
      case 'excel':return excel();
      case 'license':
        $('[data-tag="options"]').focus();
        license.querySelector('pre').scrollTop=0;
        license.showModal();return;
      case 'import':
        if(modified&&edits.size&&!confirm('当前选择还没导出。切换表格会清空本页选择，继续吗？'))return;
        settings.pick?.();return;
      case 'exit':settings.close?.();return;
    }
  }
  on($('.tgFile'),'change',async e=>{
    const f=e.target.files[0];e.target.value='';
    if(!f||working)return;
    working=true;
    try{
      if(f.size>32*1024*1024)throw Error('打标进度文件过大，请选择本页生成的 JSON。');
      let data;
      try{data=JSON.parse((await f.text()).replace(/^\uFEFF/,''))}catch{throw Error('打标进度无法读取，请选择本页生成的 JSON。')}
      if(disposed)return;
      const merged=tags.read(localBatch,data,edits,!!settings.pick);
      edits.clear();for(const [code,v] of merged)edits.set(code,v);
      recount();pos=Math.max(0,queue.findIndex(i=>batch.cards[i].款号===data.cursor));
      settings.change?.(edits);draw();hint('已恢复进度，已完成 '+num(completed)+' 款。');
    }catch(err){hint(err.message)}finally{working=false}
  });
  on(root,'click',e=>{
    const b=e.target.closest('[data-tag]');
    if(b&&!b.disabled)action(b.dataset.tag,b);
    else if(!e.target.closest('.tgTools'))setMenu(false);
  });
  on(document,'keydown',e=>{
    if(disposed||license?.open||settings.paused?.()||e.defaultPrevented||e.ctrlKey||e.altKey||e.metaKey||e.isComposing||e.keyCode===229||
      e.target.isContentEditable||e.target.closest?.('input,textarea,select,[contenteditable="true"],[role="textbox"]'))return;
    const key=String(e.key).toLowerCase();
    let k=key===' '||key==='spacebar'||e.code==='Space'?'space':key==='arrowleft'?'picPrev':key==='arrowright'?'picNext':
      key==='v'||e.code==='KeyV'?'v':/^[1-47-9]$/.test(key)?key:/^Numpad[1-47-9]$/.test(e.code)?e.code.slice(-1):'';
    if(key==='escape'){
      if(!$('.tgZoom').hidden)k='shrink';
      else if(!$('.tgMenu').hidden)k='options';
      else if(settings.close)k='exit';
    }
    if(!k||e.shiftKey&&k!=='v')return;
    e.preventDefault();e.stopPropagation();
    if(!e.repeat)action(k);
  },{capture:true});
  if(!settings.close)on(window,'beforeunload',e=>{
    if(!modified||!edits.size||settings.demo||task?.stored())return;
    e.preventDefault();e.returnValue='';
  });
  recount();draw();
  return {cursor,dispose(){disposed=true;life.abort();release();reader?.terminate();clearTimeout(noticeTimer);root.replaceChildren()}};
}
