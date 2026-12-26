// 只用合成报表、静态样图、可控解析器和内存响应。测试运行无需网络或账号。
import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable,PassThrough} from 'node:stream';
import {setTimeout as pause} from 'node:timers/promises';
import {publicAddress,imageTarget,requestPicture,remoteImageLimit} from './erp-photo-request.mjs';
import {pictureTargets,downloadPictures} from './erp-photo-download.mjs';
import {inspectErpFile,prepareErpFile} from './erp-file.mjs';
import {picturePage,includeErpPictures} from './erp-pictures.mjs';
import {erpWorkbook} from './erp-export.mjs';
import {sampleImage} from './示例/七家ERP多图虚构导出.mjs';
import {XLSX,unzip,fflate,studio as st} from '../工作台/node.mjs';

const host='cdn.yifu-demo.cn',site='https://'+host,other='https://pic.yifu-demo.cn';
const photo=site+'/privateName/1.png?size=290';
const answer=sampleImage(0,0),png=Buffer.from(answer.bytes);
const ipv4='8.8.8.8',ipv6='2606:4700:4700::1111';
const safe=async()=>[{address:ipv6},{address:ipv4}];
const response=(statusCode=200,headers={},body=[png])=>Object.assign(Readable.from(body),{
  statusCode,headers:{'content-type':'image/png',...headers}
});
const run=(get,opts={})=>requestPicture(photo,{resolver:safe,get,...opts});
const noAddress=x=>assert.doesNotMatch(JSON.stringify(x),/privateName|privateOther|tokenValue|url-secret|data:image|https?:\/\//i);

test('仅图片列的公网 HTTPS 地址，去除片段，拒绝凭据、非标准端口和本地路径',async()=>{
  for(const url of [photo,photo+'#view',photo.replace('https:',''),photo.replace('https:','http:')])
    assert.deepEqual(imageTarget(url),{url:photo,host});
  let calls=0;
  const denied=async()=>{calls++;throw Error('no network')};
  for(const raw of [null,{},'',new URL('/private.png','file:/').href,'data:image/png;base64,abc','ftp://'+host+'/1.jpg',
    site+':444/1.png','http://127.1:8080/','https://0177.1/','https://0x7f000001/','https://2130706433/',
    'https://public:privateName@'+host+'/','https://@'+host+'/','https://[::ffff:7f00:1]/','//10.0.0.1/',
    'https://8.8.8.8/','//localhost/','//x.local/','//corp/','//x.home.arpa/','//abc.internal/','//x.invalid/',
    '//x.test/','//例子.localhost/','//'+host+'./','https:////'+host+'/page','//'+host+'\\@foo.cn/path',
    site+'/auth?access_token=tokenValue',site+'/?X-Amz-Credential=tokenValue',site+'/?%70assword=tokenValue',
    site+'/oauth/2',site+'/login/login.png',site+'/a%0D%0Afoo',site+'/'+'a'.repeat(4097)]){
    const res=await requestPicture(raw,{resolver:denied,get:denied});
    assert.ok(res.issue&&res.retry===false,JSON.stringify(raw));noAddress(res);
  }
  assert.equal(calls,0);
});
test('解析时拒绝私网、保留、混合与转换地址。连接固定为已核对公网 IP，证书仍匹配域名',async()=>{
  assert.ok(publicAddress(ipv4)&&publicAddress(ipv6));
  const invalid=['127.0.0.1','169.254.169.254','172.16.0.1','192.168.1.1','10.0.0.1','0.0.0.0','100.64.0.1','192.0.0.1',
    '198.18.1.2','198.51.100.2','203.0.113.1','224.0.0.1','255.255.255.255','::','::1','::ffff:8.8.8.8',
    'fe80::1%6','fe80::1','fd00::1','64:ff9b::810:1','2001:db8::1','2002:7f00:1::1','3fff::1','2001::1','garbage',null];
  let calls=0;
  for(const address of invalid){
    assert.equal(publicAddress(address),false,String(address));
    const r=await run(async()=>{calls++},{resolver:async()=>[{address:ipv4},{address}]});
    assert.match(r.issue,/公网/);
  }
  assert.equal(calls,0);
  let queries=0;
  const result=await run(async o=>{
    calls++;
    assert.equal(o.hostname,ipv4);assert.equal(o.servername,host);assert.equal(o.headers.Host,host);
    assert.equal(o.protocol,'https:');assert.equal(o.port,443);assert.equal(o.method,'GET');
    assert.equal(o.agent,false);assert.equal(o.rejectUnauthorized,true);
    assert.doesNotMatch(JSON.stringify(o.headers),/cookie|origin|authorization|referer|user-agent/i);
    if(calls===1){assert.equal(o.path,'/privateName/1.png?size=290');return response(302,{location:'/small.png','set-cookie':'tokenValue'})}
    assert.equal(o.path,'/small.png');return response();
  },{resolver:async(name,{all})=>{assert.equal(name,host+'.');assert.equal(all,true);queries++;return safe()}});
  assert.deepEqual(result,{bytes:png,mime:'image/png'});
  assert.deepEqual([calls,queries],[2,1]);
});
test('仅允许同站 HTTPS 最多两次跳转，不跟随外站、回环、降级、带凭据地址或死循环',async()=>{
  for(const location of [undefined,other+'/a.png','//127.0.0.1/','http://'+host+'/small','/login','/x?app_secret=tokenValue',
    'https://name:pass@'+host+'/b','/bad\\domain',photo,'javascript:void(0)']){
    let gets=0;
    const r=await run(async()=>{gets++;return response(307,{location})});
    assert.equal(gets,1);assert.match(r.issue,/跳转/);noAddress(r);
  }
  let gets=0;
  const loop=await run(async()=>response(301,{location:'/path'+(++gets)}));
  assert.equal(gets,3);assert.match(loop.issue,/跳转/);
});
test('登录页、限流、异常响应、内容类型、截断或超限不能冒充图片，错误不透出网址',async()=>{
  for(const [code,headers,body,retry] of [
    [401],[403],[404],[407],[410],[429,{},undefined,true],[503,{},undefined,true],[206],[304],
    [200,{'content-type':'text/html'}],[200,{'content-type':'image/svg+xml'}],[200,{'content-type':'image/gif'}],
    [200,{'content-length':String(remoteImageLimit+1)}],[200,{'content-length':'bogus'}],
    [200,{'content-range':'bytes 0-100/120'}],[200,{'content-encoding':'gzip'}],
    [200,{'content-length':String(png.length+1)},undefined,true],[200,{},[],true]
  ]){
    const res=response(code,headers,body),r=await run(async()=>res);
    assert.ok(r.issue);assert.equal(r.retry,!!retry);assert.ok(res.destroyed);noAddress(r);
    if(code===429)assert.equal(r.slow,true);
  }
  assert.match((await run(async()=>response(200,{},[png,png]),{limit:png.length+1})).issue,/本批/);
  assert.ok((await run(async()=>Object.assign(response(),{complete:false}))).retry);
  assert.equal((await run(async()=>response(200,{'content-type':'IMAGE/JPG; charset=binary'}))).mime,'image/jpeg');
  for(const resolver of [async()=>[],async()=>{throw Error(photo)}]){
    const r=await run(async()=>{throw Error('url-secret')},{resolver});
    assert.ok(r.issue&&r.retry);noAddress(r);
  }
  const failure=await run(async()=>{throw Error(photo)});
  assert.ok(failure.issue&&failure.retry);noAddress(failure);
});
test('超时和主动停止覆盖域名解析与正在传输的图片，不留下未关闭的响应',async()=>{
  const wait=()=>new Promise(()=>{}),s=new PassThrough();
  Object.assign(s,{statusCode:200,headers:{'content-type':'image/png'}});
  const keep=setTimeout(()=>{},750);
  try{
    const a=await run(wait,{resolver:wait,timeoutMs:12});
    assert.match(a.issue,/超时/);
    const b=await run(async()=>s,{timeoutMs:18});
    assert.ok(b.retry);assert.match(b.issue,/超时/);assert.ok(s.destroyed);
    const cancel=new AbortController(),op=run(wait,{signal:cancel.signal,resolver:wait});
    await pause(5);cancel.abort();
    await assert.rejects(op,{name:'AbortError'});
  }finally{clearTimeout(keep)}
});
test('一格多图按原顺序拆开，保留 URL 内的转换参数，只识别常量公式',()=>{
  const links=[site+'/a/b.jpg?style=x,y;z',other+'/a.png',photo];
  for(const separator of ['\r\n','  ','；','; ','|','，',',','、'])
    assert.deepEqual(pictureTargets(links.join(separator)).map(x=>x.url),links);
  assert.deepEqual(pictureTargets(JSON.stringify(links)).map(x=>x.url),links);
  for(const s of ['=IMAGE("'+photo+'")','_xlfn.IMAGE("'+photo+'","背面",3,20,20)','HYPERLINK("'+photo+'";"主图")'])
    assert.deepEqual(pictureTargets(s),[{host,url:photo}]);
  for(const s of ['=IMAGE(A3)','IMAGE("'+site+'/"&B3)','=HYPERLINK("'+site+'",A1)','=DISPIMG("1",1)',
    '见 '+photo,'=WEBSERVICE("'+photo+'")','文件名.png',{bad:'不可靠'}])assert.deepEqual(pictureTargets(s),[]);
  assert.ok(pictureTargets(Array(101).fill(photo).join('|'))[0].issue);
});

const columns=['款号','SKU编码','颜色','尺码'];
const product=['K1','0001','红','M'],second=['K1','0002','蓝','L'];
function sheet(rows){return XLSX.utils.aoa_to_sheet(rows)}
function asExcel(list,bookType='xlsx',hidden=[]){
  const wb=XLSX.utils.book_new();
  for(const [i,ws] of list.entries())XLSX.utils.book_append_sheet(wb,ws,'商品资料'+(i+1));
  wb.Workbook={Sheets:list.map((_,i)=>({Hidden:hidden.includes(i)?1:0}))};
  return Buffer.from(XLSX.write(wb,{type:'array',bookType}));
}
async function inspect(bytes,ext='xlsx'){
  const file=await inspectErpFile('jst',ext,bytes);
  const v=prepareErpFile(file);
  assert.ok(v.preview,v.problem||v.sheets[0]?.why);
  return {file,v};
}
async function use(file,sites,request,options={}){
  const info=await downloadPictures(file.result,sites,{request,...options});
  const v=prepareErpFile(file,file.result.run.input.sheets.map(s=>s.sheet));
  return {info,v};
}
test('Excel 单格超链接、常量图片公式、隐藏行列与重复锚点。默认读表仍隔离外部链接',async()=>{
  const ws=sheet([[...columns,'商品主图链接','SKU图片','细节图1','图片2网址','商品链接','备注'],
    [...product,'查看主图','图片','图','隐藏','链接','备注'],[...second,other+'/row.png','','','','','']]);
  ws.E2.l={Target:photo};ws.F2={t:'str',f:'_xlfn.IMAGE("'+site+'/b.png","图")',v:'图'};
  ws.G2={t:'str',f:'HYPERLINK("'+site+'/c.png","图")',v:'图'};ws.H2.l={Target:other+'/hidden.png'};
  ws.I2.l={Target:other+'/item'};ws.J2.l={Target:other+'/note.png'};
  ws['!rows']=[{},{},{hidden:true}];ws['!cols']=[{},{},{},{},{},{},{},{hidden:true}];
  const bytes=asExcel([ws,sheet([[...columns,'主图'],[...second,other+'/forbidden.png']])],'xlsx',[1]);
  const raw=await st.loadBatch([{name:'商品表.xlsx',blob:new Blob([bytes])}]);
  assert.match(raw[0].data[1].c[4].bad,/含链接/);assert.match(raw[0].data[1].c[5].bad,/公式/);
  assert.doesNotMatch(JSON.stringify(raw[0].data[1]),/privateName|https:\/\//);
  const {file,v}=await inspect(bytes);noAddress([v,file.result]);
  assert.equal(v.ignored,1);
  assert.deepEqual(v.pictures.sites,[{id:1,host,count:3,retry:0}]);
  assert.equal(v.pictures.download.blocked,2);
  const urls=[];
  await use(file,[1],async url=>{urls.push(url);return answer});
  assert.deepEqual(urls,[photo,site+'/b.png',site+'/c.png']);
  assert.deepEqual(file.result.photos.filter(x=>x.hash).map(x=>x.col),['E','F','G']);
  assert.equal(file.result.photos[0].field,'商品主图');
  assert.ok(file.result.photos.filter(x=>x.reason).every(r=>/隐藏/.test(r.reason)));
  const entries=unzip(bytes),path='xl/worksheets/sheet1.xml';
  entries[path]=Buffer.from(Buffer.from(entries[path]).toString().replace(/<hyperlink ref="E2"[^>]*\/>/,'$&$&'));
  const dup=await inspect(Buffer.from(fflate.zipSync(entries)));
  assert.equal(dup.v.pictures.download.pending,2);
  assert.equal(dup.v.pictures.download.blocked,3);
});
test('旧版 XLS 支持原列链接和单格超链接，显示网址与目标不一致时不访问',async()=>{
  for(const ext of ['xlsx','xls']){
    const ws=sheet([[...columns,'主图','详情图','SKU图片','图片链接'],[...product,'主图',photo,other+'/display.png','内页']]);
    ws.E2.l={Target:site+'/a.png'};ws.G2.l={Target:site+'/privateOther.png'};ws.H2.l={Target:'#Sheet2!B2'};
    const {file,v}=await inspect(asExcel([ws],ext),ext);
    assert.deepEqual(v.pictures.sites,[{id:1,host,count:2,retry:0}]);
    assert.equal(v.pictures.download.blocked,2);
    const called=[];
    await use(file,[1],async url=>{called.push(url);return answer});
    assert.deepEqual(called,[site+'/a.png',photo]);
    assert.equal(file.result.photos[2].download,'已跳过');noAddress([file.result,v]);
  }
});
test('原行和款图对照按款、按色码分别归档。未通过编号核对、未选子表、备注及普通链接不下载',async()=>{
  const goods=sheet([[...columns,'主图链接','备注','商品链接'],[...product,photo,other+'/privateOther.png',other+'/item'],
    [...second,photo,'',''],['B','0003','绿','L','','',''],['C','0004','红','',other+'/hold.png','','']]);
  const extra=sheet([['款号','SKU编码','细节图'],['K1','',site+'/whole.png'],['','0002',site+'/sku.png'],
    ['B','0002',other+'/conflict.png'],['','NONE',other+'/unknown.png'],['','',other+'/empty.png']]);
  const {file,v}=await inspect(asExcel([goods,extra]));
  assert.deepEqual(v.pictures.sites,[{id:1,host,count:3,retry:0}]);
  assert.deepEqual([v.read,v.held,v.pictures.download.blocked],[4,1,4]);
  const calls=[],request=async url=>{calls.push(url);return answer};
  const narrowed=prepareErpFile(file,[1]);assert.equal(narrowed.pictures.sites[0].count,1);
  const {v:first}=await use(file,[1],request);
  assert.deepEqual(calls,[photo]);assert.equal(first.pictures.bound,2);
  const full=prepareErpFile(file,[1,2]);assert.equal(full.pictures.sites[0].count,2);
  const {v:after}=await use(file,[1],request);
  assert.deepEqual(calls,[photo,site+'/whole.png',site+'/sku.png']);
  assert.deepEqual([after.pictures.bound,after.pictures.unique,after.pictures.styles,after.pictures.skus],[4,1,1,2]);
  assert.deepEqual(file.result.pictureBindings.map(r=>[r.style,r.sku,r.photos.length]),[['K1','',1],['K1','0001',1],['K1','0002',2]]);
  const top=picturePage(file.result,0);
  assert.equal(top.items[0].sku,'');assert.equal(top.items[0].proof,'表 1 · 原行 2');
  const back=prepareErpFile(file,[1]);assert.equal(back.pictures.sites.length,0);assert.equal(back.pictures.bound,2);
  assert.equal(file.result.photos.length,3);noAddress([file.result,back,full,after]);
});
test('同一格多链接按位置配款。下载成功、响应类型不符、文件损坏、网络错误和跳过各自对账',async()=>{
  const urls=[photo,site+'/bad.png',site+'/wrong.jpg',site+'/try.png',other+'/skip.png',site+'/?token=tokenValue'];
  const ws=sheet([[...columns,'图片链接'],[...product,urls.join('; ')],[...second,photo]]);
  const {file,v}=await inspect(asExcel([ws]));
  assert.deepEqual(v.pictures.sites.map(x=>x.count),[4,1]);
  assert.deepEqual([v.pictures.links,v.pictures.download.references],[2,7]);
  let retry=false;
  const calls=[],bad=Buffer.from(png);bad[bad.length-18]^=1;
  const request=async url=>{
    calls.push(url);
    if(url.endsWith('bad.png'))return {bytes:bad,mime:'image/png'};
    if(url.endsWith('wrong.jpg'))return {bytes:png,mime:'image/jpeg'};
    if(url.endsWith('try.png')&&!retry)throw Error('url-secret');
    return {bytes:png,mime:'application/octet-stream'};
  };
  const progress=[];
  const {v:first,info}=await use(file,[1],request,{progress:(...x)=>progress.push(x)});
  assert.deepEqual([info.success,info.done],[1,4]);assert.deepEqual(progress,[[0,4],[1,4],[2,4],[3,4],[4,4]]);
  assert.deepEqual(first.pictures.download,{references:7,downloaded:2,failed:3,blocked:1,pending:1,files:1});
  assert.deepEqual(first.pictures.sites.map(x=>[x.count,x.retry]),[[1,1],[1,0]]);
  retry=true;const {v:again}=await use(file,[1,2],request);
  assert.deepEqual(again.pictures.download,{references:7,downloaded:4,failed:2,blocked:1,pending:0,files:3});
  assert.equal(again.pictures.unique,1);assert.equal(again.pictures.embedded,0);
  assert.deepEqual(calls.slice(4),[urls[4],urls[3]]);
  assert.deepEqual(file.result.photos.filter(p=>p.hash).map(p=>p.linkNo),[1,4,5,undefined]);
  assert.deepEqual(picturePage(file.result,0).items.map(p=>p.linkNo),[1,4,5]);
  noAddress([file.result,v,first,again]);
  assert.doesNotMatch(JSON.stringify(file.result),/yifu-demo/);
  assert.deepEqual(Object.keys(unzip(erpWorkbook(file.result))).filter(k=>k.startsWith('xl/media/')),[]);
  includeErpPictures(file.result,true);
  const output=unzip(erpWorkbook(file.result));
  assert.equal(Object.keys(output).filter(k=>k.startsWith('xl/media/')).length,1);
  for(const [path,b] of Object.entries(output))if(/\.(xml|rels)$/.test(path))
    assert.doesNotMatch(Buffer.from(b).toString(),/yifu-demo|privateName|tokenValue|url-secret|TargetMode="External"/);
});
test('分批、限流与中止后原位置保持待取，重试只处理未完成部分',async()=>{
  const rows=Array.from({length:503},(_,i)=>['K1','sku'+i,'红',String(i)+'S',site+'/p'+i+'.png'].join(','));
  const {file}=await inspect(Buffer.from([...columns,'主图'].join(',')+'\n'+rows.join('\n')),'csv');
  let calls=0;
  const retry=await use(file,[1],async()=>{calls++;return {issue:'限流',retry:true,slow:true}});
  assert.equal(retry.info.limited,true);assert.equal(calls,3);
  assert.equal(retry.v.pictures.download.pending,500);
  const limit=await use(file,[1],async()=>answer);
  assert.deepEqual([limit.info.done,limit.info.success,limit.v.pictures.download.pending],[500,500,0]);
  assert.deepEqual(limit.v.pictures.sites,[{id:1,host,count:3,retry:3}]);
  const cancel=new AbortController();
  const stop=await use(file,[1],async()=>{cancel.abort();return answer},{signal:cancel.signal});
  assert.ok(stop.info.stopped);assert.equal(stop.info.done,0);
  const out=await use(file,[1],async()=>answer);
  assert.deepEqual([out.info.done,out.v.pictures.bound,out.v.pictures.sites.length],[3,503,0]);
});

test('本机代理仅支持固定静态图片路径，拒绝混合地址、代理认证和未授权跳转',async()=>{
  const host='img.alicdn.com',base='https://'+host,src=base+'/imgextra/i3/7/blue.png';
  const local={HTTPS_PROXY:'http://127.0.0.1:8765'},resolver=async()=>[{address:'198.18.0.8'}];
  let count=0,options;
  const get=async opts=>{options=opts;count++;return response()};
  for(const [target,env,extra=[]] of [
    [src,{}],[src,{HTTPS_PROXY:'http://user:privateName@127.0.0.1:8000'}],
    [src,{HTTPS_PROXY:'http://proxy.company.cn:3128'}],[src,{HTTPS_PROXY:'http://127.0.0.1:80'}],
    [src,{...local,NO_PROXY:'.alicdn.com'}],[src,{...local,no_proxy:'*'}],
    [src+'?item=test',local],[src.replace(host,'sub.'+host),local],[src.replace('/imgextra/','/shop/'),local],
    [src,local,['10.2.3.4']],[src,local,[ipv4]],[src,local,['::1']]
  ]){
    const denied=await requestPicture(target,{env,get,resolver:async()=>[...await resolver(),...extra.map(address=>({address}))]});
    assert.ok(denied.issue);noAddress(denied);
  }
  assert.equal(count,0);
  const [major,minor]=process.versions.node.split('.').map(Number);
  const allowed=await requestPicture(src,{get,resolver,env:local});
  if(!(major===22&&minor>=21||major===24&&minor>=5||major>=25)){
    assert.ok(allowed.issue);assert.equal(count,0);return;
  }
  assert.equal(count,1);assert.deepEqual(allowed.bytes,png);
  assert.equal(options.hostname,host);assert.equal(options.servername,host);assert.equal(options.headers.Host,host);
  assert.ok(options.agent&&options.rejectUnauthorized&&!options.headers.Authorization&&!options.headers.Cookie);
  options.lookup(host,{},err=>assert.ok(err));
  const moved=await requestPicture(src,{env:local,resolver,get:async()=>{count++;return response(302,{location:'/other/path.png'})}});
  assert.match(moved.issue,/跳转/);assert.equal(count,2);
});
test('独立款式图片表只按明确款号建图册，原行、整款多图、无效编号和原图索引互相对应',async()=>{
  const raw=Buffer.from('款号,主图链接,细节图,商品ID\nA01,'+site+'/1.png,'+site+'/2.png,101\nA01,'+site+'/1.png,,102\n,'+site+'/3.png,,103\n104,'+site+'/4.png,,104\n');
  const f=await inspectErpFile('local','csv',raw);
  const v=prepareErpFile(f);
  assert.deepEqual([v.read,v.kept,v.held,v.styleCount,v.pictures.download.blocked],[4,2,2,1,2]);
  assert.equal(f.result.run.report,'ERP-STYLES');
  const calls=[];
  await downloadPictures(f.result,[1],{request:async target=>{
    calls.push(target);return {bytes:sampleImage(calls.length,0).bytes,mime:'image/png'};
  }});
  assert.deepEqual(calls,[site+'/1.png',site+'/2.png']);
  const {pictures:p}=prepareErpFile(f);
  assert.deepEqual([p.embedded,p.bound,p.unique,p.styles,p.skus,p.eligible],[0,3,2,1,0,3]);
  const pg=picturePage(f.result,0);
  assert.ok(pg.items.every(x=>x.style==='A01'&&!x.sku));
  assert.deepEqual(pg.items.map(r=>r.position),['表 1 · 原行 2','表 1 · 原行 2','表 1 · 原行 3']);
  includeErpPictures(f.result,true);
  const bytes=erpWorkbook(f.result),book=XLSX.read(bytes,{type:'buffer'}),files=unzip(bytes);
  assert.equal(book.Sheets.款式清单.A2.v,'A01');
  assert.ok(!book.Sheets.款式清单.A3);
  assert.ok(Object.hasOwn(book.Sheets,'款式图册')&&Object.hasOwn(book.Sheets,'待核明细'));
  assert.match(Buffer.from(files['xl/worksheets/sheet1.xml']).toString(),/款式图册.*A2/);
  assert.equal(Object.keys(files).filter(k=>k.startsWith('xl/media/')).length,2);
  assert.equal(f.result.run.pictures.download.archived,2);
  noAddress(f.result);f.close();
});
test('整理主表要求同品牌、款号分类、款号键与原编号相互印证，不回退到商品 ID 或歧义货号',async()=>{
  const head='整理品牌,品牌,款号归类,款号键或独立商品ID,商品ID,旧原款号,新原款号,货号/款号,商品主图链接';
  const line='甲牌,甲牌,款号,A01,100,A01,A01,A01,'+site+'/1.png';
  const bad=[line.replace('甲牌,甲牌','甲牌,乙牌'),line.replace(',款号,',',商品,'),line.replace(',A01,100',',A02,100'),
    line.replace(',100,A01',',100,A02'),line.replace('A01,A01,A01,','A01,A02,A01,'),line.replaceAll('A01','100')];
  const f=await inspectErpFile('local','csv',Buffer.from([head,line,...bad].join('\n')));
  const v=prepareErpFile(f);
  assert.deepEqual([v.read,v.kept,v.held,v.styleCount,v.pictures.download.blocked],[7,1,6,1,6]);
  assert.deepEqual(f.result.rows,[{款号:'A01'}]);
  assert.equal(v.pictures.sites.length,1);
  const inspect=async rows=>prepareErpFile(await inspectErpFile('local','csv',Buffer.from(rows)));
  for(const raw of [[head,line,line.replaceAll('甲牌','乙牌')].join('\n'),head+',密码\n'+line+',\n',
    '货号,主图\nA01,'+site+'/1.png','商品ID,主图\nA01,'+site+'/1.png',
    '款号,款号,主图\nA01,A02,'+site+'/1.png']){
    assert.ok(!(await inspect(raw)).preview);
  }
  const sanitized=await inspect('款号,主图,客户姓名\nA01,'+site+'/1.png,PRIVATE_NAME');
  assert.deepEqual([sanitized.kept,sanitized.discarded],[1,1]);
  assert.doesNotMatch(JSON.stringify(sanitized),/客户姓名|PRIVATE_NAME/);
  const archived=await inspect('商品ID,品牌,商品主图,商品主图链接,货号/款号\n1,甲牌,,'+site+'/1.png,A\n2,乙牌,,'+site+'/2.png,A');
  assert.deepEqual([archived.styleCount,archived.sheets[0].archiveOnly,archived.held,archived.pictures.download.blocked,archived.pictures.sites.length],[0,true,2,2,0]);
  f.close();
});
