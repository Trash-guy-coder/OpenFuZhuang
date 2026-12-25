// 只把明确的设计分工列当作设计人。创建人、评审人和通用负责人都不参与派单。
export const designDepartment='team8';
export const designReport='DStyle';
export const foldDesign=s=>String(s??'').normalize('NFKC').toLowerCase().replace(/[\s_\-·]/gu,'');
export const designerField=h=>/^(?:主设计师?|主设计人|主设|设计人|设计师|设计者|设计担当|设计负责人|款式设计师?|款式设计人|设计师姓名|设计人姓名|设计人员|设计师代号|设计人代号|设计师名称|设计人员姓名|designer|designername|designedby|leaddesigner)(?:\(姓名\)|\(代号\)|\(主设\))?$/.test(foldDesign(h));
export const styleField=h=>/^(?:款号|erp款号|erp款式编号|erp款式编码|大货款号|正式款号|产品款号|主款号|款式号|款式编号|款式编码|款式代码|stylecode|styleno\.?|stylenumber|styleid)$/.test(foldDesign(h));
export const devField=h=>/^(?:开发号|开发款号|设计款号|开发编号|独立开发号|开发编码|款式开发号|设计编号|开发款编号|developmentno|developmentcode)$/.test(foldDesign(h));
export const tagField=h=>/^(?:款式标签|款式特征|商品特征|款式特征标签|款式打标|stylefeatures|styletags?)(?:\(可?多选\))?$/.test(foldDesign(h));
export const designPersonType=(source,kind)=>source==='feishu'&&String(kind)==='11'||
  /^(?:fieldtype)?(?:person|people|user|users|member|members|personnel|contact|contacts|employee|userselect|personselect|multiuser|userlist|collaborator|collaborators)$/.test(foldDesign(kind));
// 从平台人员对象只取白名单内的显示名。绝不把 ID、邮箱、头像或整个对象拼进显示名。
export function designerValues(raw,{person=false,observe}={}){
  const values=[];
  function take(v,depth){
    if(v==null||v==='')return;
    if(depth>4||values.length>=16){values.push(null);return}
    if(Array.isArray(v)){
      if(v.length>16){values.push(null);return}
      for(const item of v)take(item,depth+1);
    }else if(typeof v==='string')values.push(person?null:v);
    else if(typeof v==='object'){
      const name=v.displayName??v.display_name??v.name??v.userName??v.user_name??v.text??v.label;
      if(typeof name==='string'){
        if(person)observe?.(name,v.open_id??v.openId??v.user_id??v.userId??v.userid??v.id);
        values.push(name);
      }
      else if(Array.isArray(v.users??v.members??v.value)||typeof v.value==='object'||typeof v.value==='string'&&Object.keys(v).length===1)
        take(v.users??v.members??v.value,depth+1);
      else values.push(null);
    }else values.push(null);
  }
  take(raw,0);return values;
}

const photo=/^(?:(?:款式|款|设计|服装|产品|商品|样衣|样品|开发|参考|实拍|主|正面|背面|细节|效果|平面|工艺|原|上身|搭配|模特|正反面|面料|成衣|线稿|手绘|拍摄|色卡|款号|款色){0,3}(?:图|照片|图稿|图片|图像|附件|图集|图纸|款照)|设计稿|手稿|image|photo|picture|images|photos)(?:\d{1,2}|[一二三四五六七八九]|\(附件\))?$/i;
export const pictureColumn=name=>photo.test(foldDesign(name));
export const pictureAttachment=a=>pictureColumn(a.column)&&(a.name==='未命名附件'||!a.name.includes('.')||/\.(?:jpe?g|png|bmp|webp|gif)$/i.test(a.name));
