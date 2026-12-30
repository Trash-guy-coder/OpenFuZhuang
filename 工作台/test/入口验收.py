"""验证 Windows 发布包。仅使用虚构桌面会话，不接触本机平台授权。"""
from pathlib import Path
from zipfile import ZipFile
from tempfile import TemporaryDirectory
import os,subprocess,sys,argparse,shutil
from playwright.sync_api import sync_playwright, expect

cli=argparse.ArgumentParser(description=__doc__)
cli.add_argument('release',type=Path,help='本机打包生成的公开附件目录')
cli.add_argument('--browser',choices=['chrome','msedge'],default='chrome')
cli.add_argument('--shot',type=Path,help='将已遮挡路径的首页截图写入本机文件')
args=cli.parse_args()
if sys.platform!='win32' or not __debug__:cli.error('请使用 Windows，保持 Python 断言开启。')

# 主进程与二次启动共用临时用户目录和专用窗口管道。浏览器只访问本次本地服务和包内网页。
host="""
import {createOffice} from './数据准备/office-service.mjs';
import {exercise} from './数据准备/office-batch.mjs';
import {desktopInstance,launchDesktop} from './数据准备/office-window.mjs';
import {platforms} from './数据准备/office-cli.mjs';
const instance=await desktopInstance();
if(!instance)throw Error('测试窗口冲突');
const {driver}=exercise();
driver.providers=()=>Object.fromEntries(Object.entries(platforms).map(([k,p])=>[k,{...p,installed:true,mode:k==='feishu'?'personal':'cli'}]));
const desktop=await launchDesktop({instance,
  start:async address=>{console.log(address);return {activate:async()=>{}}},openLocal:async()=>{throw Error()},
  createOffice:o=>createOffice({...o,root:process.argv[1],driver,launch:async file=>{
    throw Error('不应打开外部页面');
  },selectFolder:async()=>null})
});
"""
def extract(file,folder,entry):
    with ZipFile(file) as z:
        assert z.testzip() is None
        assert {name.split('/')[0] for name in z.namelist()}=={entry,'app'}
        assert all((folder/name).resolve().is_relative_to(folder) for name in z.namelist())
        z.extractall(folder)
    return folder/'app'

def launch(folder,env):
    return subprocess.run([str(Path(env['SystemRoot'])/'System32/cmd.exe'),'/d','/c',r'.\openfuzhuang.cmd'],
                          env=env,cwd=folder,input=b'\n',capture_output=True,timeout=18,creationflags=subprocess.CREATE_NO_WINDOW)

def verify(tmp,browser):
    base=args.release.resolve()
    root=tmp/'试用 服装 & 样表！'
    app=extract(base/'openfuzhuang.zip',root,'openfuzhuang.cmd')
    assert (app/'runtime/LICENSE').is_file() and (app/'LICENSE').is_file()
    assert not any(app.rglob('*.cmd'))
    scratch=tmp/'无应用目录'
    scratch.mkdir()
    shutil.copyfile(root/'openfuzhuang.cmd',scratch/'openfuzhuang.cmd')
    env={k:os.environ[k] for k in ('SystemRoot','ComSpec','WINDIR') if k in os.environ}
    env.update(PATH=str(Path(env['SystemRoot'])/'System32'),USERPROFILE=str(tmp),HOME=str(tmp),TEMP=str(tmp),TMP=str(tmp),SESSIONNAME=tmp.name)
    assert shutil.which('node.exe',path=env['PATH']) is None
    failed=launch(scratch,env)
    assert failed.returncode!=0 and '全部解压' in failed.stdout.decode('utf8','replace')
    print('PASS 缺少 app 时提示完整解压')
    proc=subprocess.Popen([app/'runtime/node.exe','--input-type=module','-e',host,str(tmp/'本机模拟')],cwd=app,
        env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        address=proc.stdout.readline().decode().strip()
        assert address.startswith('http://127.0.0.1:'),'模拟桌面未启动'
        tab=browser.new_page(viewport={'width':1280,'height':854},device_scale_factor=1.5)
        origin=address.split('/#')[0].rstrip('/')
        tab.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
        tab.goto(address)
        expect(tab.locator('#connect-local')).to_be_visible()
        assert '#' not in tab.url
        for w in (320,375,768,1024,1280):
            tab.set_viewport_size({'width':w,'height':854})
            expect(tab.locator('#connect-local')).to_be_visible()
            assert tab.evaluate("document.documentElement.scrollWidth<=innerWidth+1"),w
            assert tab.locator('#connect-local').evaluate("el=>el.getBoundingClientRect().right<=innerWidth+1"),w
        second=launch(root,env)
        assert second.returncode==0 and '已请求置前' in second.stdout.decode('utf8','replace'),'重复启动失败'
        print('PASS 无系统 Node.js，中文及空格目录，双击原版 CMD 后复用同一窗口')
        if args.shot:
            tab.evaluate('document.fonts.ready')
            tab.screenshot(path=args.shot,animations='disabled',full_page=True,mask=[tab.locator('#savePath')],mask_color='#e8eef5')
        expect(tab.locator('.localSources button:visible')).to_have_count(1)
        choosers=[]
        tab.on('filechooser',lambda fc:choosers.append(fc))
        tab.locator('#connect-local').click()
        expect(tab.locator('#erpLocalPick')).to_be_visible()
        assert not choosers
        tab.locator('#openStudio').click()
        expect(tab.locator('#studioDialog')).to_be_visible()
        studio=tab.frame_locator('#studioFrame')
        assert len(tab.context.pages)==1
        # 模拟刚打开就选部门，页首只在导入区就绪后才能点击。
        studio.locator('[data-do=departmentSheets]:visible').first.click(timeout=65000)
        expect(studio.locator('#dropzone')).to_be_visible()
        expect(studio.locator('#openShelf')).to_be_visible()
        expect(studio.locator('dialog[open] [data-do=downloadSheet]')).to_have_count(14)
        tab.keyboard.press('Escape')
        expect(studio.locator('dialog[open]')).to_have_count(0)
        studio.locator('#openShelf').click()
        expect(studio.locator('dialog[open]')).to_contain_text('Windows')
        studio.locator('[data-do=libCreate]').click()
        studio.locator('#libScope').fill('演练窗口')
        for name in ['libPass','libRepeat']:studio.locator('#'+name).fill('exercise-sample-123')
        studio.locator('[data-do=libUnlock]').click()
        expect(studio.locator('.openBar')).to_be_visible()
        assert (tmp/'本机模拟/款式库/styles.sqlite').is_file()
        studio.locator('[data-do=libLock]').first.click()
        expect(studio.locator('.openBar')).to_have_count(0)
        studio.locator('#openShelf').click()
        expect(studio.locator('#libScope')).to_have_value('演练窗口')
        studio.locator('#libPass').fill('exercise-sample-123')
        studio.locator('[data-do=libUnlock]').click()
        expect(studio.locator('.openBar')).to_be_visible()
        studio.locator('[data-do=libLock]').first.click()
        expect(studio.locator('.openBar')).to_have_count(0)
        print('PASS 内置运行时创建本机款式库，锁定并解锁')
        studio.locator('[data-do="caseTry"]:visible').first.click()
        studio.locator('[data-step="4"][aria-current="step"]').wait_for(timeout=65000)
        expect(studio.locator('.delivery .headcount')).to_have_text('6')
        print('PASS 固定离线入口，断网运行内置示例至 6 行结果')
        tab.locator('#studioBack').click()
        tab.locator('#openStudio').click()
        expect(studio.locator('.delivery .headcount')).to_have_text('6')
        assert len(tab.context.pages)==1
        tab.locator('#studioBack').click()
        tab.locator('#erpBack').click()
        expect(tab.locator('#connect-local')).to_be_visible()
        tab.locator('#close').click()
        tab.close()
    finally:
        if proc.poll() is None:proc.terminate()
        proc.wait(timeout=15)
    assert not (base/'OpenFuZhuang.html').exists()
    assert not [p for p in base.glob('OpenFuZhuang-v*-Offline.zip') if not p.name.endswith('-Source-Offline.zip')]
    assert len(list((app/'服装样图').glob('*.xlsx')))==4
    for file in ['款式打标.html','款式库上手指南.pdf','品牌交图说明.pdf','分开交图示例/原图.zip','多视角/原图.zip']:
        assert (app/file).is_file(),file
    assert (app/'数据准备/choose.mjs').is_file()
    for file in ['index.html','数据准备/连接器说明.md','数据准备/经营报表.md']:
        text=(app/file).read_text('utf8')
        assert 'ReadData.cmd' not in text and '../runtime/node.exe choose.mjs' in text
    guide=browser.new_page()
    guide.context.set_offline(True)
    guide.goto((app/'index.html').as_uri())
    assert guide.locator('a[href="./工作台.html"]').count()
    guide.close()
    print('PASS 顶层唯一启动器，断网可用部门清单、款式库入口、打标、样表和图文资料')

with TemporaryDirectory(prefix='ofz-portable-',ignore_cleanup_errors=True) as temp,sync_playwright() as pl:
    b=pl.chromium.launch(channel=args.browser,headless=True)
    try:verify(Path(temp).resolve(),b)
    finally:b.close()
