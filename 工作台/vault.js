'use strict';
// 加密按批追加到 IndexedDB。提交时在同一事务内比较当前版本，旧页面无法覆盖新页面。
function browserShelf(){
  let opened;
  function connection(){
    if(!opened)opened=new Promise((resolve,reject)=>{
      const req=indexedDB.open('Galaxy.LocalStyleJournal.1',1);
      req.onupgradeneeded=()=>{req.result.createObjectStore('meta');req.result.createObjectStore('pages')};
      req.onsuccess=()=>{req.result.onversionchange=()=>{req.result.close();opened=null};resolve(req.result)};
      req.onerror=req.onblocked=()=>reject(Error('当前浏览器无法打开本机款式库。请使用正常窗口，并关闭占用的旧版页面。'));
    });
    return opened;
  }
  async function read(store,key){
    const db=await connection();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(store,'readonly'),table=tx.objectStore(store);
      const q=key===null?table.getAll():table.get(key);
      q.onsuccess=()=>resolve(q.result);
      q.onerror=()=>reject(Error('本机数据读取失败，请检查浏览器存储设置。'));
    });
  }
  async function commit(scope,expected,next,puts=[],deletes=[]){
    const db=await connection();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['meta','pages'],'readwrite',{durability:'strict'});
      const master=tx.objectStore('meta'),pages=tx.objectStore('pages'),q=master.get(scope);
      let stale=false;
      tx.onabort=()=>reject(Error(stale?'其他页面已更改该款式库，请锁定并重新打开。':tx.error?.name==='QuotaExceededError'?'浏览器存储空间不足。本次未保存，请先备份原库。':'保存未完成，请重新打开核对。本次事务已回退。'));
      tx.oncomplete=()=>resolve();
      q.onsuccess=()=>{
        if((q.result?.rev||null)!==expected){stale=true;tx.abort();return}
        for(const k of deletes)pages.delete(k);
        for(const [k,v] of puts)pages.add(v,k);
        if(next)master.put(next,scope);else master.delete(scope);
      };
    });
  }
  return {read,commit};
}
function makeVault(registry,cat,{fflate,notify=()=>{}},shelf=browserShelf()){
  const {assert}=cat;
  const enc=s=>new TextEncoder().encode(s),decode=bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const uint=n=>{const b=new Uint8Array(4);new DataView(b.buffer).setUint32(0,n);return b};
  const magic='GALAXY06',format='galaxy-encrypted-journal/1';
  const random=length=>crypto.getRandomValues(new Uint8Array(length));
  const str=b=>btoa(String.fromCharCode(...b)),bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const rid=()=>crypto.randomUUID();
  const msg='口令错误、备份不完整或记录受损，没有写入任何数据。';
  async function derive(pass,salt){
    assert(typeof pass==='string'&&pass.length>=8&&pass.length<=160&&pass.trim().length>=8,'口令请用 8 至 160 个字符，避免首尾空格。');
    const raw=await crypto.subtle.importKey('raw',enc(pass.normalize('NFC')),'PBKDF2',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt:bytes(salt)},raw,
      {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  }
  async function seal(key,context,data){
    const iv=random(12),c=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc(context)},key,data);
    const out=new Uint8Array(12+c.byteLength);out.set(iv);out.set(new Uint8Array(c),12);return out;
  }
  async function unseal(key,context,data){
    try{
      const buf=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12),additionalData:enc(context)},key,data.subarray(12));
      return new Uint8Array(buf);
    }catch{throw Error(msg)}
  }
  function identity(m){return JSON.stringify([format,m.id,m.scope,m.salt,m.rev,m.log])}
  function page(m,n,i){return [format,m.id,m.scope,m.log[n].uid,i].join('|')}
  function inspect(m){
    assert(cat.plain(m)&&m.format===format&&typeof m.salt==='string'&&m.salt.length===24&&typeof m.proof==='string'&&m.proof.length<200&&
      /^[a-z0-9-]{36}$/.test(m.id)&&/^[a-z0-9-]{36}$/.test(m.rev)&&Array.isArray(m.log)&&m.log.length<=100000&&
      m.log.every(x=>/^[a-z0-9-]{36}$/.test(x.uid)&&Number.isInteger(x.pages)&&x.pages>0&&x.pages<50000),'请选择工作台生成的加密库备份。');
    cat.context({scope:m.scope,day:'2026-01-01'});
  }
  async function signed(meta,key){
    const m={...meta,rev:rid()};
    m.proof=str(await seal(key,identity(m),enc(magic)));return m;
  }
  async function verify(meta,pass){
    inspect(meta);
    const key=await derive(pass,meta.salt);
    assert(decode(await unseal(key,identity(meta),bytes(meta.proof)))===magic,msg);
    return key;
  }
  function* entries(m,from=0){
    for(let j=from;j<m.log.length;j++)for(let i=0;i<m.log[j].pages;i++)yield {j,i,k:page(m,j,i)};
  }
  function* blocks(e){
    yield {meta:e.meta,rules:e.rules};
    for(const [name,list,limit] of [['rows',e.rows,1000],['photos',e.photos,64],['marks',e.marks||[],1000]]){
      for(let i=0;i<list.length;i+=limit)yield {[name]:list.slice(i,i+limit)};
    }
  }
  async function materialize(m,key,take){
    const book=registry.empty(m.scope);
    let current;
    for(const {k,i,j} of entries(m)){
      const encrypted=await take(k);
      assert(encrypted?.length>=28,msg);
      const plain=await unseal(key,k,encrypted);
      let block;
      try{block=JSON.parse(decode(fflate.inflateSync(plain)))}catch{throw Error(msg)}
      if(!i)current={meta:block.meta,rules:block.rules,rows:[],photos:[],marks:[]};
      else if(block.rows)current.rows.push(...block.rows);
      else if(block.photos)current.photos.push(...block.photos);
      else if(block.marks)current.marks.push(...block.marks);
      else throw Error(msg);
      if(i===m.log[j].pages-1){registry.replay(book,current);notify('载入已核对的历史批次',j+1,m.log.length)}
    }
    return registry.rebuild(book);
  }
  const listing=async()=>(await shelf.read('meta',null)).map(m=>({scope:m.scope,count:m.log.length}));
  async function create(scope,pass){
    const book=registry.empty(scope);
    assert(!await shelf.read('meta',scope),'此品牌代号已经存在，请解锁原库。');
    const salt=str(random(16)),key=await derive(pass,salt);
    const meta=await signed({format,id:rid(),scope,salt,log:[]},key);
    await shelf.commit(scope,null,meta);
    return {meta,key,book};
  }
  async function unlock(scope,pass){
    const meta=await shelf.read('meta',scope);
    assert(meta&&meta.scope===scope,'本机未找到该款式库，请检查浏览器和用户配置。');
    const key=await verify(meta,pass);
    const book=await materialize(meta,key,k=>shelf.read('pages',k));
    return {meta,key,book};
  }
  async function save(session,event){
    const {key,meta:old,book}=session;
    const next=registry.stage(book,event);
    const n=old.log.length,entry={uid:rid(),pages:0};
    const m={...old,log:[...old.log,entry]};
    const puts=[],total=1+Math.ceil(event.rows.length/1000)+Math.ceil(event.photos.length/64)+Math.ceil((event.marks?.length||0)/1000);
    for(const part of blocks(event)){
      const k=page(m,n,entry.pages++),encoded=enc(JSON.stringify(part));
      assert(encoded.byteLength<=32*1024**2,'一组记录过大，请拆分长文本后再保存。');
      const bin=fflate.deflateSync(encoded,{level:3});
      puts.push([k,await seal(key,k,bin)]);notify('加密本批变化',entry.pages,total);
    }
    const meta=await signed(m,key);
    await shelf.commit(meta.scope,old.rev,meta,puts);
    return {key,meta,book:next};
  }
  async function undo(session,latest){
    const {meta:old,key,book:prior}=session;
    assert(latest&&latest===prior.events.at(-1)?.id,'最新批次不匹配，请重新核对。');
    const meta=await signed({...old,log:old.log.slice(0,-1)},key);
    const book=await materialize(meta,key,k=>shelf.read('pages',k));
    await shelf.commit(meta.scope,old.rev,meta,[],[...entries(old,old.log.length-1)].map(x=>x.k));
    return {meta,key,book};
  }
  async function remove(session,scope){
    const {meta}=session;
    assert(scope===meta.scope,'请输入当前品牌代号。');
    await shelf.commit(meta.scope,meta.rev,null,[],[...entries(meta)].map(x=>x.k));
  }
  async function backup(session){
    const {meta}=session;
    const header=enc(JSON.stringify(meta));
    assert((await shelf.read('meta',meta.scope))?.rev===meta.rev,'其他页面已更新，请重新开库再备份。');
    const buffers=[enc(magic),uint(header.length),header];
    for(const {k} of entries(meta)){
      const buf=await shelf.read('pages',k);
      assert(buf?.length>=28,'加密页面缺失，未生成不完整备份。');
      await unseal(session.key,k,buf);
      buffers.push(uint(buf.length),buf);
    }
    return new Blob(buffers,{type:'application/octet-stream'});
  }
  async function restore(file,pass){
    assert(file?.size>32,'请选择完整的 .galaxy 备份。');
    let offset=0;
    async function read(n){
      assert(n>0&&offset+n<=file.size&&n<=34*1024**2,msg);
      const value=new Uint8Array(await file.slice(offset,offset+n).arrayBuffer());offset+=n;return value;
    }
    async function field(){
      const b=await read(4);return read(new DataView(b.buffer).getUint32(0));
    }
    assert(decode(await read(8))===magic,'文件不是本版加密备份。');
    let meta;
    try{meta=JSON.parse(decode(await field()))}catch{throw Error(msg)}
    const key=await verify(meta,pass);
    assert(!await shelf.read('meta',meta.scope),'本机已存在同名库，不允许覆盖。可在另一浏览器配置中验证备份。');
    const puts=[];
    const book=await materialize(meta,key,async k=>{const v=await field();puts.push([k,v]);return v});
    assert(offset===file.size,msg);
    const refreshed=await signed(meta,key);
    await shelf.commit(meta.scope,null,refreshed,puts);
    return {meta:refreshed,key,book};
  }
  return {listing,create,unlock,save,undo,backup,restore,remove};
}
if(typeof module!=='undefined')module.exports={makeVault};
