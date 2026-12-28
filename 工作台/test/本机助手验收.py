"""Chrome 离线验收短句、列名确认和按款追问。默认只使用公开样例及虚构数据。"""
import argparse
import json
import subprocess
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

from openpyxl import load_workbook
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[2]
parser=argparse.ArgumentParser()
parser.add_argument('--app',type=Path,default=ROOT/'OpenFuZhuang.html')
parser.add_argument('--root',type=Path,default=ROOT,help='包含自动整理.mjs 的解压目录')
parser.add_argument('--pink',action='store_true',help='核对本机案例，截图只保存在本机')
parser.add_argument('--shots',type=Path)
args=parser.parse_args()

def columns(tab,tmp):
    file=tmp/'原表文件名.csv'
    raw='货号,SKU编码,颜色,颜色,尺码\n00127,S-000,SECRET,浅粉,S\n00127,M-000,SECRET,浅粉,M'
    file.write_text(raw,encoding='utf-8-sig')
    def run(label,*opts):
        cmd=['node','自动整理.mjs','--scope','DEMO-A','--day','2026-09-30','--require-photos',
             '--out',str(tmp/label),*map(str,opts),str(file)]
        p=subprocess.run(cmd,cwd=args.root,capture_output=True,timeout=120)
        result=json.loads(p.stdout)
        assert p.returncode==2,result.get('message')
        return result
    a=run('初次核对')
    assert a['status']=='needs_mapping' and a['questions']['total']==2
    link=tmp/'初次核对'/a['questions']['page']
    assert all(s not in link.read_text('utf-8') for s in ['原表文件名','SECRET','00127','浅粉'])
    tab.goto(link.as_uri())
    q=tab.locator
    assert q('#save').is_disabled() and not q('input:checked').count()
    q('fieldset[data-field="款号"] input[value=""]').check()
    q('fieldset[data-field="颜色"] input[value="4"]').check()
    assert '不确定' in q('#status').inner_text() and q('#save').is_disabled()
    q('fieldset[data-field="款号"] input[value="1"]').check()
    with tab.expect_download() as f:q('#save').click()
    assert f.value.suggested_filename=='列确认结果.json'
    accepted=tmp/f.value.suggested_filename
    f.value.save_as(accepted)
    assert json.loads(accepted.read_text('utf-8'))['sheets'][0]['select']=={'款号':1,'颜色':4}
    b=run('再次核对','--decisions',accepted)
    assert b['status']=='review' and b['stats']['ok']==2 and b['photos']['missing']==1
    assert b['todo']['styles']==1 and b['todo']['roles']==1
    wb=load_workbook(tmp/'再次核对'/'补图清单.xlsx')
    assert wb.sheetnames==['款式图片'] and wb.active.max_row==2 and wb.active['A2'].value=='00127'
    assert file.read_text(encoding='utf-8-sig')==raw
    print('PASS 命令行列确认、本机下载、重跑、一款两码只补图一次')

def main(tab,tmp):
    q=tab.locator
    tab.set_default_timeout(30000)
    def ready():
        q('#view[aria-busy=false]').wait_for()
        assert not q('dialog[open] .notice.warn').count(),q('#dialog').inner_text()[:120]
    def ask(text):
        el=q('#taskPrompt')
        el.fill(text)
        el.press('Enter')
        ready()
        q('#taskAnswer:visible').wait_for()
        assert q('#taskPrompt').input_value()==''
        return q('#taskAnswer').inner_text()
    def act(name):
        q('[data-do="'+name+'"]:visible').first.click()
        ready()
    def reset():
        q('[data-do=clear]:visible').first.click()
        if q('dialog[open]').count():act('yesClear')
        q('#dropzone').wait_for()
        assert not q('#taskAnswer:visible').count()
    def photo():
        tab.wait_for_function("()=>[...document.querySelectorAll('#cardImages img')].filter(im=>im.complete&&im.naturalWidth).length===5")
    def use(text):
        q('#files').set_input_files({'name':'模拟商品.csv','mimeType':'text/csv','buffer':text.encode('utf-8-sig')})
        ready()
    def shot(name,height):
        if not args.shots:return
        args.shots.mkdir(parents=True,exist_ok=True)
        tab.set_viewport_size({'width':1280,'height':height})
        tab.mouse.move(0,0)
        tab.evaluate('window.scrollTo(0,0)')
        tab.screenshot(path=args.shots/(name+'.png'),animations='disabled')
    def fit():
        for width in [320,390,736,768,1024,1280]:
            tab.set_viewport_size({'width':width,'height':920})
            assert tab.evaluate('document.body.scrollWidth<=innerWidth+1'),width
            assert q('.askWrap').evaluate('e=>e.scrollWidth<=e.clientWidth+1'),width
    tab.goto(args.app.resolve().as_uri(),timeout=90000)
    q('#dropzone').wait_for()
    assert tab.evaluate('window.largeModelBlobs')==0
    tab.keyboard.press('Control+k')
    assert q('#taskPrompt').evaluate('e=>e===document.activeElement')
    assert '最多 6 张' in ask('一款最多几张图')
    assert 'openfuzhuang.cmd' in ask('如何接入企业微信智能表格')
    assert '没有执行' in ask('读取企业微信聊天记录')
    assert '每个色码' in ask('只有货号怎么办')
    for code,title in [('C05','高频问题'),('L05','讲解要点')]:
        q('[data-do=roleGuide][data-i="'+code+'"]').click()
        assert title in q('#taskAnswer').inner_text()
    assert '客服售后' in ask('我是客服，先拿哪张表')
    assert '款号或开发号' in ask('我是设计，先导什么表')
    if q('[data-do=departmentSheets]').count():
        with tab.expect_download() as out:act('taskChoice')
        assert out.value.suggested_filename=='01_设计开发导出清单.xlsx'
        assert out.value.path().read_bytes()==(ROOT/'数据准备/部门清单/01_设计开发导出清单.xlsx').read_bytes()
    assert '商品模块' in ask('聚水潭第一步导什么') and '外协' in ask('没有自有工厂怎么办')
    fit()
    assert '没有执行' in ask('把所有款设为利润款')
    assert '请勿' in ask('手机号 13800000000')
    assert '13800000000' not in q('#view').inner_text()
    assert '支持范围' in ask('帮我预测销量')
    # 确实加载内置中文模型。语义近邻须二次确认，不能自己启动导出、写入或改稿。
    assert '你是想找缺图的款吗' in ask('哪些衣服没有拍摄')
    assert tab.evaluate('window.largeModelBlobs')>=1
    assert q('#dropzone').count()==1
    assert '接下来' in ask('对的')
    q('#taskPrompt').press('Escape')
    assert not q('#taskAnswer:visible').count()
    print('PASS 岗位、ERP、外协、内置中文模型建议及取消，敏感信息不回显')
    assert 'V2' in ask('看示例的过稿原因')
    photo()
    sku='JK001-PK-M' if args.pink else 'JK001-GY-M'
    assert sku in ask('查 JK001 的 SKU')
    first='胸前图案' if args.pink else '前襟容易散开'
    second='小狗刺绣' if args.pink else '前襟加了绳结'
    answer=ask('这款为什么没过稿')
    assert 'V1' in answer and '改后再看' in answer and first in answer and second not in answer
    photo()
    fit()
    shot('assistant',1100)
    act('taskChoice')
    assert 'F03S01-2' in q('#detail').inner_text()
    assert second in ask('那第2版呢')
    evidence=ask('这款是怎么配上的')
    assert '2 条已配款业务记录' in evidence and '同批原款号' in evidence and 'F03S01-2' in evidence
    act('taskChoice')
    assert '配到 JK001' in ask('这行是怎么配上的')
    assert '2 张模特上身多视角' in ask('这款有没有上身图')
    assert '2 张设计细节图' in ask('看它的细节图')
    assert '1 张平铺图' in ask('平铺图呢')
    assert '没有完全缺图' in ask('找缺图的款')
    assert '1 款要核对' in ask('这一批有多少款要打标')
    assert '0 款' in ask('哪些是利润款')
    assert '本批没找到' in ask('查 0000000123')
    assert '先指定一个编号' in ask('查 00002 和 00003')
    assert '临时练习' in ask('保存进度')
    assert '6 条可用' in ask('导出 Excel')
    assert q('[data-do=excel]').first.evaluate('e=>e===document.activeElement')
    reset()
    print('PASS 示例五图、过稿原话、版次、来源行、按款连问、标签去重，导出只定位')
    ask('给我找缺图的款')
    use('货号,SKU编码,颜色,尺码\n00127,SKU1,粉,S\n00127,SKU2,粉,M')
    assert q('details#mapOptions:not([open])').count()==1
    act('explainField')
    assert '先别' in q('#taskAnswer').inner_text() and not q('[data-do=excel]').count()
    assert '先确定货号' in ask('这里要我确认什么')
    act('answerField')
    assert '1 款没带图' in q('#taskAnswer').inner_text()
    assert '1 款没带设计细节图' in ask('哪些没有设计细节图')
    with tab.expect_download() as out:act('taskChoice')
    wb=load_workbook(BytesIO(out.value.path().read_bytes()))
    assert wb.active.max_column==2 and wb.active.max_row==2 and wb.active['A2'].value=='00127'
    assert wb.active['B1'].value=='设计细节图 01'
    reset()
    q('#taskPrompt').fill('找出没有配图的款')
    q('#taskPrompt').evaluate("""(el,text)=>{const d=new DataTransfer();d.setData('text/plain',text);
        el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:d}))}""",
        '款号\tSKU编码\t颜色\t尺码\t款式角色\n00012\tA001\t紫\tS\t利润款\n00172\tB001\t绿\tM\t\n00172\tB001\t绿\tM\t')
    ready()
    assert '2 款没带图' in q('#taskAnswer').inner_text()
    assert '2 款' in ask('有哪些款号')
    assert q('#card option').count()==2 and not q('#styleSearch').count()
    assert '匹配到 2 款' in ask('查 00')
    assert '00172' in ask('看第二个')
    assert '匹配到 2 款' in ask('查 00')
    act('taskChoice')
    assert '00012' in q('#taskAnswer').inner_text()
    assert '00172' in ask('下一款')
    assert '已经是最后一款' in ask('下一款')
    assert '00012' in ask('上一款')
    labels=ask('哪些是利润款')
    assert '00012' in labels and '00172' not in labels
    assert '00172' in ask('哪些还没选角色')
    assert '折叠 1 条' in ask('查重复行')
    act('taskChoice')
    assert q('#records tr[data-row]').count()==1
    reset()
    print('PASS 货号确认后接续、按类别补图表、直接粘贴、选择相似款、上下款、角色与重复记录')
    use('款号,SKU编码,颜色,尺码\n00127,SK01,粉色,\n00128,SK02,红色,M')
    assert '缺少 尺码' in ask('哪些需要处理')
    act('taskChoice')
    assert '没有参与配款' in ask('这行为什么没配款')
    act('dismissTask')
    q('[data-cell="尺码"]').fill('L')
    q('#taskPrompt').fill('查 00128')
    q('#taskPrompt').press('Enter')
    assert q('[data-cell="尺码"]').input_value()=='L' and not q('#taskAnswer:visible').count()
    act('edit')
    reset()
    use('主体代号,渠道,期间,款号,版次,统计口径,净收入,成本,渠道费\nSecretOrg,线上,2026-09,A,V1,结算,7395,495.29,45')
    act('check')
    answer=ask('查看款号')
    assert '受限资料' in answer and '495.29' not in answer and 'SecretOrg' not in answer
    print('PASS 同组核对、保护未保存修正、限制受限分区问答')
    reset()
    q('#files').set_input_files([
        {'name':'商品.csv','mimeType':'text/csv','buffer':('款号,SKU编码,颜色,尺码,款式特征\n'
            'K1,S1,黑,M,图案款\nK2,S2,黑,M,基础款\nK3,S3,黑,M,图案款\nH1,HS1,黑,M,图案款、绗缝\n').encode('utf-8-sig')},
        {'name':'评审.csv','mimeType':'text/csv','buffer':('款号,版次,评审时间,结果,原因\n'
            'K1,V1,2026-09-01 10:00,不通过,印花太密\nK2,V1,2026-09-01 10:05,不通过,袖长偏短\n'
            'K3,V1,2026-09-01 10:10,通过,版型合适\nH1,V1,2026-09-01 10:15,不通过,未映射特征\n').encode('utf-8-sig')}
    ])
    ready()
    c1=ask('列出本批没通过的图案款')
    c2=ask('列出本批未通过的图案款')
    for ans in (c1,c2):
        assert 'K1' in ans and '印花太密' in ans and 'K2' not in ans and 'K3' not in ans and 'H1' not in ans,ans
        assert '未通过' in ans and '图案款' in ans and '尚未确认款式特征' in ans,ans
    amb=ask('列出本批没通过的图案款和利润款')
    assert '拆开' in amb or '多个标签' in amb,amb
    unsup=ask('列出本批缺图的图案款')
    assert '暂不支持' in unsup and '拆开' in unsup and '只查缺图' in unsup and '只查标签' in unsup,unsup
    prod=ask('查 K1 的生产进度')
    assert not q('dialog[open]').count() and ('历程' in prod or '生产' in prod),prod
    print('PASS 离线 Chrome 组合查询（没通过/未通过图案款、歧义与未支持组合提示）及生产进度不误开进度恢复')
    columns(tab,tmp)

with TemporaryDirectory(prefix='ofz-local-ask-') as name,sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    tab=browser.new_page(offline=True,locale='zh-CN',accept_downloads=True,viewport={'width':1280,'height':920},
                         device_scale_factor=1.5 if args.shots else 1)
    # 只统计模型载入的次数，不记内容。首屏不应把所有大权重预先复制进 Blob。
    tab.add_init_script("""window.largeModelBlobs=0;
      window.Blob=class extends Blob{
        constructor(parts,opts){super(parts,opts);
          if(this.type==='text/plain'&&this.size>1000000)window.largeModelBlobs++;}
      }""")
    errors=[]
    tab.on('pageerror',lambda e:errors.append(str(e)[:90]))
    tab.on('request',lambda req:errors.append('远程请求') if req.url.startswith(('http:','https:')) else None)
    try:
        main(tab,Path(name))
        assert not errors,errors
        print('PASS 离线助手验收，零外部请求')
    finally:browser.close()
