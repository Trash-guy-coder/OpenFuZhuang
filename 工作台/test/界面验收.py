"""从浏览器核对共用导航、单一操作入口、窄屏及十三部门清单。只访问本地文件。"""
from pathlib import Path
from urllib.parse import unquote
import argparse
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
WIDTHS = [320, 360, 390, 540, 580, 690, 700, 750, 751, 768, 800, 860, 900, 901, 1024, 1120, 1280, 1440, 1920]


def audit(play, args):
    browser = play.chromium.launch(channel=args.browser, headless=True)
    ctx = browser.new_context(offline=True, locale='zh-CN', accept_downloads=True)
    tab = ctx.new_page()
    errors = []
    tab.on('pageerror', lambda err: errors.append(str(err)[:140]))
    tab.on('request', lambda req: errors.append(req.url[:80]) if req.url.startswith(('https:', 'http:')) else None)
    tab.set_default_timeout(12000)
    find = tab.locator
    root = args.root.resolve()

    def action(name):
        scope = 'dialog[open] ' if find('dialog[open]').count() else ''
        return find(scope + f'[data-do="{name}"]:visible')

    def unique(*names):
        for name in names:
            assert action(name).count() == 1, (name, action(name).count())
        assert find('.gxHeader').count() == find('.gxPages [aria-current=page]').count() == 1

    def click(name):
        unique(name)
        action(name).click()
        find('#view[aria-busy="false"]').wait_for()

    def layout(label, full=False):
        for w in (WIDTHS if full else [320, 390, 768, 1360]):
            tab.set_viewport_size({'width': w, 'height': 844 if w < 750 else 920})
            failures = tab.evaluate("""() => {
              const problems=[];
              const audit=(e,name)=>{if(e.scrollWidth>e.clientWidth+1)problems.push([name,e.scrollWidth,e.clientWidth])};
              audit(document.documentElement,'页面');
              for (const el of document.querySelectorAll('dialog[open],.gxMast,.gxPages,.gxActions'))audit(el,el.className);
              const logo=document.querySelector('.gxMark').getBoundingClientRect();
              const rects=[...document.querySelectorAll('.gxMast a,.gxMast b,.gxMast button:not([hidden])')].map(e=>e.getBoundingClientRect());
              const overlaps=(a,b)=>!(a.right<=b.left||a.left>=b.right||a.bottom<=b.top||a.top>=b.bottom);
              if(rects.some((r,i)=>overlaps(r,logo)||rects.slice(i+1).some(b=>overlaps(r,b))))problems.push('页首重叠');
              if(innerWidth>750&&Math.abs((logo.left+logo.right-innerWidth)/2)>3)problems.push('字标未居中');
              return problems;
            }""")
            assert not failures, (label, w, failures)
            if args.shots and w in (390, 1440):
                args.shots.mkdir(parents=True, exist_ok=True)
                tab.mouse.move(0, 0)
                tab.screenshot(path=args.shots / f'{label}-{w}.png', full_page=not find('dialog[open]').count(), animations='disabled')
        tab.set_viewport_size({'width': 1440, 'height': 920})

    try:
        tab.goto((root/'工作台.html').as_uri())
        find('#dropzone').wait_for()
        unique('resources','pick','paste','caseTry','libEntry','help')
        assert find('button[data-do="go"], .homeLinks, [data-do="menu"]').count()==0
        assert find('a[href="./index.html"]').count()==1
        layout('home',True)
        click('resources')
        unique('close','template')
        assert find('[name=details]:checked').input_value()=='one'
        layout('template',True)
        find('[name=details][value=two]+span').click()
        find('[name=flat][value=split]+span').click()
        layout('split',True)
        find('dialog [data-page=practice]').click()
        unique('caseBook','photoDemo','demo','exercise','sample','libPractice')
        layout('practice')
        click('close')
        click('libEntry')
        unique('libCreate','libImport')
        layout('login')
        click('close')
        find('#inspectFirst').check()
        click('caseTry')
        find('#tableKind').wait_for()
        unique('check','clear','resources')
        assert not action('go').count()
        layout('fields',True)
        click('check')
        find('#records').wait_for()
        tab.wait_for_function("""()=>[...document.querySelectorAll('[data-row-picture]')].filter(x=>x.complete&&x.naturalWidth).length===5""")
        unique('delivery','gallery','clear','go')
        assert action('go').get_attribute('data-step')=='2'
        assert len(set(find('[data-do="rowPlate"]').evaluate_all('a=>a.map(e=>e.dataset.image)')))==5
        assert not find('#pager:visible,#which:visible').count()
        layout('review',True)
        click('gallery')
        find('dialog .thumb:not([disabled])').nth(4).wait_for()
        unique('close')
        assert not find('dialog #photoSearch, dialog #photoFilter,dialog [data-do="photoIssues"]').count()
        layout('gallery',True)
        click('close')
        click('delivery')
        find('.delivery').wait_for()
        unique('download','excel','gallery','photoSave','clear')
        assert not action('backResults').count()
        assert action('go').evaluate_all('a=>a.map(x=>x.dataset.step)')==['2','3']
        layout('delivery',True)
        find('button[data-step="3"]').click()
        find('#records').wait_for()
        find('button[data-step="2"]').click()
        unique('backResults')
        click('backResults')
        click('clear')
        click('yesClear')
        find('#dropzone').wait_for()
        print('PASS 工作台 4 步、模板与练习、款式库、定位缩略图及返回，检查主要操作无重复入口')
        tab.goto((root/'index.html').as_uri())
        find('#groups button').first.wait_for()
        find('#projectLicense summary').click()
        assert find('#projectLicense pre').text_content().strip()==(root/'LICENSE').read_text(encoding='utf8').strip()
        layout('license')
        find('#projectLicense summary').click()
        assert find('a[href="./工作台.html"]').count()==1
        assert find('#groups button').count()==13
        assert find('#shortcuts, #find, #try, #stylePhotos [download]').count()==0
        layout('departments',True)
        files=set()
        for dept in find('#groups button').all():
            dept.click()
            assert dept.get_attribute('aria-pressed')=='true'
            path = root / unquote(find('#card').get_attribute('href'))
            assert path.is_file(),path
            files.add(path)
            assert find('#report option').count() and find('#must span').count()
            layout('dept-'+dept.inner_text())
        assert len(files)==13
        for link in find('a[href^="./"]').all():
            path=root / unquote(link.get_attribute('href').split('#')[0])
            assert path.is_file(),path
        find('[data-section=config]').click()
        find('#vendor').wait_for()
        assert not find('#catalog:visible,#pilot:visible').count()
        layout('connectors',True)
        vendors=find('#vendor option').evaluate_all('a=>a.map(x=>x.value)')
        assert len(set(vendors))==len(vendors) and {'feishu','wecom','dingtalk','compass','sycm','qianchuan'}<=set(vendors)
        for v in vendors:
            find('#vendor').select_option(value=v)
            assert find('#target option').count()>0
            layout('source-'+v)
        find('[data-section=pilot]').click()
        find('#pilot:visible').wait_for()
        layout('pilot',True)
        find('#demo').click()
        find('#result:visible').wait_for()
        assert find('#rows tr').count()>0
        layout('pilot-results')
        tab.go_back()
        find('#config:visible').wait_for()
        assert find('#vendor').input_value()==vendors[-1]
        assert not errors,errors
        print('PASS 十三部门清单、',len(vendors),'个来源的本机配置、单款核对、浏览器后退、',len(WIDTHS),'档宽度，外部请求和页面错误均为零')
    finally:
        browser.close()


if __name__ == '__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('--root',type=Path,default=ROOT)
    cli.add_argument('--browser',default='chrome')
    cli.add_argument('--shots',type=Path)
    with sync_playwright() as p:
        audit(p,cli.parse_args())
