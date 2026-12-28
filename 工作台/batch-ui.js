// 控件只处理当前选择的临时 File。取消、清空或导入后释放，不在浏览器保存路径。
let pendingIntake=null,walking=false;
function intakeNote(excluded){
  const n=excluded;
  return [
    n.nested&&'子目录里的 '+fmt(n.nested)+' 份报表或 ZIP 未选入。需要时放在文件夹第一层。',
    n.json&&fmt(n.json)+' 份 JSON 未选入。取数结果请单独选，配置和进度文件不要混入。',
    n.convert&&fmt(n.convert)+' 份 ET、XLSM 或 XLSB 需先另存为无宏 XLSX。',
    n.system&&'跳过 '+fmt(n.system)+' 个临时或隐藏文件。',
    n.other&&'跳过 '+fmt(n.other)+' 个其他格式文件。'
  ].filter(Boolean).join(' ');
}
function selectionTitle(f,index){
  // 只在本机列出便于区分的文件名。路径、疑似联系方式和过长名称均不显示。
  return /^[\p{L}\p{N}_ .()（）【】·\-]{1,80}$/u.test(f.name)&&!/\d{7,}|地址|电话|手机|姓名|密码|密钥|身份证/.test(f.name)?
    f.name:'文件 '+(index+1)+'（文件名隐藏）';
}
function intakeInputs(){
  const plan=pendingIntake;
  if(!plan)return {tables:[],media:[]};
  const picked=sel=>[...$('dialog').querySelectorAll(sel+':checked')].map(x=>Number(x.dataset.position));
  const tables=picked('[data-pick-file="sheet"]').map(i=>plan.tables[i]);
  const media=picked('[data-pick-file="archive"]').map(i=>plan.archives[i]);
  if($('batchImages')?.checked)media.push(...plan.pictures);
  return {tables,media};
}
function countIntake(){
  if(!pendingIntake||!$('intakeCount'))return;
  const n=$('dialog').querySelectorAll('[data-pick-file="sheet"]:checked').length;
  const archives=$('dialog').querySelectorAll('[data-pick-file="archive"]:checked').length;
  const photos=$('batchImages')?.checked?pendingIntake.pictures.length:0,m=photos+archives;
  const missing=!hasInput()&&!library?.styles&&!n;
  const overImages=photos+archives+(batch.media.count||0)>40000;
  const reports=batch.info.reduce((max,i)=>Math.max(max,Number(i.id.slice(1,3))),0);
  const limit=n+reports>18||archives+(batch.media.zips||0)>18||overImages;
  const summary=[n&&n+' 份报表',photos&&fmt(photos)+' 张图片',archives&&archives+' 个图片包'].filter(Boolean);
  const text=overImages?'全批最多 4 万张独立图片，图片包内的图片也计入。请按波段分批。':limit?'每批最多选 18 份报表和 18 个图片 ZIP，请分批。':
    missing?'还需要一份带款号的表。'+(m?'已选图片会保留。':''):
    !(n+m)?'请至少选一份本批资料。':'已选 '+summary.join('、')+'。';
  $('intakeCount').textContent=text;
  const submit=$('dialog').querySelector('[data-do="acceptIntake"]');
  submit.disabled=!!limit||!n&&!m&&!missing;
  submit.textContent=missing?'补选报表':pendingIntake.supplement?'确认补图':'开始整理';
}
function showIntake(plan){
  const {tables,archives,pictures,excluded,supplement}=plan;
  if(tables.length+archives.length>80)throw Error('文件夹中的表格或压缩包过多。请选择单一品牌、单一批次的小文件夹。');
  const note=intakeNote(excluded);
  if(!tables.length&&!archives.length&&!pictures.length)throw Error(note||'没有可读的报表或图片，请重新选择。');
  if(supplement&&!archives.length&&!pictures.length)throw Error('这批资料已整理。这里只能补充图片或图片 ZIP，未加入其他报表。');
  const options=(list,type)=>list.map((f,i)=>{
    const [,source,kind]=plan.office?f.name.split('_'):[];
    const title=plan.office&&!plan.office.task?({feishu:'飞书',dingtalk:'钉钉',wecom:'企业微信'}[source]+'　'+summaryName(kind)):selectionTitle(f,i),report=type==='sheet';
    const checked=plan.checked?.has(f)??(report?!/^Galaxy-.*-\d{4}-\d{2}-\d{2}-/i.test(f.name):
      !plan.folder||/图|款照|照片|photo|image/i.test(f.name));
    const size=f.size??f.blob?.size;
    return `<label class="intakeItem"><input type="checkbox" data-pick-file="${type}" data-position="${i}" ${checked?'checked':''} ${plan.office?'disabled':''}><span>${esc(title)}</span><small>${report?'报表':'图片 ZIP'}${size==null?'':' · '+bytesText(size)}</small></label>`;
  }).join('');
  const media=pictures.length?`<label class="intakeItem"><input type="checkbox" id="batchImages" ${plan.keepPictures===false?'':'checked'}><span>${fmt(pictures.length)} 张图片</span><small>${plan.folder?'含子目录':''}</small></label>`:'';
  const noteText=plan.office?.task?'请确认批次和品牌。只读普通业务区标准明细，忽略受限文件和辅助页。整理后请预览冲突，点击「确认存入」才写库。':
    plan.office?'按原批次顺序核对以下表格，保留品牌和截止日。不会重复导入 Excel、压缩包或其他文件。':
    (supplement?'保留表格和已核对的修正。换图后请重新确认受影响的图片特征。':'只选同一品牌的资料。请先去除个人信息，无需改文件名。')+
      (plan.folder?' 文件夹只读取第一层的报表和图片 ZIP，子目录只取图片。':'');
  modal(plan.office?.task?'确认部门结果批次':plan.office?'确认办公取数批次':supplement?'只给当前批次补图':'核对这批资料',`${plan.problem?notice(plan.problem,true):''}<p>${noteText}</p>
    ${supplement&&tables.length?notice('找到 '+tables.length+' 份报表，本次只补图，报表不会加入。',true):''}
    <div class="intakeList">${supplement?'':options(tables,'sheet')}${media}${options(archives,'archive')}</div>
    ${archives.length?'<small>ZIP 只用于原图。包内的报表请解压后单独选。</small>':''}
    ${note?notice(note,!!(excluded.nested||excluded.json||excluded.convert)):''}
    <p id="intakeCount" role="status"></p>
    <div class="btns end">${btn('close','取消')}${btn('acceptIntake','开始整理','primary')}</div>`);
  pendingIntake=plan;
  countIntake();
}
async function acceptIntake(){
  if(!pendingIntake)return;
  const {tables,media}=intakeInputs();
  if(!tables.length&&!library?.styles&&!hasInput())return $('extraReport').click();
  if(!tables.length&&!media.length)return;
  const plan=pendingIntake;
  const waiting=[...tables,...media,...(plan.office?[plan.office.marker]:[])].filter(f=>f.entry&&!f.blob);
  if(waiting.length){
    const controls=$('dialog').querySelectorAll('input,[data-do="acceptIntake"]');
    for(const control of controls)control.disabled=true;
    // 保留原先的文件顺序，限制同时获取的句柄数。批次取消时不再调度下一组。
    for(let i=0;i<waiting.length;i+=16){
      if(plan!==pendingIntake||!$('dialog').open)return;
      if(i%128===0)$('intakeCount').textContent=`正在准备选中的文件　${fmt(i)} / ${fmt(waiting.length)}`;
      const group=waiting.slice(i,i+16);
      const results=await Promise.allSettled(group.map(async f=>{
        const file=await new Promise((ok,fail)=>f.entry.file(ok,fail));
        if(!file||file.name!==f.name)throw Error('文件已更改');
        f.blob=file;
      }));
      if(plan!==pendingIntake||!$('dialog').open)return;
      const failed=results.findIndex(x=>x.status==='rejected');
      if(failed>=0){
        const file=group[failed],n=plan.tables.indexOf(file),a=plan.archives.indexOf(file);
        const item=plan.office?'办公取数文件':n>=0?selectionTitle(file,n):a>=0?selectionTitle(file,a):'图片';
        if(plan.office)return showIntake({...plan,problem:'本批文件无法读取，请检查文件是否完整下载到本机。'});
        const problem=`${item} 无法读取。请检查文件是否已下载到本机，或取消勾选后再试。`;
        return showIntake({...plan,problem,checked:new Set([...tables,...media]),keepPictures:!!$('batchImages')?.checked});
      }
    }
  }
  if(plan.office){
    const control=$('dialog').querySelector('[data-do="acceptIntake"]');
    control.disabled=true;$('intakeCount').textContent='正在本机核对批次和行数…';
    try{
      const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
      const receipt=plan.office.task?await taskReceipt(plan.office):await verifyOfficeBatch(plan.office.marker,tables,sha);
      if(plan!==pendingIntake||!$('dialog').open)return;
      if(receipt.demo&&library)throw Error('请先锁定款式库，再打开办公取数演练。');
      plan.receipt=receipt;
    }catch(e){
      if(plan===pendingIntake&&$('dialog').open)showIntake({...plan,problem:e.message});
      return;
    }
  }
  close();
  return trySelection(plan,tables,media);
}
async function trySelection(plan,tables,media,ordered){
  const prior=batch,step=batch.step;
  try{
    if(plan.supplement)return await supplementPictures(ordered||media);
    return await load(ordered||[...tables,...media],false,'',plan.receipt);
  }catch(e){
    // 只重试尚未进入工作线程的那批选择。成功读取后的试算错误由字段核对页接手。
    if(e.cancelled||batch!==prior||batch.step!==step||!plan.folder&&tables.length+media.length<2)throw e;
    const match=/^([FZ])(\d+)\s*·/.exec(e.message||''),zip=match?.[1]==='Z';
    const chosen=zip?media.filter(f=>/\.zip$/i.test(f.name)):tables;
    const skip=zip?(batch.media.zips||0):batch.info.reduce((max,i)=>Math.max(max,Number(i.id.slice(1,3))),0);
    const at=match?Number(match[2])-skip-1:-1;
    const title=chosen[at]?selectionTitle(chosen[at],at)+'　':'';
    const problem=title+(e.message||'未能读取。')+' 本次没有加入新资料。'+(plan.office?'请选回完整办公批次。':'可取消勾选有问题的文件再试。');
    showIntake({...plan,problem,checked:new Set([...tables,...media]),keepPictures:plan.pictures.some(f=>media.includes(f))});
  }
}
function attachReport(added){
  const prior=pendingIntake;
  if(!prior||!added.length||prior.supplement)return;
  const group=planIntake(added);
  if(!group.tables.length||group.archives.length||group.pictures.length)return toast('请补选带款号的报表。');
  const {tables,media}=intakeInputs();
  showIntake({...prior,tables:[...prior.tables,...group.tables],checked:new Set([...tables,...media,...group.tables]),keepPictures:!!$('batchImages')?.checked});
}
function canAddPictures(){
  if(!batch.result)return true;
  if(batch.step===4&&batch.zone!=='common'||!batch.result.zones.common){
    toast('请在普通业务资料分区补图。受限分区不接收款图。');return false;
  }
  if(dirty){toast('请先保存当前行的修正，再补图。');return false}
  return true;
}
async function receiveFiles(files){
  if(!files.length)return;
  if(batch.demo)return toast('请先退出示例，再导入自己的资料。');
  let plan;
  try{plan=planIntake(files)}catch(e){
    if(e.output)await checkOutputFolder(e.output);
    throw e;
  }
  if(plan.office&&hasInput())return toast('一份办公取数批次需要单独打开，请先保存并结束当前批次。');
  const supplement=!!batch.result;
  if(supplement){
    if(!canAddPictures())return;
    if(!plan.folder&&plan.tables.length)
      return toast('这一批已整理。需要补表时，请回到「核对字段」点「调整字段」。原来的修正请先保存。');
  }
  if(plan.folder||plan.excluded.system||!plan.tables.length&&!hasInput()&&!library?.styles)
    return showIntake({...plan,supplement});
  // 手动逐份选择时保持文件、图片和压缩包的顺序，确保旧进度仍能精确回放。
  return trySelection({...plan,supplement},plan.tables,[...plan.archives,...plan.pictures],files);
}
async function acceptDrop(dt){
  if(walking)return toast('正在查看文件夹，请等本次选择完成。');
  if(!canAddPictures())return;
  walking=true;
  const prior=batch,step=batch.step,result=batch.result;
  try{
    let selection;
    try{selection=await dropFiles(dt)}
    catch(err){if(!(err instanceof DOMException))throw err;selection=null}
    if(busy||batch!==prior||batch.step!==step||batch.result!==result||document.querySelector('dialog[open]'))
      return toast('页面已切换，未加入拖放的资料。请重新选择。');
    if(!canAddPictures())return;
    if(selection===null){
      const note=batch.result?'本批保留，选中的文件夹只用来补图。':'若还要一起选散放的报表，请先放入这批资料的第一层。';
      return modal('请重新选择文件夹','<p>浏览器无法直接读取这次拖入的目录。没有导入任何新文件。点下方按钮，选回同一份资料。</p><p>'+note+'</p><div class="btns end">'+btn('close','取消')+btn('retryFolder','选择文件夹','primary')+'</div>');
    }
    await receiveFiles(selection);
  }finally{walking=false}
}
