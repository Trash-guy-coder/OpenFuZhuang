"""从项目内的虚构练习图生成两页 PDF。需要 Python Playwright 和 Chrome。"""
from base64 import b64encode
from pathlib import Path
from zipfile import ZipFile
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parent
with ZipFile(root/'示例'/'分开交图示例'/'原图.zip') as z:
    pics={n[:-4]:'data:image/png;base64,'+b64encode(z.read(n)).decode('ascii') for n in z.namelist()}

html="""<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<title>灵策 Galaxy　款式库上手指南</title><style>
@page {size: A4; margin:0}
*{box-sizing:border-box}html,body,p,h1,h2,h3,ul,figure,ol{margin:0;padding:0}
body{font:15px/1.6 'Microsoft YaHei','Noto Sans CJK SC',sans-serif;color:#111111;-webkit-print-color-adjust:exact}
main{width:210mm;height:296.85mm;padding:38px 48px 32px;position:relative;break-after:page}
main:last-child{break-after:auto}
header,footer,.flex{display:flex;align-items:center;justify-content:space-between;gap:18px}
header{border-bottom:1px solid #cececb;padding-bottom:14px;color:#111111;font-size:13px}
.logo{font-size:18px;font-weight:700;display:flex;gap:10px;align-items:center;letter-spacing:.4px}
.mark{width:23px;height:23px;border-radius:0;background:#111111;display:grid;place-items:center}
.mark:after{content:'';height:10px;width:10px;border:1.8px solid #e2e2e0;transform:rotate(45deg)}
footer{position:absolute;bottom:30px;left:48px;right:48px;padding-top:11px;border-top:1px solid #cececb;color:#515150;font-size:12px}
h1{font-size:31px;line-height:1.35;letter-spacing:.5px;margin:22px 0 6px}
.lead{color:#515150;font-size:15px}
h2{font-size:19px;line-height:1.4;margin:22px 0 11px;color:#111111}
h3{font-size:16px;color:#111111}p{color:#363635}b{color:#111111}
.showcase{margin:19px 0 14px;display:grid;grid-template-columns:160px 1fr;background:#f7f7f6;border:1px solid #e2e2e0;border-radius:0;overflow:hidden}
.showcase>img{width:160px;height:189px;object-fit:contain;background:#f1f1ef}
.showcase section{padding:19px 20px 12px}
.code{font:bold 26px/1.2 Arial;color:#111111;margin-right:13px}
.note{font-size:13px;color:#666665;margin-top:5px}
.metric{display:flex;margin:14px 0 5px;gap:14px}
.metric div{width:32%;font-size:13px;color:#515150;border-left:2px solid #858583;padding-left:12px}
.metric b{display:block;font:600 22px/1.2 Arial;color:#111111}
.step{display:grid;grid-template-columns:32px 1fr;gap:13px;padding:8px 0 9px;border-bottom:1px solid #f1f1ef}
.step em{font:bold 15px/32px Arial;color:#111111;background:#f1f1ef;border-radius:50%;height:32px;text-align:center}
.step p{font-size:14px;margin-top:4px}
.aside{background:#fff3f1;border-radius:0;padding:16px 19px;margin-top:19px;color:#ae2422}
.aside b{color:#ae2422}.aside p{color:#ae2422;font-size:14px;margin-top:5px}
.block{padding:15px 18px;background:#f7f7f6;border-radius:0;margin-top:18px}
.block p{font-size:14px;margin-top:6px}.block.blue{background:#f1f1ef}
.chip{font:600 13px/24px Arial;display:inline-block;border-radius:0;color:white;background:#111111;padding:0 8px;margin-right:10px}
.angles{display:grid;grid-template-columns:repeat(6,1fr);gap:9px;margin-top:12px}
.angles figure{border-radius:0;overflow:hidden;background:#f1f1ef;text-align:center;padding-bottom:9px}
figure:last-child{background:#fff3f1}figure img{height:107px;display:block;margin:auto}
figcaption{font-size:12px;color:#363635}
table{border-collapse:collapse;width:100%;font-size:13.5px}
th{background:#111111;color:#fff;text-align:left;font-weight:600}
th,td{padding:8px 11px}td{border-bottom:1px solid #e2e2e0;color:#363635}
tr:nth-child(2n+1) td{background:#f7f7f6}
.flag{color:#ae2422;font-weight:600}.match{color:#111111;font-weight:600}
main:last-child{font-size:14px;line-height:1.5}
main:last-child h1{margin-top:16px}
main:last-child h2{margin:14px 0 7px}
main:last-child h3{font-size:15px}
.block{padding:11px 15px;margin-top:13px}
.block p{margin-top:4px}
figure img{height:86px}
th,td{padding:6px 9px}
main:last-child .aside{margin-top:11px;padding:11px 14px}
main:last-child .lead{font-size:14px}
main:last-child .step p{margin-top:3px}
</style></head><body>
<main>
<header><div class="logo"><div class="mark"></div>灵策 Galaxy</div><span>服装数据清洗工作台　/　数据管家用</span></header>
<h1>一个品牌，一套款号，一份本机款式库</h1>
<p class="lead">员工继续交现有报表和款图。每次导入，只处理新表头、未配款和冲突。</p>
<div class="showcase"><img src="##shirt##"><section>
<h3><span class="code">00127</span>云雾条纹翻领衬衫</h3>
<p class="note">虚构示例　·　两批资料，按原款号查看</p>
<div class="metric"><div><b>2</b>色码</div><div><b>5</b>款图</div><div><b>2</b>评审</div><div><b>3</b>验货与日报</div></div>
<p class="note">V1 未过　领口太紧，少了松弛感<br>V2 通过　领口放宽后更适合通勤叠穿</p>
</section></div>
<h2>第一次建库，之后只交新增资料</h2>
<div class="step"><em>1</em><div><h3>解压试用包，双击「工作台.html」</h3><p>用电脑上的新版 Edge 或 Chrome 普通窗口。点「款式库」，新建或打开已有的库。输入内部代号和口令。不同品牌、跨季复用款号的资料要分库。</p></div></div>
<div class="step"><em>2</em><div><h3>优先导入商品色码表和已授权款图</h3><p>款号和 SKU 编码都保留为文本。每款最多 6 张，不必填满。正背可合可分，上身不限角度，细节最多 2 张。按「逐图授权」清单登记内部预览和本机识别用途。</p></div></div>
<div class="step"><em>3</em><div><h3>核实新表头和合并规格，点「开始清洗」</h3><p>看示例值，核实「款号」「SKU 编码」「颜色」「尺码」是否对应。第一次确认后，同库同版表头可以复用。遇到统计口径、商品链接换款或编号冲突，查回来源。</p></div></div>
<div class="step"><em>4</em><div><h3>先看待核，再看未配款</h3><p>待核行有数据问题，回源核实。未配行可以先存，主表到齐后重新匹配。标题、颜色、尺码和图像只给候选。没把握时保留未配，避免错归销售和退货。</p></div></div>
<div class="step"><em>5</em><div><h3>查看交付 → 预览入库变化 → 确认存入</h3><p>相同记录跳过，同键变更要选版本。普通库不含财务、投放、岗位交接。下载交付包后仍要单独确认存入。下一批先打开同一库。</p></div></div>
<div class="aside"><b>收工前，备份和原图分开存</b><p>在「备份与管理」另存 .galaxy 文件。口令分开保管，无法找回。清浏览器数据可能丢库。原始报表、原图包和明文导出请留在企业授权目录。共用电脑用完点「锁定」。</p></div>
<footer><span>v0.16.3　·　本机离线　·　练习资料均为虚构</span><b>01　/　02</b></footer>
</main>
<main>
<header><div class="logo"><div class="mark"></div>灵策 Galaxy</div><span>两批练习　/　跟着操作</span></header>
<h1>同一条商品链接，换款后怎么配？</h1>
<p class="lead">单独建练习库。「模板与练习」→「练习资料」→「跨批练习」，下载两张表。</p>
<div class="block"><h3><span class="chip">01</span>只选 01_商品评审与款图.xlsx</h3>
<p>确认品款代字对应款号，单件货码对应 SKU 编码，销售规格里的松绿和 M 分别是颜色和尺码。清洗后有 2 款、3 条色码、6 张图。预览并确认存入，保留看图索引。</p></div>
<section class="angles">##gallery##</section>
<div class="block blue"><h3><span class="chip">02</span>点「导入下一批」，只选 02_验货与商品日报.xlsx</h3>
<p>先看到 3 / 5 条已配款。点一行对照主图或库内缩略图。SKU 编码 SK01 可直接匹配。商品 535 按店铺和业务日区分，9 月 1 日换款。</p></div>
<h2>练习对照表</h2>
<table><tr><th>报表中的记录</th><th>首次结果</th><th>依据或核实动作</th><th>应配款号</th></tr>
<tr><td>验货　SK01</td><td class="match">自动</td><td>已经入库的 SKU</td><td>00127</td></tr>
<tr><td>验货　ERP99</td><td class="flag">待确认</td><td>核对商品主图、标题与松绿 L</td><td>00127</td></tr>
<tr><td>8 月 31 日　535</td><td class="match">自动</td><td>S1 店旧款最后一天</td><td>00127</td></tr>
<tr><td>9 月 1 日　535</td><td class="match">自动</td><td>S1 店新款开始生效</td><td>00082</td></tr>
<tr><td>9 月 1 日　999</td><td class="flag">待确认</td><td>练习已知属于陶红薄款休闲衬衫</td><td>00082</td></tr></table>
<div class="step"><em>3</em><div><h3>处理未配款 → 找款并确认 → 选择 → 确认配款</h3><p>练习只确认当前记录。两条都确认后应为 5 / 5。分数只用于排序。商品编号需要跨批复用时，限定平台、店铺和有效日期。</p></div></div>
<div class="step"><em>4</em><div><h3>再存一次，打开「查看款式」搜索 00127</h3><p>核对图片类型、两次评审和新业务记录。返回「未配款」可补配旧记录，已确认的补配可在「备份与管理」回退最近一批。</p></div></div>
<div class="aside"><b>验收时分开看三个结果</b><p>可用行数表示格式和规则通过。绑定率只统计需配款的可用业务行。款图另按款核对。练习中的 5 / 5 含两次人工确认，不能当作模型准确率。</p></div>
<footer><span>v0.16.3　·　姓名、手机号、地址、原聊天记录不进入练习或品牌库</span><b>02　/　02</b></footer>
</main></body></html>"""
html=html.replace('##shirt##',pics['00127_正面平铺图']).replace('##gallery##',''.join(
    '<figure><img src="'+src+'"><figcaption>'+n.replace('_','<br>')+'</figcaption></figure>'for n,src in pics.items()))
with sync_playwright() as p:
    b=p.chromium.launch(channel='chrome',headless=True)
    page=b.new_page(offline=True)
    page.set_content(html)
    gaps=page.evaluate("""()=>[...document.querySelectorAll('footer')].map(f=>f.getBoundingClientRect().top-f.previousElementSibling.getBoundingClientRect().bottom)""")
    print('页脚余量',gaps)
    assert min(gaps)>12
    page.pdf(path=str(root/'款式库上手指南.pdf'),print_background=True,prefer_css_page_size=True)
    b.close()
