"""离线重建向量参照，只使用公开模型和自写短语。依赖见模型说明。"""
from pathlib import Path
import hashlib, json, sys, unicodedata, re
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer
here=Path(__file__).resolve().parent
source=Path(sys.argv[1])
def check(file,sha):
    assert hashlib.sha256(file.read_bytes()).hexdigest()==sha, file
    return str(file)
tok=Tokenizer.from_file(check(source/'ctok.json','f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd'))
opts=ort.SessionOptions()
opts.intra_op_num_threads=1
opts.inter_op_num_threads=1
def session(path):
    return ort.InferenceSession(path,sess_options=opts,providers=['CPUExecutionProvider'])
text=session(check(source/'text.onnx','73baab855d406190da9faa498cfedf65f15cf309f4cc7385b7b032e6d08e5c3a'))
bge=session(check(here/'zh.onnx','15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc'))
vocab={v:i for i,v in enumerate((here/'vocab.txt').read_text('utf8').strip().split('\n'))}
def norm(a):
    return a/max(np.linalg.norm(a),1e-10)
def encode_clip(s):
    t=tok.encode(s).ids
    return norm(text.run(None,{'input_ids':np.array([t],dtype=np.int64)})[0][0])
def encode_bge(s):
    t=[101]
    for word in re.findall('[a-z0-9]+|[^\\s]',unicodedata.normalize('NFKC',s).lower()):
        i=0
        while i<len(word):
            j=len(word)
            while j>i and ('##' if i else '')+word[i:j] not in vocab:
                j-=1
            if i==j:
                t.append(100)
                break
            t.append(vocab[('##' if i else '')+word[i:j]])
            i=j
    ids=np.array([t[:47]+[102]],dtype=np.int64)
    return norm(bge.run(None,{'input_ids':ids,'attention_mask':np.ones_like(ids),'token_type_ids':np.zeros_like(ids)})[0][0,0])
def quant(x):
    return np.rint(norm(x)*10000).astype(int).tolist()
prompts=[
    ['a fashion catalog front view of a garment laid flat on white', 'the front side of a piece of clothing photographed flat without a person','a flat lay of the front of a shirt or dress showing the collar and buttons', 'product photo of the front of clothing isolated on white background'],
    ['a fashion catalog back view of a garment laid flat on white','the rear side of a piece of clothing photographed flat without a person','a flat lay showing the back of a shirt or dress','product photo of the back side of clothing isolated on white background'],
    ['a macro close-up of clothing design details like stitching on a pocket and a button placket','a garment detail photograph of buttons, embroidery, decorative seams, pleats or a zipper','a cropped close up of the collar, sleeve cuff or hem of a piece of clothing','a fashion product detail showing only part of a garment, its print and fabric construction'],
    ['a fashion model wearing an outfit facing the camera front view','a clothing catalog photo of a person wearing clothes from the front','a front view of clothes on a model facing forward, standing in a studio','a person looking towards the camera modeling clothing, front of the outfit'],
    ['a fashion model wearing an outfit facing away from the camera, rear view','a clothing catalog photo of a person wearing clothes seen from behind','a back view of the clothes on a model with their back to the camera','the back of a person modeling clothing, facing away, showing the back of the outfit'],
    ['front and back views of one piece of clothing laid flat together in one image','two views of the same garment side by side, front and back on a plain background','a comparison photo of both sides of a jacket, front and rear without a person','a fashion product flat lay showing both the front and back of the same garment'],
    ['a profile of a fashion model wearing clothing seen from the side','a side view of a person modeling an outfit standing sideways','fashion catalog model wearing a jacket in three quarter side view','the side of the clothes on a standing person'],
    ['a clothing catalog model wearing an outfit','one or more views of a model showing how clothes fit','a fashion lookbook outfit worn on a person'],
    ['a piece of clothing laid flat with no person','a flat lay product photograph of clothing on a clean background','a garment photographed alone on a plain surface'],
    ['an unrelated picture without clothes','a screenshot of text or an advertisement','a landscape or an abstract background','an empty scene with no product']
]
kinds=['a collared button down shirt','a short sleeve t-shirt','a sweater or cardigan','a jacket','a long coat','a dress','a skirt','a pair of pants or jeans','a pair of shorts','a hoodie or sweatshirt','a sleeveless tank top','an accessory, handbag or shoes']
gloss={
'款号':'款式编号 品款货号 原款代码 款式主码 大货款号 母款编号',
'SKU编码':'单品编号 商品条目编码 色码货号 唯一单件代码 规格编码 sku编码 子货号',
'颜色':'颜色名称 色名 色彩 商品花色 色别 货品配色',
'尺码':'尺寸规格 大小码数 尺寸号 销售尺码 服装尺号',
'款名':'货品名称 商品标题 款式品名 商品全称 宝贝名称',
'品类':'服装类别 产品分类 商品类目 款式分类',
'开发号':'设计稿编号 研发款代号 开发编码',
'版次':'版本 样衣第几版 修改轮次 稿次',
'评审时间':'设计评审日期 审稿时间 过版日期 评款时间',
'结果':'审核结论 评审是否通过 是否入选 审批状态 结果判定',
'原因':'评审原因 审核意见 过款理由 评语 原因说明',
'快照时间':'库存统计时间 盘存时点 截数时间 盘点日期',
'库存量':'库存数量 实物在库数量 仓内结存 实际存量',
'可售量':'可出售库存 可用量 可卖数量',
'仓代号':'仓库编号 库房标识 仓库编码',
'货主代号':'所属货主编码 货主编号',
'检验批':'检验批号 质检批次 验货批号',
'实退量':'实际退回件数 退货到仓数量',
'实检量':'实际质检数量 验货件数',
'可复架量':'可以再次上架数量 可重新销售件数',
'店铺':'门店编号 店铺名称 店号 商店编码',
'业务日':'交易日期 统计日期 业务日期 数据日期',
'商品代号':'平台商品编号 商品ID 链接编号 宝贝ID',
'来源':'所属平台 来源系统 渠道名称',
'来源编号':'原系统编号 外部商品编号 平台货品ID',
'生效日':'生效开始日期 启用日期 起始日',
'失效日':'失效日期 截止日期 终止日',
'件数':'销售件数 售卖商品件数 销量',
'金额':'销售金额 金额元 交易金额',
'统计口径':'统计口径 指标定义 业务口径',
'采购单号':'采购订单编号 采购单据号',
'供方代号':'供应商代号 合作工厂编号 供货厂家编码',
'订量':'采购数量 订购件数 订货量',
'首诺日':'首次承诺交期 最初答应交货日期',
'预计日':'预计交付日 预计到货日期',
'单位':'计量单位 数量单位',
'开始时间':'开始时间 起始时刻',
'结束时间':'结束时间 截止时刻',
'账号代号':'直播账号代号 账号标识',
'场次号':'直播间场次编号 直播场ID',
'尺码体系':'尺码标准 尺码体系',
'波段':'上市波段 上新批次',
'不使用':'备注 其他 图片 不明字段 说明 未命名 负责人 序号 记录行号 质量状态 备注内容'
}
def mean(items,f):return quant(np.mean([f(p) for p in items],axis=0))
fields={k:[quant(encode_bge(k)),mean(v.split(' '),encode_bge)] for k,v in gloss.items()}
result={'version':3,'viewNames':['正面平铺图','背面平铺图','设计细节图','模特上身正面','模特上身背面','正反面平铺合图','模特上身侧面','模特上身多视角','平铺图'],'views':[mean(ps,encode_clip) for ps in prompts],
        'categories':[mean(['a flat lay product photograph of '+k,'a fashion model wearing '+k,'a clothing catalog photograph of '+k],encode_clip) for k in kinds],
        'names':['衬衫','T 恤','针织衫','夹克','大衣','连衣裙','半身裙','长裤','短裤','卫衣','背心','配件或鞋包'],'fields':fields}
(here/'参照.json').write_text(json.dumps(result,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8',newline='\n')
print(len(fields),'种字段语义，以及视角和品类参照已重建')
