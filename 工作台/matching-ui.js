// 已清洗、已配款和可用款图采用三种不同分母。
let matchState=null,visualMode=null,lastLook=null;
function bindingPanel(delivery=false){
  const b=batch.result?.binding;
  if(!b||!batch.result.zones.common||!b.eligible)return '';
  const un=b.unbound;
  return `<section class="panel bindLine ${delivery?'compactBind':''}"><div class="rateBlock"><span>最终配款率</span><b>${b.rate}%</b><meter min="0" max="100" value="${b.rate}">${b.rate}%</meter></div>
  <div class="grow"><h3>${fmt(b.bound)} / ${fmt(b.eligible)} 条已配款　${un?badge('未配 '+fmt(un),'warn'):badge('全部已配')}</h3>
  <p>首次自动 ${b.firstAutoRate==null?'未知':b.firstAutoRate+'%'} · 首次沿用已核规则 ${fmt(b.firstRule)} 条 · 人工确认 ${fmt(b.manual)} 条</p>
  <p>${un?'未配记录可导出，暂不归到具体款式。':'仅统计需要配款的可用业务记录。'}${b.blocked?' 其中 '+fmt(b.blocked)+' 条归属冲突。':''}</p></div>
  <div class="btns">${btn('matchStats','看口径','link')}${un?btn('matchPending','处理未配款 '+icon('arrow',15),'primary small'):btn('matchBound','查看已配','small')}</div></section>`;
}
function bindControl(r){
  if(r.chosen)return btn('matchUndo','撤回本行配款','small','data-row="'+r.id+'"');
  if(r.blocked)return notice('编号归属冲突。请核实款号、SKU 或编号有效期，先解决冲突。',true);
  if(!r.unbound)return '';
  return `<div class="findCall"><div><b>尚未配款</b><p>可用款号、商品标题或参考图片找款。</p></div>${btn('matchPick','找款并确认','primary small','data-row="'+r.id+'"')}</div>`;
}
function countModal(){
  const x=batch.result.binding;
  modal('绑定率怎么算',`<p>已配款业务行 ÷ 需要配款的可用业务行。本批 ${fmt(x.bound)} / ${fmt(x.eligible)} 条，含本次人工确认 ${fmt(x.manual)} 条。</p>
   <p>不计入分母的普通业务资料包括 ${fmt(x.masters)} 条主表记录、${fmt(x.other)} 条无需配款的记录。受限、待核、折叠、排除记录也不进入分母。款图按款另计。</p>
   <div class="tablewrap"><table><thead><tr><th>业务资料</th><th>需配</th><th>已配</th><th>未配</th></tr></thead><tbody>${Object.entries(x.byTable).map(([k,v])=>`<tr><td>${esc(summaryName(k))}</td><td>${fmt(v.eligible)}</td><td>${fmt(v.bound)}</td><td>${fmt(v.unbound)}</td></tr>`).join('')}</tbody></table></div>
   <p class="hint">未配行在资料包的「未配款清单.csv」和 Excel 的「配款核对」中单列。没有正式款号的开发记录可保留未配。</p>
   <div class="btns end">${x.manual?btn('matchChosen','人工确认记录'):''}${x.unbound?btn('matchBound','看已配款'):''}</div>`);
}
function matchFind(){
  return `<div class="pile"><div class="libSearch"><input id="findStyle" type="search" placeholder="款号、SKU 或款名" aria-label="搜索目标款式">${btn('matchSearch','搜索','soft')}</div>
    <div id="findResults" class="btns"></div>
    <label class="stack">目标原款号<input id="pickStyle" type="text" autocomplete="off" maxlength="120" placeholder="输入准确款号或选择候选，注意前导零"></label></div>`;
}
function matchTile(c,active=true){
  return `<div class="matchTile">${thumb(c.thumb,c.style)}<div class="grow"><strong>${esc(c.style)}</strong>　${esc(c.name||'')}<small>${esc(c.proof?.join(' · ')||c.view||'')}${c.exact?' · 原图字节一致':''}</small>
    ${c.colors?.length?`<small>${esc(c.colors.join(' / '))}　${esc(c.sizes.join(' / '))}</small>`:''}</div>
    <div class="sideScore"><span>${fmt(c.rank??c.score)} 分</span>${active?btn('matchChoose','选择','small soft','data-style="'+esc(c.style)+'"'):''}</div></div>`;
}
function pictureDescription(q){
  const a=q.query;
  return `<div class="queryHero">${thumb(a.thumb,'待比对图片','large')}<div class="pile"><div><small>${q.confirmedView?'相同原图已登记的类型':'本机图像建议'}</small><h3>${esc(q.confirmedView||a.view||'未判定类型')} ${q.confirmedView?'':esc(a.category||'')}</h3></div>
  <p>${q.confirmedView?'同图只保留在一个款号和类型下。':a.uncertain?'类型不明确，请对照领口、门襟或后背确认。':'类型仅供参考，请与原图核实。'} 已与 ${fmt(q.refs)} 张已建索引的图比对。</p></div></div>`;
}
function matchBox(x,query=null){
  matchState=x;
  query=query||x.picture;
  const r=x.historical||batch.result.rows.find(r=>r.id===x.id);
  const c=x.clues,v=r.values,p=x.identity?.[0],plat=p==='商品';
  const summary=[v.款号,v.SKU编码,v.开发号,v.店铺,v.商品代号||v.商品ID,v.业务日].filter(Boolean);
  const hints=[c.title,c.color,c.size,c.spec].filter(Boolean);
  roomy(x.historical?'为历史记录补配款式':'为业务记录找款',`<div class="journal"><div class="line"><b>${esc(summaryName(r.table))}　${esc(summary.join(' / '))}</b><small>${esc(r.id)}</small></div>
    <p>${esc(r.unbound)}</p>${hints.length?`<p>原表线索　${esc(hints.join(' · '))}</p>`:''}
    <small>${x.historical?'仅用已存入的标准字段和本次选择的图片找款，原表未选列没有入库。':'只临时使用商品标题、颜色和规格等匹配线索，未选列不会写入标准表。'}</small></div>
    ${x.imageNote?notice(x.imageNote,true):''}
    ${query?pictureDescription(query):''}
    <div class="line"><h3>候选款式</h3><div class="btns">${x.hasImg?btn('visionRow','用本行主图比对','small'):''}${btn('visionPickRow','选择参考图','small soft')}</div></div>
    ${x.candidates.length?`<div class="matchList">${x.candidates.map(y=>matchTile(y)).join('')}</div><p class="hint">分数只用于排序，不表示准确率。款号、版次和来源请以原始资料为准。</p>`:
    notice(x.styles?'没有充分的相似线索，请按原款号、SKU 或款名查找。':'还没有可查的款式。请补入商品色码表，或先存入本库，等主表到齐后自动重配。')}
    ${x.styles?matchFind():''}
    ${p&&x.styles?`<div class="journal"><label class="toggle"><input type="checkbox" id="remLink">${plat?'同店同商品只在指定日期范围应用':'同时应用到相同'+esc(p)+' 的其他业务行'}</label>
      <p class="hint">${esc(x.identity.join(' / '))}　${library?'确认入库后跨批复用。':'临时批次只在本批使用。'}</p>
      ${plat?`<div class="props" id="linkDates" hidden><label class="stack">生效日，含当天<input id="fromDate" type="date" value="${esc(v.业务日)}"></label>
      <label class="stack">失效日，不含当天<input id="toDate" type="date"></label></div>`:''}</div>`:''}
    <div class="btns end">${btn(x.historical?'libPending':'close','暂不绑定')}${x.styles?btn('matchSet',x.historical?'预览补配':'确认配款','primary'):''}</div>`);
}
async function visionHome(){
  const status=await rpc('vision',{mode:'overview'});
  const actual=batch.result?.photos;
  const has=actual?.items?.length||0,choices=Object.keys(batch.attach||{});
  const report=`<div class="libNums"><div><b>${fmt(status.refs)}</b><small>已建图像索引</small></div>
    <div><b>${fmt(status.pending)}</b><small>本批可新建</small></div><div><b>${fmt(status.unresolved)}</b><small>可人工指定</small></div></div>`;
  roomy('看图找款',`${report}
    <p>用本机视觉模型查找相似衣服。参考图只在本机比对。模型不确定时可留空，原表已有的类型不会被改写。</p>
    ${status.pending?`<div class="journal pile"><h3>先给已配款的图建立索引</h3><p>只需建立一次。大批会用一些时间，可先停下。确认入库后保留缩略图和特征，高清原图另存。</p><div class="btns">
      ${status.pending>32?btn('visionIndex','先建 32 张','soft','data-cap="32"'):''}${btn('visionIndex','建立 '+fmt(status.pending)+' 张索引','primary')}</div></div>`:''}
    ${status.ignored?notice('有 '+status.ignored+' 张原图过小，短边不足 40 像素，未建特征。'):''}
    <div class="btns">${status.unresolved?btn('visionLoose','核对未指定图片 '+icon('arrow'),'primary','data-i="0"'):''}
    ${btn('visionPick','选择一张图找款','soft')}</div>
    ${has?`<div class="journal pile"><h3>抽查已配原图</h3>
      <p class="hint">选择款号与类型，可以按顺序抽查同类的不同图片。</p><div class="libSearch"><input id="probeStyle" type="text" placeholder="输入款号" maxlength="120"><select id="probeAngle" aria-label="抽查类型">${opt('','全部类型','')}${viewOptions('')}</select><select id="probeIndex" aria-label="该类型第几张">${Array.from({length:meta.maxPerStyle},(_,i)=>i+1).map(n=>opt(n,'第 '+n+' 张',1)).join('')}</select>${btn('visionSource','看建议','small')}</div></div>`:''}
    ${choices.length?`<details><summary>本次人工指定 ${choices.length} 张</summary>${choices.slice(-50).map(k=>`<div class="line"><span>${esc(k)}　${esc(batch.attach[k].style)} · ${esc(batch.attach[k].view)}</span>${btn('visionUnset','撤回','small','data-ref="'+esc(k)+'"')}</div>`).join('')}</details>`:''}
    <p class="hint">没有建立索引时，仍可判断参考图的服装类别和图片类型。图片相似度只能协助判断，不会自动认定同款。</p>`);
}
async function analyzePhoto(args){
  close();
  const q=await rpc('vision',args,'正在本机读图、比对款式');
  if(q.match)return matchBox(q.match,q);
  lastLook={...q,i:args.i||0};
  const loose=args.mode==='loose',count=batch.result?.photos?.unassigned||0;
  const action=loose?`<div class="journal pile"><h3>指定归属 · ${esc(q.ref)}</h3>
    ${q.style?`<p>原始款号　<b>${esc(q.style)}</b></p>`:matchFind()}
    <label class="stack">图片类型<select id="newAngle">${opt('','请核对后选择',q.view||q.confirmedView||'')}${viewOptions(q.view||q.confirmedView||(!q.query.uncertain?q.query.view:''))}</select></label>
    <div class="btns end">${btn('visionAssign','确认款号和类型','primary')}</div></div>`:'';
  roomy(loose?'核对待配图片 '+(args.i+1)+' / '+count:'图像比对结果',`${pictureDescription(q)}
    ${!loose&&q.style?notice('原始指定　'+q.style+' · '+q.view+'。保留原指定，不覆盖。'):''}
    ${q.matches.length?`<div class="matchList">${q.matches.map(v=>matchTile(v,loose&&!q.style)).join('')}</div>
      <p class="hint">100 分表示原图字节完全一致。其他分数只用于内部排序。近似款、同背景和同模特可能相似，请对照细节。</p>`:
    notice(q.refs?'未找到足够相似的款图。':'没有已建索引的图。请先为已确认的款图建立索引。')}
    ${action}<div class="btns end">${btn('visionHome','返回找款','link')}
    ${loose?btn('visionLoose','上一张','small','data-i="'+(args.i-1)+'" '+(args.i?'':'disabled'))+btn('visionLoose','下一张','small','data-i="'+(args.i+1)+'" '+(args.i+1<count?'':'disabled')):btn('visionPick','再选一张','soft')}</div>`);
}

async function matchOperate(op,el){
  const {row,style,i,ref}=el.dataset;
  switch(op){
    case 'matchStats':return countModal();
    case 'matchPending':case 'matchChosen':case 'matchBound':{
      close();batch.ordinary=false;batch.tab=op==='matchPending'?'unbound':op==='matchChosen'?'chosen':'bound';batch.issue='';batch.q='';batch.filter='';batch.page=0;batch.active=null;
      return go(3);
    }
    case 'matchPick':return matchBox(await rpc('matchRow',{row},'根据商品线索查找候选款式'));
    case 'matchSearch':{
      const rows=await rpc('matchSearch',{q:$('findStyle').value.trim()});
      $('findResults').innerHTML=rows.length?rows.map(x=>btn('matchChoose',esc(x.style)+' '+esc(x.name.slice(0,35)),'small soft','data-style="'+esc(x.style)+'"')).join(''):'<small>暂未找到。请核实原始款号。</small>';
      return;
    }
    case 'matchChoose':$('pickStyle').value=style;$('pickStyle').focus();return;
    case 'matchSet':{
      const val=$('pickStyle').value.trim(),remember=!!$('remLink')?.checked;
      if(!val)return toast('请先选择目标款号。');
      const x={style:val,remember,evidence:matchState.evidence,from:$('fromDate')?.value||'',to:$('toDate')?.value||''};
      if(remember&&matchState.identity?.[0]==='商品'&&(!x.from||!x.to))return toast('请明确生效和失效日期。');
      if(matchState.historical){
        const request={row:matchState.id,expected:matchState.latest,decision:x};
        const change=await rpc('libResolve',request,'核实历史配款');
        matchState.request=request;
        return modal('确认补配至 '+library.scope,`<p>原记录 ${esc(request.row)}　→　款号 <strong>${esc(x.style)}</strong></p>
          ${x.remember?notice('复用范围　'+matchState.identity.join(' / ')+(x.from?'，从 '+x.from+' 至 '+x.to+' 前一天':'')):''}
          <p>将补配 ${fmt(change.total)} 条，剩余 ${fmt(change.remaining)} 条未配。单独保存一批，可以回退，原表证据保留。</p>
          <div class="btns end">${btn('libPending','取消')}${btn('matchHistorySave','确认存入','primary')}</div>`);
      }
      return commit({links:{...batch.links,[matchState.id]:x}});
    }
    case 'matchHistorySave':{
      const x=matchState.request;
      close();
      library=await rpc('libResolve',{...x,confirm:true},'加密存入补配记录');
      clearAux();render();toast('已保存这次补配，可从历史批次回退。');
      return libBrowse({style:x.decision.style});
    }
    case 'matchUndo':{
      const links={...batch.links};delete links[row];return commit({links});
    }
    case 'visionHome':return visionHome();
    case 'visionIndex':{
      close();const status=await rpc('vision',{mode:'index',cap:+el.dataset.cap||0},'建立本批款图索引');
      batch.saved=false;render();await visionHome();
      return toast('新增 '+fmt(status.built)+' 张，剩余 '+fmt(status.pending)+' 张。');
    }
    case 'visionLoose':return analyzePhoto({mode:'loose',i:+i});
    case 'visionRow':return analyzePhoto({mode:'row',row:matchState.id});
    case 'visionPickRow':case 'visionPick':visualMode={mode:'input',row:op==='visionPickRow'?matchState.id:''};$('queryImg').click();return;
    case 'visionSource':{
      const no=$('probeStyle').value.trim(),angle=$('probeAngle').value;
      const items=batch.result.photos.items;
      const matches=x=>!angle||angle===x.角度||(angle==='模特上身多视角'||angle==='平铺图')&&x.图片类型===angle;
      const style=no||items.find(matches)?.款号;
      const p=items.filter(x=>style===x.款号&&matches(x))[Number($('probeIndex').value)-1];
      if(!p)return toast('此款号和类型下没有这张图，请检查序号。');
      return analyzePhoto({mode:'source',ref:p.路径});
    }
    case 'visionAssign':{
      const p=lastLook,no=p.style||$('pickStyle').value.trim(),view=$('newAngle').value;
      if(!no||!view)return toast('请确认款号和类型。');
      await commit({attach:{...batch.attach,[p.ref]:{style:no,view,hash:p.hash}}});
      const n=batch.result.photos?.unassigned;
      if(n)return analyzePhoto({mode:'loose',i:Math.min(p.i,n-1)});
      return toast('已重新核对，请检查同图重复或类型冲突。');
    }
    case 'visionUnset':{
      const attach={...batch.attach};delete attach[ref];return commit({attach});
    }
  }
}
async function matchChange(el){
  if(el.id==='queryImg'){const f=el.files?.[0];el.value='';if(f&&visualMode)return analyzePhoto({...visualMode,file:f});return}
  if(el.id==='remLink'&&$('linkDates'))$('linkDates').hidden=!el.checked;
}
document.addEventListener('keydown',e=>{
  if(e.key!=='Enter'||busy||e.isComposing)return;
  const op={libText:'libSearch',findStyle:'matchSearch',libPass:'libUnlock',libRepeat:'libUnlock',probeStyle:'visionSource'}[e.target.id];
  if(op){e.preventDefault();$('dialog').querySelector('[data-do="'+op+'"]')?.click()}
});
