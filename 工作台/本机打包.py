"""从白名单打包本地试用版、AI 助手包、源码和品牌交图材料。只在新的输出目录内生成文件。"""
from pathlib import Path
import re,json,hashlib,zipfile,subprocess,shutil,tempfile,argparse
import atexit
from contextlib import ExitStack
from urllib.parse import unquote
staging=ExitStack()
atexit.register(staging.close)
def staging_dir(prefix):
    # 只回收本次新建的临时副本。发布目录和项目原件不在回收范围。
    return Path(staging.enter_context(tempfile.TemporaryDirectory(prefix=prefix,ignore_cleanup_errors=True)))
base=Path(__file__).resolve().parents[1]
project_license=(base/'LICENSE').read_bytes()
if not project_license.strip():
    raise SystemExit('项目许可为空，无法制作发布包。')
ap=argparse.ArgumentParser()
ap.add_argument('output',type=Path,help='新的本机发布目录')
ap.add_argument('--local-case',action='store_true',help='只在试用和品牌交图包放入本机案例。源码包始终使用自绘图。')
ap.add_argument('--github',action='store_true',help='使用 GitHub 附件名，另附可直接打开的单文件版。只接受公开示例。')
args=ap.parse_args()
if args.github and args.local_case:
    ap.error('公开版不能放入本地品牌案例。')
if not __debug__:
    raise SystemExit('打包检查需要启用 Python 断言。')
version=re.search(r"const version='(\d+\.\d+\.\d+)'",(base/'工作台'/'output.js').read_text(encoding='utf8')).group(1)
suffix={'试用':'Offline','AI助手':'AI-Assistant','品牌交图':'Photo-Templates','源码':'Source-Offline'}
dest=args.output.resolve()
local=base/'工作台'/'本地案例'
if args.local_case:
    for name in ['合图与多视角案例.xlsx','品牌交图说明.pdf','三表练习.xlsx','三表练习.json','多视角/原图.zip','多视角/款号清单.csv']:
        if not (local/name).is_file():raise SystemExit('缺少本地案例 '+name)
dest.mkdir(exist_ok=False)
work=staging_dir('galaxy-release-')
sel=['build.mjs','navigation.mjs','共用导航.css','core.js','feishu.mjs','run.mjs','test.mjs','入口模板.html','使用说明.md','服装企业取数清单.xlsx','标准.json','清单生成.py','飞书批次示例.json','示例/商品色码.csv','示例/飞书评审.csv','示例/批次.json']
sel.extend(["choose.mjs","collect.mjs","commerce.mjs","connectors.test.mjs","office.mjs","ReadData.cmd","transport.mjs","xlsx_reader.py","连接器说明.md","示例/从本地读评审.json","示例/抖店商品日表.csv","示例/抖店商品日表.json","示例/淘系商品日表.csv","示例/淘系商品日表.json","部门清单/01_设计开发导出清单.xlsx","部门清单/02_生产采购导出清单.xlsx","部门清单/03_商品运营导出清单.xlsx","部门清单/04_客服售后导出清单.xlsx","部门清单/05_直播投放导出清单.xlsx","部门清单/06_仓储物流导出清单.xlsx","部门清单/07_财务导出清单.xlsx","部门清单/08_人事行政导出清单.xlsx"])
sel.extend(["reports.js","reports.test.mjs","metrics.mjs","watch.mjs","经营报表.md","示例/sycm-M02.csv","示例/sycm-M02.json","示例/compass-M02.csv","示例/compass-M02.json","示例/compass-L01.csv","示例/compass-L01.json","示例/qianchuan-L03.csv","示例/qianchuan-L03.json"])

studio=['app.js','build.mjs','catalog.js','clean.js','intake.js','node.mjs','output.js','rules.js','theme.css','worker.js','批量.mjs','方案.md','使用说明.md','独立复核.py','第三方说明.md','验收记录.md','页面.html','本机打包.py',
        '示例/退回验货.csv','示例/三表练习.xlsx','示例/生成三表练习.py','研究/开源选型与源码研究.md','研究/源码证据.json','研究/试用与开源研究.pdf',
        'test/basics.test.mjs','test/intake.test.mjs','test/linkage.test.mjs','test/domain.test.mjs','test/review.test.mjs','test/progress.test.mjs','test/标准样例.mjs','test/浏览器验收.py','test/逐表抽查.mjs',
        'vendor/papaparse.js','vendor/xlsx.js','vendor/fflate.js','vendor/lock.json','vendor/xlsx.LICENSE','vendor/fflate.LICENSE','vendor/papaparse.LICENSE']
studio.extend(['款式图片.schema.json','streams.js','xlsx-images.js','xlsx-output.js','local-file.mjs','album.js','comparison.js','gallery.js','compare-ui.js','test/看图核对.py','test/comparison.test.mjs','image-check.js',
        '生成交图说明.py','品牌交图说明.pdf','款图与大文件.md','示例/品牌款图模板.xlsx','示例/款图练习.xlsx','示例/生成款图样例.py',
        'test/photos.test.mjs','test/款图验收.py','test/大文件样本.py','示例/分开交图示例/商品色码.xlsx','示例/分开交图示例/原图.zip',
        'vendor/zip-native.js','vendor/zipjs.LICENSE','vendor/sax.js','vendor/sax.LICENSE','vendor/noble-hashes.js','vendor/noble-hashes.LICENSE'])
pair=['01_商品评审与款图.xlsx','02_验货与商品日报.xlsx']
studio.append('test/发布验收.py')
studio.extend(['inference.js','understand.js','linkage.js','registry.js','vault.js','vision.js','session.js','library-ui.js','matching-ui.js','studio.css',
        'test/跨批验收.py','test/learning.test.mjs','test/vault.test.mjs','先读我.txt','款式库上手指南.pdf','生成款式库指南.py','示例/生成跨批练习.py',
        '模型/README.md','模型/lock.json','模型/准备参照.py'])
studio.extend('示例/跨批练习/'+name for name in pair)
studio.extend(['agent.mjs','agent-columns.mjs','agent-inference.mjs','agent-review.mjs','agent-pixels.mjs','助手预览.py','助手操作说明.md','test/agent.test.mjs','test/助手验收.py'])
tagging=['tagging.js','tag-page.mjs','tagger.js','tagger.css','tag-relink.js','feature-vision.js','feature-stream.js','browser-model.js']
studio.extend(tagging+['tag-adapter.js','tag-reader.js','tag-standalone.js','tag-stream.js','test/tagging.test.mjs','test/打标验收.py','test/feature.test.mjs','test/特征验收.py','模型/准备特征.py'])
optional=['合图双细节模板.xlsx','分图双细节模板.xlsx']
studio.extend('示例/'+n for n in optional)
studio.extend(['test/界面验收.py','款式图片.v0.7.1.schema.json','款式图片.v3.schema.json','collection.css','款式图片.v2.schema.json','示例/生成多视角案例.py','示例/合图与多视角案例.xlsx',
               '示例/分图模板.xlsx','示例/多视角/原图.zip','示例/多视角/款号清单.csv','test/multiview.test.mjs','test/多视角验收.py'])
models=json.loads((base/'工作台'/'模型'/'lock.json').read_text(encoding='utf-8'))
studio.extend(['quick-start.js','quick-start.css','test/quick-start.test.mjs','test/快速上手验收.py'])
studio.extend(['batch-tools.js','batch-ui.js','test/batch-tools.test.mjs','test/整批导入验收.py'])
studio.append('test/大批量核对验收.py')
studio.extend(['assistant.js','assistant-ui.js','assistant.css','test/assistant.test.mjs','test/本机助手验收.py'])
assert set(models)=={'bge.LICENSE','clip.LICENSE','ort.LICENSE','ort.NOTICE','ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm',
                    'ort.wasm.min.js','vision.onnx','zh.onnx','vocab.txt','参照.json','款式特征.json'}
for name,digest in models.items():
    assert Path(name).name==name and hashlib.sha256((base/'工作台'/'模型'/name).read_bytes()).hexdigest()==digest
    studio.append('模型/'+name)
for group,items in [('数据准备',sel),('工作台',studio)]:
    for k in items:
        out=work/group/k
        out.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(base/group/k,out)
tmpl=work/'数据准备'/'入口模板.html'
tmpl.write_text(tmpl.read_text(encoding='utf8').replace('<a href="./galaxy_rfc_v3_6.html">按岗位分工</a>',''),encoding='utf-8',newline='\n')
for name in ['quick-start.md','images/start.png','images/result.png','images/assistant.png','images/tags.png','images/columns.png','images/folder.png','images/download.svg']:
    path=work/'docs'/name
    path.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(base/'docs'/name,path)
intro=(base/'README.md').read_text(encoding='utf-8').split('<!-- 本地附录 -->')[0].strip()
(work/'README.md').write_text(intro+'\n',encoding='utf-8',newline='\n')
shutil.copyfile(base/'.gitignore',work/'.gitignore')
shutil.copyfile(base/'.gitattributes',work/'.gitattributes')
shutil.copyfile(base/'GitHub发布设置.json',work/'GitHub发布设置.json')
assistant_files=['AGENTS.md','自动整理.mjs','交给AI整理.txt','LICENSE']
for name in assistant_files:
    shutil.copyfile(base/name,work/name)
for task in ['数据准备/build.mjs','工作台/build.mjs']:
    flags=['--standalone'] if args.github and task=='工作台/build.mjs' else []
    subprocess.run(['node',task,*flags],cwd=work,check=True)
if args.github:
    # 单文件是独立的下载入口。源码包仍含原有两个离线网页，避免额外复制模型。
    single=work/'OpenFuZhuang.html'
    assert single.stat().st_size>100_000_000
    shutil.move(str(single),str(dest/single.name))
hint=(base/'工作台'/'先读我.txt').read_text(encoding='utf-8-sig').strip()
def checkpaths(paths):
    for path in paths:
        content=path.read_text(encoding='utf-8-sig')
        if path.suffix=='.html':links=re.findall(r'<a [^>]*href="([^"]+)"',content)
        else:links=re.findall(r'\]\((\.[^)]+)\)',content)+re.findall(r'(?:href|src)="(\.[^"]+)"',content)
        for u in links:
            if u.startswith('.'):
                # 模板由构建脚本写到压缩包根目录，按最终页面位置解析相对链接。
                parent=path.parent.parent if path.name in {'页面.html','入口模板.html'} else path.parent
                f=(parent/unquote(u.split('#')[0])).resolve()
                assert f.is_file(),(f,path.name)
def package(folder,kind):
    if (folder/'LICENSE').read_bytes()!=project_license:
        raise ValueError(kind+'包与项目许可不一致')
    files=sorted(p for p in folder.rglob('*') if p.is_file())
    checkpaths([f for f in files if f.suffix in {'.md','.html'}])
    zname=dest/(f'OpenFuZhuang-v{version}-{suffix[kind]}.zip' if args.github else f'Galaxy_清洗工作台_v{version}_{kind}.zip')
    with zipfile.ZipFile(zname,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as z:
        for p in files:
            b=p.read_bytes()
            if p.suffix=='.zip':
                with zipfile.ZipFile(p) as sub:
                    assert sub.testzip() is None and len(sub.namelist())==(5 if p.parent.name=='多视角' else 6) and all(s.endswith('.png') and '/' not in s for s in sub.namelist())
            if p.suffix not in {'.xlsx','.pdf','.zip','.png'} and 'vendor' not in p.parts and '模型' not in p.parts and '第三方许可' not in p.parts:
                text=b.decode('utf-8-sig')
                assert not any(f in text for f in ['\uFFFD', 'C:'+chr(92)+'Users'+chr(92), 'D:'+chr(92)+'Orca'+chr(92),'file:'+'///']),p
            info=zipfile.ZipInfo(p.relative_to(folder).as_posix(),(2026,12,22,0,0,0))
            z.writestr(info,b,compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
    with zipfile.ZipFile(zname) as z:
        if z.read('LICENSE')!=project_license:
            raise ValueError(kind+'压缩包中项目许可不一致')
        assert z.testzip() is None and len(z.namelist())==len(files)
        for u in z.namelist():
            assert (folder/u).resolve().is_relative_to(folder)
            assert z.read(u)==(folder/u).read_bytes()
    print(zname.name,len(files),zname.stat().st_size,hashlib.sha256(zname.read_bytes()).hexdigest())
assert not (work/'工作台'/'本地案例').exists()
if args.local_case:
    # 公开版单文件由干净白名单目录独立重建，必须和品牌案例完全分开。
    with zipfile.ZipFile(local/'多视角'/'原图.zip') as private,zipfile.ZipFile(work/'工作台'/'示例'/'多视角'/'原图.zip') as public:
        hashes=lambda z:{hashlib.sha256(z.read(n)).digest() for n in z.namelist()}
        assert hashes(private).isdisjoint(hashes(public))
package(work,'源码')
# 单独的助手包不重复嵌入 HTML 里的模型，只带本机命令、模拟数据、依赖及许可。
agent=staging_dir('galaxy-assistant-')
for name in assistant_files:
    shutil.copyfile(work/name,agent/name)
for name in ['标准.json','core.js']:
    (agent/'数据准备').mkdir(exist_ok=True)
    shutil.copyfile(work/'数据准备'/name,agent/'数据准备'/name)
allowed={'agent.mjs','agent-columns.mjs','agent-inference.mjs','agent-review.mjs','agent-pixels.mjs','助手预览.py','助手操作说明.md','批量.mjs',
         'node.mjs','local-file.mjs','xlsx-output.js','xlsx-images.js','album.js','catalog.js','clean.js','comparison.js','image-check.js',
         'inference.js','intake.js','linkage.js','assistant.js','output.js','registry.js','rules.js','streams.js','understand.js','vault.js',
         '款式图片.schema.json','示例/三表练习.xlsx'}
for name in studio:
    if name in allowed or name in tagging or name.startswith('vendor/') or name.startswith('模型/') and (name[3:] in models or name=='模型/lock.json'):
        target=agent/'工作台'/name
        target.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(work/'工作台'/name,target)
smoke=subprocess.run(['node','自动整理.mjs','--demo'],cwd=agent,capture_output=True)
assert smoke.returncode==2 and json.loads(smoke.stdout)['stats']['read']==13,smoke.stderr[:300]
package(agent,'AI助手')
slim=staging_dir('galaxy-offline-')
shutil.copyfile(work/'LICENSE',slim/'LICENSE')
(slim/'先读我.txt').write_text(hint+'\n',encoding='utf-8-sig',newline='\r\n')
if args.local_case:
    subprocess.run(['node','工作台/build.mjs','--local-case'],cwd=base,check=True)
    shutil.copyfile(base/'工作台.html',slim/'工作台.html')
    shutil.copyfile(base/'款式打标.html',slim/'款式打标.html')
else:
    shutil.copyfile(work/'工作台.html',slim/'工作台.html')
    shutil.copyfile(work/'款式打标.html',slim/'款式打标.html')
trial=(work/'index.html').read_text(encoding='utf-8').replace('./工作台/示例/','./').replace('./工作台/品牌交图说明.pdf','./品牌交图说明.pdf').replace('./工作台/款式库上手指南.pdf','./款式库上手指南.pdf')
(slim/'index.html').write_text(trial,encoding='utf-8',newline='\n')
shutil.copyfile(work/'工作台'/'研究'/'试用与开源研究.pdf',slim/'试用与开源研究.pdf')
(slim/'分开交图示例').mkdir()
for item in ['商品色码.xlsx','原图.zip']:
    shutil.copyfile(work/'工作台'/'示例'/'分开交图示例'/item,slim/'分开交图示例'/item)
(slim/'跨批练习').mkdir()
for item in pair:
    shutil.copyfile(work/'工作台'/'示例'/'跨批练习'/item,slim/'跨批练习'/item)
(slim/'第三方许可').mkdir()
for name in ['bge.LICENSE','clip.LICENSE','ort.LICENSE','ort.NOTICE']:
    shutil.copyfile(work/'工作台'/'模型'/name,slim/'第三方许可'/name)
for name in ['papaparse','xlsx','fflate','zipjs','sax','noble-hashes']:
    shutil.copyfile(work/'工作台'/'vendor'/(name+'.LICENSE'),slim/'第三方许可'/(name+'.LICENSE'))
for name in ['款式库上手指南.pdf','示例/品牌款图模板.xlsx','示例/分图模板.xlsx','示例/款图练习.xlsx']:
    shutil.copyfile(work/'工作台'/name,slim/Path(name).name)
def include_optional(folder):
    extra=folder/'需要第二张细节时'
    extra.mkdir()
    for name in optional:
        shutil.copyfile(work/'工作台'/'示例'/name,extra/name)
include_optional(slim)
case=local if args.local_case else work/'工作台'/'示例'
shutil.copyfile((local if args.local_case else work/'工作台')/'品牌交图说明.pdf',slim/'品牌交图说明.pdf')
shutil.copyfile(case/'合图与多视角案例.xlsx',slim/'合图与多视角案例.xlsx')
(slim/'多视角').mkdir()
for item in ['原图.zip','款号清单.csv']:
    shutil.copyfile(case/'多视角'/item,slim/'多视角'/item)
for k in sel:
    if k in ['build.mjs','navigation.mjs','共用导航.css','清单生成.py','入口模板.html','test.mjs','connectors.test.mjs','reports.test.mjs']:continue
    out=slim/'数据准备'/k
    out.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(work/'数据准备'/k,out)
package(slim,'试用')
# 品牌仅收交图资料和项目许可。交接时不带模型、脚本或其他部门的清单。
handoff=staging_dir('galaxy-photos-')
shutil.copyfile(work/'LICENSE',handoff/'LICENSE')
for name in ['品牌交图说明.pdf','品牌款图模板.xlsx','分图模板.xlsx','合图与多视角案例.xlsx']:
    shutil.copyfile(slim/name,handoff/name)
include_optional(handoff)
package(handoff,'品牌交图')
attachments=sorted(p for p in dest.iterdir() if p.suffix in ('.zip','.html'))
assert len(attachments)==(5 if args.github else 4)
(dest/('SHA256SUMS.txt' if args.github else 'SHA256.txt')).write_text(''.join(hashlib.sha256(p.read_bytes()).hexdigest()+'  '+p.name+'\n' for p in attachments),encoding='utf-8',newline='\n')
