"""从命令行启动离线整理，重新打开核对页。只用自绘三表及显式指定的测试款。"""
from pathlib import Path
from hashlib import sha256
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from subprocess import run
from playwright.sync_api import sync_playwright
import argparse
import json

root=Path(__file__).resolve().parents[2]
parser=argparse.ArgumentParser()
parser.add_argument('--root',type=Path,default=root,help='解压后的助手包或源码根目录')
parser.add_argument('--case',type=Path,default=root/'工作台'/'示例'/'合图与多视角案例.xlsx')
parser.add_argument('--python',type=Path,help='可选的 Pillow 环境')
parser.add_argument('--shots',type=Path)
parser.add_argument('--pink',action='store_true',help='检查主动生成过本机三表练习的源码目录')
args=parser.parse_args()

def run_tool(code,*arguments):
    p=run(['node','自动整理.mjs',*map(str,arguments)],cwd=args.root,capture_output=True,timeout=180)
    assert len(p.stdout.splitlines())==1,p.stderr[:150]
    j=json.loads(p.stdout)
    assert p.returncode==code and j['protocol']=='galaxy-assistant/1',(p.returncode,j.get('message'))
    return j

def exercise(folder):
    target=folder/'练习'
    opt=['--python',str(args.python.resolve())] if args.python else []
    check=run_tool(2,'--demo','--out',target,'--previews',*opt)
    assert check['stats']['read']==13 and check['stats']['ok']==11
    assert check['binding']['unbound']==2 and check['photos']['photos']==5 and check['issueCount']==3
    assert check['pictures']['included']==5 and check['pictures']['failed']==0,check['warnings']
    demo_style='JK001' if args.pink else '00127'
    sample=args.root/'工作台'/('本地案例' if args.pink else '示例')/'三表练习.xlsx'
    with ZipFile(sample) as x,ZipFile(target/'common.zip') as z:
        ids=[json.loads(line) for line in z.read('款式图片.jsonl').splitlines()]
        assert {item['款号'] for item in ids}=={demo_style}
        # 公开三表的第 3 列为细节，输出按平铺、上身、细节分组。本机三表按首页顺序。
        order=[1,2,3,4,5] if args.pink else [1,2,4,5,3]
        assert [item['SHA256'] for item in ids]==[sha256(x.read('xl/media/image%d.png'%i)).hexdigest() for i in order]
    assert json.loads((target/'识别报告.json').read_text(encoding='utf-8'))==check
    real=folder/'款式'
    case=run_tool(0,'--scope','TEST-A','--out',real,'--previews',*opt,args.case.resolve())
    assert case['photos']['photos']==5 and case['pictures']['included']==5,case
    assert not (real/'originals.zip').exists()
    with ZipFile(real/'common.zip') as z:
        assert z.testzip() is None and len(z.read('款式图片.jsonl').splitlines())==5
        assert all(not k.endswith(('.jpg','.png','.webp','.html')) for k in z.namelist())
    repeat=run_tool(0,'--scope','TEST-A','--rules',real/'列规则.json',args.case.resolve())
    assert repeat['sheets'][0]['origin']=='同品牌列规则' and not repeat['written']
    print('PASS 助手入口、未配与待核分开、标准包不带图、同品牌列规则复用',flush=True)
    unknown=folder/'模糊表.csv'
    unknown.write_text('品款代字,单件货码,销售规格,推广宝贝名\n00127,SK01,松绿 / M,云雾条纹翻领衬衫',encoding='utf-8-sig')
    pending=folder/'核对'
    cfg=['--scope','TEST-B','--day','2026-12-21']
    info=run_tool(2,*cfg,'--out',pending,unknown)
    assert info['models']['language']=='local' and info['status']=='needs_mapping'
    assert not (pending/'common.zip').exists()
    approval=json.loads((pending/'确认单.json').read_text(encoding='utf-8'))
    assert not approval['sheets'][0]['approved']
    approval['sheets'][0]['approved']=True
    ack=folder/'本次已核实.json'
    ack.write_text(json.dumps(approval),encoding='utf-8')
    assert run_tool(0,*cfg,'--decisions',ack,unknown)['stats']['ok']==1
    unknown.write_text('品款代字,单件货码,销售规格,推广宝贝名\n00127,SK02,松绿 / L,云雾条纹翻领衬衫',encoding='utf-8-sig')
    assert '不匹配' in run_tool(1,*cfg,'--decisions',ack,unknown)['message']
    print('PASS 中文模型建议需核实，明确确认后通过，原表变化后阻止重放',flush=True)
    probe=folder/'主图.csv'
    probe.write_text('款号,主图\nJK001,RAW.png',encoding='utf-8-sig')
    img=folder/'RAW.png'
    with ZipFile(args.case) as z:
        img.write_bytes(z.read('xl/media/image1.png'))
    picture=folder/'核图'
    ambiguous=run_tool(2,'--out',picture,'--previews',*opt,probe,img)
    assert ambiguous['models']['vision']=='local' and not ambiguous['photos']['photos']
    assert not json.loads((picture/'确认单.json').read_text(encoding='utf-8'))['photos'][0]['approved']
    print('PASS 未标类型的主图自动建议，未确认时没有正式配图',flush=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True)
        c=browser.new_context(offline=True,locale='zh-CN')
        page=c.new_page()
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)[:120]))
        page.on('request',lambda r:errors.append(r.url[:50]) if r.url.startswith(('http:','https:')) else None)
        page.on('console',lambda m:errors.append(m.text[:140]) if m.type=='error' else None)
        for name,base,count in [('hold',target,5),('case',real,5),('unknown',picture,1)]:
            page.goto((base/'看图核对.html').as_uri(),wait_until='load')
            assert page.locator('img').count()==count and page.locator('img').evaluate_all(
                '(a)=>a.every(i=>i.complete&&i.naturalWidth>0&&i.naturalHeight>0&&Math.max(i.naturalHeight,i.naturalWidth)<=480)'),errors
            body=page.locator('body').inner_text()
            if base==target:
                assert '实检量 4' in body and '可复架量 5' in body and '按 SKU 参考' in body and demo_style in body
            assert 'RAW.png' not in body
            for width in [320,390,768,1360]:
                page.set_viewport_size({'width':width,'height':760})
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
            if args.shots:
                args.shots.mkdir(parents=True,exist_ok=True)
                page.screenshot(path=args.shots/(name+'.png'),full_page=True)
            page.locator('figure a').first.click()
            page.wait_for_url('**/*.jpg')
            assert page.locator('img').evaluate('(i)=>i.naturalWidth>0')
        browser.close()
        assert not errors,errors
    print('PASS 本机核对页四档宽度、点图放大，无外部请求或页面错误',flush=True)

with TemporaryDirectory(prefix='galaxy-assistant-check-',ignore_cleanup_errors=True) as tmp:
    exercise(Path(tmp))
