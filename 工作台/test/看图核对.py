"""离线 Chrome 演练。只使用项目内的测试素材和临时工作表。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from io import BytesIO
import argparse
import json
import xlsxwriter
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
EX = ROOT / '工作台' / '示例'
cli = argparse.ArgumentParser()
cli.add_argument('--app', type=Path, default=ROOT / '工作台.html')
cli.add_argument('--shots', type=Path)
cli.add_argument('--browser', default='chrome')
args = cli.parse_args()


def run(pw, tmp):
    browser = pw.chromium.launch(channel=args.browser, headless=True)
    context = browser.new_context(locale='zh-CN', offline=True, accept_downloads=True, viewport={'width': 1440, 'height': 940})
    page = context.new_page()
    errors = []
    page.set_default_timeout(20000)
    page.on('pageerror', lambda e: errors.append(str(e)[:180]))
    page.on('request', lambda r: errors.append(r.url[:60]) if r.url.startswith(('https:', 'http:')) else None)
    page.on('dialog', lambda d: (errors.append(d.message), d.dismiss()))
    loc = page.locator

    def click(name, within=''):
        loc(within + '[data-do="' + name + '"]').first.click()

    def start():
        page.goto(args.app.resolve().as_uri())
        loc('#dropzone').wait_for()
        loc('#inspectFirst').check()

    def loaded(selector, n):
        page.wait_for_function("""([s,n])=>{const a=[...document.querySelectorAll(s)]
            return a.length===n&&a.every(i=>i.complete&&i.naturalWidth&&i.naturalHeight)}""", arg=[selector, n])
        return loc(selector)

    def shot(name):
        if args.shots:
            args.shots.mkdir(exist_ok=True, parents=True)
            page.mouse.move(0, 0)
            page.screenshot(path=args.shots / (name + '.png'), full_page=True, animations='disabled')

    def fit(w):
        page.set_viewport_size({'width': w, 'height': 920})
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"),w
        assert loc('dialog[open],.records,.photoLine,.selectedRow,.compareGrid').evaluate_all(
            '(els)=>els.every(e=>!e.clientWidth||e.scrollWidth<=e.clientWidth+1)'),w

    def import_files(*paths):
        loc('#files').set_input_files([str(p) for p in paths])
        loc('#tableKind').wait_for()

    def check():
        click('check')
        loc('#records').wait_for()

    def get(name):
        with page.expect_download() as download:
            click(name)
        return download.value.path()

    def row(key):
        loc(f'#records [data-row="{key}"]').click()
        loc(f'#detail:has-text("{key}")').wait_for()

    try:
        start()
        click('caseTry')
        loc('#tableKind').wait_for()
        assert loc('#sheetImages').count(), '核对字段页缺少原图对照'
        loaded('#sheetImages img',5)
        assert 'JK001' in loc('#sheetImages').inner_text()
        for width in [320,390,768,865,1024,1280,1440]:
            fit(width)
            if width==390:shot('mobile-mapping')
        shot('mapping')
        loc('#sheetImages button[data-do="compareOpen"]').nth(3).click()
        loaded('#compareLarge',1)
        assert '细节' in loc('dialog').inner_text()
        page.keyboard.press('ArrowRight')
        loc('#comparePosition:has-text("05 / 05")').wait_for()
        page.keyboard.press('Escape')
        check()
        loaded('#records img',1)
        loaded('#detail [data-row-picture]',5)
        shot('review')
        field=loc('[data-cell="款号"]')
        field.fill('JK001-临时')
        loc('[data-do="rowPlate"]').nth(1).click()
        loaded('#compareLarge',1)
        page.keyboard.press('Escape')
        assert field.input_value()=='JK001-临时' and not errors
        print('PASS 开始清洗前可核对五张原图，列表有图，编辑时看大图保留未保存输入',flush=True)

        start()
        import_files(EX/'分开交图示例'/'商品色码.xlsx',EX/'分开交图示例'/'原图.zip')
        loaded('#sheetImages img',5)
        assert '00127' in loc('#sheetImages').inner_text()
        click('sampleNext')
        loaded('#sheetImages img',1)
        assert '00082' in loc('#sheetImages').inner_text()
        assert loc('[data-example="0"]').inner_text()=='00082'
        assert '第 4 行' in loc('#exampleHeader').inner_text()
        click('samplePrev')
        loaded('#sheetImages img',5)
        check()
        loaded('#records img',4)
        assert len(set(loc('#records img').evaluate_all('a=>a.map(i=>i.src)')))==2
        for _ in range(2):
            for n in (4,2,5,3):
                row('F01S01-'+str(n))
        loaded('#detail [data-row-picture]',5)
        assert '00127' in loc('#detail .rowPlatesHeader').inner_text()
        row('F01S01-4')
        loaded('#detail [data-row-picture]',1)
        assert '00082' in loc('#detail .rowPlatesHeader').inner_text()
        for width in (320,390,540,680,760,861,980,1360):
            fit(width)
        click('delivery')
        loaded('#cardImages img',5)
        loc('#card').select_option('1')
        loaded('#cardImages img',1)
        assert '00082' in loc('#cardImages').inner_text()
        print('PASS 原图 ZIP 逐款看样、连续切换与交付核对，款号不串图',flush=True)

        start()
        click('resources')
        loc('[data-page="practice"]').click()
        click('demo')
        loaded('#sheetImages img',5)
        check()
        loaded('#records img',1)
        loaded('#detail [data-row-picture]',5)
        assert '00127' in loc('#rowImages').inner_text() and '按 SKU 参考' in loc('#rowImages').inner_text()
        assert '待核' in loc('#records').inner_text() and loc('[data-cell="可复架量"]').input_value()=='5'
        shot('sku-hold')
        for width in (320,390,580,581,861,920,1100,1440):
            fit(width)
            if width==390:shot('mobile-sku')
        loc('[data-tab="all"]').click()
        row('F02S01-2')
        loaded('#detail [data-row-picture]',5)
        row('F02S01-4')
        loc('#rowImages:has-text("还未配到款")').wait_for()
        assert not loc('#detail img').count()
        print('PASS 三表联查按 SKU 和评审记录显示同款图片，数量错误仍待核，开发号未配不串图',flush=True)

        start()
        import_files(EX/'跨批练习'/'02_验货与商品日报.xlsx')
        loaded('#sheetImages img',1)
        check()
        row('F01S01-3')
        loaded('#detail [data-compare]',1)
        assert '原表图片' in loc('#rowImages').inner_text() and not loc('#detail [data-row-picture]').count()
        assert '未配款' in loc('#records .active').inner_text()
        click('compareOpen','#rowImages ')
        loaded('#compareLarge',1)
        page.keyboard.press('Escape')
        row('F01S01-2')
        loc('#rowImages:has-text("还未配到款")').wait_for()
        assert not loc('#rowImages img').count()
        print('PASS 未配款仅显示原表同一行主图，不自动绑定、不沿用上一行图片',flush=True)

        start()
        with ZipFile(EX/'分开交图示例'/'原图.zip') as z:
            raw=z.read('00127_正面平铺图.png')
        t=tmp/'编号表.csv'
        t.write_text('商品款号,商家SKU编码,销售规格\n00127,SK01,颜色分类：黑色；尺码：M',encoding='utf-8-sig')
        sku=tmp/'SK01_平铺正面.png'
        sku.write_bytes(raw)
        import_files(t,sku)
        loaded('#sheetImages img',1)
        assert '00127' in loc('#sheetImages').inner_text() and '已自动拆分' in loc('.suggest').inner_text()
        assert not loc('[data-do="confirmFields"]').count()
        check()
        loaded('#detail [data-row-picture]',1)
        assert loc('[data-cell="颜色"]').input_value()=='黑色' and loc('[data-cell="尺码"]').input_value()=='M'
        print('PASS 商家 SKU 编码和明确的色码规格自动识别，不要求逐行确认',flush=True)

        start()
        wb=tmp/'未指定角度.xlsx'
        with xlsxwriter.Workbook(wb) as book:
            sheet=book.add_worksheet('主图')
            sheet.write_row(0,0,['款号','主图'])
            sheet.write_string(1,0,'00127')
            sheet.insert_image(1,1,'参考.png',{'image_data':BytesIO(raw)})
        import_files(wb)
        loaded('#sheetImages img',1)
        loc('#sheetImages figcaption small').wait_for()
        assert '建议' in loc('#sheetImages figcaption').inner_text() and loc('[data-angle],#extraImageCol,#extraImageType').count()==0
        shot('suggest')
        check()
        loaded('#rowImages img',1)
        assert '原表图片' in loc('#rowImages').inner_text() and not loc('#detail [data-row-picture]').count()
        assert '待核 1 款' in loc('.photoLine').inner_text()
        print('PASS 只有主图列时本地模型自动建议类型，未替整列定角度，原表图仍可放大',flush=True)
    except Exception:
        shot('failure')
        print(loc('body').inner_text()[:600], errors)
        raise
    finally:
        context.close()
        browser.close()
    assert not errors,errors
    print('PASS 无页面错误、意外对话框或外部请求',flush=True)


with TemporaryDirectory(prefix='galaxy-check-images-', ignore_cleanup_errors=True) as d, sync_playwright() as pw:
    run(pw,Path(d))
