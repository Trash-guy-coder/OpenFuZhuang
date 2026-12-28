"""用随附的 AI 生成款图重建本地表格，不读取企业图片。"""
from datetime import datetime
from io import BytesIO
from pathlib import Path
import xlsxwriter
from zipfile import ZipFile

D = Path(__file__).resolve().parent
HEAD = ['款号', '正面平铺图', '背面平铺图', '设计细节图', '模特上身正面', '模特上身背面']


def create(name, pics):
    target = D / name
    wb = xlsxwriter.Workbook(target)
    wb.set_properties({'title': '灵策 Galaxy · 品牌款式图', 'author': 'Galaxy', 'created': datetime(2026, 1, 1)})
    sh = wb.add_worksheet('款式图片')
    sh.hide_gridlines(2)
    sh.freeze_panes(1, 1)
    sh.set_zoom(90)
    sh.set_tab_color('#066C59')
    sh.set_row(0, 36)
    head = wb.add_format({'font_name': '微软雅黑', 'font_color': '#FFFFFF', 'bg_color': '#075949',
                          'bold': 1, 'align': 'center', 'valign': 'vcenter', 'font_size': 12})
    sh.write_row(0, 0, HEAD, head)
    for i, label in enumerate(HEAD):
        sh.write_comment(0, i, ('同款一行，复制 ERP 的原始文本款号，保留前导零。' if not i else
                         f'只放{label}。本练习用五列。每款最多 6 张，不必填满。可放本地图片，或填写本地图片文件名。'),
                         {'author': 'Galaxy', 'width': 270, 'height': 84})
    for i in range(len(HEAD)):
        col = wb.add_format({'num_format': '@', 'font_name': '微软雅黑', 'align': 'center', 'valign': 'vcenter',
                             'font_color': '#18493D', 'bg_color': '#ECF5EE' if not i else '#FFFFFF',
                             'border': 1, 'border_color': '#DFE6E3', 'text_wrap': True})
        sh.set_column(i, i, 24 if not i else 22, col)
    sh.set_default_row(141)
    sh.set_landscape()
    sh.fit_to_pages(1, 0)
    sh.repeat_rows(0)
    sh.set_footer('&L灵策 Galaxy&R每款一行，最多 6 张，不必填满')
    if pics:
        sh.write_string(1, 0, '00127')
        sh.write_string(2, 0, '00082')
        # 示例用浮动图，保留旧版表格软件也能看到的示意图。单元格图由独立混合样本验证。
        for i, buf in enumerate(pics):
            r, c = (1, i + 1) if i < 5 else (2, 5)
            sh.insert_image(r, c, f'pic{i}.png', {'image_data': BytesIO(buf), 'x_scale': 132/384, 'y_scale': 132/384,
                            'x_offset': 13, 'y_offset': 28, 'object_position': 1, 'description': HEAD[c] + '示意图'})
    wb.close()
    with ZipFile(target) as z:
        assert z.testzip() is None
    print(name, target.stat().st_size)


def separate():
    folder = D / '分开交图示例'
    folder.mkdir(exist_ok=True)
    with xlsxwriter.Workbook(folder / '商品色码.xlsx') as wb:
        sheet = wb.add_worksheet('商品色码')
        wb.set_properties({'author': 'Galaxy', 'created': datetime(2026, 1, 1)})
        sheet.set_column(0, 3, 22, wb.add_format({'num_format': '@', 'align': 'center'}))
        sheet.set_row(0, 26)
        sheet.write_row(0, 0, ['款号', 'SKU编码', '颜色', '尺码'],
                        wb.add_format({'bold': True, 'bg_color': '#075949', 'font_color': 'white',
                                       'align': 'center', 'valign': 'vcenter'}))
        for n, (style, color, size) in enumerate([('00127', '松绿', 'M'), ('00127', '松绿', 'L'),
                                                ('00082', '陶红', 'M'), ('00082', '陶红', 'L')], 1):
            sheet.write_row(n, 0, [style, style + '00' + str(n), color, size])


if __name__ == '__main__':
    names = [f'00127_{title}.png' for title in HEAD[1:]] + ['00082_模特上身背面.png']
    with ZipFile(D / '分开交图示例' / '原图.zip') as archive:
        images = [archive.read(name) for name in names]
    create('款图练习.xlsx', images)
    separate()
