"""手动运行的本机发布检查。只读公开示例，临时生成压力样本，不提交代码、不上传文件。"""
from argparse import ArgumentParser
from contextlib import closing
from io import BytesIO
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import os
import re
import shutil
import sys

TEST=Path(__file__).resolve().parent
ROOT=TEST.parents[1]
ENV={**os.environ,'PYTHONUTF8':'1','PYTHONDONTWRITEBYTECODE':'1'}
ENV.pop('PYTHONOPTIMIZE',None)

def check(label,*args,capture=False):
    print('\n──',label,flush=True)
    proc=run(list(map(str,args)),cwd=ROOT,env=ENV,check=False,
             capture_output=capture,encoding='utf8' if capture else None)
    if capture:
        print(proc.stdout if proc.returncode else '\n'.join(proc.stdout.splitlines()[-9:]),flush=True)
        if proc.stderr:print(proc.stderr,file=sys.stderr,flush=True)
    if proc.returncode:raise SystemExit(f'{label} 未通过，退出码 {proc.returncode}。')
    return proc.stdout

def python(name,*args):
    check(name,sys.executable,'-B','-u',TEST/(name+'.py'),*args)

def audit_samples(temp):
    from openpyxl import load_workbook
    samples=temp/'逐表抽查'
    check('逐表生成公开样包','node',TEST/'逐表抽查.mjs',samples)
    bundles=sorted(samples.glob('*.zip'))
    assert len(bundles)==66,'业务表数量变化，请检查新增类型及验收覆盖'
    assert {'C05','L05'}<={p.stem for p in bundles},'缺少客服高频问题或直播讲解要点样包'
    check('独立复核',sys.executable,'-B',ROOT/'工作台/独立复核.py',*bundles,capture=True)
    n=links=0
    for path in bundles:
        with ZipFile(path) as z:
            assert z.testzip() is None,path.name
            data=BytesIO(z.read('核对与标准表.xlsx'))
        with closing(load_workbook(data)) as book:
            indexes=[]
            for row in book['使用说明']['A']:
                if not row.hyperlink:continue
                link=row.hyperlink
                assert not link.target and link.location.endswith("'!A1"),path.name
                indexes.append(link.location.split("'")[1])
            assert sorted(indexes)==sorted(set(book.sheetnames)-{'使用说明'}),path.name
            links+=len(indexes)
            if '问题汇总' in book.sheetnames:
                for row in book['问题汇总']['F'][1:]:
                    link=row.hyperlink
                    assert link and not link.target,path.name
                    sheet,cell=link.location.split('!')
                    assert book[sheet.strip("'")][cell].value==row.value,path.name
                    n+=1
    print('PASS',len(bundles),'份业务包，目录链接',links,'处，问题定位',n,'处',flush=True)

def browser_tests(temp,stress):
    check('办公取数确认页',sys.executable,'-B','-u',ROOT/'数据准备'/'办公取数验收.py')
    check('三平台授权试读页（模拟）',sys.executable,'-B','-u',TEST/'授权试读'/'页面验收.py')
    if stress:
        check('办公取数 8 万行','node',ROOT/'数据准备'/'办公取数压力.mjs')
        check('订货会尺码横表 2 万行','node',TEST/'订货横表压力.mjs')
    for name in ['复盘验收','快速上手验收','本机助手验收','部门导出验收','整批导入验收','界面验收','看图核对','多视角验收','助手验收','跨批验收']:
        python(name)
    python('跨批验收','--practice',ROOT/'工作台/示例/跨批练习')
    if not stress:
        for name in ['浏览器验收','款图验收','特征验收','打标验收']:python(name)
        return
    python('浏览器验收','--large')
    python('大批量核对验收')
    python('本机助手验收','--app',ROOT/'工作台.html')
    embed,many,tags=temp/'混合嵌图',temp/'多文件',temp/'打标'
    python('大文件样本',embed,'--count',768,'--width',512,'--height',448,'--rows',120000)
    python('大文件样本',many,'--many',40000)
    python('款图验收','--load',embed,'--many',many,'--all-volumes','--stream')
    python('大文件样本',tags,'--count',100)
    shutil.copyfile(embed/'大色码.xlsx',tags/'大色码.xlsx')
    python('打标验收','--large',tags)
    python('特征验收','--large',tags,'--bulk')
    python('跨批验收','--capacity',embed/'大色码.xlsx')

def main():
    parser=ArgumentParser(description=__doc__)
    mode=parser.add_mutually_exclusive_group()
    mode.add_argument('--core',action='store_true',help='仅运行 Node 测试及逐表复核，免浏览器')
    mode.add_argument('--samples-only',action='store_true',help='仅生成并独立复核公开样包和表内链接')
    mode.add_argument('--stress',action='store_true',help='另测 12 万行、4 万张图片、混合嵌图和跨批恢复')
    args=parser.parse_args()
    if not __debug__:parser.error('请关闭 Python 优化模式后运行，确保全部断言生效。')
    if args.samples_only:
        with TemporaryDirectory(prefix='ofz-ci-') as name:
            audit_samples(Path(name))
        return
    if not args.core:
        for name in ['index.html','工作台.html','款式打标.html','OpenFuZhuang.html']:
            if not (ROOT/name).is_file():
                parser.error('请先运行 node 数据准备/build.mjs 和 node 工作台/build.mjs --standalone。')
        if (ROOT/'工作台/本地案例').exists():
            parser.error('浏览器发布验收使用公开示例。请在公开源码副本中构建后运行。')
    tests=sorted((ROOT/'数据准备').glob('*test.mjs'))+sorted(TEST.glob('*.test.mjs'))
    tests.append(TEST/'授权试读'/'checks.test.mjs')
    result=check('Node 回归','node','--test','--test-reporter=tap','--test-concurrency=3',*tests,capture=True)
    assert re.search(r'(?m)^# pass [1-9]\d*$',result) and re.search(r'(?m)^# skipped 0$',result),'存在未运行的测试，请检查本机图片解码和浏览器依赖。'
    with TemporaryDirectory(prefix='ofz-public-qa-',ignore_cleanup_errors=True) as name:
        temp=Path(name)
        ENV.update(TMP=name,TEMP=name,TMPDIR=name)
        audit_samples(temp)
        python("业务对账验收")
        if not args.core:browser_tests(temp,args.stress)
    print('PASS 本机'+('核心' if args.core else '完整含压力' if args.stress else '常规')+'验收。仅验证公开与模拟资料。')

if __name__=='__main__':
    main()
