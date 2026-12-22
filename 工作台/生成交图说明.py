"""生成品牌交图单页。默认嵌自绘示例。--local-case 仅在本地案例文件夹写入品牌版本。"""
from base64 import b64encode
from pathlib import Path
from zipfile import ZipFile
from playwright.sync_api import sync_playwright
import argparse

D = Path(__file__).resolve().parent
cli = argparse.ArgumentParser()
cli.add_argument('--local-case', action='store_true')
local = cli.parse_args().local_case
folder = D / ('本地案例' if local else '示例')
target = (folder if local else D) / '品牌交图说明.pdf'
with ZipFile(folder / '合图与多视角案例.xlsx') as z:
    photos = [b64encode(z.read(f'xl/media/image{i}.png')).decode('ascii') for i in range(1, 6)]
captions = [
    ('平铺图', '正反合图'),
    ('模特上身多视角', '正面'),
    ('模特上身多视角', '侧面' if local else '背面'),
    ('设计细节图', '白色挂钩特写' if local else '门襟与纽扣'),
    ('设计细节图', '小狗刺绣特写' if local else '口袋明线')]
cards = ''.join(f'<figure><div><img alt="{a}" src="data:image/png;base64,{src}"></div>'
                f'<figcaption>{a}<small>0{i}　{b}</small></figcaption></figure>'
                for i, (src, (a, b)) in enumerate(zip(photos, captions), 1))
html = r'''<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><title>灵策 Galaxy · 品牌交图说明</title>
<style>
@page{size:A4;margin:0}
*{box-sizing:border-box}
html,body,p,h1,h2,h3,figure{margin:0}
body{font:14px/1.67 Arial,"Microsoft YaHei","PingFang SC",sans-serif;color:#111;-webkit-print-color-adjust:exact}
main{width:210mm;height:296.8mm;padding:0 42px;position:relative}
header,footer,section,.case{display:flex;align-items:center;justify-content:space-between}
header{border-top:10px solid #111;height:80px;border-bottom:1px solid #111;font-size:13px}
strong{font:1000 29px/.95 "Arial Black",Arial,sans-serif;letter-spacing:-1.7px}
h1{font-size:32px;line-height:1.35;margin:25px 0 7px;letter-spacing:-1.2px}
.lead{font-size:16px;color:#3f3f3f}
.case{font-size:14px;margin:24px 0 13px}em{font:600 12px "Microsoft YaHei",sans-serif;background:#b52221;color:#fff;padding:3px 8px;margin-right:10px}
.gallery{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:9px}
figure>div{height:188px;background:#f8f7f5}
img{display:block;width:100%;height:100%;object-fit:contain}
figcaption{margin:10px 0 19px;font-weight:600;font-size:13px}
small{font-weight:400;display:block;color:#555;font-size:12px;line-height:1.6;margin-top:2px}
section{padding:16px 0;align-items:baseline;justify-content:start;border-top:1px solid #d9d9d7;gap:22px}
section>b{font-size:16px;width:145px;flex:none}
section div{flex:1}
section p{color:#393937;margin-bottom:4px}
section p:last-child{margin-bottom:0}
span.num{font-size:12px;display:inline-block;width:29px;vertical-align:2px}
code{background:#f5f5f3;padding:3px 6px;margin:3px 4px 0 0;font:13px/2.15 Arial,"Microsoft YaHei",sans-serif;display:inline-block}
.note{border-top:1px solid #111;padding-top:15px;color:#393937;font-size:13px;margin-top:5px}
footer{position:absolute;left:42px;right:42px;bottom:24px;border-top:1px solid #dededb;padding-top:13px;color:#555;font-size:12px}
</style>
<main>
<header><strong>GALAXY</strong><b>品牌交图说明　/　灵策服装数据工作台</b></header>
<h1>款图怎么交</h1>
<p class="lead">每款最多 6 张，不必填满。按原款号交图，同款不同颜色和尺码共用一组。</p>
<div class="case"><b><em>案例</em>JK001　/　{STYLE}</b><span>1 张平铺合图　＋　2 张上身图　＋　2 张细节图</span></div>
<div class="gallery">{CARDS}</div>
<section><b><span class="num">01</span>按现有素材选</b><div>
<p><b>平铺图</b>　正反同框算一张，可以直接用。正面、背面分开交也可以。</p>
<p><b>模特上身多视角</b>　正面、侧面、背面均可，不要求配对。</p>
<p><b>设计细节图</b>　默认 1 张，最多 2 张。拼版或特写都可以，整张拼版计一张。</p>
</div></section>
<section><b><span class="num">02</span>已有带图表格</b><div>
<p>直接交 Excel 或 WPS 另存的 XLSX。每款一行，款号用文本，保留开头的零。每张图占一列，浮动图片左上角放在对应单元格里。</p>
<p>没有现成表格时，用「品牌款图模板」交合图，或用「分图模板」交正背两张。需要第二张细节时选双细节模板。图片列均可留空。</p></div></section>
<section><b><span class="num">03</span>图片另存时</b><div>
<p>交一份含款号的表和一个原图文件夹或 ZIP。保留清晰的 JPG、PNG 或 WebP。文件名用款号加图片类型，同类多张加 01、02 区分。</p>
<code>JK001_正反面平铺合图.png</code><code>JK001_模特上身多视角01.jpg</code>
<code>JK001_模特上身多视角02.jpg</code><code>JK001_设计细节图01.png</code>
<code>JK001_设计细节图02.png</code>
</div></section>
<div class="note"><b>交付前</b>　无需凑齐某种组合，有一张就能交。只交已获授权的资料，检查图片内有无联系方式等个人信息。每张不超过 32 MiB、4800 万像素。示例款号仅作演示，请换成自己的款号。</div>
<footer><span>GALAXY　/　v0.12.0　·　{SCOPE}</span><b>01　/　01</b></footer>
</main></html>'''.replace('{CARDS}', cards).replace('{STYLE}', '粉色短款外套' if local else '雾蓝条纹衬衫').replace(
    '{SCOPE}', '品牌案例仅供内部参考，转发前请确认素材授权' if local else '自绘示意图')
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={'width': 795, 'height': 1123}, offline=True)
    page.set_content(html)
    page.evaluate('async()=>{await document.fonts.ready; await Promise.all([...document.images].map(i=>i.decode()))}')
    gap = page.evaluate("document.querySelector('footer').getBoundingClientRect().top-document.querySelector('.note').getBoundingClientRect().bottom")
    assert gap >= 10, gap
    page.pdf(path=str(target), prefer_css_page_size=True, print_background=True)
    print(target.name, target.stat().st_size, '页脚间距', gap)
    browser.close()
