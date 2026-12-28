"""生成两批可直接导入的虚构练习。仅使用本项目示意图。"""
from datetime import datetime
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile
import xlsxwriter

here=Path(__file__).resolve().parent
out=here/'跨批练习'
out.mkdir(exist_ok=True)
with ZipFile(here/'分开交图示例'/'原图.zip') as z:
    images={n[:-4]:z.read(n) for n in z.namelist()}

def build(filename,groups):
    path=out/filename
    with xlsxwriter.Workbook(path,{'strings_to_urls':False,'strings_to_formulas':False}) as wb:
        wb.set_properties({'author':'Galaxy','created':datetime(2026,1,1),'title':path.stem+' · 纯虚构练习'})
        head=wb.add_format({'font_name':'微软雅黑','bold':True,'font_size':11,'font_color':'white','bg_color':'#0B5A4B',
                            'valign':'vcenter','align':'center','num_format':'@'})
        labels=[wb.add_format({'font_name':'微软雅黑','font_size':11,'font_color':'#143C36','num_format':'@',
                            'valign':'vcenter','align':'center','bg_color':bg,'bottom':1,'bottom_color':'#DFE8E4'})
                    for bg in ('#FAFCFB','#EFF6F2')]
        for name,cols,lines in groups:
            sh=wb.add_worksheet(name)
            sh.hide_gridlines(2)
            sh.set_tab_color('#187864')
            sh.set_zoom(90)
            sh.set_landscape()
            sh.fit_to_pages(1,1)
            sh.freeze_panes(1,1)
            sh.set_row(0,32)
            sh.set_footer('&L灵策 Galaxy   /   虚构练习&R不与品牌正式资料混用')
            for j,(title,width) in enumerate(cols):
                sh.write_string(0,j,title,head)
                sh.set_column(j,j,width)
            for i,vals in enumerate(lines,1):
                assert len(vals)==len(cols)
                image_row=any(v.startswith('@')for v in vals)
                sh.set_row(i,114 if image_row else 31)
                for j,v in enumerate(vals):
                    fmt=labels[(i-1)%2]
                    if v.startswith('@'):
                        sh.write_blank(i,j,None,fmt)
                        sh.insert_image(i,j,'示意.png',{'image_data':BytesIO(images[v[1:]]),'x_scale':120/384,'y_scale':120/384,
                            'x_offset':9,'y_offset':16,'object_position':1,'description':'虚构服装示意图'})
                    elif v:sh.write_string(i,j,v,fmt)
                    else:sh.write_blank(i,j,None,fmt)
    with ZipFile(path) as z:assert z.testzip() is None
    print(path.name,path.stat().st_size)

build('01_商品评审与款图.xlsx',[
    ('商品色码',[('品款代字',15),('单件货码',15),('销售规格',24),('商品全名',28),('正面平铺图',19),
        ('背面平铺图',19),('设计细节图',19),('模特上身正面',19),('模特上身背面',19)],[
        ['00127','SK01','松绿 / M','云雾条纹翻领衬衫','@00127_正面平铺图','@00127_背面平铺图','@00127_设计细节图','@00127_模特上身正面','@00127_模特上身背面'],
        ['00127','SK02','松绿 / L','云雾条纹翻领衬衫','','','','',''],
        ['00082','SK03','陶红 / M','陶红薄款休闲衬衫','','','','','@00082_模特上身背面']]),
    ('设计评审',[('款号',18),('版次',13),('评审时间',18),('结果',16),('未过原因',44),('通过原因',44)],[
        ['00127','V1','2026-08-05','未过','领口太紧，少了松弛感',''],
        ['00127','V2','2026-08-15','通过','','领口放宽后更适合通勤叠穿']]),
    ('同店换款',[('来源',18),('店铺',16),('来源编号',18),('款号',16),('生效日',20),('失效日',20)],[
        ['电商罗盘','S1','535','00127','2026-08-01','2026-09-01'],
        ['电商罗盘','S1','535','00082','2026-09-01','']])
])
build('02_验货与商品日报.xlsx',[
    ('退回验货',[('仓代号',13),('检验批',14),('SKU编码',16),('实退量',13),('实检量',13),('可复架量',14),
        ('商品标题',34),('颜色',12),('尺码',12),('商品主图',19)],[
        ['W','01','SK01','5','5','3','云雾条纹翻领衬衫','松绿','M',''],
        ['W','02','ERP99','3','3','2','秋季新款云雾条纹翻领衬衫','松绿','L','@00127_正面平铺图']]),
    ('电商罗盘日报',[('店铺',16),('日期',18),('商品ID',18),('成交件数',16),('成交金额(元)',22),('商品标题',32)],[
        ['S1','20260831','535','12','1234.00','云雾条纹翻领衬衫'],
        ['S1','20260901','535','13','1245.00','陶红薄款休闲衬衫'],
        ['S1','20260901','999','2','150.00','陶红薄款休闲衬衫']])
])
