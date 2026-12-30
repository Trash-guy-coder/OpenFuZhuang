// 问答只读取当前批次。只保留本页的任务、上次查看的款号和当前回答，退出批次时一并丢弃。
const assistant=makeDeskAssistant();
let queuedTask=null,taskReply=null,lastTopic=null,taskDraft='';
function resetAssistant(){
  queuedTask=null;taskReply=null;lastTopic=null;taskDraft='';
}
function askForm(home=false){
  const placeholder=home?'例如，找出缺图的款':
    batch.step===2&&!batch.result?'这里还要我确认什么？':batch.demo&&batch.step===4?'试着问，这款为什么没过稿？':'例如，哪些没配款？';
  return `<div class="askWrap${home?' askStart':''}">
    <div class="askLine">
      <label for="taskPrompt" title="按 Ctrl + K 可随时提问">${home?'本机助手':'问这批'}</label>
      <input id="taskPrompt" type="text" enterkeyhint="send" aria-keyshortcuts="Control+k Meta+k" maxlength="200" autocomplete="off" autocapitalize="off" spellcheck="false"
        placeholder="${esc(placeholder)}" data-hint="${esc(placeholder)}" value="${esc(taskDraft)}" aria-label="告诉本机助手要做什么" aria-controls="taskAnswer">
      ${btn('askTask',icon('arrow',19),'sendTask','aria-label="提交要求" title="按回车提交"')}
    </div>
    ${home?'<div class="taskActions">'+btn('roleGuide','客服高频问题','small','data-i="C05"')+btn('roleGuide','直播讲解要点','small','data-i="L05"')+'</div>':''}
    <div id="taskAnswer" role="status" aria-live="polite" hidden></div>
  </div>`;
}
function renderTask(){
  const box=$('taskAnswer');
  if(!box)return;
  if(!taskReply&&queuedTask){
    let title='接下来会'+assistant.capabilities[queuedTask.kind];
    if(queuedTask.kind==='summary')title='自动识别表格、配款和核对图片';
    taskReply={title,body:hasInput()?'先核对下方提示，完成后我会接着处理。':'选文件、拖入资料或粘贴表格。'+(library?'':'没有资料时可用下方示例试一遍。'),
      actions:[]};
  }
  const prompt=$('taskPrompt');
  if(prompt){
    const hint=!taskReply?'':taskReply.followup?.suggestion?'可以说“是的”，或换个说法':
      lastTopic?.kind==='reviews'&&taskReply.followup?.picks?'还可以问，这款有哪些尺码？':
      taskReply.followup?.picks?.length>1?'接着问，先看第二个':'';
    if(hint)prompt.placeholder=hint;
  }
  box.hidden=!taskReply;
  if(!taskReply){box.replaceChildren();return}
  const {title,body,actions}=taskReply;
  box.innerHTML=`<div class="taskText"><strong>${esc(title)}</strong><span>${esc(body)}</span></div>
    ${actions.length?'<div class="taskActions">'+actions.map(([label],i)=>btn('taskChoice',esc(label),'small',`data-i="${i}"`)).join('')+'</div>':''}
    ${btn('dismissTask',icon('close',16),'taskClose quiet','aria-label="收起回答或取消要求"')}`;
}
function dismissAnswer(){
  taskReply=null;
  const box=$('taskAnswer');
  if(box){box.replaceChildren();box.hidden=true}
  const prompt=$('taskPrompt');
  if(prompt)prompt.placeholder=prompt.dataset.hint||'';
}
function say(title,body='',actions=[],followup=null){
  taskReply={title,body,actions:actions.filter(Boolean),followup};
  renderTask();
  const box=$('taskAnswer');
  if(box&&!$('dialog').open)box.scrollIntoView({block:'nearest'});
}
const taskIntent=(label,kind)=>[label,()=>runTask({kind})];
function taskHelp(title='可以直接拖表，也可以让我做一件事'){
  const choices=batch.result?[['查问题','issues'],['找缺图','missing'],['看过稿原因','reviews'],['核对标签','tags']]:
    [['找缺图的款','missing'],['整理并查看 Excel','delivery'],['看过稿原因','reviews']];
  say(title,'支持本机查表、看款图、查评审和打标。输入款号或 SKU 可以定位款式。',choices.map(v=>taskIntent(...v)));
}
function isRestrictedView(){
  if(!batch.result)return false;
  if(!batch.result.zones.common||batch.step===4&&batch.zone!=='common')return true;
  if(batch.step===2&&catalog[selected(batch.part)?.table]?.zone!=='common')return true;
  return batch.step===3&&batch.active&&batch.result.rows.find(x=>x.id===batch.active)?.zone!=='common';
}
function taskGuard(){
  if(busy||walking||document.querySelector('dialog[open]'))return false;
  if(dirty){toast('请先保存当前行的修正，再提问。');return false}
  return true;
}
// “货号/款号”可能指整款，也可能是一个色码。仅在单一普通商品表上提问，不能自动认定。
function styleCandidate(){
  if(batch.step!==2||batch.result||batch.info.length!==1||batch.demo||library)return;
  const sheet=batch.info[0],p=selected(sheet.id);
  if(sheet.locked||sheet.scope||sheet.skipped?.length||!p?.use||p.table&&p.table!=='D05'&&!(p.localProduct&&p.table==='B02')||
     Object.hasOwn(p.map,'款号')||p.amb?.length||p.confirm)return;
  const headers=sheet.labels.map(x=>x.trim().replaceAll('／','/'));
  const index=headers.indexOf('货号/款号');
  if(index<0||index!==headers.lastIndexOf('货号/款号')||p.photos?.[index]||
     !headers.some(x=>/主图|款图|商品图/.test(x))||
     headers.some(x=>/sku|^(?:款号|商品款号|款式编码|款式编号|规格编码|单品编码)$/i.test(x)))return;
  return {sheet,index};
}
function fieldQuestion(){
  if(batch.step!==2||batch.result||batch.media.only)return null;
  const sheet=batch.info.find(s=>s.id===batch.part),p=selected(batch.part);
  if(!sheet||!p?.use||sheet.locked||sheet.scope||p.table!=='B02'||sheet.skipped?.length)return null;
  const unused=j=>!Object.values(p.map).includes(j)&&!p.photos?.[j]&&!sheet.tagColumns?.some(t=>t.i===j);
  const choices=label=>sheet.labels.flatMap((name,j)=>name.trim()===label&&unused(j)?[j]:[]);
  const goods=assistant.goodsColumn(sheet.labels,p);
  if(goods>=0&&unused(goods))return {sheet,field:'款号',options:[goods],goods:true};
  for(const field of p.amb||[]){
    if(Object.hasOwn(p.map,field)||field in p.fixed)continue;
    const positions=choices(field);
    if(positions.length>=2&&positions.length<=4)return {sheet,field,options:positions,goods:false};
  }
  return null;
}
function oneGoodsQuestion(){
  const q=fieldQuestion();
  if(!q?.goods||batch.info.length!==1||library||inspectFirst||batch.demo||q.sheet.format==='XLS'||
    q.sheet.errors.length!==1||q.sheet.errors[0]!=='待选 · 款号')return false;
  const part=q.sheet.id,index=q.options[0],p=selected(part);
  // 模拟选择只用于收起无关控件。真正确认后仍会对全部字段和行重新校验。
  const plans={[part]:{...p,map:{...p.map,款号:index}}};
  return canPreviewDirectly([{...q.sheet,errors:[]}],plans,catalog,batch.media,{part,index});
}
function questionPanel(){
  const q=fieldQuestion();
  if(!q)return '';
  const {sheet,field,options,goods}=q;
  const position=j=>colName(sheet.offset+j+1)+' 列';
  const title=goods?'同一款换颜色或尺码，「货号」还一样吗？':'哪一列是这张表的「'+field+'」？';
  const text=goods?'「货号」需要你确认。若每个色码一个号，请先查商品档案中的原款号。':
    '原表有重复列名。请对照原表选一次，整张表会沿用这一列。';
  return `<section class="fieldQuestion">
    <div><strong>${esc(title)}</strong><p>${esc(position(options[0])+(goods?' · ': '起 · ')+fmt(sheet.rows)+' 行。'+text)}</p></div>
    <div class="btns">${options.map(i=>btn('answerField',goods?'一样，用作款号':position(i),'small '+(goods?'primary':''),'data-i="'+i+'" data-part="'+sheet.id+'"')).join('')}
      ${goods?btn('explainField','不一样或不确定','small'):''}
    </div></section>`;
}
async function answerField(el){
  const q=fieldQuestion(),i=Number(el.dataset.i);
  if(!q||q.sheet.id!==el.dataset.part||!q.options.includes(i))return;
  const control=[...document.querySelectorAll('select[data-map]')].find(e=>e.dataset.map===q.field);
  if(!control||control.disabled)return;
  control.value=String(i);
  if(control.value!==String(i))return;
  await change({target:control});
  const next=batch.info.find(s=>selected(s.id).use&&blockedSheet(s));
  if(next){
    batch.part=next.id;render();
    return toast('已按你的选择对应「'+q.field+'」。请继续看下一处。');
  }
  // 仅用户明确确认的单张普通色码表可以继续。未知列、模型建议或权限限制仍逐项复核。
  if(!inspectFirst&&!library&&!batch.demo&&batch.info.length===1&&validBatch()&&
     canPreviewDirectly(batch.info,batch.plans,catalog,batch.media,q.goods?{part:q.sheet.id,index:i}:null)){
    return check(true);
  }
  toast('已对应「'+q.field+'」。请核对其他列后开始清洗。');
}
function describeFields(){
  const sheets=batch.info.filter(s=>selected(s.id).use),bad=sheets.filter(s=>s.errors.length||s.scope&&s.scope!==batch.scope);
  if(bad.length){
    batch.part=bad[0].id;render();
    const q=fieldQuestion(),p=selected(batch.part);
    const hint=q?.goods?'先确定货号是整款共用的，还是每个色码不同。':q?'请从重名的列中选一个。':
      !p.table?'从「资料类型」选择这张表要记录的业务。':p.confirm?'请对照原表选对列，再确认这张表。':'请核对标出的列。缺少依据时可先跳过该表。';
    return say(fmt(bad.length)+' 张表要确认',hint,q?[]:[['到这一处',locateField]]);
  }
  if(!sheets.length)return say('还没选工作表','请勾选本批使用的工作表。');
  const sensitive=sheets.some(s=>catalog[selected(s.id).table]?.zone!=='common');
  say('已识别 '+fmt(sheets.length)+' 张表',sensitive?'含受限资料。请先确认权限，导出时按分区分别保存。':
    '请看一眼原表列名和忽略的列。确认无误后，点「开始清洗」。');
}
async function askTask(){
  if(!taskGuard())return;
  const text=$('taskPrompt').value.trim();
  // 只接续刚才显示过的只读候选。表头批准、导出和修改只认对应控件。
  const choice=assistant.followChoice(text),answer=taskReply?.followup;
  const task=assistant.interpret(text);
  await syncFixed();
  taskDraft='';$('taskPrompt').value='';
  const clarifying=queuedTask&&!batch.result&&hasInput()&&['issues','columns','goodsGuide','photoGuide'].includes(task.kind);
  if(!clarifying)queuedTask=null;
  dismissAnswer();
  if(choice==='yes'&&answer?.suggestion)return runTask({kind:answer.suggestion});
  if(typeof choice==='number'&&answer?.picks&&!isRestrictedView()){
    const pick=answer.picks[choice];
    if(!pick)return say('刚才没有列出这个选项','请直接输入原款号或 SKU。');
    return pick();
  }
  if(task.kind==='unknown'){
    const suggested=await rpc('suggestTask',{text},'正在理解这句话');
    if(suggested)return say('你是想'+assistant.capabilities[suggested]+'吗？','还没有执行。确认一下，或换个说法。',[taskIntent('是，继续',suggested)],{suggestion:suggested});
    return taskHelp('没能确定你的意思，试试下面的说法');
  }
  return runTask(task);
}
function queueTask(task){
  queuedTask=task;taskReply=null;renderTask();
}
async function resumeTask(){
  if(!queuedTask||!batch.result||batch.media.only)return;
  const t=queuedTask;
  queuedTask=null;dismissAnswer();
  try{await runTask(t)}
  catch(e){if(!e?.cancelled)say('资料已整理，没能继续这项操作','可以在当前页核对结果。')}
}
function navigateStyle(i){
  const card=batch.result.cards[i];
  if(!card)return;
  batch.zone='common';batch.card=i;
  if(styleTags.reviewable(card))batch.tagCursor=card.款号;
  lastTopic={kind:'cards',code:card.款号};
  go(4);
}
function taskList(tab,filter='',issue='',ordinary=false){
  Object.assign(batch,{tab,filter,issue,q:'',page:0,active:null,ordinary});
  go(3);
  $('records')?.scrollIntoView({block:'nearest'});
}
function inspectFirstIssue(g){
  taskList(g.state==='待核'?'hold':'unbound',g.part,g.issue);
  const el=$('detail');
  if(el)el.scrollIntoView({block:'nearest'});
}
function sourceAction(row){
  return ['看原始记录 '+row,()=>operate({dataset:{do:'jump',row}})];
}
function lookupTask(task){
  const cards=batch.result.cards;
  if(!cards.length){
    say('还没有可查的款式','请提供带款号的商品色码表或款号清单。');return -1;
  }
  if(task.code){
    const {positions,target}=findStyleCards(cards,task.code);
    if(target!==null)return target;
    if(!positions.length)say('本批没找到该款号或 SKU','请核对完整编号和前导零。当前展示的款式没有变化。');
    else{
      const choices=positions.slice(0,6).map(i=>[cards[i].款号,()=>runTask({...task,code:'',follow:true},i)]);
      say('匹配到 '+fmt(positions.length)+' 款，请选一款',positions.length>6?'只列前 6 款。可输入更完整的编号。':'可以说“看第二款”。查找不会改变配款。',
        choices,{picks:choices.map(([,fn])=>fn)});
    }
    return -1;
  }
  const prior=lastTopic?.code?cards.findIndex(c=>c.款号===lastTopic.code):-1;
  const current=batch.step===4?batch.card:prior;
  if(task.move){
    const i=(current<0?0:current)+task.move;
    if(!cards[i]){say(task.move>0?'已经是最后一款':'已经是第一款');return -1}
    return i;
  }
  if(batch.step===3){
    const row=batch.result.rows.find(r=>r.id===batch.active);
    if(row?.status==='ok'&&row.zone==='common'){
      const code=row.link?.款号||(['B02','D05'].includes(row.table)?row.values.款号:'');
      const i=cards.findIndex(c=>c.款号===code);
      if(i>=0)return i;
    }
    if(task.follow){
      say('这条记录还没有确认的款式','请直接输入原款号或 SKU。');return -1;
    }
  }
  if(current>=0||cards.length===1)return Math.max(0,current);
  if(task.follow&&cards.length>1){
    say('你想看哪一款？','请输入原款号或 SKU。');return -1;
  }
  return 0;
}
function bindingTask(task,chosen){
  const r=batch.result;
  if(!task.code&&chosen==null&&(task.row||batch.step===3&&!task.broad&&!task.follow)){
    const row=batch.step===3&&r.rows.find(x=>x.id===batch.active);
    if(!row||row.zone!=='common'||row.frozen||row.redacted)return say('先在「检查问题」选一条普通业务记录','也可以直接输入原款号，查看这款的配款依据。');
    const origin=summaryName(row.table)+' · '+row.id;
    if(row.status!=='ok')return say(origin+' · 这行没有参与配款',row.status==='hold'?'请先核实这行的待核项。':'只有可用记录参与配款。');
    if(row.link)return say(origin+' · 配到 '+row.link.款号,row.link.依据+(row.link.对照?' · 对照 '+row.link.对照:''),
        [['看款式',()=>styleTask({code:row.link.款号})]]);
    if(row.unbound)return say(origin+' · 未配款',row.unbound+'。未核实前不建立关联。');
    if(['B02','D05'].includes(row.table))return say(origin+' · '+row.values.款号,'这是提供原款号的主表行，不计入已配款业务行。',
      [['看关联记录',()=>bindingTask({code:row.values.款号})]]);
    return say(origin,'此类记录不参与自动配款。');
  }
  if(task.broad&&!task.code&&!task.follow&&!task.move&&chosen==null){
    return say('已配款 '+fmt(r.binding.bound)+' / '+fmt(r.binding.eligible)+' 条业务记录',
      '只统计需要配款的可用业务记录。按款查依据时直接输入“查 JK001 的配款依据”。',
      [r.binding.unbound&&taskIntent('看未配款','unbound')]);
  }
  const i=chosen??lookupTask(task);
  if(i<0)return;
  const card=r.cards[i],groups=new Map();
  let n=0;
  for(const row of r.rows){
    if(row.zone!=='common'||row.status!=='ok'||row.frozen||row.redacted||row.link?.款号!==card.款号)continue;
    const k=row.part+' · '+row.link.依据;
    if(!groups.has(k))groups.set(k,{first:row,qty:0});
    groups.get(k).qty++;n++;
  }
  navigateStyle(i);
  const top=[...groups.values()].slice(0,3);
  const details=top.map(({first:x,qty})=>summaryName(x.table)+' · '+x.link.依据+' · '+fmt(qty)+' 条'+(x.link.对照?'，首条对照 '+x.link.对照:''));
  if(groups.size>top.length)details.push('先列 3 组，其他依据可在「检查问题」中逐行查看。');
  if(!n)details.push('本批还没有业务记录与它确认关联。商品色码表与图片表提供原款号，不计入配款条数。');
  const choices=top.map(({first})=>sourceAction(first.id));
  say(card.款号+' · '+fmt(n)+' 条已配款业务记录',details.join('\n'),choices,{picks:choices.map(([,fn])=>fn)});
}
function reviewTask(task,chosen){
  const result=batch.result;
  const single=!!(task.code||task.follow||task.move||chosen!=null||!task.broad&&!task.labels?.length&&lastTopic?.code&&result.cards.some(c=>c.款号===lastTopic.code));
  const development=task.development&&task.code;
  const i=single&&!development?(chosen??lookupTask(task)):-1;
  if(single&&!development&&i<0)return;
  const card=result.cards[i];
  const filtered=assistant.filterReviews(result,task,batch.tagEdits,styleTags,card||null);
  if(card)navigateStyle(i);
  lastTopic={kind:'reviews',code:card?.款号||''};
  const prefix=card?card.款号+' · ':development?'开发号 '+development+' · ':'本批业务资料 · ';
  const condLine=filtered.conditions.length?'筛选条件：'+filtered.conditions.join(' ∩ '):'';
  if(filtered.status==='ambiguous'){
    return say(prefix+'组合条件有歧义，未自动合并',
      [condLine,filtered.reason,filtered.split.join('；')].filter(Boolean).join('\n'),
      [['只看评审',()=>reviewTask({...task,labels:[]})],['查看款式打标',()=>runTask({kind:'tags',labels:task.labels})]]);
  }
  const {events,matched,gaps}=filtered;
  if(!matched.length){
    const note=filtered.status==='incomplete'?
      [condLine,...gaps,'可先拆开查询「未通过的评审」或在「款式打标」确认正式标签。'].filter(Boolean).join('\n'):
      events.length?[condLine,'原表保留了 '+fmt(events.length)+' 次评审，无同时满足条件的记录。',...gaps].filter(Boolean).join('\n'):
      '可导入带版次、时间、结果和原因的设计评审表。';
    const actions=task.labels?.length?[['只看该评审条件',()=>reviewTask({...task,labels:[]})],['只看该正式标签',()=>runTask({kind:'tags',labels:task.labels})]]:[];
    return say(prefix+(events.length?'没有符合条件的评审':'没有可用的评审记录'),note,actions);
  }
  const group=matched.slice(0,3),counts=new Map();
  for(const e of matched)counts.set(e.结果,1+(counts.get(e.结果)||0));
  const breakdown=[...counts].map(([k,n])=>k+' '+fmt(n)+' 次').join('，');
  const lines=[condLine,...group.map(e=>[!card&&(e.款号||e.开发号||'未配款'),e.版次,e.评审阶段,e.评审岗位,e.颜色,e.结果,e.原因?('“'+e.原因+'”'):'原表未写原因'].filter(Boolean).join(' · ')),
    ...(matched.length>group.length?['先列 3 次，完整记录可在 Excel 的「评审回顾」查看。']:[]),...gaps].filter(Boolean);
  say(prefix+breakdown,lines.join('\n'),
    group.map(e=>sourceAction(e.证据)),{picks:group.map(e=>sourceAction(e.证据)[1])});
}
function styleTask(task,chosen){
  const cards=batch.result.cards;
  if(task.list&&cards.length){
    const pick=cards.slice(0,6).map((c,i)=>[c.款号,()=>styleTask({},i)]);
    return say('本批可查 '+fmt(cards.length)+' 款',cards.length>6?'先列 6 款。也可直接输入款号或 SKU 查询其他款。':'选一款查看色码和本批图片。',pick,{picks:pick.map(([,fn])=>fn)});
  }
  const i=chosen??lookupTask(task);
  if(i<0)return;
  if(task.move&&lastTopic?.kind==='reviews'&&!task.category)return reviewTask({...task,kind:'reviews'},i);
  navigateStyle(i);
  const card=styleTags.project(batch.result.cards[i],batch.tagEdits);
  const category=task.category,images=(card.图片||[]).filter(x=>!category||x.图片类型===category);
  const sizes=[...new Set(card.色码.map(s=>s.尺码))].filter(Boolean);
  const colors=[...new Set(card.色码.map(s=>s.颜色))].filter(Boolean);
  const info=[colors.length&&'颜色 '+colors.slice(0,6).join('、')+(colors.length>6?' 等':''),
    sizes.length&&'尺码 '+sizes.slice(0,12).join('、')+(sizes.length>12?' 等':''),
    card.款式角色||'角色待补',card.款式特征?.join('、')].filter(Boolean);
  const label=card.图片状态==='待核'?'有图片需核对':fmt(images.length)+' 张'+(category||'本批款图');
  const actions=[];
  const lines=[info.join('　')];
  if(task.skus){
    const skus=card.色码.map(row=>[row.SKU编码,row.颜色,row.尺码].filter(Boolean).join(' · '));
    lines.push(skus.length?'本批 '+fmt(skus.length)+' 个 SKU'+(skus.length>6?'，先列 6 个。':''):'本批没有这款的 SKU。',...skus.slice(0,6));
  }
  if(task.tags){
    if(card.角色来源)lines.push('角色来源　'+card.角色来源);
    if(!card.款式特征?.length)lines.push('没有已确认的款式特征。');
    if(styleTags.reviewable(card))actions.push(['核对本款标签',startTags]);
  }
  if(images.length&&category)actions.push(['放大'+category,()=>showAlbum(i,images[0].路径)]);
  if(card.评审.length)actions.push(['看过稿原因',()=>reviewTask({kind:'reviews',follow:true},i)]);
  if(card.色码[0]?.证据)actions.push(sourceAction(card.色码[0].证据));
  say(card.款号+' · '+label,lines.join('\n'),actions);
}
async function issueTask(unbound){
  const r=batch.result,n=unbound?r.binding.unbound:r.zones.common.hold;
  if(!n){
    if(!unbound&&!r.binding.unbound){
      const p=r.photos?.stats;
      if(p?.review||p?.unmatched)return say('业务行都通过了，还有图片待核',fmt(p.review)+' 款图片需核实，另有 '+fmt(p.unmatched)+' 处图片没有配到款。',[['看图片问题',()=>photoIssues(0)]]);
      const pending=styleTags.counts(r.cards,batch.tagEdits).pending+styleTags.featureCounts(r.cards,batch.tagEdits).only;
      const actions=[pending&&['开始打标',startTags],p?.missing&&taskIntent('看补图名单','missing'),batch.step!==4&&taskIntent('查看结果','delivery')];
      return say('普通业务区没有待核行或未配款记录',[(pending?'还有 '+fmt(pending)+' 款要核对标签。':''),(p?.missing?'另有 '+fmt(p.missing)+' 款没有图片。':''),'可以先下载可用记录。'].join(''),actions);
    }
    const more=unbound?r.zones.common.hold:r.binding.unbound;
    say(unbound?(r.binding.eligible?'需要配款的业务记录都已配上':'没有需要配款的可用业务记录'):'普通业务区没有待核行',
      more?fmt(more)+(unbound?' 条仍需核实，暂不参与配款。':' 条可用记录还没配款。'):'还可以检查图片和款式标签。',
      more?[taskIntent(unbound?'看待核行':'看未配款',unbound?'issues':'unbound')]:[taskIntent('看本批概况','summary')]);
    return;
  }
  const groups=await rpc('reviewTasks',{unbound},'按来源表和原因整理');
  const g=groups[0];
  if(!g)return say('请在「检查问题」核对来源');
  const actions=groups.slice(0,3).map((item,j)=>[(j?item.part+' · '+item.issue:'核对首组')+' · '+fmt(item.count)+' 条',()=>inspectFirstIssue(item)]);
  const note=groups.length>1&&!unbound?' 同一行可能有多个原因。':'';
  say('业务资料有 '+fmt(n)+(unbound?' 条未配款':' 条待核'),
    summaryName(g.table)+' · '+g.issue+'。从 '+g.first+' 开始。'+g.action+note,actions,{picks:actions.map(([,fn])=>fn)});
}
async function downloadPhotoSheet(category=''){
  if(!taskGuard()||isRestrictedView())return;
  const data=await rpc('needPhotos',{category},'生成只带款号的补图表');
  download(data,'补图清单-'+(category?category+'-':'')+batch.day+'.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  say('补图表已生成','每款一行，保留原款号。图片不必填满。可以嵌入图片，也可以把图片文件名填在对应列。');
}
function missingTask(task){
  const r=batch.result,cards=r.cards;
  if(task.unsupportedCombo){
    const parts=['缺图'+(task.category?'（'+task.category+'）':''),...(task.withReviews?['评审状态']:[]),...(task.labels?.length?['标签（'+task.labels.join('、')+'）']:[])];
    const actions=[['只查缺图',()=>missingTask({kind:'missing',category:task.category})],
      ...(task.withReviews?[['只查评审',()=>reviewTask({kind:'reviews',broad:true})]]:[]),
      ...(task.labels?.length?[['只查标签',()=>tagTask({kind:'tags',labels:task.labels})]]:[])];
    return say('暂不支持直接合并「'+parts.join(' + ')+'」查询','为避免漏掉筛选条件，请拆开分别查看。',actions);
  }
  if(!cards.length)return say('还没有可查的原款号','请先提供商品色码表或款号清单。');
  const review=r.photos?.stats?.review||0,category=task.category;
  const absent=cards.filter(c=>assistant.hasNoImage(c,category));
  const note=review?'另有 '+fmt(review)+' 款图片待核，未列入补图表。':'';
  const actions=[];
  if(absent.length){
    actions.push(['下载补图表',()=>downloadPhotoSheet(category)]);
    if(category)actions.push(['看第一款',()=>navigateStyle(cards.indexOf(absent[0]))]);
    if(!batch.demo)actions.push(['选图片补上',()=>$('photos').click()]);
    const names=absent.slice(0,6).map(c=>c.款号).join('、');
    const full=category?absent.filter(c=>c.图片?.length>=meta.maxPerStyle).length:0;
    return say('本批 '+fmt(cards.length)+' 款，'+fmt(absent.length)+' 款没带'+(category||'图'),names+(absent.length>6?' 等。':'。')+note+
      (category?'此类图片可以选交。':'补图表只列款号，图片列留空。')+(full?'其中 '+fmt(full)+' 款已满 6 张，如需补图请先另选替换图。':''),actions,
        {picks:absent.slice(0,6).map(c=>()=>styleTask({category},cards.indexOf(c)))});
  }
  if(review)actions.push(['看图片问题',()=>photoIssues(0)]);
  say(category?'本批没有缺'+category+'的款':'没有完全缺图的款',note||'每款至少有一张图。不要求交满 6 张。',actions);
}
function taskSummary(){
  const r=batch.result,s=r.zones.common,p=r.photos?.stats,tags=styleTags.counts(r.cards,batch.tagEdits);
  const todo=tags.pending+styleTags.featureCounts(r.cards,batch.tagEdits).only;
  const line=['可用 '+fmt(s.ok)+' 条','待核 '+fmt(s.hold),'折叠 '+fmt(s.dupe),'排除 '+fmt(s.skip),
    r.binding.eligible&&'已配款 '+fmt(r.binding.bound)+' / '+fmt(r.binding.eligible),
    p&&'配图 '+fmt(p.photos)+' 张',p?.missing&&'缺图 '+fmt(p.missing)+' 款',p?.review&&'待核图 '+fmt(p.review)+' 款',todo&&'打标待办 '+fmt(todo)+' 款'];
  const action=s.hold?taskIntent('先看待核行','issues'):r.binding.unbound?taskIntent('看未配款','unbound'):
    p?.review||p?.unmatched?['看图片问题',()=>photoIssues(0)]:todo?taskIntent('看打标待办','tags'):null;
  const separate=Object.keys(r.zones).length>1?'　受限资料另行核对。':'';
  say('业务资料 · '+fmt(s.read)+' 条'+(r.cards.length?' · '+fmt(r.cards.length)+' 款':''),
    line.filter(Boolean).join('　')+separate,[action,batch.step!==4&&taskIntent('查看导出结果','delivery')]);
}
function tagTask(task,chosen){
  const {cards}=batch.result;
  if(task.code||task.follow||task.move||chosen!=null){
    const i=chosen??lookupTask(task);
    if(i<0)return;
    navigateStyle(i);
    if(!styleTags.reviewable(cards[i]))return say(cards[i].款号+' 已有原表标签','已有的角色会保留。有可用整款图时才会建议缺失的特征。');
  }
  const tags=styleTags.counts(cards,batch.tagEdits),features=styleTags.featureCounts(cards,batch.tagEdits);
  const n=tags.pending+features.only;
  if(!cards.length)return say('没有可以打标的款','请先提供带款号的主表。');
  if(task.missingRole||task.labels?.length){
    const labels=task.labels||[],rows=[];
    for(let i=0;i<cards.length;i++){
      const c=styleTags.project(cards[i],batch.tagEdits);
      const match=task.missingRole?!c.款式角色:labels.some(label=>label===c.款式角色||c.款式特征?.includes(label));
      if(match)rows.push(i);
    }
    const title=task.missingRole?'待补角色':labels.join('或');
    const actions=rows.slice(0,5).map(i=>[cards[i].款号,()=>styleTask({tags:true},i)]);
    const picks=actions.map(([,fn])=>fn);
    if(task.missingRole&&rows.length)actions.unshift(['开始打标',startTags]);
    return say(title+' · '+fmt(rows.length)+' 款',(rows.length>5?'先列 5 款。':'')+
      (task.missingRole?'按款号去重，角色由商品负责人选择。':'只查原表和人工确认的标签，未确认的预选不计入。'),actions,{picks});
  }
  if(!n)return say('本批没有需要补标的款','原表已有的角色和确认过的选择都已保留。');
  if(task.open)return startTags();
  say('去重后还有 '+fmt(n)+' 款要核对',
    fmt(tags.pending)+' 款要选角色，'+fmt(features.pending)+' 款要核特征。同一款只需看一次。角色由商品负责人决定。',
    [['开始打标',startTags]]);
}
function departmentTask(task){
  const group=meta.departments.find(v=>v.name===task.dept);
  const bundled=typeof GALAXY_FORMS!=='undefined';
  if(!group){
    if(bundled)return departmentSheets();
    return say('点击页首「部门清单」','选择岗位后即可领取相应的 Excel。');
  }
  const chosen=group.reports.find(r=>r.id===task.report)||group.reports[0];
  const d={...group,...chosen};
  const i=bundled?GALAXY_FORMS.findIndex(form=>form.dept===d.name):-1;
  const cols=[...(d.oneOf?.length?[d.oneOf.join('或')]:[]),...d.required];
  const path=d.paths?.[task.vendor];
  const vendor=({jst:'聚水潭',km:'快麦',wdt:'旺店通',generic:'原表'})[task.vendor];
  const source=path?vendor+' · '+path+'。':d.report+'。';
  const details=[task.report?d.scope:d.start,(!path&&d.software?d.software+' · ':'')+source,'核对这几列　'+cols.join('、')+'。',d.boundary];
  if(d.localOnly)details.push('把导出的原表拖到工作台，在本机整理。');
  if(i<0)details.push('页首「部门清单」可领取 Excel。');
  say(d.name+' · 先取「'+d.title+'」',details.join('\n'),
    i<0?[]:[['下载'+d.name+'清单',()=>operate({dataset:{do:'downloadSheet',i:String(i)}})]]);
}
async function runTask(task,chosen){
  if(!Object.hasOwn(assistant.capabilities,task.kind)){
    if(task.kind==='stop')return say('已取消待执行的要求','当前批次及修正保持不变。');
    if(task.kind==='private')return say('请勿在这里输入个人资料、账号或口令','查款只需要原款号或 SKU。');
    if(task.kind==='multiple')return say('请先指定一个编号','可输入完整款号或 SKU，查看一款后能接着问“下一款”。');
    if(task.kind==='table')return say('表格请用「粘贴表格」导入','这里只接收简短的要求。');
    if(task.kind==='outside')return say('这项分析不在本机助手的支持范围内','我可以核对数据和查原始记录，不能预测销量、推断利润或代替负责人下单。');
    return say('没有执行这项要求','可以查表、看图、核对问题和准备下载。改数据或确认标签请使用对应的核对页面。');
  }
  if(task.kind==='help')return taskHelp();
  if(task.kind==='officeGuide'){
    return say('用「openfuzhuang.cmd」连接办公表','这个离线网页不会登录账号。在免安装版首页选平台，或双击轻量包的 openfuzhuang.cmd，按提示安装所用平台的官方工具。也能让接好 MCP 的助手打开本机确认页。\n选飞书多维表格、钉钉 AI 表格或企微智能表格，确认列后再读。整理完成后，把本批核对 JSON 拖到这里，可以再补款图。链接和口令请留在本机。');
  }
  if(task.kind==='photoGuide'){
    return say('一款最多 6 张，不用填满','正反平铺可合可分。上身照角度不限。细节默认 1 张，最多 2 张。只交商品表也能先整理。\n散图用原款号加类型，例如 JK001_正反面平铺合图.png、JK001_模特上身多视角01.png。',[taskIntent('看交图模板','templates')]);
  }
  if(task.kind==='goodsGuide'){
    if(fieldQuestion())return describeFields();
    return say('换颜色和尺码，先看编号变不变','同一款共用的编号才可能是款号。每个色码的 SKU 要单独保留。每个色码的货号不同，就从商品档案再取款号与 SKU 对照。',[['查看商品清单',()=>departmentTask({dept:'商品运营'})]]);
  }
  if(task.kind==='templates')return resources('templates');
  if(task.kind==='departments')return departmentTask(task);
  if(task.sample||task.kind==='sample'){
    if(library||hasInput())return say('示例必须单独打开','先保存当前进度并清空批次，锁定款式库后再试。');
    if(task.kind!=='sample')queueTask({...task,sample:false});
    return photoOperate(task.kind==='journey'?'flowTry':'caseTry',{dataset:{}});
  }
  if(!hasInput()){
    if(task.kind==='progress')return say('先重新选同一批原表和图片','文件顺序、批次代号、列对应要与保存时一致。整理后在「核对进度」中读取进度文件。');
    if(task.kind==='columns'){
      if($('inspectFirst')){inspectFirst=true;$('inspectFirst').checked=true}
      return say('导入后先核对字段','选择报表后可查看识别结果、替换对应列或读取列规则。');
    }
    return queueTask(task);
  }
  if(batch.media.only)return say('正在给款式库补图','请在本页核对新增图片。查本批报表需要先导入报表。');
  if(!batch.result){
    if(task.kind==='columns'||task.kind==='issues')return describeFields();
    queueTask(task);return;
  }
  if(isRestrictedView())return say('受限资料单独核对','本机问答只查普通业务资料。请在相应分区查看和导出结果。');
  if(task.kind==='progress')return batch.demo?say('示例是临时练习','在自己的批次中修正或打标后，可以按分区保存进度。'):progress();
  if(task.kind==='columns')return go(2);
  if(task.kind==='issues'||task.kind==='unbound')return issueTask(task.kind==='unbound');
  if(task.kind==='missing')return missingTask(task);
  if(task.kind==='tags')return tagTask(task,chosen);
  if(task.kind==='journey'){
    if(task.topic==='production'){
      const target=task.code||(!task.code&&task.follow&&lookupTask(task)>=0?batch.result.cards[lookupTask(task)].款号:'');
      const prodTables=new Set(['Q01','Q02','Q03','S02.order','S02.receipt','T01','T02','S04','S05']);
      const hits=batch.result.rows.filter(r=>r.zone==='common'&&r.status==='ok'&&prodTables.has(r.table)&&
        (!target||r.link?.款号===target||r.values.款号===target||r.values.开发号===target));
      if(!hits.length){
        return say((target?target+' · ':'')+'本批未找到可核实的生产进度记录',
          '生产进度查询不会打开批次进度恢复。可先导入生产进度/采购交期表，或打开单款历程核对已有环节。',
          [['查看单款历程',()=>showJourney(target,'all')]]);
      }
      say((target?target+' · ':'')+'找到 '+fmt(hits.length)+' 条生产/交付相关记录',
        '已引导至单款历程按原表时间核对各环节（不自动汇总进度百分比）。',
        [['打开单款历程',()=>showJourney(target,'all')],sourceAction(hits[0].id)]);
      return showJourney(target,'all');
    }
    if(!task.code&&task.follow){
      const i=lookupTask(task);
      if(i<0)return;
      return showJourney(batch.result.cards[i].款号,task.tab);
    }
    return showJourney(task.code||'',task.tab);
  }
  if(task.kind==='reviews')return reviewTask(task,chosen);
  if(task.kind==='evidence')return bindingTask(task,chosen);
  if(task.kind==='cards')return styleTask(task,chosen);
  if(task.kind==='duplicates'){
    const n=batch.result.zones.common.dupe;
    return say(n?'普通业务区折叠 '+fmt(n)+' 条重复记录':'普通业务区没有已折叠的记录',
      '只折叠确认重复的行，原表保持不变。',n?[['查看重复记录',()=>taskList('dupe','', '',true)]]:[]);
  }
  if(task.kind==='delivery'){
    const r=batch.result;
    if(batch.step!==4){batch.zone='common';go(4)}
    const s=r.zones.common,pending=s.hold||r.binding.unbound||r.photos?.stats?.review;
    const format=task.format==='zip'?'完整资料包 ZIP':s.ok?'下载 Excel':'下载核对表';
    say(pending?'先看一下再下载':'已准备好业务资料',fmt(s.ok)+' 条可用，'+fmt(s.hold)+' 条待核，'+fmt(r.binding.unbound)+' 条未配款。点「'+format+'」保存。原图另存。');
    const c=document.querySelector('[data-do="'+(task.format==='zip'?'download':'excel')+'"]');
    if(c)c.focus({preventScroll:true});
    return;
  }
  taskSummary();
}
