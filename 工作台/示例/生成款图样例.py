"""仅用于重建本地测试附件。用 SVG 绘制自有服装示意，不含真人和企业素材。"""
from datetime import datetime
from io import BytesIO
from pathlib import Path
from playwright.sync_api import sync_playwright
import xlsxwriter
from zipfile import ZipFile, ZipInfo, ZIP_STORED

D = Path(__file__).resolve().parent
HEAD = ['款号', '正面平铺图', '背面平铺图', '设计细节图', '模特上身正面', '模特上身背面']


def detail():
    # 与松绿条纹衬衫一致的门襟、四孔扣、胸袋和双行明线特写，单独绘制细节。
    buttons=''.join(f'''<g transform="translate(66 {y})">
      <rect x="-4" y="-23" width="8" height="46" rx="4" fill="#367568" stroke="#e2eee4" stroke-width="1.5"/>
      <circle cx="1.8" cy="2.8" r="17" fill="#143d39" opacity=".23"/>
      <circle r="16" fill="#f8f8ec" stroke="#425f59" stroke-width="1.6"/>
      <circle r="12" fill="#f1f0e3" stroke="#ced0c1"/>
      <g fill="#264f47"><circle cx="-4" cy="-4" r="2.6"/><circle cx="4" cy="-4" r="2.6"/>
      <circle cx="-4" cy="4" r="2.6"/><circle cx="4" cy="4" r="2.6"/></g>
      <path d="M-4 -4L4 4M-4 4L4 -4" stroke="#75a89b" stroke-width="2.4"/></g>'''for y in [55,233])
    return f'''<!doctype html><style>*{{margin:0}}</style><svg width="480" height="600" viewBox="0 0 240 300">
      <defs><pattern id="stripe" width="18" height="18" patternUnits="userSpaceOnUse">
      <rect width="18" height="18" fill="#83beb0"/><path d="M3 0V18" stroke="#e4f2eb" stroke-width="3.5"/>
      <path d="M7 0V18" stroke="#548c80" opacity=".6"/></pattern>
      <pattern id="weave" width="3" height="3" patternUnits="userSpaceOnUse">
      <path d="M0 0H3" stroke="#275749" stroke-width=".7"/></pattern></defs>
      <rect width="240" height="300" fill="url(#stripe)"/><rect width="240" height="300" fill="url(#weave)" opacity=".24"/>
      <g transform="rotate(-5 120 150)">
      <path d="M52 -15V315H99V-15" fill="#244740" opacity=".2"/>
      <path d="M39 -15V315H92V-15" fill="url(#stripe)" stroke="#1b4444" stroke-width="1.8"/>
      <path d="M44 -15V315M87 -15V315" stroke="#4c796f" stroke-dasharray="3.6 2" stroke-width="1.7"/>
      <path d="M138 72H265V245L204 271L138 245Z" fill="#104335" opacity=".16"/>
      <path d="M135 67H260V239L201 264L135 239Z" fill="url(#stripe)" stroke="#1b4444" stroke-width="1.9"/>
      <path d="M135 67H260V100H135Z" fill="#93cabd" stroke="#1b4444" stroke-width="1.6"/>
      <path d="M140 73H250M140 94H250M140 72V235L201 258L252 236M145 100V231L201 252L252 231"
        fill="none" stroke="#3f7467" stroke-dasharray="4 2" stroke-width="1.6"/>
      <path d="M140 69L155 84M140 72H159" stroke-width="2" stroke="#eff3e4"/>
      {buttons}</g></svg>'''


def swatch(back=False, body=False, warm=False):
    ink = '#1b4444' if not warm else '#713826'
    cloth = '#83beb0' if not warm else '#cb8867'
    trim = '#629c91' if not warm else '#ad6749'
    bg = '#f1f3ee' if not warm else '#f7f0e7'
    shirt = '''<path d="M94 41Q120 35 146 41L154 52L196 67Q207 70 210 91L230 195L205 202L180 115L178 227Q120 243 62 227L60 115L35 202L10 195L30 91Q33 70 44 67L86 52Z" fill="CLOTH"/>
    <path d="M94 41Q120 35 146 41L154 52L196 67Q207 70 210 91L230 195L205 202L180 115L178 227Q120 243 62 227L60 115L35 202L10 195L30 91Q33 70 44 67L86 52Z" fill="url(#stripe)" stroke="none"/>
    <path d="M44 67Q57 76 60 115M196 67Q183 76 180 115M63 221Q120 236 177 221" stroke-width="1.1"/>
    <path d="M10 195L35 202L31 216L7 209ZM230 195L205 202L209 216L233 209Z" fill="TRIM"/>
    <path d="M36 156L39 131M205 156L201 131M62 172L71 213M178 178L172 209" opacity=".38"/>'''
    if back:
        shirt += '''<path fill="TRIM" d="M95 40Q120 35 145 40L152 54Q120 62 88 54Z"/>
        <path d="M57 94Q120 100 183 94M57 90Q120 96 183 90M115 97L112 165M125 97L128 165" stroke-width="1.1"/>
        <path d="M116 59V70Q120 76 124 70V59" fill="TRIM"/>'''
    else:
        shirt += '''<path fill="TRIM" d="M93 41Q120 34 147 41L120 80Z"/>
        <path fill="CLOTH" d="M116 80H124V235H116ZM94 41L86 52L82 83L108 71L120 81ZM146 41L154 52L158 83L132 71L120 81Z"/>
        <path d="M136 101H166V130L151 136L136 130ZM136 107H166" fill="TRIM" stroke-width="1"/>'''
        shirt += ''.join(f'<circle cx="120" cy="{y}" r="1.8" fill="#fff" stroke-width=".8"/>' for y in range(89, 230, 20))
    shirt = shirt.replace('CLOTH', cloth).replace('TRIM', trim)
    figure = ''
    if body:
        figure = '''<path fill="#d8bfa9" d="M110 46H130V68L146 78L120 108L94 78L110 68Z"/>
        <path fill="#374747" d="M75 181H165L174 300H124L120 228L115 300H66Z"/>
        <path fill="#d8bfa9" d="M41 192L38 227L44 236L52 234L51 202ZM199 192L202 227L196 236L188 234L189 202Z"/>'''
        if back:
            figure += '<path fill="#293839" d="M100 39Q101 16 120 16Q139 16 140 39L136 68Q120 77 104 68Z"/>'
            figure += '<path d="M78 214L109 218L106 237L91 241L76 235ZM162 214L131 218L134 237L149 241L164 235Z" stroke="#657375"/>'
        else:
            figure += '''<path fill="#e6d0be" d="M102 36Q103 18 120 19Q137 18 138 36Q135 61 120 61Q105 61 102 36Z"/>
            <path fill="#293839" d="M101 45C95 25 105 15 120 15Q144 15 139 45L130 28Q118 35 103 34Z"/>
            <path d="M78 215L90 206M162 215L150 206M120 208V227" stroke="#73817c"/>'''
        shirt = '<g transform="translate(34 34) scale(.7167 .76)">' + shirt + '</g>'
    else:
        shirt = '<g transform="translate(0 11)">' + shirt + '</g>'
    return f'''<!doctype html><style>*{{margin:0}}</style><svg width="480" height="600" viewBox="0 0 240 300">
    <defs><pattern id="stripe" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M2 0V6" stroke="white" opacity=".45" stroke-width="1"/></pattern></defs>
    <rect width="240" height="300" fill="{bg}"/><g stroke="{ink}" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.35" fill="none">{figure}{shirt}</g></svg>'''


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
            sh.insert_image(r, c, f'pic{i}.png', {'image_data': BytesIO(buf), 'x_scale': .28, 'y_scale': .28,
                            'x_offset': 18, 'y_offset': 9, 'object_position': 1, 'description': HEAD[c] + '示意图'})
    wb.close()
    with ZipFile(target) as z:
        assert z.testzip() is None
    print(name, target.stat().st_size)


def separate(pics):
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
    with ZipFile(folder / '原图.zip', 'w', ZIP_STORED) as z:
        for n, buf in enumerate(pics):
            name = ('00127_' + HEAD[n + 1] if n < 5 else '00082_模特上身背面') + '.png'
            z.writestr(ZipInfo(name, (2026, 1, 1, 0, 0, 0)), buf)


if __name__ == '__main__':
    # 新空表和正反合图示例由「生成多视角案例.py」统一维护。
    with sync_playwright() as play:
        browser = play.chromium.launch(channel='chrome', headless=True)
        page = browser.new_page(viewport={'width': 480, 'height': 600}, offline=True)
        images = []
        for n in range(6):
            page.set_content(detail() if n==2 else swatch(n in (1,4,5), n >= 3, n == 5))
            images.append(page.screenshot())
        browser.close()
    create('款图练习.xlsx', images)
    separate(images)
