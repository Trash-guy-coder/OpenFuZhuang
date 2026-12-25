'use strict';
(()=>{
const $=(tag,text,cls)=>{
  const n=document.createElement(tag);
  if(text!=null)n.textContent=String(text);
  if(cls)n.className=cls;return n;
};
function button(text,handler,cls){
  const b=$('button',text,cls);b.type='button';b.onclick=handler;return b;
}
function link(href,text,cls=''){
  const a=$('a',text,cls);a.href=href;a.target='_blank';a.rel='noopener noreferrer nofollow';a.referrerPolicy='no-referrer';return a;
}
function urlItem([field,label,href,original,index],short,openWeb){
  if(!href)return $('span',original||'链接无法核对');
  const host=new URL(href).host;
  const a=link(href,(label&&label!==href?label:short?'打开链接':field||'打开链接')+' ↗',short?'':'vLink');
  a.title=href;a.setAttribute('aria-label',a.textContent+' · '+host);
  if(!short)a.append($('span',original,'vUrl'));
  if(openWeb)a.onclick=async e=>{
    if(!e.isTrusted||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
    e.preventDefault();
    if(a.getAttribute('aria-busy')==='true')return;
    a.setAttribute('aria-busy','true');
    try{await openWeb(index)}
    catch{
      a.onclick=null;
      a.append($('span','系统未能打开。再点一次可直接在浏览器查看。','vUrl'));
    }finally{a.removeAttribute('aria-busy')}
  };
  return a;
}
function grid(head,lines){
  const box=$('div',null,'vTable'),table=$('table');
  box.tabIndex=0;box.setAttribute('aria-label','表格内容，可左右滚动');
  const h=table.createTHead().insertRow();
  for(const v of head){const th=$('th',v);th.scope='col';h.append(th)}
  const body=table.createTBody();
  for(const data of lines){
    const tr=body.insertRow();
    for(const value of data){
      const td=tr.insertCell();
      if(value instanceof Node)td.append(value);
      else td.textContent=value??'';
    }
  }
  box.append(table);return box;
}
function start(root,data,{initial='read',close,readImage,openDir,readDocument,openWeb}={}){
  root.replaceChildren();root.hidden=false;
  const local=!readImage;
  const {tables,issues,files}=data;
  const byNumber=new Map(tables.map(t=>[t.num,t]));
  const all=tables.flatMap(t=>t.rows.map(r=>[t,r]));
  const labels=[],links=[];
  for(const [t,r] of all){
    for(const item of r.labels||[])labels.push([t,r,item]);
    for(const item of r.links||[])links.push([t,r,item]);
  }
  const options=[['read','记录',all.length],['tags','标签',labels.length],['files','文件',files.length],['links','链接',links.length],['issues','待核',issues.length]];
  const head=$('div',null,'vHead');
  head.append($('strong','OpenFuZhuang'),$('span','本机只读','vBadge'));
  if(close)head.append(button('返回结果',close));
  root.append(head,$('h1',(data.team?data.team+' · ':'')+'资料索引'),
    $('p',data.day+'　共 '+tables.length+' 项资料。点下方数字查看明细。','vSmall'));
  const tabs=$('div',null,'vTabs'),tools=$('div',null,'vTools'),content=$('div'),pager=$('div',null,'vPager'),end=$('div',null,'vEnd');
  root.append(tabs,tools,content,pager,end);
  let active=initial,at=0,chosen=tables.find(t=>t.rows.length)||tables[0],version=0;
  if(!options.some(o=>o[0]===active))active='read';
  const buttons=new Map();
  for(const [id,title,n] of options){
    const b=button(title,()=>{active=id;at=0;draw()});
    b.dataset.page=id;b.prepend($('b',n.toLocaleString('zh-CN')));buttons.set(id,b);tabs.append(b);
  }
  const dialog=$('dialog'),large=$('img'),strip=$('div',null,'vTools'),caption=$('strong');
  strip.append(caption,button('关闭大图',()=>dialog.close()));
  dialog.append(large,strip);root.append(dialog);
  dialog.addEventListener('close',()=>large.removeAttribute('src'));
  dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});
  end.append($('p','网页链接仅在点击时打开。部分临时参数未保存，过期链接请回原表核对。','vSmall'));
  if(local)end.append($('span','查看图片时请保留同目录下的「附件」文件夹。','vSmall'));
  else if(openDir)end.append(button('打开结果文件夹 ↗',openDir,'vText'));
  function jump(t,n){
    if(!t||!n)return;
    active='read';chosen=t;at=Math.floor(Math.max(0,t.rows.findIndex(r=>r.n===n))/30);draw();
    const row=content.querySelectorAll('tbody tr')[t.rows.slice(at*30,at*30+30).findIndex(r=>r.n===n)];
    if(row){row.tabIndex=-1;row.focus();row.scrollIntoView({block:'center'})}
  }
  const origin=(t,n)=>n?button(t.title+' · 第 '+n+' 行',()=>jump(t,n),'vText'):$('span',t.title);
  function fileJump(index){
    const f=files[index];
    return button(f.name,()=>{active='files';at=Math.floor(index/12);draw();
      const card=content.querySelectorAll('.vCard')[index%12];
      card?.scrollIntoView({block:'center'});card?.querySelector('button')?.focus();
    },'vText');
  }
  function photo(f,pending){
    const img=$('img');img.alt='正在读取本机图片';img.decoding='async';
    img.onload=()=>{img.alt=f.name};img.onerror=()=>{img.alt='图片无法显示，请核对本机附件'};
    const b=button('',()=>{if(!img.naturalWidth)return;large.alt=f.name;large.src=img.src;caption.textContent=f.name;dialog.showModal()},'vImage');
    b.setAttribute('aria-label','放大 '+f.name);b.append(img);pending.push([img,f]);return b;
  }
  function value(t,r,name,i,pending){
    const targets=(r.links||[]).filter(x=>x[0]===name);
    const images=(r.files||[]).filter(x=>x[0]===name);
    if(!targets.length&&!images.length)return r.v[i];
    const stack=$('div');
    if(r.v[i]&&targets.length&&!targets.some(x=>x[3]===r.v[i]||x[1]+' '+x[3]===r.v[i]))stack.append($('div',r.v[i]));
    for(const target of targets)stack.append(urlItem(target,true,openWeb),$('br'));
    if(data.team==='设计开发'){
      const first=images.find(([,index])=>files[index]?.image);
      if(first)stack.append(photo(files[first[1]],pending));
    }
    for(const [,index] of images)stack.append(fileJump(index),$('br'));
    return stack;
  }
  async function gallery(items,revision){
    for(const [image,file] of items){
      if(revision!==version||!root.isConnected||root.hidden)return;
      try{
        const src=local?'./'+file.path:await readImage(file.key);
        if(!src)throw Error();
        if(revision!==version||!image.isConnected)return;
        image.src=src;
      }catch{image.alt='图片无法打开，请核对附件文件夹'}
    }
  }
  function draw(){
    const revision=++version;
    tools.replaceChildren();content.replaceChildren();pager.replaceChildren();
    for(const [k,b] of buttons)b.setAttribute('aria-pressed',String(k===active));
    const t=chosen;
    const source={read:t?.rows||[],files,issues,links,tags:labels}[active];
    const size=active==='files'?12:active==='links'?18:30,total=Math.ceil(source.length/size);
    at=Math.max(0,Math.min(at,total-1));
    const page=source.slice(at*size,(at+1)*size);
    if(active==='read'){
      const select=$('select');select.setAttribute('aria-label','选择本批子表');
      for(const item of tables){
        const o=$('option',item.title+(item.doc?' · 文档':' · '+item.rows.length+' 行'));
        o.value=String(item.num);o.selected=item===t;select.append(o);
      }
      select.onchange=()=>{chosen=byNumber.get(Number(select.value));at=0;draw()};
      tools.append(select,$('span',t.mode+(t.excluded?'　已排除 '+t.excluded+' 列':''),'vSmall'));
    }else{
      const [,title,count]=options.find(o=>o[0]===active);
      tools.append($('strong',title+'明细'),$('span','共 '+count+' 项','vSmall'));
    }
    if(active==='read'&&t.doc){
      if(local)content.append(link('./'+t.doc,'打开文档正文 ↗','vBtn'));
      else{
        const body=$('div','正在读取本机文档…','vDoc');
        content.append(body);
        readDocument(t.num).then(text=>{
          if(version===revision)body.textContent=text;
        }).catch(()=>{body.textContent='无法读取此文档，请在结果文件夹核对原件。'});
      }
    }else if(!page.length){
      const msg=active==='files'?'本批没有保存附件原件。仅有索引的附件可在记录中查看。':active==='read'?'本表没有可显示的记录。':'本批没有此类明细。';
      content.append($('div',msg,'vBlank'));
    }else if(active==='read'){
      const pending=[];
      content.append(grid(['行号',...t.columns],page.map(r=>[r.n,...t.columns.map((k,i)=>value(t,r,k,i,pending))])));
      gallery(pending,revision);
    }else if(active==='tags'){
      content.append(grid(['来源','字段','标签'],page.map(([table,r,[name,label]])=>[origin(table,r.n),name,$('span',label,'vTag')])));
    }else if(active==='issues'){
      content.append(grid(['来源','字段','待核原因'],page.map(([num,n,name,reason])=>[origin(byNumber.get(num),n),name,reason])));
    }else if(active==='links'){
      const cards=$('div',null,'vStack');
      for(const [table,r,item] of page){
        const card=$('article',null,'vCard');
        card.append($('span',item[0]+(item[2]?' · '+new URL(item[2]).host:''),'vSmall'),urlItem(item,false,openWeb),origin(table,r.n));cards.append(card);
      }
      content.append(cards);
    }else{
      const cards=$('div',null,'vGallery'),pending=[];
      for(const f of page){
        const card=$('article',null,'vCard');
        if(f.image)card.append(photo(f,pending));
        if(local&&!f.path.endsWith('.bin'))card.append(link('./'+f.path,f.name+' ↗'));
        else card.append($('strong',f.name));
        const [num,n,col]=f.refs[0];
        card.append($('span',col+' · '+Math.ceil(f.size/1024)+' KB'+(f.refs.length>1?' · '+f.refs.length+' 次引用':''),'vSmall'),origin(byNumber.get(num),n));
        cards.append(card);
      }
      content.append(cards);gallery(pending,revision);
    }
    if(total>1){
      const turn=offset=>{at+=offset;draw();tools.scrollIntoView({block:'start'})};
      const before=button('上一页',()=>turn(-1)),after=button('下一页',()=>turn(1));
      before.disabled=at===0;after.disabled=at>=total-1;
      pager.append(before,$('span',(at+1)+' / '+total),after);
    }
  }
  draw();
}
window.showArchiveView=start;
const page=document.getElementById('localView');
if(page&&location.protocol==='file:'){
  const payload=document.getElementById('localData');
  const data=JSON.parse(payload.textContent);payload.remove();
  const initial=location.hash.slice(1)||(data.tables.some(t=>t.rows.some(r=>r.links?.length))?'links':data.files.length?'files':'read');
  start(page,data,{initial});
}
})();
