"""生成三表演练。--local-case 使用指定过的五张本地示例原图，保留到本机案例目录。"""
import argparse
import hashlib
import json
import csv
import datetime
from io import StringIO
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile
import xlsxwriter

here = Path(__file__).resolve().parent
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--local-case',action='store_true')
local=parser.parse_args().local_case
target=here.parent/'本地案例' if local else here
code='JK001' if local else '00127'
with ZipFile(target/('多视角' if local else '分开交图示例')/'原图.zip') as z:
    pics = [(name[6:-4], z.read(name)) for name in z.namelist() if name.startswith(code+'_')]
assert len(pics) == 5
if local:
    assert [label for label,_ in pics]==['正反面平铺合图','模特上身多视角01','模特上身多视角02','设计细节图01','设计细节图02']
demo=[]
with xlsxwriter.Workbook(target/'三表练习.xlsx', {'strings_to_urls': False, 'strings_to_formulas': False}) as book:
    book.set_properties({'created':datetime.datetime(2026,9,30)})
    head = book.add_format({'bold':True,'font_color':'white','bg_color':'#212121','valign':'vcenter'})
    for name in ['商品色码', '飞书评审', '退回验货']:
        source=here if name=='退回验货' else here.parents[1]/'数据准备'/'示例'
        with (source/(name+'.csv')).open(encoding='utf-8-sig', newline='') as f:
            data=list(csv.reader(f))
        if local:
            # 模拟评审与验货仅用于练习。两张不同的练习表共享同一款号与同一套色码。
            skus=['JK001-PK-'+s for s in ['S','M','L','XL']]
            if name=='商品色码':
                data[1:]=[[code,sku,'粉色',sku.split('-')[-1]] for sku in skus]
                data.append(data[-1].copy())
            if name=='飞书评审':
                data[1][-1]='胸前图案太抢眼，缩小一点再看。'
                data[2][-1]='小狗刺绣缩小后更干净，保留粉色和立领。'
                for row in data[1:3]: row[0]=code
            if name=='退回验货':
                for row,sku in zip(data[1:],skus): row[2]=sku
            buf=StringIO()
            csv.writer(buf,lineterminator='\n').writerows(data)
            demo.append({'name':name+'.csv','text':buf.getvalue().rstrip('\n')})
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
if local:
    data={'format':'ofz-local-demo/1','sha256':hashlib.sha256((target/'三表练习.xlsx').read_bytes()).hexdigest(),'sheets':demo}
    (target/'三表练习.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
with ZipFile(target/'三表练习.xlsx') as book:
    assert [book.read('xl/media/image%d.png'%i) for i in range(1,6)]==[raw for _,raw in pics]
