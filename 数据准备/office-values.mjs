// 只保留业务值与本批来源。临时下载凭据保留在内存任务中，绝不进入交付文件。
import {createHash} from 'node:crypto';
import {extname} from 'node:path';
import {wecomFile,fileLimit} from './office-assets.mjs';
import {check} from './transport.mjs';
export const digest=data=>createHash('sha256').update(data).digest('hex');
const list=x=>Array.isArray(x)?x:x==null?[]:[x];
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const id=s=>typeof s==='string'&&/^[a-zA-Z0-9_][\w.-]{0,200}$/.test(s);
const privateValue=/(?:^|\D)1[3-9]\d{9}(?!\d)|(?:^|\D)\d{6}(?:18|19|20)\d{2}[01]\d[0-3]\d\d{3}[\dxX](?!\d)|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|\bBearer\s+\S+|(?:密码|密钥|验证码|token|password|secret|cookie)\s*[:=：]/i;
export function cleanURL(text){
  if(typeof text!=='string'||text.length>4096||/[\s<>"\\\x00-\x1f]/.test(text))return '';
  try{
    const u=new URL(text);
    if(!['http:','https:'].includes(u.protocol)||u.username||u.password||!u.hostname)return '';
    u.hash='';
    // 保留业务定位参数。删除临时签名、口令、追踪和未知参数。
    for(const key of [...u.searchParams.keys()]){
      if(!/^(id|sku|skuId|item_?id|product_?id|goods_?id|table|view|tableId|sheetId|baseId|record_?id|style|color|spu|spuId)$/i.test(key)
        ||u.searchParams.getAll(key).length!==1||!id(u.searchParams.get(key)))u.searchParams.delete(key);
    }
    return u.href;
  }catch{return ''}
}
export function safeText(value,issue){
  const text=String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'');
  const cleaned=text.replace(/https?:\/\/[^\s<>"，。；、]+/gi,v=>cleanURL(v)||'〔链接已排除〕');
  if(privateValue.test(cleaned)){issue('内容疑似包含个人信息或密钥，已排除');return '〔内容已排除〕'}
  return cleaned;
}
export function textBody(text,issue){
  check(typeof text==='string'&&text.trim()&&Buffer.byteLength(text)<=6*1024*1024,'文档内容缺失或过大，请拆分后再试。');
  return text.split(/\r?\n/).map(line=>safeText(line,issue)).join('\n');
}
function protectedObject(o){
  return object(o)&&Object.keys(o).some(k=>/^(open_?id|user_?id|union_?id|staff_?id|employee_?id|avatar|avatar_url|email|phone|mobile|person|members?|users?|wxid|password|secret|access_token)$/i.test(k));
}
function refList(x){
  if(!object(x))return list(x);
  return list(x.record_ids??x.recordIds??x.link_record_ids??x.linkedRecordIds??x.record_id??x.recordId??x.id);
}
export function cellValue(f,value,{row,t,index,tasks,issue}){
  const seen=new Set();
  const flag=reason=>{if(!seen.has(reason)){issue(reason,f.name);seen.add(reason)}};
  const base={source:t.source,table:index,record:row.id,column:f.name};
  const clean=v=>safeText(v,flag);
  function link(href,title){
    const url=cleanURL(href);
    if(!url){flag('链接格式不支持，未访问');return null}
    const label=typeof title==='string'?clean(title):'';
    row.links.push({column:f.name,title:label,url});
    return {title:label,url};
  }
  function file(raw){
    const x=object(raw)?raw:{};
    const w=t.source==='wecom',feishu=t.source==='feishu';
    const ref=feishu?x.file_token:w?x.fileUrl??x.imageUrl:x.resourceId;
    const image=w&&typeof x.imageUrl==='string'&&x.fileUrl===undefined;
    const title=x.name??x.fileName??x.title??(typeof raw==='string'&&!/^(https?:|\*ss\*)/i.test(raw)?raw:'');
    const name=typeof title==='string'&&!/https?:\/\/|\*ss\*/i.test(title)?clean(title).slice(0,245):'';
    const size=Number(x.size??x.fileSize);
    const asset={...base,order:row.assets.length+1,name:name||'未命名附件',size:Number.isSafeInteger(size)&&size>0?size:null,state:'仅索引'};
    row.assets.push(asset);
    if((w?wecomFile(ref,image):id(ref))){
      tasks.push({row,asset,t,file:{row:row.id,field:f.id,token:ref,image}});
    }else{asset.state='缺少受支持的下载标识';flag(asset.state)}
    return {name:asset.name,order:asset.order};
  }
  function parse(x,type,depth=0){
    if(x==null||x==='')return x??null;
    if(depth>8||protectedObject(x)){flag('复合值过深或含人员信息，已排除');return null}
    if(Array.isArray(x)){
      if(x.length>512){flag('单元格条目超过 512 项，未展开');return null}
      return x.map(a=>parse(a,type,depth+1));
    }
    if(object(x)&&'value' in x&&(t.source==='dingtalk'||['formula','lookup'].includes(type))&&
      !('resourceId' in x||'fileUrl' in x||'file_token' in x||'imageUrl' in x)){
      const sub=['formula','lookup'].includes(type)?'computed':type;
      return parse(x.value,sub,depth+1);
    }
    if(type==='file'&&t.source==='dingtalk'&&x.isLink===true)return link(x.url,x.fileName??x.name??x.title);
    if(type==='file')return file(x);
    if(type==='relation'){
      const ids=refList(x).filter(id);
      if(!ids.length)flag('关联记录没有可靠编号');
      const target=x.table_id??x.tableId??x.linkedTableId??x.sheet_id??f.target;
      const display=x.text??x.name??x.title;
      const relation={column:f.name,table:id(target)?target:'',ids,text:typeof display==='string'?clean(display):''};
      if(t.source==='wecom'&&(f.targetDoc&&f.targetDoc!==t.where.docid||x.pad_id&&x.pad_id!==t.where.docid||
        x.sheet_id&&f.target&&x.sheet_id!==f.target))relation.external=true;
      if(t.source==='wecom'&&f.targetTitle&&(!f.targetDoc||f.targetDoc===t.where.docid)&&
         (!x.sheet_id||x.sheet_id===f.target)&&(!x.pad_id||x.pad_id===t.where.docid))relation.sheet=f.targetTitle;
      row.relations.push(relation);return relation;
    }
    if(type==='url'||object(x)&&(x.link||x.url||x.href)){
      return typeof x==='string'?link(x,''):link(x.link??x.url??x.href,x.text??x.name??x.title);
    }
    if(type==='tag'){
      const v=object(x)?x.name??x.text??x.label??x.title:x;
      if(typeof v!=='string'){flag('未识别的标签类型');return null}
      const label=clean(v);if(label&&!label.includes('〔')&&!row.tags.some(a=>a.column===f.name&&a.label===label))row.tags.push({column:f.name,label});
      return label;
    }
    if(object(x)){
      if(/^(mention|person|user|at|attachment|file)$/i.test(x.type)){flag('人员或未授权附件已排除');return null}
      const v=x.text??x.name??x.label??x.displayValue??x.result??x.value??x.timestamp;
      if(v!==undefined)return parse(v,'computed',depth+1);
      flag('无法解释的字段结构，未猜测');return null;
    }
    if(typeof x==='string'){
      if(/^https?:\/\/\S+$/i.test(x))return link(x,'');
      const v=clean(x);
      for(const m of v.matchAll(/https?:\/\/[^\s<>"，。；、]+/gi))link(m[0],'');
      return v;
    }
    if(typeof x==='boolean'||typeof x==='number'&&Number.isFinite(x))return x;
    flag('无法识别的值');return null;
  }
  const result=parse(value,f.type);
  if(f.type==='text'&&/(标签|款式特征|款式角色|风格分类|tags?)$/i.test(f.name)){
    const labels=list(result);
    if(labels.length&&labels.every(v=>typeof v==='string'&&!/〔|https?:\/\//i.test(v))){
      const label=labels.join('').trim();
      if(label)row.tags.push({column:f.name,label});
    }
  }
  return result;
}
export function cellText(x){
  if(x==null)return '';
  if(Array.isArray(x))return x.map(cellText).join('、');
  if(typeof x==='object')return x.url?[x.title,x.url].filter(Boolean).join(' '):x.ids?[x.text,...x.ids].filter(Boolean).join(' '):x.name||'';
  return String(x);
}
export function attachmentType(bytes,name){
  check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=fileLimit,'附件为空或超过 32 MB');
  const h=bytes.subarray(0,16).toString('hex');
  const ext=extname(name).toLowerCase();
  if(h.startsWith('89504e470d0a1a0a'))return '.png';
  if(h.startsWith('ffd8ff'))return '.jpg';
  if(h.startsWith('474946383761')||h.startsWith('474946383961'))return '.gif';
  if(h.startsWith('52494646')&&h.slice(16,24)==='57454250')return '.webp';
  if(h.startsWith('424d'))return '.bmp';
  if(h.startsWith('49492a00')||h.startsWith('4d4d002a'))return '.tif';
  if(h.startsWith('38425053'))return '.psd';
  if(h.startsWith('255044462d'))return '.pdf';
  if(h.startsWith('504b0304')&&['.docx','.xlsx','.pptx','.zip'].includes(ext))return ext;
  if(h.startsWith('d0cf11e0a1b11ae1')&&['.doc','.xls','.ppt'].includes(ext))return '.bin';
  if(['.txt','.csv','.md'].includes(ext)&&!bytes.includes(0))return '.txt';
  // 未核实类型一律按数据保存，不采用原文件名，不自动打开。
  return '.bin';
}
