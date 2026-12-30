// 桌面端只接收款式库已有的加密页和索引。口令、密钥和解密后的记录留在工作线程。
import {mkdir,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {check,IntakeError} from './transport.mjs';

export const shelfLimit=512*1024**2;
const invalid='款式库请求或索引不完整，请重新打开，原库未更改。';
const stale='其他窗口已更新款式库，请重新开库后再操作。';
const fmt='galaxy-encrypted-journal/1';
const validScope=s=>typeof s==='string'&&/^[\p{L}\d_-]{1,32}$/u.test(s);
const uuid=s=>typeof s==='string'&&/^[a-z0-9-]{36}$/.test(s);
const exact=(x,fields)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
function validate(m,scope){
  check(exact(m,['id','rev','format','log','salt','scope','proof'])&&m.format===fmt&&m.scope===scope&&
    uuid(m.id)&&uuid(m.rev)&&typeof m.salt==='string'&&/^[a-zA-Z0-9+/]{22}==$/.test(m.salt)&&
    typeof m.proof==='string'&&/^[a-zA-Z0-9+/]{48}$/.test(m.proof)&&Array.isArray(m.log)&&m.log.length<=100000,invalid);
  const seen=new Set();
  for(const e of m.log){
    check(exact(e,['uid','pages'])&&uuid(e.uid)&&!seen.has(e.uid)&&Number.isInteger(e.pages)&&e.pages>0&&e.pages<50000,invalid);
    seen.add(e.uid);
  }
}
function* keys(m,start){
  if(m)for(const e of m.log.slice(start))for(let i=0;i<e.pages;i++)yield [fmt,m.id,m.scope,e.uid,i].join('|');
}
function commit(db,h,bytes,offset){
  const {scope,expected,next,puts,deletes}=h;
  check(exact(h,['scope','expected','next','puts','deletes','op'])&&validScope(scope)&&
    (expected===null||uuid(expected))&&Array.isArray(puts)&&Array.isArray(deletes),invalid);
  if(next!==null)validate(next,scope);
  db.exec('BEGIN IMMEDIATE');
  try{
    const raw=db.prepare('SELECT meta FROM brands WHERE scope=?').get(scope);
    const old=raw?JSON.parse(raw.meta):null;
    if(old)validate(old,scope);
    check((old?.rev??null)===expected,stale);
    check(old||next,invalid);
    const shared=Math.min(old?.log.length||0,next?.log.length||0);
    if(old&&next){
      check(old.id===next.id&&old.salt===next.salt&&old.rev!==next.rev&&Math.abs(old.log.length-next.log.length)===1,invalid);
      for(let i=0;i<shared;i++)check(old.log[i].uid===next.log[i].uid&&old.log[i].pages===next.log[i].pages,invalid);
    }
    const del=db.prepare('DELETE FROM pages WHERE key=?'),add=db.prepare('INSERT INTO pages(key,body) VALUES(?,?)');
    let d=0,p=0;
    for(const key of keys(old,shared)){
      check(key===deletes[d++]&&del.run(key).changes===1,invalid);
    }
    for(const key of keys(next,shared)){
      const pair=puts[p++];
      check(Array.isArray(pair)&&pair.length===2&&pair[0]===key,invalid);
      const n=pair[1];
      check(Number.isInteger(n)&&n>=28&&n<=34*1024**2&&offset+n<=bytes.length,invalid);
      add.run(key,bytes.subarray(offset,offset+n));offset+=n;
    }
    check(d===deletes.length&&p===puts.length&&offset===bytes.length,invalid);
    if(next)db.prepare('INSERT OR REPLACE INTO brands(scope,meta) VALUES(?,?)').run(scope,JSON.stringify(next));
    else db.prepare('DELETE FROM brands WHERE scope=?').run(scope);
    db.exec('COMMIT');
    return true;
  }catch(e){db.exec('ROLLBACK');throw e}
}
function run(db,h,bytes,offset){
  db.exec('CREATE TABLE IF NOT EXISTS brands(scope TEXT PRIMARY KEY,meta TEXT NOT NULL); CREATE TABLE IF NOT EXISTS pages(key TEXT PRIMARY KEY,body BLOB NOT NULL)');
  if(h?.op==='commit')return commit(db,h,bytes,offset);
  check(exact(h,['op','store','key'])&&h.op==='read'&&bytes.length===offset,invalid);
  if(h.store==='meta'){
    if(h.key===null)return db.prepare('SELECT meta FROM brands ORDER BY scope').all().map(row=>JSON.parse(row.meta));
    check(validScope(h.key),invalid);
    const row=db.prepare('SELECT meta FROM brands WHERE scope=?').get(h.key);
    return row?JSON.parse(row.meta):null;
  }
  check(h.store==='pages'&&typeof h.key==='string'&&h.key.startsWith(fmt+'|')&&h.key.length<200,invalid);
  const page=db.prepare('SELECT body FROM pages WHERE key=?').get(h.key);
  check(page,invalid);
  return page.body;
}
export async function studioShelf(root,bytes){
  try{
    check(bytes.length>=5&&bytes.length<=shelfLimit,invalid);
    const end=4+bytes.readUInt32BE(0);
    check(end<=bytes.length&&end<=34*1024**2,invalid);
    const header=JSON.parse(bytes.toString('utf8',4,end));
    const {DatabaseSync}=await import('node:sqlite');
    const folder=join(root,'款式库'),file=join(folder,'styles.sqlite');
    await mkdir(folder,{recursive:true});
    for(const p of [root,folder])check((await lstat(p)).isDirectory(),invalid);
    for(const suffix of ['','-journal','-wal','-shm']){
      const f=await lstat(file+suffix).catch(e=>{if(e.code!=='ENOENT')throw e});
      check(!f||f.isFile()&&f.nlink===1,invalid);
    }
    const db=new DatabaseSync(file);
    try{return run(db,header,bytes,end)}finally{db.close()}
  }catch(e){
    if(e instanceof IntakeError)throw e;
    throw new IntakeError('本机款式库读写失败。请检查磁盘空间、目录权限和其他窗口，再重新打开款式库。');
  }
}
