// 仅供测试，所有来源、标识、内容均为虚构。禁止调用实际客户端。
import {platforms} from './office-cli.mjs';
import {documentPage} from './ding-documents.mjs';
import {listPage} from './office-choose.mjs';
export const sources=['feishu','dingtalk','wecom'];
export function archiveFixture(){
  const inputs=[
    ['https://demo.feishu.cn/base/TestA?table=tblDemo&view=vewDemo','','https://demo.feishu.cn/docx/demoDocs'],
    ['demoBase','demoTable','https://alidocs.dingtalk.com/i/nodes/demoDocs'],
    ['demoDoc','样衣','https://doc.weixin.qq.com/doc/demoDocs']
  ];
  const input={scope:'DEMO',tables:[...inputs.map(([address,sheet],i)=>({address,sheet,source:sources[i],document:false})),
    ...inputs.map(([,,address],i)=>({address,sheet:'',source:sources[i],document:true}))]};
  const fields=[
    ['款号',1,'text','text'],['颜色',3,'singleSelect','single_select'],['SKU',1,'text','text'],
    ['设计标签',4,'multiSelect','select'],['款式图片',17,'attachment','image'],['商品链接',15,'url','url'],
    ['样衣件数',20,'formula','number'],['说明',1,'text','text'],['负责人',11,'user','user'],
    ['手机',1,'text','text'],['未知列',9999,'unknown','unknown']
  ];
  const rows=[
    [[[{type:'text',text:'A001'}],'藏蓝','001',['落肩','冬款'],[{file_token:'fakeToken',name:'样衣.png',tmp_url:'https://example.test/private'}],
      {text:'商品',link:'https://example.test/?id=001&secret=hidden'}, {value:[0]},'=1+1']],
    [[null,null,'001',[{name:'长袖'}],[{resourceId:'fakeResource',name:'样衣.png'}],{url:'https://example.test/item',name:'原款'},0,'钉钉']],
    [[null,[{text:'藏蓝'}],'001',[{id:'op1',text:'长袖'}],[{title:'样衣.png',imageUrl:'https://wx.qpic.cn/test?key=notSaved'}],
      [{text:'参考',link:'https://example.test/'}],0,'企微']]
  ];
  const calls=[];
  const driver={
    providers:()=>Object.fromEntries(Object.entries(platforms).map(([s,p])=>[s,{...p,installed:true,mode:s==='feishu'?'personal':'cli'}])),
    capabilities:()=>({table:true,media:true,document:true,broader:true,directory:true}),
    async directory(file){
      calls.push([file.source,'directory']);
      const tables=['商品色码','设计图','面辅料'].map((name,i)=>({table_id:'tblFile'+i,name}));
      if(file.source==='feishu')return {ok:true,identity:'user',data:{tables,total:tables.length}};
      if(file.source==='dingtalk')return {ok:true,data:{tables:tables.map(({table_id,name})=>({tableId:table_id,tableName:name}))}};
      return {errcode:0,sheets:[...tables.map(({table_id,name})=>({sheet_id:table_id,title:name,type:'smartsheet'})),{type:'dashboard'}],sheets_count:4};
    },
    connect:async()=>true,
    async read(s,args){
      const i=sources.indexOf(s),meta=['GET','field','fields'].includes(args[1]);
      calls.push([s,meta?'header':'records',args]);
      const data=meta?fields.map((a,n)=>{
        const name=a[0],type=a[i+1],id='fld'+n;
        return i===0?{field_id:id,field_name:name,type}:i===1?{fieldId:id,name,type}:{field_id:id,field_title:name,field_type:type};
      }):rows[i].map((r,j)=>{
        const names=i===1?args[args.indexOf('--field-ids')+1].split(','):JSON.parse(args.at(-1))[i===2?'field_titles':'field_names'];
        const cells=Object.fromEntries(names.map(k=>{
          const n=i===1?Number(k.slice(3)):fields.findIndex(f=>f[0]===k);
          return [k,i===1?{value:r[n]}:r[n]];
        }));
        const id='rec'+j;
        return i===0?{record_id:id,fields:cells}:i===1?{recordId:id,cells}:{record_id:id,values:cells};
      });
      const key=meta?'fields':'records';
      return i===0?{code:0,data:{items:data,has_more:false}}:i===1?{[key]:data,hasMore:false}:{errcode:0,[key]:data,has_more:false};
    },
    async asset(t,file){
      calls.push([t.source,file?'file':'doc']);
      return file?Buffer.from('89504e470d0a1a0a00','hex'):'示例工艺说明\nhttps://example.test/?id=A&token=notSaved';
    }
  };
  return {input,driver,fields,rows,calls};
}
export function choiceFixture(){
  const f=archiveFixture(),{driver,calls,fields,rows}=f;
  const caps=driver.capabilities;
  driver.capabilities=()=>({...caps(),browse:true,wiki:true});
  driver.listBases=async(mode,cursor)=>{
    calls.push(['feishu','list',mode,cursor]);
    const name=mode==='mine'?'我的款式档案':mode==='updated'?'本季开发':'商品档案';
    return {entries:[{id:mode+(cursor?'2':'1'),key:cursor?'demoFileNext':'demoFile',kind:mode==='mine'?'wiki':'base',
      title:cursor?'更多表格':name,date:'2026-09-01'}],next:cursor?'':'nextPage',omitted:0};
  };
  driver.resolveWiki=async key=>{calls.push(['feishu','wiki']);return 'wikiDemoFile'};
  driver.listOfficeFiles=async(source,team,mode,cursor)=>{
    calls.push([source,'list',mode,cursor]);
    const recent=mode==='recent'||mode==='documents',newest=mode==='newest';
    const name=cursor?'更多档案':newest?'新打开的款式表':recent?'商品档案':'部门档案';
    const extra=cursor?'2':newest?'3':'1',more=recent&&!cursor;
    if(source==='dingtalk'&&mode==='documents')return documentPage({success:true,status:'success',error:{},data:{
      nodes:[{nodeId:'demoBase_'+extra,nodeType:'file',extension:'able',name}],hasMore:more,...(more?{nextCursor:'cursorDD'}:{})}});
    if(source==='dingtalk')return listPage(source,mode,{success:true,status:'success',error:{},meta:{},data:{
      bases:[{baseId:'demoBase_'+extra,baseName:name}],returnedCount:1,hasMore:more,...(more?{nextCursor:'cursorDD'}:{})}});
    const row={docid:'demoDoc_'+extra,type:'smartsheet',file_name:name,doc_type:'smartsheet',doc_name:name};
    return listPage(source,mode,{errcode:0,has_more:more,next_cursor:more?'cursorWW':'',
      ...(recent||newest?{files:[{type:'file',id:'notTable',file_name:'不可见的普通文件'},row]}:{docs:[row]})});
  };
  fields.push(['尺码',1,'text','text']);
  rows[0][0][0]=[{type:'text',text:'  A001 '}];
  rows[1][0][0]='  A001 ';rows[1][0][1]={name:'藏蓝'};
  rows[2][0][0]=[{type:'text',text:'  A001 '}];
  for(const group of rows){group[0][11]='M';group.push(structuredClone(group[0]))}
  const read=driver.read;
  driver.read=async(s,args,signal,whole)=>{
    const r=await read(s,args);
    if(['GET','field','fields'].includes(args[1])&&args.join(' ').includes('tblFile1')){
      if(s==='feishu')r.data.items=r.data.items.filter(f=>f.field_name!=='尺码');
      else r.fields=r.fields.filter(f=>(f.name??f.field_title)!=='尺码');
    }
    return r;
  };
  return f;
}
