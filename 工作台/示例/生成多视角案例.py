"""默认只用自绘示意图。--local 接受按约定顺序提供的五张 PNG，原样保留在本机目录。"""
import argparse
from datetime import datetime
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_STORED
import xlsxwriter
from xlsxwriter.image import Image

HERE = Path(__file__).resolve().parent
HEAD = ['款号', '正反面平铺合图', '模特上身多视角 01', '模特上身多视角 02', '设计细节图 01', '设计细节图 02']
MAX_PHOTOS = 6
CODE = 'JK001'
NAMES = [CODE + '_' + x.replace(' ', '') + '.png' for x in HEAD[1:]]


def template_columns(split=False, details=1):
    flat = ['正面平铺图', '背面平铺图'] if split else [HEAD[1]]
    models = [f'模特上身多视角 {n + 1:02d}' for n in range(MAX_PHOTOS - len(flat) - details)]
    return ['款号', *flat, *models, *HEAD[4:4 + details]]


def make_book(target, headers, blobs=()):
    split = headers[1] == '正面平铺图'
    widths = [115 if not i else 313 if name == HEAD[1] else 196 if name.startswith('模特') else 208
              for i, name in enumerate(headers)]
    height = 275
    with xlsxwriter.Workbook(target) as wb:
        wb.set_properties({'title': 'GALAXY  /  款式图片', 'author': 'Galaxy', 'created': datetime(2026, 1, 1)})
        sh = wb.add_worksheet('款式图片')
        sh.hide_gridlines(2)
        sh.freeze_panes(1, 1)
        sh.set_zoom(85)
        sh.set_tab_color('#141414')
        sh.set_row_pixels(0, 48)
        sh.set_default_row(height * .75)
        sh.set_row_pixels(1, height)
        common = {'font_name': '微软雅黑', 'align': 'center', 'valign': 'vcenter', 'font_size': 11}
        head = wb.add_format({**common, 'font_color': '#FFFFFF', 'bg_color': '#111111', 'bold': True})
        sh.write_row(0, 0, headers, head)
        for i, title in enumerate(headers):
            col = wb.add_format({**common, 'num_format': '@', 'bold': not i, 'font_color': '#141414',
                                 'bg_color': '#F6F5F2' if not i else '#FFFFFF',
                                 'border': 1, 'border_color': '#E0DFDC', 'text_wrap': True})
            sh.set_column_pixels(i, i, widths[i], col)
            if not i:
                message = '同款一行。复制 ERP 原款号，保留前导零。无需按颜色和尺码重复交图。每款最多 6 张，不必填满。'
            elif title.startswith('模特'):
                message = '上身图的角度不限。可以放正面和侧面，也可只交一张。编号只表示顺序。'
            elif title.startswith('设计'):
                message = '细节默认 1 张，最多 2 张。拼版按一张算。第二张可用双细节模板。'
            else:
                message = '正反面可放在一张图里，整张只占一个位置。分成两张时请使用分图模板。' if not split else '正面与背面可分列交图。有合图时请使用合图模板。'
            if i:
                message += ' 每款最多 6 张，不必填满。可嵌图，或填本地图片文件名并同时导入原图。'
            sh.write_comment(0, i, message, {'author': 'Galaxy', 'width': 288, 'height': 100})
        sh.set_landscape()
        sh.fit_to_pages(1, 0)
        sh.repeat_rows(0)
        sh.set_footer('&LGALAXY    /    品牌款图&R每款最多 6 张  ·  细节最多 2 张  ·  不必填满')
        if blobs:
            sh.write_string(1, 0, CODE)
            for i, b in enumerate(blobs, 1):
                img = Image(BytesIO(b))
                w, h = img.width * 96 / img.x_dpi, img.height * 96 / img.y_dpi
                s = min((widths[i] - 12) / w, (height - 12) / h)
                sh.insert_image(1, i, NAMES[i-1], {'image_data': BytesIO(b), 'x_scale': s, 'y_scale': s,
                                  'x_offset': round((widths[i] - w * s)/2), 'y_offset': round((height - h * s)/2),
                                  'object_position': 1, 'description': headers[i]})
    with ZipFile(target) as book:
        assert book.testzip() is None
        assert [book.read(n) for n in sorted(book.namelist()) if n.startswith('xl/media/')] == list(blobs)
    print(target.name, target.stat().st_size)


def drawings():
    from playwright.sync_api import sync_playwright
    from 生成款图样例 import swatch, detail
    # 只渲染本项目的自绘技术示意图。没有外部请求。
    # JK001 与松绿 00127、陶红 00082 会在打标演示中同时出现，合图、上身和细节统一用雾蓝配色。
    blue = {
        '#83beb0':'#94b3d2', '#629c91':'#688caf', '#f1f3ee':'#f0f3f7', '#1b4444':'#203950',
        '#99cabc':'#abc5df', '#427469':'#496891', '#93cabd':'#a3c1e0', '#548c80':'#6184a6',
        '#275749':'#284561', '#367568':'#3f5e83', '#75a89b':'#7295bb', '#4c796f':'#486788',
        '#3f7467':'#405d81', '#e4f2eb':'#e6eef8',
    }
    pair = ''.join(swatch(back)[swatch(back).index('<svg'):] for back in (False, True))
    seam = """<svg width="480" height="600" viewBox="0 0 240 300">
    <rect width="240" height="300" fill="#83beb0"/>
    <path d="M0 58H240V235L120 285 0 235Z" stroke="#1b4444" stroke-width="2" fill="#99cabc"/>
    <path d="M0 67H240M0 115H240M0 123H240M0 226L120 276 240 226" stroke="#427469" stroke-width="2"
        stroke-dasharray="7 3" fill="none"/>
    <circle cx="120" cy="93" r="15" fill="white" stroke="#1b4444" stroke-width="2"/>
    <path d="M116 89L124 97M116 97L124 89" stroke="#1b4444" stroke-width="2.5"/></svg>"""
    results = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        page = browser.new_page(offline=True)
        for i, html in enumerate([pair, swatch(False, True), swatch(True, True), detail(), seam]):
            for original, colour in blue.items():
                html = html.replace(original, colour)
            page.set_viewport_size({'width': 480 if i else 960, 'height': 600})
            page.set_content('<style>body{margin:0;display:flex}</style>' + html)
            results.append(page.screenshot())
        browser.close()
    return results


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--local', type=Path, nargs=5, metavar='PNG', help='合图、两张上身图、两张细节图')
    args = ap.parse_args()
    if args.local:
        dest = HERE.parent / '本地案例'
        raw = dest / '多视角'
        blobs = [p.read_bytes() for p in args.local]
    else:
        dest = HERE
        raw = HERE / '多视角'
        blobs = drawings()
        make_book(HERE / '品牌款图模板.xlsx', template_columns())
        make_book(HERE / '合图双细节模板.xlsx', template_columns(details=2))
        make_book(HERE / '分图双细节模板.xlsx', template_columns(split=True, details=2))
        make_book(HERE / '分图模板.xlsx', template_columns(split=True))
    if len(set(blobs)) != 5 or not all(b.startswith(b'\x89PNG\r\n\x1a\n') for b in blobs):
        raise ValueError('请提供五张不同的 PNG 文件')
    raw.mkdir(exist_ok=True, parents=True)
    make_book(dest / '合图与多视角案例.xlsx', HEAD, blobs)
    (raw / '款号清单.csv').write_bytes(('款号\r\n' + CODE + '\r\n').encode('utf-8-sig'))
    with ZipFile(raw / '原图.zip', 'w', ZIP_STORED) as z:
        for name, b in zip(NAMES, blobs):
            z.writestr(ZipInfo(name, (2026, 1, 1, 0, 0, 0)), b)


if __name__ == '__main__':
    main()
