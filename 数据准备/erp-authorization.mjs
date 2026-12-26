// ERP 管理员在企业开通接口后绑定。授权值永远不随页面状态、导出或日志返回。
import {join,dirname} from 'node:path';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {lstat,realpath,readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {db} from '../工作台/node.mjs';
import {rootDir} from './office-batch.mjs';
import {childEnvironment} from './office-cli.mjs';
import {check,IntakeError} from './transport.mjs';

const settings={
  jst:{official:'https://openweb.jushuitan.com/doc?docId=130&name=%E7%94%A8%E6%88%B7%E6%8E%88%E6%9D%83%E5%B7%A5%E5%85%B7',
    portal:'https://j.jushuitan.com/jst-login/',route:'商品 → 普通商品资料',
    columns:'款式编码、商品编码、颜色、尺码',fields:['App Key','App Secret','Access Token'],permission:'普通商品资料查询',
    instruction:'仅用于已开通普通商品资料查询的企业接口。手动授权工具会在官方页面显示授权资料，不能自动返回本工作台。',
    headers:['SKU','SKU编码','ERP商品编码','商品编码','商品编号SKU','sku_id'],
    hint:'按 SKU 编码读取，保留款式编码与色码。'},
  wdt:{official:'https://open.wangdian.cn/qyb/open/abut',
    portal:'https://login.huice.com/',route:'货品 → 货品档案 → 单品明细',
    columns:'货品编号、商家编码、颜色、尺码',fields:['卖家账号 SID','App Key','App Secret'],permission:'货品档案查询',
    instruction:'在旺店通企业版开放平台进入自助对接，选择已上线的应用，为卖家账号开通货品档案查询。',
    headers:['货品编号','ERP货品编号','goods_no','款号','正式款号','ERP款号'],
    hint:'按货品编号展开单品规格。请确认一件货品对应一款。'},
  km:{official:'https://open.kuaimai.com/applyApp/',
    portal:'https://erp.superboss.cc/',route:'商品 → 商品档案 → SKU 明细',
    columns:'主商品商家编码、规格商家编码、颜色、尺码',fields:['App Key','App Secret','Session（开放平台访问令牌）'],permission:'商品列表或商品 SKU 列表 V2',
    instruction:'按时间导出需开通「查询商品列表」，按编号导出需开通「查询商品 SKU 列表 V2」。请使用企业开放平台会话，员工系统令牌适用于另一套接口。',
    headers:['主商品商家编码','主商品编码','outerId','款号','正式款号','ERP款号'],
    hint:'按主商品商家编码展开 SKU。请确认主商品编码就是款号。'}
};
export function erpVendor(id){
  check(typeof id==='string'&&Object.hasOwn(settings,id),'请选择支持的 ERP。');
  const v=db.connectors.find(c=>c.kind==='ERP'&&c.id===id);
  check(v&&v.env.length===settings[id].fields.length,'请核对 ERP 接口版本。');
  return {...v,...settings[id]};
}
export const erpProviders=()=>Object.keys(settings).map(id=>{
  const {name,input,fields,permission,instruction,hint,route,columns}=erpVendor(id);
  return {id,name,input,fields,permission,instruction,hint,route,columns};
});
const invalid='本机授权资料不完整，请由企业管理员重新绑定。';
export function credentials(id,values){
  const vendor=erpVendor(id);
  check(Array.isArray(values)&&values.length===vendor.env.length&&values.every(x=>
    typeof x==='string'&&x.length>=1&&x.length<=8192&&!/[\s\x00-\x1f\x7f]/.test(x)&&!/^https?:\/\//i.test(x)),invalid);
  return Object.fromEntries(vendor.env.map((k,i)=>[k,values[i]]));
}

// 仅 Windows 提供“记住”。限定当前 Windows 用户，密文与导出目录分开。本机管道传输，不经命令行或环境变量。
// Windows PowerShell 5.1 直接加载系统程序集，避免 Add-Type 自动发现模块时阻塞。
// 每次只收一行 Base64，无需等待其他进程释放管道写端。
const protect=String.raw`
$ErrorActionPreference = 'Stop'
[void][Reflection.Assembly]::Load('System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a')
$b=[Convert]::FromBase64String([Console]::In.ReadLine())
$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser
$entropy=[Text.Encoding]::UTF8.GetBytes('OpenFuZhuang/ERP/v1/'+$env:OFZ_ERP_KIND)
try {
  if ($env:OFZ_ERP_MODE -eq 'seal') {
    $v=[Security.Cryptography.ProtectedData]::Protect($b,$entropy,$scope)
  } else {
    $v=[Security.Cryptography.ProtectedData]::Unprotect($b,$entropy,$scope)
  }
  [Console]::Out.Write([Convert]::ToBase64String($v))
} finally {
  [Array]::Clear($b,0,$b.Length)
  if ($v) { [Array]::Clear($v,0,$v.Length) }
}`;
const trouble='Windows 未能访问此账号的本机授权。可以仅在本次使用，或请管理员重新绑定。';
async function dpapi(id,mode,bytes,signal){
  erpVendor(id);
  check(process.platform==='win32'&&bytes.length>0&&bytes.length<=65536,trouble);
  const env=childEnvironment();
  const exe=join(env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  return new Promise((ok,bad)=>{
    const fail=()=>bad(new IntakeError(trouble));
    const ps=spawn(exe,['-NoProfile','-NonInteractive','-Command',protect],{windowsHide:true,signal,timeout:12000,
      stdio:['pipe','pipe','ignore'],env:{...env,OFZ_ERP_KIND:id,OFZ_ERP_MODE:mode}});
    let out='';
    ps.on('error',fail);ps.stdin.on('error',fail);
    ps.stdout.setEncoding('ascii');
    ps.stdout.on('data',part=>{out+=part;if(out.length>100000){ps.kill();fail()}});
    ps.on('close',code=>{
      if(code!==0||!out||!/^[a-z0-9+/]+=*$/i.test(out))return fail();
      ok(Buffer.from(out,'base64'));
    });
    ps.stdin.end(bytes.toString('base64')+'\n');
  });
}
export function erpVault(base=process.env.LOCALAPPDATA){
  if(process.platform!=='win32'||!base||!/^[a-z]:\\/i.test(base))return null;
  const dir=join(base,'OpenFuZhuang','ERP');
  function target(id){erpVendor(id);return join(dir,id+'.local.dpapi')}
  async function present(path){
    try{
      const stat=await lstat(path);
      check(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&stat.size>0&&stat.size<=65536&&
        dirname(path)===dir&&await realpath(path)===path&&await rootDir(dir,true)===dir,trouble);
      return true;
    }catch(e){if(e.code==='ENOENT')return false;throw new IntakeError(trouble)}
  }
  return {
    async load(id,signal){
      const path=target(id);if(!await present(path))return;
      const clear=await dpapi(id,'open',await readFile(path),signal);
      try{return credentials(id,JSON.parse(clear.toString('utf8')))}
      catch{throw new IntakeError(trouble)}
      finally{clear.fill(0)}
    },
    async save(id,env,signal){
      const path=target(id),values=erpVendor(id).env.map(n=>env[n]);
      credentials(id,values);
      const bytes=Buffer.from(JSON.stringify(values));
      let protectedBytes;
      try{protectedBytes=await dpapi(id,'seal',bytes,signal)}finally{bytes.fill(0)}
      check(await rootDir(dir)===dir,trouble);
      await present(path);
      const tmp=join(dir,'.'+randomBytes(10).toString('hex')+'.tmp');
      await writeFile(tmp,protectedBytes,{mode:0o600,flag:'wx'});
      try{signal.throwIfAborted();await rename(tmp,path)}catch(e){await unlink(tmp).catch(()=>{});throw e}
    },
    async remove(id){
      const path=target(id);
      if(await present(path))await unlink(path);
    }
  };
}
