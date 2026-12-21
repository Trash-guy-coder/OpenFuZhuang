"""三表演练仅用仓库内的虚构记录和自绘图。"""
import csv
import datetime
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile
import xlsxwriter

here = Path(__file__).resolve().parent
with ZipFile(here/'分开交图示例'/'原图.zip') as z:
    pics = [(name[6:-4], z.read(name)) for name in z.namelist() if name.startswith('00127_')]
assert len(pics) == 5
with xlsxwriter.Workbook(here/'三表练习.xlsx', {'strings_to_urls': False, 'strings_to_formulas': False}) as book:
    book.set_properties({'created':datetime.datetime(2026,9,30)})
    head = book.add_format({'bold':True,'font_color':'white','bg_color':'#212121','valign':'vcenter'})
    for name in ['商品色码', '飞书评审', '退回验货']:
        source=here if name=='退回验货' else here.parents[1]/'数据准备'/'示例'
        with (source/(name+'.csv')).open(encoding='utf-8-sig', newline='') as f:
            data=list(csv.reader(f))
        tab=book.add_worksheet(name)
        tab.freeze_panes(1,1)
        first=len(data[0])
        if name=='商品色码':
            data[0].extend([v for v,_ in pics])
            tab.set_row_pixels(1,134)
            for j,(label,raw) in enumerate(pics,first):
                w,h=int.from_bytes(raw[16:20],'big'),int.from_bytes(raw[20:24],'big')
                factor=120/max(w,h)
                tab.insert_image(1,j,label+'.png',{'image_data':BytesIO(raw),'object_position':1,
                    'x_scale':factor,'y_scale':factor,'x_offset':6,'y_offset':5})
        tab.set_column(0,len(data[0])-1,23)
        tab.set_row(0,24)
        for i,r in enumerate(data):
            tab.write_row(i,0,r,head if not i else None)
