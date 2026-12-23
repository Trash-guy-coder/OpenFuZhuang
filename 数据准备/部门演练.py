"""生成部门导出演练工作簿。均为虚构数据，按公开字段和常见企业自建表编排。"""
from datetime import datetime
from pathlib import Path
from unicodedata import east_asian_width
import xlsxwriter

DEST = Path(__file__).resolve().parent / '示例' / '部门演练'
DEST.mkdir(parents=True, exist_ok=True)


def book(name):
    global wb
    wb = xlsxwriter.Workbook(DEST / (name+'.xlsx'), dict(strings_to_numbers=False, strings_to_urls=False,
                                                       strings_to_formulas=False))
    wb.set_properties(dict(author='OpenFuZhuang', title=name+' · 虚构演练', created=datetime(2026, 12, 23)))


def tab(name, header, data, sub=None):
    top=header.split('|')
    a=wb.add_worksheet(name)
    a.hide_gridlines(2)
    a.set_landscape()
    a.fit_to_pages(1, 0)
    color='#144F49' if not sub else '#36496C'
    a.set_tab_color(color)

    def style(**kwargs):
        return wb.add_format(dict(font_name='Microsoft YaHei',font_size=10,valign='vcenter',indent=1,**kwargs))

    banner=style(font_color=color,bg_color='#E8F2ED',bold=True)
    bar=style(font_color='#FFFFFF',bg_color=color,bold=True)
    text=style(font_color='#192F32',bg_color='#F1F5F6',num_format='@')
    number=style(font_color='#192F32',bg_color='#F1F5F6')
    a.merge_range(0,0,0,len(top)-1,name+'    /    虚构演练 · 请勿交作业务数据',banner)
    a.set_row(0,36)
    a.set_row(1,32)
    a.write_row(1,0,top,bar)
    start=2
    if sub:
        # 模拟财务系统导出的双层借贷表头，不填无业务含义的空格。
        for j in [4,6,8]:
            a.merge_range(1,j,1,j+1,top[j],bar)
        a.write_row(2,0,sub.split('|'),bar)
        a.set_row(2,28)
        start=3
    for j,h in enumerate(top):
        width=max(sum(2 if east_asian_width(c) in 'WF' else 1 for c in str(t)) for t in [h]+[v[j] for v in data])
        a.set_column(j,j,max(18,width+7))
    for i,values in enumerate(data,start):
        assert len(values)==len(top),name
        a.set_row(i,31)
        for j,v in enumerate(values):
            a.write(i,j,v,text if isinstance(v,str) else number)
    a.freeze_panes(start,1)
    if not sub:
        a.autofilter(start-1,0,start-1+len(data),len(top)-1)


book('01_业务部门演练')
tab('商品色码','款式编码|商品编码|颜色|尺码',[
    ['00127','00127-P-S','粉色','S'],['00127','00127-P-M','粉色','M'],['00127','00127-P-L','粉色','L']])
tab('平台对照','来源|店铺|来源编号|款号|生效日期',[['京东','Shop01','100000000000000027','00127','2026-03-01']])
tab('供需预测','预测月份|款式编码|计划版本|预测需求件数|计划供应量(件)|期初可用件数',[
    ['2026-09','00127','V2',270,240,40]])
tab('里程碑','项目编码|工作项ID|工作项状态|计划完成日期|实际完成日',[
    ['Plan01','H002','已完成','2026-05-22','2026-05-21']])
tab('同步日志','任务ID|运行实例ID|读取记录数|写入记录数|异常行数|跳过行数|同步模式|运行状态',[
    ['Sync01','Run0806',320,315,0,5,'一对一','成功']])
tab('会员经营','店铺名称|统计日期|新增会员人数|成交会员人数|会员分组',[['Shop01','2026-09-08',6,9,'普通']])
tab('分仓库存','货主编号|warehouse_no|spec_no|库存时间|stock_num|库存单位|available_num|stock_lock_num',[
    ['A','W01','00127-P-S','2026-09-08 18:00:00',25,'件',21,4]])
tab('调拨商品','调拨单编号|调出仓库编号|调入仓库编号|商家编码|申请调拨数量|实际调出数量|实际调入数量',[
    ['TR0001','W01','W02','00127-P-S',3,3,3]])
tab('调拨单头','code|outWarehouseName|inWarehouseName|outNum|actualOutNum|inNum|status',[
    ['TR0002','一仓','二仓',32,30,30,'已收货']])
tab('多地点库存','Handle|Title|Option1 Value|Option2 Value|SKU|Location|Bin name|Incoming (not editable)|Unavailable (not editable)|Committed (not editable)|Available (not editable)|On hand (current)|On hand (new)',[
    ['coat-a','Coat','Pink','S','SHOP-P-S','Outlet-A','A02',10,2,4,13,19,23]])
tab('原币销售','Day|Shop|Market|Product variant SKU|Currency|Gross sales|Discounts|Sales reversals|Net sales|Net items sold',[
    ['2026-09-09','Shop02','SG','SHOP-P-S','SGD',105.6,-3.5,-12.1,90,2]])
tab('波段企划','商品季节|上市波段|商品品类|企划款数|计划订货量(件)|已订件数',[['26秋','W3','夹克',8,480,300]])
tab('订货分码','订货单编号|款式编码|颜色名称|门店代号|S|M|L|合计数量',[['D0003','00127','粉色','Store3',3,0,2,5]])
tab('设计企划','企划单号|商品季节|系列主题|商品品类|色号|花型编号',[['Design07','26秋','雾色','夹克','PK03','EM010']])
tab('设计过稿','款号|稿版|过稿时间|评审结果|通过原因|不通过原因',[
    ['00127','V1','2026-04-28 15:00:00','不通过','','领高影响活动，需降低。'],
    ['00127','V2','2026-05-03 10:00:00','通过','领口更利落，保留胸前刺绣。','']])
tab('产前样','打样单编号|样衣版次|样衣类型|样衣数量|款号|样板状态|实际回样日|封样日',[
    ['SM001','V2','产前样',1,'00127','已确认','2026-05-19','2026-05-21']])
tab('放码档差','纸样编号|纸样版本|尺寸部位|基准码|放码尺码|放码档差|尺寸单位|基码尺寸|目标尺寸|款号',[
    ['PAT05','V2','衣长','M','S',-1.5,'cm',58,56.5,'00127']])
tab('备料需求','计划批号|物料编码|需求日期|物料需求量|需求单位|款号|净需求量',[
    ['MRP02','MAT08','2026-06-07',72.8,'米','00127',52.8]])
tab('委外进度','生产订单|物料编码|计划生产数量|完工数量|计划开工日期|计划完工日期|合格品入库数量|不合格品入库数量|工厂编码|款式编码',[
    ['MO008','FG03',240,240,'2026-06-20','2026-07-20',240,0,'Sup07','00127']])
tab('成品质检','检验单编号|检验类型|物料编码|检验数量|合格数|不合格数|样本量|样本不合格数|检验日期|款式编码',[
    ['QC006','成品检验','FG03',240,240,0,32,0,'2026-07-19','00127']])
tab('委外报工','单据编码|生产订单|工序号|报工数量|合格数量|不合格数量|工时分钟|报工日|款号',[
    ['RE01','MO008','绣花',240,240,0,180,'2026-07-12','00127']])
tab('门店销退','门店编码|营业日期|商品规格编码|正销数量|退货数量|净销售数量|销售金额|退货金额|净销售金额',[
    ['Store3','2026-09-08','00127-P-S',5,1,4,950,190,760]])
tab('门店净售','店号|销售日期|规格商家编码|净售件数|商品净销售金额',[['Store4','2026-09-09','00127-P-L',-1,-190]])
tab('到店自提','门店编码|日期|配送方式|订单总数|已完成单数|待履约单数|已取消单数',[['Store3','2026-09-08','自提',11,8,2,1]])
tab('服装门店统计','门店名称|统计区间|商品名称|货号|品牌|颜色|尺码|条码|大类|现有库存|销售数量|销售总额',[
    ['Store5','2026-09','练习夹克','Style-001','DemoA','粉色','M','0012300000004','外套',9,3,570]])
tab('商品流量','销售平台|店铺名称|统计日期|商品ID|商品UV|商品PV|商品加购人数|成交买家数',[
    ['京东','Shop01','2026-09-08','100000000000000027',520,670,105,26]])
wb.close()

book('02_财务演练_虚构')
tab('经营指标','考核期间|事业部|考核指标|计量单位|目标数|实绩',[['2026-09','事业部A','售罄率','%','60%','63.8%']])
tab('预算执行','预算组织|会计期间|预算部门|预算项目编码|币别|预算金额|实际执行数',[
    ['OrgA','2026-09','设计','B008','CNY',15000,12543.61]])
tab('科目余额','账簿|会计期间|科目代码|币别|期初余额||本期发生额||期末余额|',[
    ['GL01','2026-09','001201','CNY',100.1,0,15.2,5,110.3,0]],sub='||||借方|贷方|借方|贷方|借方|贷方')
tab('订货预算','商品季节|上市波段|商品品类|币别|OTB预算|已下单金额|可订金额|预算调整',[
    ['26秋','W3','夹克','CNY',93000,60000,35000,2000]])
wb.close()

book('03_人事演练_虚构')
tab('招聘汇总','统计月份|部门名称|招聘职位|新增简历数|参加面试人数|已入职人数|发放录用人数',[
    ['2026-06','技术部','版师',32,8,2,3]])
tab('培训汇总','班次编号|课程编号|部门名称|实到人数|应训人数|通过人数|培训日',[
    ['Class01','Course05','门店',16,18,15,'2026-08-20']])
wb.close()
