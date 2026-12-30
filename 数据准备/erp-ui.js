'use strict';
// 与办公取数共用本机页面和保存位置，不加载远程脚本。普通操作只选择来源和编号范围。
window.mountErp=function({request,upload,localStudio,providers,imports,workbook,hasLocation,resetPageTimer,canOpen,moveLocation,returnHome}){
  const $=id=>document.getElementById(id),body=$('erpBody'),page=$('erpWorkspace'),back=$('erpBack');
  let vendor,auth,working=false,ended=false,interval,epoch=0,watchTimer,watchId=0,poll;
  let pickedNames=[],acceptFiles;
  function el(tag,text,cls){
    const e=document.createElement(tag);
    if(text)e.textContent=text;
    if(cls)e.className=cls;
    return e;
  }
  function block(cls,...children){
    const b=el('div','',cls);b.append(...children.filter(Boolean));return b;
  }
  const note=s=>el('p',s,'erpNote');
  const button=(text,fn,id,cls='')=>{
    const b=el('button',text,cls);b.type='button';b.onclick=()=>{if(!working&&!ended)fn(b)};
    if(id)b.id=id;return b;
  };
  const fail=text=>{throw {safe:text}};
  function message(text='',warn=false){
    const box=$('erpMessage');
    box.hidden=!text;box.textContent=text;box.classList.toggle('error',warn);
    if(text)box.scrollIntoView({block:'nearest'});
  }
  async function call(type,props={}){
    const reply=await request('erp',{command:{type,...(type==='leave'?{}:{source:vendor.id}),...props}});
    if(ended)fail('本次连接已结束。');
    resetPageTimer();
    if(reply.error)fail(reply.error);
    return reply;
  }
  function stopProgress(){
    clearInterval(interval);epoch++;
    $('erpBusy').hidden=true;$('erpStop').hidden=true;
  }
  async function run(fn,text='正在核对本机授权…',exporting=false){
    if(working||ended)return;
    message();working=true;back.disabled=true;body.inert=true;
    const busy=$('erpBusy'),stop=$('erpStop'),progress=$('erpProgress');
    busy.hidden=false;progress.textContent=text;
    if(exporting){
      busy.scrollIntoView({block:'nearest'});stop.hidden=false;stop.disabled=false;
      const now=++epoch;let polling=false;
      interval=setInterval(async()=>{
        if(polling||ended)return;
        polling=true;
        try{
          const r=await request('erp',{command:{type:'progress'}});
          if(epoch!==now||!r.progress||ended)return;
          const {done,total,stage}=r.progress;
          progress.textContent=r.progress.pictures?'正在下载图片并核对款号　'+done+' / '+total:
            stage==='saving'?'已读取，正在核对并保存 Excel…':!total?'正在核对商品范围…':
            (r.progress.period?'正在读取商品档案　':'正在读取商品编号　')+done+' / '+total;
          stop.hidden=stage==='saving';resetPageTimer();
        }catch{}finally{polling=false}
      },700);
    }
    try{
      // 已发出的状态检查要先结束，避免点“取消”或拖入文件时与它抢占同一批次。
      if(poll)await poll.catch(()=>{});
      if(!ended)await fn();
    }catch(e){
      if(!ended)message(e?.safe||'本机连接暂不可用，请检查取数窗口是否已关闭。',true);
    }finally{
      stopProgress();working=false;back.disabled=false;body.inert=false;
    }
  }
  $('erpStop').onclick=async()=>{
    $('erpStop').disabled=true;
    try{await request('erp',{command:{type:'stop'}})}catch{}
  };
  function stopWatch(){clearTimeout(watchTimer);watchId++}
  function watch(type,args,onUpdate,delay=1450){
    stopWatch();
    const id=watchId;
    async function next(){
      if(id!==watchId||ended)return;
      if(!working&&!page.inert){
        try{
          poll=call(type,args);
          const value=await poll;
          if(id!==watchId||ended)return;
          if(!onUpdate(value))return;
        }catch(e){
          if(id===watchId&&!ended){
            stopWatch();onUpdate({failure:e?.safe||'本机连接已中断，请重新打开工作台。'});
          }
          return;
        }finally{poll=null}
      }
      if(id===watchId&&!ended)watchTimer=setTimeout(next,delay);
    }
    watchTimer=setTimeout(next,delay);
  }
  function erase(){
    stopWatch();
    acceptFiles=null;
    for(const input of body.querySelectorAll('input,textarea'))input.value='';
    moveLocation(null);body.replaceChildren();
  }
  function title(name,description,local=false){
    erase();message();
    $('erpTitle').textContent=name;$('erpInfo').textContent=description;
    const state=$('erpState');
    state.textContent=local?'本机清洗 · 免接口':auth?.mode==='oauth'?'聚水潭已授权':auth?.verified?'上次读取成功':auth?.configured?'已绑定 · 读取时验证':'待授权';
    state.classList.toggle('good',!!(local||auth?.verified||auth?.mode==='oauth'));
    window.scrollTo(0,0);
  }
  function official(){
    run(async()=>{
      await call('official');
      message('已请求打开'+vendor.name+'官方页面。授权后回到此页，完成企业绑定。');
    },'正在打开官方页面…');
  }
  function forget(holder){
    const yes=button('确认移除',()=>run(async()=>{
      auth=await call('forget',{confirm:true});connectForm();
      message('已清除本工作台中该 ERP 的绑定。平台端的授权由企业在 ERP 中管理。');
    }),'erpForgetConfirm');
    holder.replaceChildren(note('移除此 ERP 在本工作台保存的绑定和当前连接？已导出的表格保留，系统环境配置不变。'),
      block('erpButtons',yes,button('取消',()=>auth.configured?choose():connectForm(),'erpForgetCancel')));
  }
  function admin(){
    const details=el('details','','erpAdmin');
    details.id='erpAdmin';
    details.append(el('summary',auth.configured?'管理员 · 管理此连接':'管理员 · 已开通，绑定本机'));
    const inputs=vendor.fields.map((label,i)=>{
      const wrap=el('label',label),input=el('input');
      input.type='password';input.autocomplete='new-password';input.spellcheck=false;input.maxLength=8192;
      input.id='erpValue'+i;input.autocapitalize='none';input.setAttribute('aria-label',label);
      wrap.append(input);return {input,wrap};
    });
    const keep=el('input');keep.type='checkbox';keep.id='erpRemember';
    const remember=el('label','','erpCheck');
    remember.append(keep,el('span','读取成功后，在当前 Windows 账号下记住授权'));
    const bind=button('使用这份授权',()=>run(async()=>{
      const values=inputs.map(({input})=>input.value.trim());
      if(values.some(v=>!v))fail('请完整填写平台发放的授权信息。');
      try{auth=await call('bind',{values,remember:auth.canRemember&&keep.checked})}
      finally{values.fill('');for(const {input} of inputs)input.value=''}
      choose();
    }),'erpBind','erpPrimary');
    const operations=block('erpButtons',bind);
    if(auth.configured&&auth.mode!=='environment'||auth.broken)operations.append(button('移除本机绑定',()=>forget(operations),'erpForget','text'));
    details.append(note('仅填写本企业开放平台的授权参数。不要填写个人密码、验证码或其他平台的授权信息。'),
      block('erpFields',...inputs.map(i=>i.wrap)));
    if(auth.canRemember)details.append(remember);
    details.append(note('默认只在本次工作台使用。'+(auth.mode==='windows'?'临时更换不会覆盖已记住的授权。':'')),operations);
    details.ontoggle=()=>{if(!details.open)for(const {input} of inputs)input.value=''};
    return details;
  }
  function connectForm(){
    title(vendor.name+' · 企业接口设置','已开通「'+vendor.permission+'」的企业可在此管理本机绑定。');
    const action=vendor.id==='jst'?'打开手动授权工具 ↗':vendor.id==='km'?'申请快麦 API 权限 ↗':'打开旺店通自助对接 ↗';
    if(vendor.id==='jst')body.append(oauthEntry());
    body.append(block('erpPanel',el('h2','企业接口绑定'),note(vendor.instruction),
      block('erpButtons',button(action,official,'erpOfficial','erpPrimary'),button('重新检查本机授权',()=>connect(vendor),'erpRetry','text'))),
      admin(),button('使用本机导出报表',switchLocal,'erpBackLocal','text'),note('本工具只调用商品查询接口，不上传表格或款图，不读取订单、客户和聊天。'));
    if(auth.broken)message('已记住的授权暂不可用，请使用原 Windows 账号或重新绑定。',true);
  }
  function diagnostic(){
    return button('检查授权服务',()=>run(async()=>{
      const r=await call('oauthCheck');
      if(r.gateway!=='connected'){
        message(r.gateway==='missing'?'本机还没有连接服务商应用。请由部署人员完成首次接入。':
          '授权服务地址或内部连接密钥的格式有误。请由部署人员检查。',true);
        return;
      }
      const hints={
        reachable:'已连到授权服务，HTTPS 回调检查也已通过。请在聚水潭确认授权，验证正式回调。',
        unreachable:'已连到授权服务，HTTPS 回调检查未通过。请核对回调地址、证书、端口和反向代理。',
        unset:'已连到授权服务。服务端尚未设置回调检查地址，正式回调待验证。',
        busy:'已连到授权服务。刚检查过回调，请等 10 秒后再查。',
        unsupported:'已连到授权服务，当前服务或代理尚未支持回调检查。'
      };
      message(hints[r.callback]||'未能核对回调状态。',r.callback==='unreachable');
    },'正在核对授权服务和回调路径，不读取商品…'),'erpOAuthCheck','text');
  }
  function oauthEntry(){
    if(!auth.oauthHost){
      const info=el('details','','erpAdmin');
      const open=(label,key)=>button(label,()=>run(async()=>{
        await call('oauthPortal',{page:key});
        message(key==='application'?'已请求打开本机申请参考页。可复制应用名称、描述和接口用途。':
          '已请求打开聚水潭开放平台。请本人操作，勿向他人提供登录和授权信息。');
      },key==='application'?'正在打开本机申请参考…':'正在打开聚水潭开放平台…'),'erpOAuthPortal-'+key,key==='register'?'erpPrimary':'text');
      const heading=el('summary','聚水潭账号授权 · 暂未接通');
      heading.append(el('span','首次申请与连接检查','erpSetupHint'));
      info.append(heading,
        note(auth.oauthInvalid?'授权服务配置不完整，请联系部署人员核对。':'这台电脑尚未连接聚水潭服务商应用。'),
        note('第一次申请，请先注册开放平台账号，完成开发者资质认证。审核通过后，按申请参考创建服务商应用，登记回调地址，申请「普通商品资料查询」权限。'),
        block('erpButtons',open('免费注册 ↗','register'),open('已有账号，去登录 ↗','developer'),
          open('申请填写参考 ↗','application'),diagnostic()),
        note('普通员工可直接导表清洗。授权服务接通后，由商家 ERP 主账号确认授权。'));
      return info;
    }
    const start=button('用聚水潭账号授权 ↗',()=>run(async()=>{
      await call('oauthStart');waitingAuth();
    },'正在打开聚水潭官方授权页…'),'erpOAuth','erpPrimary');
    return block('erpOAuth',block('',el('h2','直接在线查询'),
      note('用商家 ERP 主账号在聚水潭确认。授权服务 '+auth.oauthHost+' 仅在你确认范围后查询商品。')),
      block('erpOAuthActions',start,diagnostic()));
  }
  function disconnect(){
    stopWatch();
    run(async()=>{
      auth=await call('oauthCancel');
      auth.configured?choose():localPage();
      message(auth.closed?'已断开本次连接。平台上的授权可在聚水潭管理。':
        '本机已断开，未能核实服务端断开结果。服务端会在闲置后清除本次连接。',!auth.closed);
    },'正在断开本次聚水潭连接…');
  }
  function waitingAuth(){
    title('在聚水潭确认授权','请在刚打开的聚水潭官方页面登录商家 ERP 主账号，核对公司和应用后自行确认。');
    const state=el('h2','等待聚水潭授权…');state.id='erpOAuthState';state.setAttribute('aria-live','polite');
    $('erpState').textContent='等待商家确认';$('erpState').classList.remove('good');
    body.append(block('erpPanel',state,note('授权页 15 分钟内有效。完成后这里会自动进入选范围，尚未读取商品。'),
      note('只在 openweb.jushuitan.com 确认授权。请勿把密码、验证码或授权链接发给他人。'),
      block('erpButtons',button('取消本次连接',disconnect,'erpOAuthCancel'))));
    watch('oauthState',{},r=>{
      if(r.failure){auth.configured?choose():localPage();message(r.failure,true);return false}
      if(r.waiting){if(r.exchanging)state.textContent='已收到确认，正在完成授权…';return true}
      auth=r;choose();return false;
    },1800);
  }
  function switchLocal(){
    run(async()=>{auth=await call('reset');localPage()},'正在切换到本机清洗…');
  }
  function switchOnline(){
    run(async()=>{auth=await call('connect');auth.configured?choose():connectForm()},'正在检查在线连接…');
  }
  async function copyPath(path){
    try{await navigator.clipboard.writeText(path);return true}catch{return false}
  }
  const unified=()=>vendor?.id==='local'&&!!localStudio;
  function openBatch(files){
    stopWatch();
    return run(()=>localStudio(files),'正在打开本机工作台…');
  }
  function filePicker(){
    const pick=el('input');pick.type='file';pick.accept='.xlsx,.xls,.csv,.tsv';pick.hidden=true;pick.id='erpLocalFile';
    const types=['xlsx','xls','csv','tsv'],max=vendor.maxFiles||1;
    if(max>1){types.push('zip');pick.accept+=',.zip'}
    const batchMode=unified();
    if(batchMode)pick.accept+=',.zip,.jpg,.jpeg,.png,.webp,.json';
    pick.multiple=batchMode||max>1;
    const drop=button('',()=>pick.click(),'erpLocalPick','erpDrop');
    drop.append(el('strong','选择报表'),el('span',batchMode?'也可拖入一份或多份报表，款图和图片包可以一起选':max>1?'或拖入最多 '+max+' 份文件，可带一份图片 ZIP，合计最大 2 GB':'也可以拖入带图的 XLSX，最大 2 GB'));
    function importFile(files){
      if(working||ended||!files?.length)return;
      const chosen=Array.from(files);
      if(batchMode&&(chosen.length>1||$('checkColumns')?.checked||/\.(zip|jpe?g|png|webp|json)$/i.test(chosen[0].name))){
        return openBatch(chosen);
      }
      if(files.length>max)return message('一次最多选择 '+max+' 份报表，可包含多张子表。',true);
      // 拖放的文件列表仅在当前事件内有效。文件名不进入本机服务或结果清单。
      const all=chosen,formats=all.map(f=>f.name.toLowerCase().split('.').pop());
      if(max>1&&formats.includes('zip')&&(all.length===1||formats.filter(e=>e==='zip').length>1))
        return message('请选择商品报表和一份图片 ZIP，一起拖入。',true);
      const batch=all.length>1,prefix=new Uint8Array(1+5*all.length),sizes=new DataView(prefix.buffer);
      prefix[0]=all.length;
      for(let i=0;i<all.length;i++){
        const ext=formats[i],f=all[i];
        if(!types.includes(ext)||!f.size||f.size>(ext==='xlsx'||ext==='zip'?workbook.reportLimit:workbook.small))
          return message((batch?'文件 '+(i+1)+' 无法导入。':'')+workbook.reportHint,true);
        prefix[1+5*i]=types.indexOf(ext);sizes.setUint32(2+5*i,f.size);
      }
      const file=batch?new Blob([prefix,...all]):all[0],ext=batch?'batch':formats[0];
      if(file.size-(batch?prefix.length:0)>workbook.reportLimit)return message('文件合计超过 2 GB，请分批导入。',true);
      pickedNames=batch?all.map(f=>f.name):[];
      stopWatch();
      run(async()=>{
        try{
          const data=await upload('goods-'+vendor.id+'-'+ext,file,(done,total)=>{
            if(ended)return;
            resetPageTimer();
            $('erpProgress').textContent=done<total?'正在本机读取报表　'+Math.floor(done/total*100)+'%':'正在核对款号和图片，大文件需要一些时间…';
          });
          if(ended)return;
          if(data.error)fail(data.error);
          resetPageTimer();
          const original=batchMode&&!data.restricted&&!data.discarded&&
            !data.sheets.some(s=>s.discarded||s.archiveOnly&&!s.confirmStyle||s.why?.includes('登录凭据'))?all:null;
          localReview(data,null,original);
          // 不让快速导表的缺列提示把用户留在“已选 0 张子表”。用同一份原表核对可用资料。
          if(original&&data.sheets.length===1&&!data.ignored){
            const sheet=data.sheets[0],fields=new Set(sheet.mapping?.map(f=>f.field));
            const incomplete=!data.selected.length&&(sheet.options||/待选 · |未找到同一行的款号和 SKU|缺少颜色、尺码或规格/.test(sheet.why));
            const partial=sheet.table==='B02'&&!data.detected&&!fields.has('原规格')&&(!fields.has('颜色')||!fields.has('尺码'));
            if(sheet.confirmStyle||incomplete||partial)await localStudio(original);
          }
        }catch(e){if(!ended&&!$('erpLocalSave'))localPage();throw e}
      },'正在本机识别子表、报表类型和对应列…');
    }
    acceptFiles=importFile;
    pick.onchange=()=>{importFile(pick.files);pick.value=''};
    drop.ondragover=e=>{e.preventDefault();drop.classList.add('over')};
    drop.ondragleave=()=>drop.classList.remove('over');
    drop.ondrop=e=>{e.preventDefault();drop.classList.remove('over');importFile(e.dataTransfer.files)};
    return block('erpPickZone',drop,pick);
  }
  function template(){
    return button('下载空白表头 Excel',()=>run(async()=>{
      const r=await call('template');
      const bytes=Uint8Array.from(atob(r.workbook),c=>c.charCodeAt(0));
      const link=el('a'),url=URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
      link.download=vendor.name+'报表字段参考.xlsx';link.href=url;
      document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
    },'正在生成空白表头…'),'erpTemplate','text');
  }
  function help(){
    const details=el('details','','erpAdmin reportGuide');
    details.append(el('summary','可识别的报表和表头（'+vendor.guides.length+' 种）'),
      note('表头名称可以不同。以下列出需要核对的字段，已有导出表可以直接试读。'),template());
    for(const g of vendor.guides)details.append(block('reportRow',el('strong',g.name),note(g.fields)));
    return details;
  }
  function localPage(){
    pickedNames=[];
    title(vendor.id==='local'?'导入本机报表':vendor.name+' · 导入报表',
      unified()?'一次整理一个品牌。自动识别表头和图片，拿不准的地方再请你确认。':vendor.id==='qianchuan'?'只导入已授权的投放汇总表。请选择受限保存位置，单独核对归因窗口。':
      vendor.maxFiles>1?'同一品牌的商品、库存和销售报表可一起导入，自动核对款号和图片。':
      vendor.group==='shop'?'保留平台商品 ID、平台 SKU 和商家编码。请导出商品明细或按日汇总，不含买家信息。':
      '一次导入一个品牌。可以有多张子表，原文件保持不变。',true);
    const open=button('复制接收路径并打开'+vendor.name+' ↗',()=>run(async()=>{
      if(!hasLocation())return;
      const box=await call('inbox');
      const copied=await copyPath(box.folder);
      if(ended)return;
      waitingFile(box,copied);
      await call(vendor.hasPortal?'portal':'folder',{id:box.id});
    },'正在创建本批专用接收文件夹…'),'erpLaunch','erpPrimary');
    if(!vendor.hasPortal)open.textContent='复制路径并打开接收文件夹 ↗';
    else if(vendor.offline)open.textContent='复制路径并打开'+vendor.name+'官网 ↗';
    const guide=el('details','','erpAdmin erpGuide');
    guide.append(el('summary',vendor.hasPortal?'还没有报表？查看导出方法':'使用接收文件夹'),
      el('p',vendor.route||vendor.hint,'erpRoute'),...(vendor.columns?[note('商品色码表请保留'+vendor.columns+'。')]:[]),
      note('在常用软件中导出，另存时粘贴接收路径。接收文件夹每次只收一份，多份请直接拖入。'),
      block('erpButtons',open));
    const dest=block('erpLocation');moveLocation(dest);
    body.append(filePicker());
    if(unified()){
      const check=el('input');check.type='checkbox';check.id='checkColumns';
      const inspect=el('label','','erpCheck');
      inspect.append(check,el('span','先核对字段，再清洗'));
      const shelf=button($('studioFrame')?'继续整理或查看款式库':'款式库与示例',()=>openBatch(),'openStudio','text');
      body.append(block('localTools',inspect,shelf),
        note('支持 Excel、CSV 和 TSV。多份文件会一起核对。原表保持不变，图片链接仅在你点击下载后访问。'));
    }else body.append(note('支持 XLSX、XLS、CSV 和 TSV。只有你点击下载后才会访问图片链接。'));
    body.append(dest,guide,help());
    if(!vendor.offline)body.append(onlineEntry());
    else body.append(note('请勿导入订单明细、个人信息、登录凭证或未获授权的资料。'));
    if(vendor.id==='jst'&&auth.mode!=='oauth')body.append(oauthEntry());
  }
  function onlineEntry(){
    const online=button(auth?.configured?'直接在线查询':'已有接口授权或设置',switchOnline,'erpOnline','text');
    return block('erpOnline',note('请勿导入订单明细、个人信息或登录凭证。'),online);
  }
  function waitingFile(box,copied){
    title('等待'+vendor.name+'导出报表','只接收以下新文件夹中的一份表格。10 分钟内有效，原文件会保留。',true);
    const status=el('h2','等待保存文件…');status.id='erpWaiting';status.setAttribute('aria-live','polite');
    const path=el('p',box.folder,'erpPath');
    const hint=el('p',copied?'路径已复制。在“另存为”窗口的地址栏按 Ctrl+V，再按回车并保存。':
      '请复制下方路径，在常用软件中将报表保存到这里。','erpNote');
    const id={id:box.id};
    const copy=button('复制路径',()=>run(async()=>{
      const ok=await copyPath(box.folder);
      message(ok?'路径已复制。':'复制未完成，请选中上方路径手动复制。',!ok);
    },'正在复制接收路径…'),'erpCopy','erpPrimary');
    const open=kind=>run(async()=>{await call(kind,id)},'正在打开…');
    body.append(block('erpPanel',status,el('p',vendor.route||vendor.hint,'erpRoute'),vendor.columns&&note('商品色码表请保留'+vendor.columns+'。'),hint,path,
      block('erpButtons',copy,button('打开接收文件夹 ↗',()=>open('folder'),'erpInboxFolder'),
        vendor.hasPortal&&button('再打开'+vendor.name+' ↗',()=>open('portal'),'erpReopen','text'))),
      note('如果浏览器已自动下载，请直接拖入或选择那份文件。'),filePicker(),
      button('停止接收',switchLocal,'erpCancelInbox','text'));
    watch('receive',id,r=>{
      if(r.failure){localPage();message(r.failure,true);return false}
      if(r.review){localReview(r.review);return false}
      status.textContent=r.waiting==='writing'?'检测到文件，正在等待保存完成…':'等待保存文件…';
      return true;
    });
  }
  function columnChoice(sheet,fileId,selected,original){
    const form=block('reportColumns');
    const add=(field,label)=>{
      const picker=el('select');picker.setAttribute('aria-label',label);
      picker.add(new Option('选择原表列',''));
      for(const v of sheet.options.filter(o=>o[field]))picker.add(new Option(v.col+' 列 · '+v.label,String(v.i)));
      if(picker.options.length===2)picker.selectedIndex=1;
      const wrap=el('label',label);wrap.append(picker);form.append(wrap);
      return picker;
    };
    const style=add('style','款号 · 同款不同色码共用'),sku=add('sku','SKU · 每个色码独立');
    const confirm=button('确认两列含义并核对本表',()=>run(async()=>{
      const r=await call('columns',{fileId,selected,sheet:sheet.sheet,style:Number(style.value),sku:Number(sku.value),confirm:true});
      localReview(r,null,original);
    },'正在核对所选的款号和 SKU…'),'erpConfirmCols'+sheet.sheet,'erpPrimary');
    const validate=()=>{confirm.disabled=!style.value||!sku.value||style.value===sku.value};
    style.onchange=sku.onchange=validate;validate();
    return block('reportMapping',note('仅在确知企业编号的含义时确认。此选择只用于本次第 '+sheet.sheet+' 张表。'),form,confirm);
  }
  function batchNotes(data){
    const checks=data.skuChecks,box=block('erpBatchNotes');
    if(data.discarded)box.append(note('已丢弃 '+data.discarded+' 列个人或订单信息。'));
    if(data.nonData)box.append(note('另有 '+data.nonData+' 行合计或小计，已单列在「非明细行」，不计入读取行数。'));
    if(checks){
      const parts=[];
      if(checks.catalog)parts.push('SKU 对应商品 '+checks.matched+' 行');
      if(checks.source)parts.push('原表有款号 '+checks.source+' 行');
      if(checks.unmatched)parts.push('未关联 '+checks.unmatched+' 行');
      if(checks.unverified)parts.push('商品编号待核 '+checks.unverified+' 行');
      if(checks.conflict)parts.push('款号或色码冲突 '+checks.conflict+' 行');
      if(parts.length)box.append(el('p',parts.join('，')+'。详见 Excel「SKU 核对」。',checks.conflict?'erpWarn':'erpNote'));
      if(!checks.catalog&&checks.unmatched)box.append(note('如需关联款号，可将同一品牌的商品色码表和这些报表一起拖入。'));
    }
    return box.childElementCount?box:null;
  }
  function downloadPanel(data,area,original){
    const {pictures:p,downloadInfo:info}=data,d=p.download;
    if(!d)return;
    if(info){
      const state=info.stopped?'已停止':info.timedOut?'本次下载时间已到':info.limited?'网站限制了请求频率':'本次下载完成';
      const feedback=el('p',state+'，成功 '+info.success+' 个链接'+(info.done>info.success?'，失败 '+(info.done-info.success)+' 个':'')+'。','erpDownloadResult');
      feedback.setAttribute('role','status');area.append(feedback);
    }
    if(p.issues?.length){
      const reasons=el('details','','erpLinkIssues');
      reasons.open=!!info&&!info.success;
      reasons.append(el('summary','查看 '+(d.blocked+d.failed)+' 处未取得图片的原因'));
      for(const x of p.issues)reasons.append(note(x.count+' 处 · '+x.reason+'　首处 '+x.first));
      area.append(reasons);
    }
    if(!p.sites?.length)return;
    const wrap=block('erpDownloads'),list=block('erpSites'),controls=[],count=el('span','','erpNote');
    const onlyLinks=!p.embedded&&!p.fromArchive;
    const selected=()=>controls.filter(x=>x.box.checked).map(x=>x.site);
    const fetchSelected=sample=>run(async()=>{
      const chosen=selected();
      const keep=$('erpIncludePictures')?.checked;
      const updated=await call('fetchPictures',{fileId:data.fileId,preview:data.preview,sites:chosen.map(s=>s.id),confirm:true,...(sample?{sample:true}:{})});
      updated.chosenHosts=new Set(chosen.map(x=>x.host));
      updated.sampled=sample;
      updated.keepPictures=keep??(onlyLinks&&updated.pictures?.download?.downloaded>0);
      localReview(updated,null,original);
      body.querySelector('.erpPictures')?.scrollIntoView({block:'nearest'});
    },'正在下载图片并核对款号…',true);
    const download=button('下载图片并配款',()=>fetchSelected(false),'erpFetchPictures',p.bound?'':'erpPrimary');
    const sample=button('先试 '+p.perSample+' 张',()=>fetchSelected(true),'erpSamplePictures');
    function sync(){
      const sites=selected(),n=sites.reduce((sum,x)=>sum+x.count,0);
      download.disabled=!n;
      sample.hidden=!p.perSample||n<=p.perSample||!!d.downloaded;
      download.textContent=n&&sites.every(x=>x.count===x.retry)?'重试下载并配款':d.downloaded?'继续下载并配款':'下载图片并配款';
      count.textContent=n?(n>p.perClick?'每次最多 '+p.perClick+' 个链接':p.sites.length>1?'已选 '+n+' 个链接':''):'请选择图片网站';
    }
    for(const site of p.sites){
      const box=el('input'),label=el('label','','erpCheck');
      box.type='checkbox';box.checked=!data.chosenHosts||data.chosenHosts.has(site.host);
      box.onchange=sync;controls.push({site,box});
      label.append(box,el('span',site.host+'　'+site.count+' 个链接'+(site.retry?'，含 '+site.retry+' 个可重试':'')));
      list.append(label);
    }
    sync();
    if(p.sites.length>1)wrap.append(el('strong','选择图片来源'));
    else list.classList.add('single');
    wrap.append(list);
    if(p.moreSites)wrap.append(note('还有 '+p.moreSites+' 个来源，处理后可继续选择。'));
    wrap.append(note('仅访问所选网站，不带登录信息。请确认有权下载并保存。'),
      block('erpButtons',download,sample,count));
    if(data.sampled&&d.downloaded&&p.sites.length===1&&!p.sites[0].retry){
      const details=el('details','','erpExtras');
      details.append(el('summary','继续下载剩余 '+p.sites[0].count+' 个链接'),wrap);
      area.append(details);
    }else area.append(wrap);
  }
  function imageReport(data,panel,summary,original){
    const p=data.pictures;
    if(!p){
      if(vendor.maxFiles>1&&data.selected.some(n=>data.sheets.some(s=>s.sheet===n&&s.table==='B02')))
        panel.append(note('商品表没有可识别的图片。可保留主图链接列，导出带图的 XLSX，或将报表和图片 ZIP 一起拖入。'));
      return;
    }
    const stats=[];
    if(p.embedded)stats.push('内嵌图 '+p.embedded+' 处');
    if(p.archive)stats.push('图片包 '+p.archive+' 张');
    if(p.unique&&p.unique!==p.embedded)stats.push('已读取 '+p.unique+' 张不同图片');
    if(p.links)stats.push(p.download?.downloaded?'链接配图 '+p.download.downloaded+' / '+p.download.references+' 处':
      '原表引用图片链接 '+(p.download?.references||p.links)+' 处');
    if(p.filenames)stats.push('图片文件名 '+p.filenames+' 格');
    if(p.unresolved)stats.push('图片待核 '+p.unresolved+' 处');
    if(p.unbound)stats.push('未绑定 '+p.unbound+' 处');
    if(p.withoutPhoto&&p.bound)stats.push('还有 '+p.withoutPhoto+' 款未配图');
    const headline=p.bound?'已配图 '+p.styles+' 款'+(p.skus?' · '+p.skus+' 个 SKU':''):p.sites?.length?'按款号下载图片':'商品图片';
    const area=block('erpPictures',el('h3',headline),note(stats.join('，')||'未发现可读取的内嵌图片。'));
    if(p.legacy)area.append(note('旧版 XLS 不读内嵌图。可用图片直链，或导出带图的 XLSX。'));
    if(p.filenames)area.append(note('未取得的文件只记录位置。可将同名图片打成 ZIP，与报表一起导入。'));
    downloadPanel(data,area,original);
    if(p.unresolved)area.append(note(p.archive&&!p.catalogStyles?'图片包需要可核对的商品档案。请检查商品表是否选中，或核对待核行。':'请在「商品图片」核对未配上的文件、原行或图片列。'));
    if(p.unbound)area.append(note((p.bound?'选择「未绑定」，再':'')+'点图放大，可查看原行和未绑定原因。'));
    const pending=p.unbound+p.unresolved+(p.download?p.download.blocked+p.download.failed:0);
    if(pending)summary.append(el('p','另有 '+pending+' 处图片或引用待核，不写入图册。','erpWarn'));
    if(p.download?.pending)summary.append(note('尚未下载的 '+p.download.pending+' 处链接只保存原表位置。'));
    if(p.embedded||p.fromArchive||p.download?.downloaded){
      const grid=block('erpGallery'),status=note('正在读取本机图片…'),pages=[];
      const picker=el('select','','erpPhotoSelect');
      const ranges=el('select','','erpPhotoSelect');
      ranges.id='erpPhotoGroups';ranges.setAttribute('aria-label','款式图册分组');
      ranges.hidden=true;
      ranges.onchange=()=>show(Number(ranges.value),0);
      picker.id='erpPhotoSelect';picker.setAttribute('aria-label','按款号、颜色和 SKU 看图');
      picker.hidden=true;
      picker.onchange=()=>show(Number(picker.value),0);
      const dialog=el('dialog','','erpImageDialog'),large=el('img'),caption=note('');
      dialog.setAttribute('aria-label','查看商品图片');
      const close=button('关闭大图',()=>dialog.close(),'erpDismissPhoto');
      dialog.append(large,block('erpPhotoNav',caption,close));
      dialog.addEventListener('close',()=>large.removeAttribute('src'));
      dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});
      const prev=button('上一组',()=>show(pages.at(-1),-1),'erpPhotoPrev','text');
      const next=button('下一组',()=>show(end,1),'erpPhotoNext','text');
      let start=0,end=0;
      prev.disabled=next.disabled=true;
      const nav=block('erpPhotoNav',prev,status,next);
      area.append(ranges,picker,grid,nav,dialog);
      async function show(offset,direction){
        if(!area.isConnected||ended)return;
        prev.disabled=next.disabled=picker.disabled=ranges.disabled=true;
        try{
          const r=await call('pictures',{fileId:data.fileId,preview:data.preview,offset});
          if(ended||!area.isConnected)return;
          if(direction>0)pages.push(start);
          else if(direction<0)pages.pop();
          else pages.length=0;
          start=r.offset;end=start+r.items.length;
          if(r.groups){
            if(!ranges.options.length)for(const g of r.groups){
              const opt=el('option','第 '+g.first+' – '+g.last+' 组 · '+(g.style||'待核')+' 起');
              opt.value=String(g.offset);ranges.append(opt);
            }
            ranges.hidden=false;ranges.selectedIndex=r.group;
          }
          if(r.choices&&picker.options[0]?.value!==String(r.choices[0].offset)){
            picker.replaceChildren();
            for(const x of r.choices){
              const label=x.style?['款号 '+x.style,x.color,x.size,x.sku?'SKU '+x.sku:'整款图'].filter(Boolean).join('　'):'未绑定 · 回原表核对';
              const opt=el('option',label+'　('+x.count+' 张)');opt.value=String(x.offset);picker.append(opt);
            }
            picker.hidden=false;
          }
          if(r.choices)picker.selectedIndex=r.selected;
          grid.replaceChildren();
          for(const item of r.items){
            if(!/^data:image\/(?:jpeg|png|webp);base64,/.test(item.url))continue;
            const pos=item.position+(item.col?' · '+item.col+' 列':'')+(item.linkNo?' · 第 '+item.linkNo+' 个链接':'')+(item.archiveRef&&item.col?' · '+item.archiveRef:'');
            const label=[item.style,item.sku].filter(Boolean).join(' / ')||'原行待核';
            const attr=item.style&&!item.sku?'整款图':[item.color,item.size].filter(Boolean).join(' · ');
            const img=el('img');img.alt=item.field+' · '+label;
            const tile=button('',()=>{
              caption.textContent=[label,attr,item.field,pos,item.note,item.proof&&item.proof!==item.position?'商品档案 '+item.proof:''].filter(Boolean).join('　');
              large.src=item.url;large.alt=img.alt;dialog.showModal();
            },null,'erpPicture');
            tile.title=pos+'　'+item.note;
            img.onerror=()=>{tile.disabled=true;img.replaceWith(el('span','请回原表看图','erpWarn'))};
            img.src=item.url;
            tile.append(img,el('strong',[(item.field||'商品图片')+(item.linkNo?' '+item.linkNo:''),attr].filter(Boolean).join('　')),el('span',label));
            grid.append(tile);
          }
          status.textContent=(r.total>r.items.length?start+1+' – '+end+' / '+r.total+'　':'')+'点图放大';
          prev.disabled=!pages.length;next.disabled=end>=r.total;
          prev.hidden=next.hidden=!pages.length&&end>=r.total;
        }catch{
          if(!area.isConnected)return;
          status.textContent='此组图片暂时无法显示，请重新选表核实。';
          prev.disabled=!pages.length;
        }finally{
          picker.disabled=ranges.disabled=false;
        }
      }
      queueMicrotask(()=>show(0,0));
    }
    const first=panel.querySelector(':scope > .erpSheet, :scope > .erpDetails');
    if(first)first.before(area);else panel.append(area);
    if(p.eligible||p.download?.downloaded){
      const label=el('label','','erpCheck erpSavePictures'),toggle=el('input');
      toggle.id='erpIncludePictures';toggle.type='checkbox';
      toggle.checked=data.keepPictures===true;
      label.append(toggle,el('span',p.download?.downloaded?'保存已配图片和原图包':'我有权将 '+p.eligible+' 处已配款的图片写入 Excel 图册'));
      summary.append(label,note(p.download?.downloaded?
        'JPG、PNG 放进图册，下载原图另存 ZIP。取消勾选只留索引。':
        '仅支持 JPG 和 PNG。取消勾选只留索引。'));
      return toggle;
    }
    if(p.embedded||p.fromArchive)summary.append(note('只有已核对款号的 JPG、PNG 能随表保存。其他图片仅保留索引。'));
  }
  function localReview(data,anchor,original=null){
    const {fileId,preview,sheets,selected,read,kept,held,ignored,skipped}=data;
    const pending=sheets.filter(s=>s.options).length,other=skipped-pending;
    const needsChoice=pending>0&&!selected.length;
    const styles=Number.isInteger(data.styleCount),archiveOnly=sheets.length===1&&sheets[0].archiveOnly;
    const showPhotos=!!(data.pictures?.unique||data.pictures?.links||data.pictures?.fromArchive);
    const simple=sheets.length===1&&!!preview&&!pending&&!ignored&&!sheets[0].missing?.length&&!sheets[0].numeric&&
      !data.temporary?.length&&!data.restricted&&!sheets[0].why;
    title(needsChoice?'确认款号和 SKU':archiveOnly?'核对原表图片':styles?'核对款式图片':data.reports||!preview?'核对导入报表':'核对商品色码',
      archiveOnly?sheets[0].basis:(data.detected?'按表头识别为'+data.detected:vendor.name)+' · '+
      (needsChoice?'从下拉框选择原表列，无需重新填写编号。':styles?'按整款配图，保留每张图片的原表位置。':'确认属于同一品牌后可保存，原表保持不变。'),true);
    const panel=block('erpPanel',el('h2','已选 '+selected.length+' 张子表'+(pending?'，待确认 '+pending+' 张':'')+(other?'，未选或跳过 '+other+' 张':'')));
    const split=showPhotos||sheets.length>1&&(vendor.maxFiles>1||!!data.detected);
    if(simple)panel.replaceChildren();
    if(data.priorHeld)panel.append(note('只导入商品主表。原批另有 '+data.priorHeld+' 行待核，未转为可用行，请回原簿核对。'));
    const summary=split?block('erpPanel erpSummary'):panel;
    const inputs=[];
    for(const sheet of sheets){
      const card=block('erpSheet'),text=sheet.fileIndex?'文件 '+sheet.fileIndex+' · 第 '+sheet.sourceSheet+' 张表':'第 '+sheet.sheet+' 张表';
      if(sheet.fileIndex)card.append(el('div','表 '+sheet.sheet+'　'+(pickedNames[sheet.fileIndex-1]||''),'erpFileLabel'));
      if(sheet.why){
        card.append(el('strong',text+(sheet.options?' · 确认商品编号列':' · 跳过')),note(sheet.why));
        if(sheet.options)card.append(columnChoice(sheet,fileId,selected,original));
        panel.append(card);continue;
      }
      const label=el('label','','erpCheck'),check=el('input');
      check.type='checkbox';check.checked=selected.includes(sheet.sheet);check.value=String(sheet.sheet);
      inputs.push(check);
      label.append(check,el('strong',text+' · '+sheet.title+'　'+(sheet.referenceRows||sheet.count)+(sheet.expanded?' 条（按尺码展开）':' 行')+'　·　第 '+sheet.header+' 行表头'));
      check.onchange=()=>{
        const next=inputs.filter(c=>c.checked).map(c=>Number(c.value));
        const focus={value:check.value,top:check.getBoundingClientRect().top,
          expanded:Array.from(panel.querySelectorAll('.erpFieldMap[open]'),d=>d.closest('.erpSheet').querySelector('input').value)};
        run(async()=>{
          try{localReview(await call('sheets',{fileId,selected:next}),focus,original)}
          catch(e){check.checked=!check.checked;throw e}
        },'正在重新核对选中的明细…');
      };
      const map=note(sheet.mapping.map(f=>f.col+' 列 '+f.name+(f.name===f.field?'':' → '+f.field)).join('　'));
      card.append(label);
      if(!simple&&(sheet.fileIndex||sheet.mapping.length>7||data.pictures?.unique&&sheets.length>1)){
        const details=el('details','','erpFieldMap');
        details.append(el('summary','查看 '+sheet.mapping.length+' 列对应关系'),map);
        card.append(details);
      }else card.append(map);
      if(sheet.decoded)card.append(note('已从原规格拆出 '+sheet.decoded+' 行颜色和尺码。'));
      if(sheet.context?.length)card.append(note('原表顶部提供了'+sheet.context.map(c=>c.field+'（第 '+c.line+' 行）').join('、')+'。'));
      if(sheet.missing?.length)card.append(el('p','缺少'+sheet.missing.join('、')+'，该表将保留待核。','erpWarn'));
      if(sheet.basis)card.append(note('统计口径　'+sheet.basis));
      if(sheet.confirmed)card.append(note('款号与 SKU 已按本次点选的列核对。'));
      if(sheet.platform)card.append(note('平台按本次选择标记为「'+sheet.platform+'」。'));
      if(sheet.temporary?.length)card.append(note('原表未带'+sheet.temporary.join('、')+'，本批仅使用临时代号。'));
      if(sheet.numeric)card.append(note('有 '+sheet.numeric+' 行的编号以数字保存，需回原表核对前导零。'));
      if(simple){
        const details=el('details','','erpDetails');
        details.append(el('summary',sheet.title+' · 查看原表和列对应关系'),card);
        panel.append(details);
      }else panel.append(card);
    }
    if(ignored)panel.append(note('另有 '+ignored+' 张空表、隐藏表或无明细的工作表未读取。'));
    if(data.problem&&!needsChoice)summary.append(el('p',data.problem,'erpWarn'));
    if(preview){
      summary.prepend(metrics(read,kept,held,data));
      const extras=batchNotes(data);
      if(extras)summary.firstChild.after(extras);
      if(data.reports)panel.append(note('只核对本批，不合计不同来源或不同统计口径的数据。'));
      if(data.draftGuide)summary.append(el('p','C05 待审草稿仅供本机审核。请在离线工作台打开原表，下载普通区结果，查看「核对与标准表.xlsx」的 C05 页。审核通过后另交 C02。','erpWarn'));
      if(data.restricted)summary.append(el('p','投放受限资料。请核对保存位置，仅交给有权限的负责人。','erpWarn'));
      if(held){
        const reasons=el('details','','erpReasons');
        reasons.append(el('summary',held+' 行待核 · 查看原因和原表行号'));
        if(data.blocked?.length!==held){
          for(const item of data.reasons)reasons.append(note(item.count+' 行 · '+item.reason+'　首处 '+item.first));
          reasons.append(note('这里列出影响行数最多的五组原因，全部记录见 Excel「待核明细」。'));
        }
        if(data.blocked?.length){
          const list=block('erpBlocked'),more=button('查看更多原行',render,'erpMoreBlocked','text');
          let shown=0;
          function render(){
            const next=Math.min(shown+30,data.blocked.length);
            for(;shown<next;shown++){
              const {ref,reason}=data.blocked[shown];
              list.append(note(ref+' · '+reason));
            }
            more.hidden=shown===data.blocked.length;
          }
          render();
          reasons.append(el('strong','已隔离的商品行 · 不显示原值'),list,more);
        }
        summary.append(reasons);
        if(!kept)summary.append(el('p',archiveOnly?'可查看原图和原行。尚未配款，不会下载或另存图片。':'本次没有通过字段检查的明细。可先保存待核记录。','erpWarn'));
      }
    }
    const dest=block('erpLocation');moveLocation(dest);
    const temporary=data.temporary?.length>0;
    const include=preview?imageReport(data,panel,summary,original):null;
    const indexOnly=!!data.pictures?.sites?.length&&!data.pictures.bound;
    const save=button(indexOnly?'仅保存本批索引':styles?'确认同一品牌并保存':'确认同一品牌并保存 Excel',()=>run(async()=>{
      if(!hasLocation())return;
      const resultData=await call('saveFile',{fileId,preview,confirm:true,...(temporary?{temporary:true}:{}),
        ...(include?.checked?{includePictures:true}:{})});
      result(resultData);
    },'正在核对原表并保存到本机…'),'erpLocalSave',indexOnly?'':'erpPrimary');
    save.disabled=!preview;
    if(preview&&pending)save.textContent='仅保存已选 '+selected.length+' 张同品牌子表';
    if(preview&&!kept)save.textContent=archiveOnly?'保存待核记录':'确认同一品牌并保存待核表';
    if(temporary){
      const who=data.temporary.map(s=>s==='店铺'?'店铺':'账号').join('、');
      const label=el('label','','erpCheck temporaryCheck'),box=el('input');
      box.id='erpTemporary';box.type='checkbox';save.disabled=true;
      label.append(box,el('span','我确认缺少'+who+'列的子表来自同一'+who+'，同意使用本批临时代号。该代号不能跨批配对。'));
      box.onchange=()=>{save.disabled=!box.checked};summary.append(label);
    }
    if(!preview)panel.append(help());
    const actions=block('erpButtons erpEnd',button('重新选择报表',switchLocal,'erpRedo','text'),save);
    if(original){
      const adjust=button('调整字段或报表类型',()=>openBatch(original),'erpAdjust');
      actions.insertBefore(adjust,save);
    }
    if(split){
      summary.prepend(el('h2',archiveOnly?'待核记录':'本批核对'));
      summary.setAttribute('aria-live','polite');
      body.append(block('erpReviewLayout',panel,block('erpReviewSide',summary,dest,actions)));
    }else body.append(panel,dest,actions);
    if(anchor){
      for(const input of inputs){
        const d=input.closest('.erpSheet').querySelector('.erpFieldMap');
        if(d&&anchor.expanded.includes(input.value))d.open=true;
      }
      const input=inputs.find(c=>c.value===anchor.value);
      if(input)requestAnimationFrame(()=>{
        if(!input.isConnected)return;
        window.scrollBy(0,input.getBoundingClientRect().top-anchor.top);
        input.focus({preventScroll:true});
      });
    }
  }
  function metrics(read,kept,held,data={}){
    const styleOnly=Number.isInteger(data.styleCount);
    const items=styleOnly?[['原表行数',read],['识别款数',data.styleCount]]:
      [[data.reports?'读取行数':'读取规格',read],[data.folded||data.excluded?'检查通过':'通过字段检查',kept]];
    if(data.folded||data.excluded)items.push(['重复折叠',data.folded],['排除',data.excluded]);
    items.push([styleOnly?'待核行数':data.pictures?'业务行待核':'待核',held]);
    return block('erpStats'+(items.length>3?' many':''),...items.map(([k,n])=>
      block('',el('strong',String(n)),note(k))));
  }
  function preview(data){
    if(data.error)fail(data.error);
    const scopes=data.scopes;
    const period=scopes[0].period;
    title('核对导出范围',vendor.name+' · 商品色码表　/　'+(period?'按商品修改时间查询，使用北京时间。':vendor.hint));
    const panel=block('erpPanel'),select=el('select'),summary=el('h2'),sample=note(''),detail=note('');
    select.id='erpColumns';select.setAttribute('aria-label','选择编号列');
    for(const s of scopes)select.add(new Option(period?s.label:s.label+'（'+s.count+' 个编号）',s.id));
    const current=()=>scopes[select.selectedIndex];
    const ok=button('授权只读并导出',()=>run(async()=>{
      if(!hasLocation())return;
      try{
        const data=await call('export',{preview:current().id,confirm:true});
        auth=data;
        if(data.empty){
          choose();message('平台返回 '+data.range.total+' 条商品档案，所选时段没有符合条件的商品，未创建文件。'+data.warning);return;
        }
        result(data);
      }catch(e){
        if(!ended){
          auth.verified=false;
          if(auth.mode==='oauth')auth=await call('reset');
          auth.configured?choose():localPage();
        }
        throw e;
      }
    },'正在读取并核对商品规格…',true),'erpExport','erpPrimary');
    function sync(){
      const s=current();
      if(period){
        summary.textContent=s.label+'修改的商品';
        detail.textContent=period.from+' 至 '+period.to;
        sample.textContent='将分批读取该账号在时段内的可见商品档案，最多 2 万条。仅整理可用的普通商品，记录排除数量。';
        ok.textContent='确认单品牌，授权只读并导出';
        return;
      }
      summary.textContent=s.count+' 个'+vendor.input;
      sample.textContent='编号预览　'+s.sample.join('、')+(s.count>s.sample.length?' 等':'');
      detail.textContent=s.label+'　·　跳过空白 '+s.blanks+' 处，重复 '+s.repeated+' 处';
      ok.textContent='授权只读并导出 '+s.count+' 个编号';
    }
    if(scopes.length>1)panel.append(el('strong','识别到多列编号，请选本批使用的一列'),select);
    panel.append(summary,detail,sample,el('hr'),el('strong','导出字段　款号、SKU 编码、颜色、尺码'),
      note(period?'请确认此时段内只有一个品牌。多品牌账号请改用编号清单。'+vendor.hint:
      '请确认编号属于同一品牌。'+(auth.mode==='oauth'?'经授权服务向':'向')+vendor.name+'发送所选列中的编号，其他列和图片保留在本机。无法明确拆分的规格另列待核。'));
    if(auth.mode==='oauth')panel.append(note('服务 '+auth.oauthHost+' 将处理本次查询和商品资料。只在本机保存结果。'));
    const dest=block('erpLocation');moveLocation(dest);
    body.append(panel,dest,block('erpButtons erpEnd',button('重选范围',choose,'erpAgain','text'),ok));
    select.onchange=sync;sync();
  }
  function choose(){
    title(vendor.name+' · 导出商品色码表','选择商品范围，核对后一次导出款号、SKU 编码、颜色和尺码。');
    const recentPeriod=days=>run(async()=>preview(await call('period',{days})),'正在核对时间范围…');
    const periodPanel=block('erpPanel',el('h2','按修改时间选取'),
      note('适合单品牌账号。按北京时间读取新增或改动的商品，无需准备表格。'),
      block('erpButtons',button('今天',()=>recentPeriod(1),'erpToday'),button('近 7 天',()=>recentPeriod(7),'erpWeek','erpPrimary')));
    const pick=el('input');pick.type='file';pick.accept='.xlsx,.xls,.csv,.tsv';pick.hidden=true;pick.id='erpFile';
    pick.onchange=()=>{
      const file=pick.files?.[0];if(!file)return;
      pick.value='';
      run(async()=>{
        const ext=file.name.toLowerCase().split('.').pop();
        if(!['xlsx','xls','csv','tsv'].includes(ext)||!file.size||file.size>(ext==='xlsx'?workbook.xlsx:workbook.small))
          fail(workbook.hint);
        const data=await upload('erp-'+ext,file);
        if(!ended){resetPageTimer();preview(data)}
      },'正在本机识别'+vendor.input+'列…');
    };
    const batchList=block('erpBatchList');batchList.hidden=true;
    const recent=button('从设计批次选取',()=>run(async()=>{
      const {batches}=await call('batches');
      batchList.hidden=false;batchList.replaceChildren();
      if(!batches.length)batchList.append(note('这台电脑还没有设计批次。可以直接选择本机表格。'));
      for(const b of batches){
        const label=b.day+'　·　'+b.total+' 款　·　批次 '+b.id.slice(-6);
        batchList.append(button(label,()=>run(async()=>preview(await call('batch',{id:b.id})),'正在匹配编号…')));
      }
    },'正在查找本机设计批次…'),'erpRecent');
    const manual=el('details','','erpManual'),codes=el('textarea');
    codes.id='erpCodes';codes.rows=4;codes.maxLength=36000;codes.spellcheck=false;codes.autocomplete='off';
    codes.placeholder='每行一个'+vendor.input+'，也可以用逗号分隔';codes.setAttribute('aria-label',vendor.input);
    manual.append(el('summary','粘贴少量编号'),codes,
      button('核对编号',()=>run(async()=>preview(await call('codes',{text:codes.value})),'正在核对编号…'),'erpCheckCodes','erpPrimary'));
    const panel=block('erpPanel',el('h2','按编号选取'),note(vendor.hint+' 自动去重，单批最多 500 个编号。'),
      block('erpButtons',recent,button('选择本机表格',()=>pick.click(),'erpPick'),pick),batchList,manual);
    const mode=auth.mode==='windows'?'Windows 已记住的授权':auth.mode==='environment'?'企业预设授权':
      auth.remember?'本次授权，读取成功后记住':'仅本次使用';
    body.append(button('使用已导出的报表 · 免接口',switchLocal,'erpBackLocal','text'));
    if(auth.mode==='oauth'){
      body.append(block('erpBinding',note('本次连接 · '+auth.oauthHost+' · '+vendor.permission),
        button('断开本次连接',disconnect,'erpDisconnect','text')),periodPanel,panel);
    }else{
      if(vendor.id==='jst'&&auth.oauthHost)body.append(oauthEntry());
      body.append(periodPanel,panel,block('erpBinding',note(mode+' · '+vendor.permission),
        button('前往官方平台 ↗',official,'erpOfficial','text')),admin());
    }
  }
  function result(data){
    const s=data.summary;
    pickedNames=[];
    const styles=Number.isInteger(s.styleCount);
    title(styles?(s.styleCount?'款式清单已保存':'待核记录已保存'):s.reports?'报表已清洗':s.local?'商品报表已清洗':'商品色码表已导出',
      (s.detected||vendor.name)+' · '+s.book+(styles?'':s.reports?'　/　请按来源和统计口径复核。':'　/　请抽查款号与 SKU 的对应关系。'),s.local);
    function open(kind){
      run(async()=>{await call('open',{kind});message('已请求系统打开'+(kind==='book'?'导出表。':kind==='originals'?'原图包。':'结果文件夹。'))},'正在核验导出文件…');
    }
    const detail=el('details','','erpDetails');
    if(s.local)detail.append(el('summary','查看原行去向和图片统计'),note('已处理 '+s.sheets+' 张子表，跳过 '+s.skipped+' 张。详情见 Excel「原行去向」。'));
    if(s.pictures?.download){
      const d=s.pictures.download;
      detail.append(note('图片链接共 '+d.references+' 处，已配款 '+d.downloaded+' 处，未下载 '+d.pending+' 处，跳过 '+d.blocked+' 处，失败 '+d.failed+' 处。'));
      if(d.archived)detail.append(note('「款式原图.zip」包含 '+d.archived+' 个不同文件和「款图对照.xlsx」。'));
    }
    body.append(block('erpPanel',metrics(s.read,s.kept,s.held,s),
      batchNotes(s),s.range&&note(s.range.from+' 至 '+s.range.to+'　·　读取 '+s.range.pages+' 页、'+s.range.total+' 条商品记录，排除 '+s.range.excluded+' 条。'),
      s.held&&note('待核内容已单列在「待核明细」，核实后再使用。'),
      s.pictures&&s.pictures.unbound+s.pictures.unresolved>0&&el('p','另有 '+(s.pictures.unbound+s.pictures.unresolved)+' 处图片或引用待核，请查「商品图片」。','erpWarn'),
      s.pictures?.download&&(s.pictures.download.failed||s.pictures.download.pending||s.pictures.download.blocked)&&
        note('有 '+(s.pictures.download.references-s.pictures.download.downloaded)+' 处链接未取得图片，位置和原因见「商品图片」。'),
      s.pictures&&(s.pictures.unique||s.pictures.links||s.pictures.filenames||s.pictures.unresolved)&&
        note((s.pictures.bound?'已为 '+s.pictures.styles+' 款绑定 '+s.pictures.bound+' 处图片。':'')+
          (s.pictures.saved?'打开 Excel，点带下划线的'+(styles?'款号':'款号或 SKU')+'查看图册。':
            s.pictures.download?.archived?'WebP 请在原图包内查看。':'本次只保存索引，未另存图片。')),
      s.local&&detail,
      s.temporary?.length&&note('临时'+s.temporary.join('、')+'代号仅限本批核对，不用于跨批匹配。'),
      s.restricted&&note('投放受限资料，请交给有权限的负责人。'),
      block('erpButtons',button('打开 Excel ↗',()=>open('book'),'erpOpen','erpPrimary'),
        s.pictures?.download?.archived&&button('打开原图包 ↗',()=>open('originals'),'erpOriginals'),
        button('打开结果文件夹 ↗',()=>open('folder'),'erpFolder'),button(s.local?'清洗下一份':'继续导出',s.local?switchLocal:choose,'erpMore','text')),
      note('保存在本机　'+s.folder)));
    if(data.warning)message(data.warning,true);
  }
  function connect(v){
    vendor=v;auth=null;
    $('connect').hidden=$('top').hidden=$('notice').hidden=$('prepEntry').hidden=true;
    page.hidden=false;document.body.classList.add('erpActive');
    title('本机导表','正在准备导入…',true);
    return run(async()=>{auth=await call('offline');localPage()},'正在准备导入…');
  }
  async function quick(v,files){
    // 点击入口只展示导入页。拖入的 FileList 则必须在当前事件内取出。
    const chosen=files?Array.from(files):[];
    await connect(v);
    if(!ended&&v===vendor&&chosen.length)acceptFiles?.(chosen);
  }
  function leave(){
    pickedNames=[];
    stopProgress();erase();page.hidden=true;document.body.classList.remove('erpActive');
    $('erpTitle').textContent=$('erpInfo').textContent=$('erpState').textContent='';message();
    vendor=auth=null;
  }
  back.onclick=()=>run(async()=>{await call('leave');leave();returnHome()});
  const portals=imports.map(entry=>{
    const v={...entry,...providers.find(p=>p.id===entry.id)};
    const local=v.id==='local';
    const portal=button('',()=>{if(canOpen())local?quick(v):connect(v)},'connect-'+v.id,'erpPortal');
    portal.setAttribute('aria-label',v.id==='local'?'导入本机部门报表':v.offline?'导入'+v.name+'报表':'连接'+v.name);
    const symbol=el(v.icon?'img':'span','','platformLogo'+(v.icon?'':' fileSymbol'));
    if(v.icon){symbol.src='platform-icons/'+v.icon;symbol.alt='';symbol.width=32;symbol.height=32}
    symbol.setAttribute('aria-hidden','true');
    if(local){
      portal.setAttribute('aria-label','导入本机报表');
      portal.append(symbol,block('erpBrand',el('strong','导入本机报表'),el('small',localStudio?'单表、多表、款图和款式库 · 支持拖入文件':'Excel 或 CSV，带图 XLSX 最大 2 GB')),el('span','打开','erpQuickAction'));
      portal.ondragover=e=>{e.preventDefault();portal.classList.add('over')};
      portal.ondragleave=()=>portal.classList.remove('over');
      portal.ondrop=e=>{
        e.preventDefault();portal.classList.remove('over');
        if(!working&&!ended&&canOpen()&&e.dataTransfer?.files.length)quick(v,e.dataTransfer.files);
      };
      $('quickImport').append(portal);
      return portal;
    }
    const caption=el('strong',v.name);
    const hint=v.group==='erp'?(v.oauth?'导表 · 账号授权':'免接口导表'):v.hint;
    const arrow=el('span','›','erpArrow');
    arrow.setAttribute('aria-hidden','true');
    portal.append(symbol,block('erpBrand',caption,v.group!=='shop'&&v.group!=='erp'&&el('small',hint)),arrow);
    if(hint)portal.title=hint;
    $(v.group+'Portals').append(portal);return portal;
  });
  function dingWorkbook(r){
    vendor=imports.find(x=>x.id==='local');auth=r.auth;pickedNames=[];
    $('connect').hidden=$('top').hidden=$('notice').hidden=$('prepEntry').hidden=true;
    page.hidden=false;document.body.classList.add('erpActive');
    localReview(r.view);message('已从钉钉读取所选表格，请核对工作表和列。');
  }
  return {dingWorkbook,block(value){for(const b of portals)b.disabled=!!value},destroy(){ended=true;leave();for(const b of portals)b.remove()}};
};
