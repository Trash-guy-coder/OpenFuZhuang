// 仅在测试中使用。所有账号、名称和消息号为虚构值，不启动官方客户端。
import {readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {platformMessenger,senderScopes} from './design-platform.mjs';
import {readTask} from './design-workbooks.mjs';
export const form=Buffer.from('款号,设计人,款名,款式标签,颜色\nJ01,小青,短外套,,蓝\nJ01,小青,短外套,,白\nP01,阿禾,直筒裤,,黑\nT01,未参与,条纹衫,,灰\nT02,,卫衣,,绿\nT03,小青,针织衫,质感款,白\n');
export function mockDelivery(options={}){
  const state={logged:true,enabled:true,account:'A',ack:'ok',...options};
  const calls=[],files=[],sent=[],directory=[];
  const members=[
    {key:'qing',name:'小青',detail:'设计一组'},
    {key:'ahe',name:'阿禾',detail:'设计二组'},
    {key:'other',name:'未参与',detail:'设计二组'}
  ];
  let last;
  function people(source){
    return members.map(p=>source==='feishu'?
      {open_id:'ou_'+p.key,localized_name:p.name,department:p.detail,is_activated:true,is_cross_tenant:false,email:'hidden@example.invalid'}:
      source==='dingtalk'?{userId:'staff_'+p.key,name:p.name,title:p.detail,openDingTalkId:'ding_'+p.key}:
      {chat_type:'single',chat_id:'peer_'+p.key,chat_name:p.name+' (Demo)'});
  }
  async function capture(source,cwd,file){
    if(!file.startsWith('./')||!/^\.\/设计人\d+_待打标\.xlsx$/.test(file))throw Error('unexpected file');
    const names=await readdir(cwd);
    if(names.length!==1||names[0]!==file.slice(2))throw Error('unexpected directory');
    const bytes=await readFile(join(cwd,file)),task=await readTask(bytes);
    last={source,cwd,file,task,bytes};files.push(last);
  }
  const api=platformMessenger({
    enabled:()=>state.enabled,
    async authorize(source,signal,onLink,onQr){
      calls.push([source,'authorize']);
      if(source==='wecom')onQr(Array(29).fill('01'.repeat(14)+'0'));
      await new Promise(r=>setTimeout(r,state.delay??20));
      signal.throwIfAborted();
      if(!state.deny)state.logged=true;
    },
    async execute(source,args,{signal,cwd}){
      signal.throwIfAborted();const op=args.slice(0,2).join(' ');calls.push([source,op,args]);
      if(state.rejectOp===op)throw Error('hidden@example.invalid');
      if(op==='auth status'){
        if(source==='feishu')return {brand:'feishu',appId:'fakeApp',identity:'user',verified:true,identities:{user:{
          available:true,userName:'演练经理',openId:'ou_actor'+state.account,scope:state.logged?senderScopes:['base:field:read']
        }}};
        return {authenticated:state.logged,profile:{corpId:'corp'+state.account,corpName:'演练企业',userName:'演练经理',userId:'0001'}};
      }
      if(op==='auth show')return state.logged?'authorized':'unauthorized';
      if(op==='identity whoami')return {errcode:0,extra_identity_context:'internal bot '+state.account};
      if(op==='contact +search-user'){
        const query=args[args.indexOf('--query')+1];directory.push(query);
        const users=people(source);
        return source==='feishu'?{ok:true,identity:'user',data:{users,has_more:false}}:
          {success:true,data:{users,count:users.length}};
      }
      if(op==='message aibot'&&args[2]==='sessions')return {errcode:0,sessions:[
        {chat_id:'group_qing',chat_type:'group',chat_name:'小青'},...people(source)
      ]};
      if(op==='media upload'){
        const media=JSON.parse(args.at(-1));
        if(media.type!=='file')throw Error('unexpected upload');
        await capture(source,cwd,media.file_path);
        if(state.switchOnUpload)state.account='switch';
        return {errcode:0,media_id:'media_example'};
      }
      if(op==='chat message'&&args[2]==='query-send-status')return {success:true,data:{openMessageId:'delivery_dt',deliveryStatus:'delivered'}};
      const option=name=>args[args.indexOf(name)+1];
      let dst;
      if(op==='im +messages-send'||op==='chat +messages-send'){
        await capture(source,cwd,option('--file'));
        dst=source==='feishu'?option('--user-id'):option('--open-dingtalk-id');
      }else if(op==='message aibot'&&args[2]==='send'){
        const body=JSON.parse(args.at(-1));dst=body.chat_id;
        if(body.file.media_id!=='media_example'||body.msg_type!=='file')throw Error('unexpected media');
      }else throw Error('unrecognized '+op);
      sent.push({...last,dst});await state.onSend?.(last);
      if(state.ack==='error')throw Error('network example');
      if(state.ack==='unknown')return {success:false,errcode:100};
      if(state.ack==='pending')return {success:true,data:{openTaskId:'synthetic_task'}};
      return source==='feishu'?{ok:true,identity:'user',data:{message_id:'om_fake'}}:
        source==='dingtalk'?{success:true,data:{openMessageId:'message_demo'}}:{errcode:0,success:true};
    }
  });
  return {api,state,calls,files,sent,members,directory};
}
