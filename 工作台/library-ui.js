// 款式库的打开与保存分离。所有有持久影响的操作都需明确点击，临时模式不会落库。
let library=null,libMode='create',libFilter={},libPage=0,libChoice={},libPinned=null,libBuild=false;
let indexing=false;
const thumb=(b64,alt,cls='')=>b64?`<img class="smartThumb ${cls}" alt="${esc(alt)}" src="data:image/jpeg;base64,${esc(b64)}">`:
  `<span class="smartThumb blank ${cls}">${icon('layers',22)}</span>`;
function roomy(title,body){
  modal(title,body);$('dialog').classList.add('wideModal');$('dialog').scrollTop=0;
}
function clearAux(){
  libFilter={};libPage=0;libChoice={};libPinned=null;libBuild=false;
  matchState=null;visualMode=null;lastLook=null;
  $('queryImg').value='';
}
function libBar(){

  if(!library)return '';
  return `<div class="libraryStart openBar"><div class="bookEmblem">${icon('layers',21)}</div>
    <div class="grow"><h3>${esc(library.scope)}　<span class="tiny">本机款式库</span></h3><p>${fmt(library.styles)} 款　·　${fmt(library.events)} 批　·　${fmt(library.rules)} 份列规则${library.binding?.unbound?'　·　'+fmt(library.binding.unbound)+' 条未配款':''}</p></div>
    <div class="btns">${btn('libLock',icon('lock',14)+'锁定','quiet')}</div></div>`;
}
function libraryAside(){
  const x=library;
  return `<aside class="panel pad pile libAside"><div><div class="eyebrow">${x.events?'接着导入':'第一批资料'}</div><h2>${x.events?'只需添加新报表':'先把款号对起来'}</h2></div>
    <p>${x.events?'沿用已核对的同版表头、SKU 和编号对照。存入前可以预览这批变化。':'优先选商品色码表，含款号、SKU 编码、颜色、尺码。也可以从款号清单和图片开始。'}</p>
    <div class="libNums"><div><b>${fmt(x.count)}</b><small>库内有效记录</small></div><div><b>${fmt(x.photos)}</b><small>款图索引</small></div></div>
    <div class="btns">${x.vectors?btn('visionHome','看图找款','primary'):''}</div>
    <small>${x.events?'资料截止日 '+esc(x.day)+'，只存入你确认的普通业务资料。':'同一库使用同一品牌和一套编号。如跨季复用旧款号，请按季分库。'}</small></aside>`;
}
function storePanel(){
  if(batch.demo||batch.exercise)return '';
  return `<section class="panel pad pile"><div class="line"><h2>${library?'更新款式库':'留给下一批使用'}</h2>${library?badge(library.scope):badge('临时批次','gray')}</div>
    <p>${batch.saved?'本批已存入。可在「款式库 → 备份与管理」另存加密备份。':library?'自动跳过相同记录，保留历史来源。同一业务键发生变化时，由你选择。':'可从这批业务资料新建品牌库。只想下载本次结果时无需开库。'}</p>
    <div class="btns">${batch.saved?'':library?btn('libPreview','预览入库变化 '+icon('arrow'),'primary'):btn('libAdopt','用本批新建库','soft')}</div></section>`;
}
async function libLogin(mode='open'){
  const list=await rpc('libList',{},'检查本机款式库');
  const creating=['create','adopt'].includes(mode),restore=mode==='import';
  if(!list.length&&mode==='open')return modal('开始使用款式库',`<p>${desktopStudio?'这个 Windows 用户还没有桌面款式库。':'这个浏览器还没有本机库。'}以品牌内部代号建库，可在下次导入时复用。</p>
    <p class="hint">${desktopStudio?'原浏览器里的库可以迁入。请先用原浏览器打开旧版，在「备份与管理」导出 .galaxy 文件，再用原口令恢复。':'已有备份可用原口令恢复。更换浏览器、用户或清除网站数据后，原库可能无法直接找到。'}</p>
    <div class="btns end">${btn('libImport','从备份恢复')}${btn('libCreate','新建款式库','primary')}</div>`);
  libMode=mode;
  const lockedScope=mode==='adopt'&&(batch.info.some(i=>i.scope)||batch.scope!=='本地批次');
  modal(restore?'恢复加密备份':creating?'新建本机款式库':'打开本机款式库',`
    ${creating?`<label class="stack">品牌代号<input id="libScope" maxlength="32" placeholder="如 青禾_春夏" autocomplete="off" value="${lockedScope?esc(batch.scope):''}" ${lockedScope?'readonly':''}></label>
      <p class="hint">按品牌和编号体系区分。代号可在本机库列表中看到，请勿使用个人姓名、电话等信息。</p>`:
    restore?'<label class="stack">选择原备份<input type="file" id="libRestore" accept=".galaxy"></label>':
    `<label class="stack">品牌<select id="libScope">${list.map(x=>opt(x.scope,x.scope+' · '+x.count+' 批',list[0].scope)).join('')}</select></label>`}
    <label class="stack">${creating?'设定库口令':'库口令'}<input type="password" id="libPass" maxlength="160" autocomplete="new-password" placeholder="${creating?'至少 8 个字符，建议使用长口令':'输入原库口令'}"></label>
    ${creating?`<label class="stack">重复口令<input type="password" id="libRepeat" maxlength="160" autocomplete="new-password"></label>
      ${notice(desktopStudio?'请记好口令，无法找回。记录加密保存在当前 Windows 用户的 OpenFuZhuang-Data / 办公取数 / 款式库 中，品牌代号和批次数可见。请另存备份。':'请记好口令。无法找回或重置。数据加密保存在本浏览器，清理浏览器数据或使用无痕窗口可能丢失，需另存备份。',true)}
      ${mode==='adopt'?'<p>建库后先预览这批变化。点击确认存入才会写入业务数据。</p>':''}`:''}
    ${restore?notice('完整校验后恢复。为保护现有数据，不会覆盖同名库。'):''}
    <div class="btns end">${mode==='open'?btn('libImport','恢复备份','link'):''}${list.length&&creating&&mode!=='adopt'?btn('libEntry','已有库','link'):''}${mode==='open'?btn('libCreate','新建库','link'):''}
    ${btn('libUnlock',restore?'验证并恢复':creating?'确认建库':'解锁','primary')}</div>`);
  (creating&&!lockedScope?$('libScope'):$('libPass'))?.focus();
}
async function unlockLibrary(){
  const pass=$('libPass').value,scope=$('libScope')?.value.trim(),file=$('libRestore')?.files[0];
  if($('libRepeat')&&pass!==$('libRepeat').value){$('libRepeat').focus();return toast('两次输入的口令不一致。')}
  if(libMode==='import'&&!file)return toast('请选择加密备份。');
  if(libMode!=='import'&&!scope)return toast('请填写品牌内部代号。');
  if(pass.trim().length<8||pass!==pass.trim())return toast('口令至少 8 个字符，首尾不要留空格。');
  const adopt=libMode==='adopt';
  close();
  library=await rpc(adopt?'libAdopt':'libOpen',{pass,scope,file,mode:libMode},'正在打开本机加密库');
  batch.scope=library.scope;
  if(adopt){batch.result.scope=library.scope;batch.result.tagProof=library.tagProof;delete library.tagProof}
  render();
  if(adopt)return previewStore(true);
  toast('已打开 '+library.scope+'，本批只使用这个品牌的记录。');
}
const pageBar=(page,count,op,size=12)=>count<=size?'':`<div class="line"><span class="hint">共 ${fmt(count)} 条 · 第 ${page+1} / ${Math.ceil(count/size)} 页</span><div class="btns">
  ${btn(op,'上一页','small','data-page="'+(page-1)+'" '+(page<=0?'disabled':''))}
  ${btn(op,'下一页','small','data-page="'+(page+1)+'" '+((page+1)*size>=count?'disabled':''))}</div></div>`;
function libraryNav(active){
  const pages=[['libBrowse','全部款式'],['libPending','未配款 '+fmt(library.binding?.unbound||0)],
    ['libEvents','批次记录'],['libManage','备份与管理']];
  return `<div class="sectionTabs" role="group" aria-label="款式库功能">${pages.map(([op,label])=>
    btn(op,label,'filterKey',`aria-pressed="${active===op}"`)).join('')}</div>`;
}
async function libBrowse(filter={}){
  libFilter={mode:'styles',page:0,query:'',...filter};
  const {page,mode,query,style}=libFilter;
  const data=await rpc('libDetail',{filter:{...libFilter,offset:page*12}},'查找历史记录');
  const isHistory=mode==='events',unbound=mode==='unbound',c=data.entity;
  const nav=libraryNav(isHistory?'libEvents':unbound?'libPending':c?'':'libBrowse');
  const search=isHistory?'':`<div class="libSearch"><input type="search" aria-label="查款式库" id="libText" placeholder="${unbound||c?'搜索当前记录':'输入款号、SKU 或款名'}" value="${esc(query)}">${btn('libSearch','查找','soft')}</div>`;
  let body='';
  if(isHistory)body=data.events.map(e=>`<section class="journal"><div class="line"><b>${esc(e.id)}</b><span>资料截止 ${esc(e.day)}</span></div>
    ${e.confirmedFor?`<p>补配原记录　${esc(e.confirmedFor)}</p>`:''}
    <p>新增 ${fmt(e.stats.newRows)}　更新 ${fmt(e.stats.updates)}　跳过重复 ${fmt(e.stats.same)}　款图变化 ${fmt(e.stats.images)}</p>
    <small>保存于 ${esc(new Date(e.at).toLocaleString('zh-CN'))}　·　忽略待核、排除和折叠 ${fmt(e.stats.omitted)} 条　·　受限 ${fmt(e.stats.restricted)} 条</small></section>`).join('');
  else if(data.rows){
    if(c)body=`<div class="bookHeader"><h3>${esc(c.no)}　${esc(c.name)}</h3><p>${[c.skus?fmt(c.skus)+' 个 SKU':'',c.images.length?fmt(c.images.length)+' 张图':'',...Object.entries(c.tables).map(([k,n])=>esc(summaryName(k))+' '+fmt(n)+' 条')].filter(Boolean).join('　·　')}</p>
      ${c.labels?`<p>${esc([c.labels.role?.value,...(c.labels.features?.value||[]),c.labels.hold?'特征待核 · '+c.labels.hold.reason:c.labels.empty?'特征留空':''].filter(Boolean).join("　·　"))}</p>`:""}
      <div class="evidenceImages">${c.images.map(x=>`<div>${thumb(x.thumb,imageTitle(x.type,x.serial,x.angle))}<b>${esc(imageTitle(x.type,x.serial,x.angle))}</b><small>${esc(x.sha.slice(0,12))}</small></div>`).join('')}</div></div>`;
    body+=data.rows.map(r=>`<details class="journal"><summary>${esc(summaryName(r.table))}　${esc(r.id)}　·　${esc(r.values.业务日||r.values.评审时间||r.values.SKU编码||r.values.开发号||r.values.款号||r.day)}</summary>
      ${r.answerReview||r.liveReview||r.productionReview||r.purchaseHolds?.length?notice(r.answerReview||r.liveReview||r.productionReview||'采购待核，暂停判断。证据 '+r.purchaseHolds.join('、'),true):''}
      <div class="chips">${Object.entries(r.values).filter(([,v])=>v!==null).map(([k,v])=>`<span><small>${esc(k)}</small> ${esc(v)}</span>`).join('')}</div>
      <p>${esc(r.link?.依据||r.unbound||'主表')} ${esc(r.link?.对照||'')} ${r.chosen?.confirmedFor?' · 补配自 '+esc(r.chosen.confirmedFor):''}</p><small class="mono">原表 SHA256　${esc(r.sha||'见批次索引')}</small>
      ${unbound&&!hasInput()&&library.styles&&!r.blocked?`<div class="btns end">${btn('matchPick','为这条记录找款','primary small','data-row="'+esc(r.id)+'"')}</div>`:''}</details>`).join('');
  }else body=`<div class="libGrid">${data.styles.map(s=>btn('libItem',thumb(s.thumb,s.no)+`<span><b>${esc(s.no)}</b> ${esc(s.name)}<small>${s.skus} 色码 · ${s.photos} 张图 · ${s.review} 次评审</small><small>${fmt(s.rows)} 条记录</small></span>`,'libCard','data-style="'+esc(s.no)+'"')).join('')}</div>`;
  roomy(library.scope+' · '+(isHistory?'批次记录':unbound?'未配款业务记录':style?'款式档案':'款式库'),nav+search+
    (unbound?'<p>补入商品色码或有效期对照后，历史记录会重新配款。'+(hasInput()?'结束当前批次后，可在这里手动补配。':library.styles?'展开记录即可手动补配，无需重交原表。':'先导入款号或商品色码表，再回来确认。')+'</p>':'')+
    (data.count||c?body:empty('没有匹配记录',unbound?'没有尚待配款的业务。':'可以换个关键词或存入新资料。'))+pageBar(page,data.count,'libPage'));
}
function libManage(){
  const x=library;
  roomy(x.scope+' · 备份与管理',libraryNav('libManage')+`<div class="libNums"><div><b>${fmt(x.styles)}</b><small>款式</small></div><div><b>${fmt(x.count)}</b><small>当前有效记录</small></div><div><b>${fmt(x.events)}</b><small>已存批次</small></div></div>
    <p>有 ${fmt(x.vectors)} 张可用于看图找款的缩略图，${fmt(x.rules)} 份表头规则，${fmt(x.aliases)} 条已确认编号对照。</p>
    <div class="btns">${btn('libBackup',icon('download')+'加密备份','primary')}</div>
    <p class="hint">备份包含历史批次和本地图片特征，不含原始报表或高清原图。请用原口令恢复，可在另一台电脑演练恢复。</p>
    <div class="journal"><h3>累计业务资料</h3><p>导出当前款式、有效记录、未配清单、图片索引和来源。下载内容为明文，仅限经授权的内部使用。</p>
    ${btn('libJourney','累计复盘','soft',x.count?'':'disabled')}${btn('libExport','导出累计资料','soft',x.count?'':'disabled')}</div>
    ${hasInput()?notice('清空临时批次后才能回退或删除库。'):`<details><summary>回退与删除</summary><p>回退会移除最新一批的全部变化。删除会将这个品牌库从当前本机库中移除。操作前建议先做加密备份。</p>
    <div class="btns">${btn('libUndoAsk','回退最近一批','danger',x.latest?'':'disabled')}${btn('libRemoveAsk','删除本机库','danger')}</div></details>`}`);
}

async function previewStore(reset=false){
  if(reset){
    libPage=0;libChoice={};libPinned=library.latest;
    libBuild=!!batch.result.photos?.items.length&&batch.result.photos.items.length<=24;
  }
  const x=await rpc('libPlan',{choice:libChoice,tags:tagFile(),offset:libPage*8},'对照库内已有记录');
  const s=x.stats;
  const pics=x.pendingImages;
  const indexing=libBuild&&pics>0;
  const changes=x.conflicts.map(y=>`<div class="journal"><div class="line"><strong>${esc(summaryName(y.table)==='请选择资料类型'?y.table:summaryName(y.table))}　${esc(y.ref)}</strong><small>库内 ${esc(y.prior)}</small></div>
    ${y.fields.map(([k,old,v])=>`<p><b>${esc(k)}</b>　${esc(old??'空')} → ${esc(v??'空')}</p>`).join('')}
    <div class="line"><span class="hint">${esc(y.reason||(y.stop?'归属冲突，需回原表修正。':'采用本批会更新当前值，保留来源。'))}</span>
    <select aria-label="冲突 ${esc(y.ref)}" data-choice="${esc(y.ref)}">${opt('','请选择',y.action)}${opt('old','保留库内',y.action)}${y.stop?'':opt('new','采用本批',y.action)}</select></div></div>`).join('');
  roomy('存入 '+library.scope+' 前核对',`<div class="libNums"><div><b>${fmt(s.newRows)}</b><small>新增业务行</small></div>
    <div><b>${fmt(s.updates)}</b><small>更新业务行</small></div><div><b>${fmt(s.same)}</b><small>相同记录跳过</small></div><div><b>${fmt(x.pending)}</b><small>冲突待选</small></div></div>
    <p>${fmt(s.ruleChanges)} 份新列规则，${fmt(s.images)} 张新增或替换的款图索引。${s.tagChanges?fmt(s.tagChanges)+" 款标签变化。":""}${s.omitted} 条待核、排除或折叠记录及 ${s.restricted} 条受限记录不入库。</p>
    ${x.brand?notice('原表品牌信息 · '+Object.entries(x.brand).filter(([k])=>!k.endsWith('Hash')).map(([,v])=>v).join(' / ')||'已核对交接摘要'):''}
    ${x.needsScope?'<div class="journal"><b>交接身份待核</b><p>旧包或缺少可比品牌依据。请核对原表品牌、编号体系和标签。无法核实时返回重交。</p><label>确认同品牌同编号体系后输入库代号 '+esc(library.scope)+'<input id="verifyScope" autocomplete="off"></label></div>':''}
    ${s.purchaseHolds?notice('采购待核 '+s.purchaseHolds+' 行。只保留单据定位，暂停该交付批的完整判断。请核实后重交原行。',true):''}
    ${s.unbound?notice('其中 '+s.unbound+' 条未配款。将保留原始业务记录，补入主表或编号对照后重新配款。',true):''}
    ${pics?`<div class="journal"><label class="toggle"><input type="checkbox" id="libIndex" ${libBuild?'checked':''}>给本批 ${fmt(pics)} 张已配原图建立看图索引</label>
      <p class="hint">在本机计算并加密保存缩略图和特征。大批量时可先在「看图找款」分段建立。未选中时只保留已建的特征。原图请另外保存。</p></div>`:''}
    ${x.total?`<div class="line"><h3>同键变化 · ${fmt(x.total)} 处</h3>${btn('libRetain','所有未选项保留库内','small')}</div>${changes}${pageBar(libPage,x.total,'libConflictPage',8)}`:''}
    ${!x.changed&&!x.pending&&!indexing?notice('与库内记录相同或没有可存入的业务变化，不会新建空批次。'):''}
    <div class="btns end">${btn('close','返回核对')}${btn('libSave','确认存入','primary',x.pending>Number(x.needsScope)||!x.changed&&!indexing?'disabled':'')}</div>`);
}
async function libChange(el){
  if(el.id==='libIndex')libBuild=el.checked;
  else if(el.dataset.choice){if(el.value)libChoice[el.dataset.choice]=el.value;else delete libChoice[el.dataset.choice]}
  return previewStore();
}
async function libOperate(op,el){
  const {page,style}=el.dataset;
  switch(op){
    case 'libPractice':return modal('两批练习 · 虚构资料',`<p>先把两份练习表下载到同一个文件夹。新建一个专用练习库，分两次导入。请勿存入正式品牌库。</p>
      <div class="journal pile"><h3>第一批　认识款式</h3><p>核对陌生表头和销售规格。清洗后应有 2 款、6 张图。进入「查看交付」，预览并确认存入，保留看图索引。</p>${btn('libSample1','下载第一批 · 商品、评审与款图','soft')}</div>
      <div class="journal pile"><h3>第二批　只交新报表</h3><p>导入下一批的验货和日报。5 条记录应有 3 条自动配上。用「处理未配款」核对 ERP99 的主图和 999 的标题。</p>${btn('libSample2','下载第二批 · 验货与日报','soft')}</div>
      <p class="hint">练习答案为 ERP99 配 00127，商品 999 配 00082。实际业务要核实依据后再确认。</p>
      <div class="btns end">${btn('resourcesPage','返回练习资料','link','data-page="practice"')}</div>`);
    case 'libSample1':case 'libSample2':{
      const sample=asXlsx(op==='libSample1'?'01_商品评审与款图':'02_验货与商品日报');
      return download(sample,sample.name,sample.type);
    }
    case 'libEntry':return library?libBrowse():libLogin('open');
    case 'libCreate':return libLogin('create');
    case 'libAdopt':return libLogin('adopt');
    case 'libImport':return libLogin('import');
    case 'libUnlock':return unlockLibrary();
    case 'libBrowse':return libBrowse();
    case 'libPage':return libBrowse({...libFilter,page:+page});
    case 'libSearch':return libBrowse({...libFilter,query:$('libText').value.trim(),page:0});
    case 'libJourney':return showJourney('','all',true);
    case 'libItem':return libBrowse({style});
    case 'libEvents':return libBrowse({mode:'events'});
    case 'libPending':return libBrowse({mode:'unbound'});
    case 'libManage':return libManage();
    case 'libLock':return hasInput()?modal('锁定并清空当前批次？',notice('刚才没有存入的临时记录将被清除，已存入的款式库保留。',true)+'<div class="btns end">'+btn('close','取消')+btn('libLockYes','锁定','primary')+'</div>'):clear();
    case 'libLockYes':return clear();
    case 'libBackup':case 'libExport':{
      const backup=op==='libBackup';close();
      const data=await rpc(op,{},backup?'逐批核实加密备份':'生成累计业务资料');
      download(data,'Galaxy-'+library.scope+'-'+today()+(backup?'-加密备份.galaxy':'-累计业务资料.zip'));
      toast(backup?'备份已生成，请与口令分开保管。':'仅导出本机库的当前有效资料，请存放在授权目录。');return;
    }
    case 'libUndoAsk':case 'libRemoveAsk':{
      const undo=op==='libUndoAsk',confirm=undo?library.latest:library.scope;
      return modal(undo?'确认回退最近一批？':'确认删除本机款式库？',notice(undo?'最近一批的资料和列规则会被移除，之前的版本将恢复。':'这个品牌的本机记录将全部删除。请确认已有可用备份。',true)+
        `<label class="stack">输入 ${esc(confirm)} 确认<input id="libConfirm" autocomplete="off"></label><div class="btns end">${btn('close','取消')}${btn(undo?'libUndo':'libDelete',undo?'回退本批':'删除本机库','danger')}</div>`);
    }
    case 'libUndo':case 'libDelete':{
      const undo=op==='libUndo',token=$('libConfirm').value;
      if(token!==(undo?library.latest:library.scope))return toast('确认内容不一致。');
      close();library=await rpc(op,{scope:token,latest:token},'核对款式库版本');
      batch.scope=library?.scope||'本地批次';clearAux();render();toast(undo?'已回退最近一批。':'已删除本机款式库。');return;
    }
    case 'libPreview':return previewStore(true);
    case 'libRetain':libChoice.retain=true;return previewStore();
    case 'libConflictPage':libPage=+page;return previewStore();
    case 'libSave':{
      const verify=$('verifyScope'),confirmScope=verify?.value.trim();
      if(verify&&confirmScope!==library.scope){verify.setCustomValidity('请核对原表后填写当前库代号');verify.reportValidity();verify.oninput=()=>verify.setCustomValidity('');return}
      const indexing=$('libIndex')?.checked;
      close();
      if(indexing){
        const d=await rpc('vision',{mode:'index',choice:libChoice},'在本机准备图片索引');
        libBuild=false;
        if(d.pending||d.skipped)return previewStore();
        const current=await rpc('libPlan',{choice:libChoice,tags:tagFile(),offset:libPage*8});
        if(!current.changed)return previewStore();
      }
      library=await rpc('libSave',{expected:libPinned,tags:tagFile(),choice:{...libChoice,confirmScope}},'核对后加密写入款式库');
      batch.saved=true;recordOutput('common');render();
      return modal('已存入 '+library.scope,`<p>当前有 ${fmt(library.styles)} 款，${fmt(library.count)} 条有效记录，${fmt(library.binding?.unbound||0)} 条未配款。当前批次 ${esc(library.latest)}。</p>
        <p class="hint">${desktopStudio?'换电脑或 Windows 用户前请备份。':'清理浏览器数据可能会移除本机库。'}请在「款式库 → 备份与管理」另存加密备份，高清原图和当批资料也要单独保存。</p>`);
    }
  }
}
