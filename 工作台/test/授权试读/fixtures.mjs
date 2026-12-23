// 测试专用。生产入口不导入此文件。
export const trialLinks={
  feishu:{address:'https://demo.feishu.cn/base/Example101?table=tblA&view=vewA'},
  dingtalk:{address:'DemoBase',sheet:'DemoSheet'},
  wecom:{address:'s3_demo',sheet:'退回验货'}
};
export const isData=a=>a[1]==='POST'||a[1]==='record'||a[1]==='records';
export function simulated(sheets,options={}){
  const calls=[];
  return {
    calls,providers:()=>Object.fromEntries(Object.keys(sheets).map(s=>[s,{installed:true}])),
    wecomStatus:async()=> 'authorized',
    login:async()=>true,
    async read(source,args,signal){
      signal?.throwIfAborted();
      const data=isData(args);
      calls.push({source,data});
      const [head,...rows]=sheets[source].rows;
      const fields=head.map((name,i)=>({field_id:'f'+i,field_name:name,type:1}));
      if(!data){
        if(source==='feishu')return {code:0,data:{has_more:false,items:fields}};
        if(source==='dingtalk')return {ok:true,data:{fields:head.map((name,i)=>({fieldId:'f'+i,name}))}};
        return {errcode:0,has_more:false,fields:head.map((field_title,i)=>({field_title,field_id:'f'+i}))};
      }
      const start=source==='feishu'?Number(JSON.parse(args[args.indexOf('--params')+1]).page_token||0):
        source==='dingtalk'?args.includes('--cursor')?Number(args.at(-1)):0:Number(JSON.parse(args.at(-1)).cursor||0);
      if(options.reverse)rows.reverse();
      const page=rows.slice(start,start+100),next=start+page.length,more=next<rows.length;
      const cells=(row,byID)=>Object.fromEntries(row.map((x,i)=>[byID?'f'+i:head[i],x]));
      const id=i=>'DemoRecord'+(i+start);
      if(source==='feishu')return {code:0,data:{has_more:more,total:rows.length,...(more?{page_token:String(next)}:{}),
        items:page.map((row,i)=>({record_id:id(i),fields:cells(row,false)}))}};
      if(source==='dingtalk')return {ok:true,data:{totalCount:rows.length,nextCursor:more?String(next):'',
        records:page.map((row,i)=>({recordId:id(i),cells:cells(row,true)}))}};
      return {errcode:0,total:rows.length,has_more:more,...(more?{next_cursor:String(next)}:{}),
        records:page.map((row,i)=>({record_id:id(i),values:cells(row,false)}))};
    }
  };
}
