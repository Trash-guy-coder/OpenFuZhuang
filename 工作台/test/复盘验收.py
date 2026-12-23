"""检查虚构单款演练、浏览器与助手的复盘页。仅用本机文件，浏览器禁网。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from argparse import ArgumentParser
from io import BytesIO
from zipfile import ZipFile
import json
import subprocess
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[2]
example = root/'数据准备/示例/部门演练/04_单款复盘演练.xlsx'
cli = ArgumentParser()
cli.add_argument('--app', type=Path, default=root/'OpenFuZhuang.html')
cli.add_argument('--shots', type=Path)
cli.add_argument('--browser', default='chrome')
args = cli.parse_args()

with TemporaryDirectory(prefix='OpenFuZhuang-') as path, sync_playwright() as pw:
    work = Path(path)
    result = subprocess.run(['node', '自动整理.mjs', '--scope', 'LabA', '--day', '2026-12-23',
                             '--no-model', '--out', str(work/'out'), str(example)], cwd=root,
                            timeout=90, capture_output=True, check=True)
    brief = json.loads(result.stdout)
    assert brief['journey']['events'] == 19 and brief['journey']['transferred'] == 3
    assert brief['binding']['bound'] == 19 and brief['status'] == 'ready'
    assert not any(x in result.stdout.decode() for x in ['DK17', 'K17BM', '定制扣', 'AP17'])
    page = work/'out'/brief['journey']['page']
    with ZipFile(work/'out/common.zip') as arc:
        assert arc.read('款式复盘.html') == page.read_bytes()
        flows = arc.read('款式历程.jsonl')
        orders = json.loads(arc.read('交期核对.jsonl'))
        assert len(flows.splitlines()) == 19 and orders['本批合格量'] == '48'
        assert orders['本批首诺日内合格量']=='28' and orders['末次合格记录时间']=='2026-09-12 10:00:00'
        assert orders['首诺日'] == '2026-09-08' and orders['当前预计日'] == '2026-09-12'
    browser = pw.chromium.launch(channel=args.browser, headless=True)
    tab = browser.new_page(offline=True, locale='zh-CN', viewport=dict(width=1366, height=960))
    tab.set_default_timeout(15000)
    errors = []
    tab.on('pageerror', lambda e: errors.append(str(e)[:160]))
    tab.on('request', lambda r: errors.append(r.url[:40]) if r.url.startswith(('https:', 'http:')) else None)
    q = tab.locator

    def shot(name):
        if args.shots:
            args.shots.mkdir(parents=True, exist_ok=True)
            tab.mouse.move(1, 1)
            tab.evaluate('window.scrollTo(0,0);const d=document.querySelector("dialog[open]");if(d)d.scrollTop=0;')
            tab.screenshot(path=str(args.shots/(name+'.png')), animations='disabled')

    def check_view(prefix):
        q('.ofj .record').first.wait_for()
        assert q('.ofj .record').count() == 19
        assert '第三方仓' in q('.ofj').inner_text()
        modes = q('.ofj .nav button')
        q('.ofj .bar input').first.fill('K1')
        expect(q('.ofj .record')).to_have_count(0)
        q('.ofj .bar input').first.fill('K17')
        expect(q('.ofj .record')).to_have_count(19)
        q('.ofj').get_by_text('清空条件', exact=True).click()
        modes.nth(1).click()
        facts = q('.ofj .facts').inner_text().replace('\n','').replace(' ','')
        assert '3条评审' in facts and '1条开发路径' in facts and '1结论并存' in facts, facts
        assert q('.ofj .record').count() == 5
        shot(prefix+'-review')
        q('.ofj .bar input').first.fill('DK17')
        expect(q('.ofj .record')).to_have_count(3)
        if args.shots and prefix=='file':
            q('.ofj .bar input').first.blur()
            tab.mouse.move(1, 1)
            q('.ofj').screenshot(path=str(args.shots/'journey.png'), animations='disabled')
        q('.ofj').get_by_text('查看该款后续', exact=True).first.click()
        expect(q('.ofj .bar input').first).to_have_value('K17')
        expect(q('.ofj .record')).to_have_count(19)
        modes.nth(1).click()
        q('.ofj .bar input').first.fill('DK17')
        q('.ofj summary').nth(1).click()
        q('.ofj').get_by_label('评审阶段').select_option('稿评')
        assert q('.ofj .record').count() == 2 and '成本偏高' not in q('.ofj').inner_text()
        q('.ofj summary').nth(1).click()
        q('.ofj').get_by_text('清空条件', exact=True).click()
        modes.nth(2).click()
        assert q('.ofj .record').count() == 1 and '48件' in q('.ofj .record').inner_text()
        q('.ofj .record summary').click()
        q('.ofj .record').get_by_text('等布', exact=True).wait_for()
        shot(prefix+'-order')
        if args.shots and prefix=='file':
            q('.ofj').screenshot(path=str(args.shots/'purchase.png'), animations='disabled')
        for width in [320, 390, 768, 1024, 1366]:
            tab.set_viewport_size(dict(width=width, height=960))
            assert tab.evaluate("""() => {
                const s=document.querySelector('.ofj');
                return s.scrollWidth<=s.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1;
            }"""), (prefix,width)
        modes.first.click()

    def action(name):
        q('[data-do="'+name+'"]:visible').first.click()
        q('#view[aria-busy=false]').wait_for()

    try:
        tab.goto(page.resolve().as_uri())
        check_view('file')
        tab.goto(args.app.resolve().as_uri(), timeout=75000)
        q('#dropzone').wait_for()
        q('#taskPrompt').fill('试试单款复盘')
        q('#taskPrompt').press('Enter')
        expect(q('.ofj .record')).to_have_count(5)
        assert '模拟数据' in q('#batch').inner_text() and 'DEMO-K17' in q('#batch').inner_text()
        assert '成本偏高' in q('.ofj').inner_text()
        q('#dialog [data-do=close]').first.click()
        q('#taskPrompt').fill('查开发号 DK17 的评审')
        q('#taskPrompt').press('Enter')
        expect(q('#taskAnswer')).to_contain_text('设计经理')
        expect(q('#taskAnswer')).to_contain_text('商业评审')
        expect(q('#taskAnswer')).to_contain_text('商品负责人')
        q('#taskPrompt').fill('查 K17 的交期变更')
        q('#taskPrompt').press('Enter')
        expect(q('.ofj .record')).to_have_count(1)
        assert '28件' in q('.ofj').inner_text() and '48件' in q('.ofj').inner_text()
        q('#dialog [data-do=close]').first.click()
        q('#clear').click()
        q('#dropzone').wait_for()
        q('[data-do=resources]:visible').first.click()
        q('[data-do=resourcesPage][data-page=practice]').click()
        with tab.expect_download() as sample:
            q('[data-do=flowBook]').click()
        assert sample.value.path().read_bytes()==example.read_bytes()
        q('[data-do=flowTry]').click()
        expect(q('.ofj .record')).to_have_count(5)
        q('#dialog [data-do=close]').first.click()
        q('#clear').click()
        q('#dropzone').wait_for()
        q('#files').set_input_files(str(example))
        q('#view[aria-busy=false]').wait_for()
        if q('[data-do=check]:visible').count():
            action('check')
        if q('[data-do=delivery]:visible').count():
            action('delivery')
        q('[data-do=journey]').wait_for()
        assert q('[data-do=journey]:visible').count() == 1
        shot('delivered')
        with tab.expect_download() as got:
            action('download')
        with ZipFile(BytesIO(got.value.path().read_bytes())) as pack:
            assert pack.read('款式历程.jsonl') == flows
            assert pack.read('款式复盘.html') == page.read_bytes()
        action('journey')
        check_view('app')
        q('.ofj .origin').first.click()
        q('#detail').wait_for()
        assert 'F01S02-3' in q('#detail').inner_text()
        assert q('#detail [data-cell="开发号"]').input_value() == 'DK17'
        assert q('#detail [data-cell="评审阶段"]').input_value() == '稿评'
        assert not errors, errors
        print('PASS 单款复盘 12 表 / 22 条，助手与工作台结果一致，来源定位、退回与 5 种宽度通过')
    except Exception:
        shot('error')
        print('errors',errors,'current',q('body').inner_text()[-480:])
        raise
    finally:
        browser.close()
