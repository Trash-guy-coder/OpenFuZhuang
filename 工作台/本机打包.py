"""从白名单打包本地试用版、AI 助手包、源码和品牌交图材料。只在新的输出目录内生成文件。"""
from pathlib import Path
import sys,re,json,hashlib,zipfile,subprocess,shutil,tempfile,argparse
import atexit
from contextlib import ExitStack
from urllib.parse import unquote
staging=ExitStack()
atexit.register(staging.close)
def staging_dir(prefix):
    # 只回收本次新建的临时副本。发布目录和项目原件不在回收范围。
    return Path(staging.enter_context(tempfile.TemporaryDirectory(prefix=prefix,ignore_cleanup_errors=True))).resolve()
base=Path(__file__).resolve().parents[1]
project_license=(base/'LICENSE').read_bytes()
if not project_license.strip():
    raise SystemExit('项目许可为空，无法制作发布包。')
ap=argparse.ArgumentParser()
ap.add_argument('output',type=Path,help='新的本机发布目录')
ap.add_argument('--local-case',action='store_true',help='只在试用和品牌交图包放入本机案例。源码包只收录公开示例。')
ap.add_argument('--github',action='store_true',help='使用 GitHub 附件名。只接受公开示例。')
ap.add_argument('--windows-runtime',type=Path,metavar='ZIP',help='将浏览器工作台和离线资料合入 Windows x64 免安装包。只接受官方 node-v22.23.2-win-x64.zip，不能使用本机安装目录。')
args=ap.parse_args()
if args.windows_runtime and not args.github:
    ap.error('免安装版只随 --github 公开版构建。')
if args.github and args.local_case:
    ap.error('公开版不能放入本地品牌案例。')
if not __debug__:
    raise SystemExit('打包检查需要启用 Python 断言。')
version=re.search(r"const version='(\d+\.\d+\.\d+)'",(base/'工作台'/'output.js').read_text(encoding='utf8')).group(1)
suffix={'办公取数':'Office-MCP','试用':'Offline','AI助手':'AI-Assistant','品牌交图':'Photo-Templates','款图样表':'Photo-Examples','源码':'Source-Offline'}
# 只解出经过核对的两项。上游 https://nodejs.org/dist/v22.23.2/SHASUMS256.txt
node_home='node-v22.23.2-win-x64'
node_zip='1177b4137ba5adaa56354ae40f1080c7450e8ae09cecb47da459d1c52ac99f97'
runtime_files={'node.exe':'0d0f5e39f9f3d9587bc19f73eab3c2c9c4903fd02d6dbf9c853dd81b3d95fad4',
               'LICENSE':'8cc9bb466b19fc7e7cc99d03e9df1132021fda8b01eea2624c58bb372dbef576'}
if args.windows_runtime and hashlib.sha256(args.windows_runtime.read_bytes()).hexdigest()!=node_zip:
    ap.error('Node.js 压缩包摘要不匹配，请核对官方 Windows x64 版本。')
dest=args.output.resolve()
local=base/'工作台'/'本地案例'
if args.local_case:
    for name in ['合图与多视角案例.xlsx','品牌交图说明.pdf','三表练习.xlsx','三表练习.json','多视角/原图.zip','多视角/款号清单.csv']:
        if not (local/name).is_file():raise SystemExit('缺少本地案例 '+name)
dest.mkdir(exist_ok=False)
work=staging_dir('galaxy-release-')
sel=['build.mjs','navigation.mjs','共用导航.css','core.js','feishu.mjs','run.mjs','test.mjs','入口模板.html','使用说明.md','服装企业取数清单.xlsx','标准.json','清单生成.py','飞书批次示例.json','示例/商品色码.csv','示例/飞书评审.csv','示例/批次.json']
sel.extend(["choose.mjs","collect.mjs","commerce.mjs","connectors.test.mjs","office.mjs","ReadData.cmd","transport.mjs","xlsx_reader.py","连接器说明.md","示例/从本地读评审.json","示例/抖店商品日表.csv","示例/抖店商品日表.json","示例/淘系商品日表.csv","示例/淘系商品日表.json"])
standards=json.loads((base/'数据准备'/'标准.json').read_text(encoding='utf8'))
sel.extend('部门清单/'+d['file'] for d in standards['departments']+standards['specialists'])
service_demo='示例/部门演练/05_客服与直播演练.xlsx'
practice=['示例/部门演练/'+x+'.xlsx' for x in ('01_业务部门演练','02_财务演练_虚构','03_人事演练_虚构','04_单款复盘演练')]
practice.append(service_demo)
sel.extend(['部门演练.py','部门使用说明.txt',*practice])
office_runtime=[
    'feishu-choose.mjs','feishu-readonly.mjs','飞书只读权限.json','飞书只读接入.md',
    'office-connect.mjs','office-cli.mjs','office-records.mjs','office-batch.mjs',
    'office-service.mjs','office-ui.js','office.css','office.html',
    'design-feishu.mjs','design-cloud.mjs','design-pictures.mjs','design-feishu-ui.js','design-pictures-ui.js',
    '设计编号自动匹配.md','design-identifiers.mjs','design-ledger.mjs','design-archive.mjs','design-review.mjs','design-match-ui.js',
    '设计任务分发.md','design-platform.mjs','design-dispatch.mjs','design-send-ui.js',
    '设计款式打标.md','design-fields.mjs','design-model.mjs','design-service.mjs','design-store.mjs',
    'design-workbooks.mjs','design-ui.js','design.css',
    '企业AI准备.md','prep-model.mjs','prep-card.mjs','prep-store.mjs','prep-service.mjs','prep-file.mjs','prep-ui.js','prep.css',
    '办公取数.md','office-archive.mjs','office-assets.mjs','office-choose.mjs','ding-documents.mjs',
    'office-department.mjs','office-destination.mjs','office-file.mjs','office-index.mjs',
    'office-picker.css','office-picker.html','office-picker.js','office-picker.mjs',
    'office-values.mjs','office-view.css','office-view.js','office-view.mjs',
    'office-window.mjs','studio-store.mjs',
]
# 桌面版从明确的文件清单构建。授权状态、工作目录和用户选取的文件不在清单内。
office_runtime.extend([
    'local-workbook.mjs','report-sources.mjs','report-file.mjs','report-workbook.mjs','免接口导表.md',
    'erp-authorization.mjs','erp-export.mjs','erp-scope.mjs','erp-service.mjs','erp-ui.js','erp.css','ERP商品导出.md',
    'erp-file.mjs','erp-inbox.mjs','erp-profiles.mjs','erp-local-rows.mjs','三家ERP导表.md','七家ERP导表.md',
    'erp-pictures.mjs','erp-photo-request.mjs','erp-photo-download.mjs','erp-photo-files.mjs','erp-storage.mjs',
    'erp-style-sheet.mjs','jst-oauth-client.mjs','jst-oauth-gateway.mjs','jst-callback-check.mjs',
    'batch-ledger.mjs',
    '聚水潭OAuth接入.md','聚水潭申请.html',
])
icons=['feishu.svg','dingtalk.png','wecom.png','jst.png','wdt.png','km.png','burgeon.png','compass.png','douyin.ico',
       'guanyi.ico','huaao.ico','jackyun.ico','jd.png','pdd.ico','qianchuan.ico','qinsi.ico','regent.ico','ross.ico',
       'sycm.png','taobao.png','wanliniu.ico','wdgj.ico','xhs.ico']
origin=(base/'数据准备'/'platform-icons'/'来源.md').read_text(encoding='utf8')
for icon in icons:
    sha=hashlib.sha256((base/'数据准备'/'platform-icons'/icon).read_bytes()).hexdigest()
    assert any('(./'+icon+')' in line and sha in line for line in origin.splitlines()),icon
office_runtime.extend('platform-icons/'+name for name in ['来源.md',*icons])
office_runtime.extend(['三表试读/01_飞书_商品色码.xlsx','三表试读/02_钉钉_设计评审.xlsx','三表试读/03_企微_退回验货.xlsx'])
office_files=office_runtime+[
    'prep.test.mjs','准备看板验收.py','design.test.mjs','设计打标验收.py',
    'design-feishu.test.mjs','飞书台账验收.py',
    'design-match.test.mjs','编号核对验收.py',
    'design-delivery-fixture.mjs','design-delivery.test.mjs','设计分发验收.py',
    'feishu-readonly.test.mjs','office-archive-fixture.mjs','office-archive.test.mjs','office-destination.test.mjs',
    'office-file.test.mjs','office-picker.test.mjs','ding-documents.test.mjs','office-view.test.mjs','office.test.mjs',
    '办公取数验收.py','办公取数压力.mjs','生成试读表.mjs',
]
office_files.extend([
    'office-window.test.mjs','studio-store.test.mjs','report-file.test.mjs','erp.test.mjs','erp-plus.test.mjs','erp-profiles.test.mjs',
    'erp-file.test.mjs','ERP导表验收.py','erp-download.test.mjs','jst-oauth.test.mjs','jst-local.mjs',
    'batch-ledger.test.mjs','office-faults.test.mjs',
    '示例/免接口虚构报表.mjs','示例/三家ERP虚构导出.mjs','示例/七家ERP多图虚构导出.mjs',
])
sel.extend(office_files)
sel.extend(["reports.js","reports.test.mjs","metrics.mjs","watch.mjs","经营报表.md","示例/sycm-M02.csv","示例/sycm-M02.json","示例/compass-M02.csv","示例/compass-M02.json","示例/compass-L01.csv","示例/compass-L01.json","示例/qianchuan-L03.csv","示例/qianchuan-L03.json"])

studio=['app.js','build.mjs','catalog.js','department-exports.js','journey.js','journey-view.js','clean.js','intake.js','node.mjs','output.js','rules.js','theme.css','worker.js','批量.mjs','方案.md','使用说明.md','独立复核.py','第三方说明.md','验收记录.md','页面.html','本机打包.py',
        '示例/退回验货.csv','示例/三表练习.xlsx','示例/生成三表练习.py','研究/开源选型与源码研究.md','研究/源码证据.json','研究/试用与开源研究.pdf',
        'test/basics.test.mjs','test/intake.test.mjs','test/linkage.test.mjs','test/domain.test.mjs','test/review.test.mjs','test/progress.test.mjs','test/标准样例.mjs','test/浏览器验收.py','test/逐表抽查.mjs',
        'vendor/papaparse.js','vendor/xlsx.js','vendor/fflate.js','vendor/lock.json','vendor/xlsx.LICENSE','vendor/fflate.LICENSE','vendor/papaparse.LICENSE']
studio.extend(['款式图片.schema.json','streams.js','xlsx-images.js','xlsx-output.js','local-file.mjs','album.js','comparison.js','gallery.js','compare-ui.js','test/看图核对.py','test/comparison.test.mjs','image-check.js',
        '生成交图说明.py','品牌交图说明.pdf','款图与大文件.md','示例/品牌款图模板.xlsx','示例/款图练习.xlsx','示例/生成款图样例.py',
        'test/photos.test.mjs','test/款图验收.py','test/大文件样本.py','示例/分开交图示例/商品色码.xlsx','示例/分开交图示例/原图.zip',
        'vendor/zip-native.js','vendor/zipjs.LICENSE','vendor/sax.js','vendor/sax.LICENSE','vendor/noble-hashes.js','vendor/noble-hashes.LICENSE'])
pair=['01_商品评审与款图.xlsx','02_验货与商品日报.xlsx']
studio.extend(['test/发布验收.py','test/办公配款复核.mjs','test/department-exports.test.mjs','test/部门导出验收.py','test/订货横表压力.mjs'])
studio.extend('test/授权试读/'+name for name in (
    'main.mjs','session.mjs','trial.mjs','index.html','trial.js','trial.css',
    'fixtures.mjs','checks.test.mjs','页面验收.py','说明.md'))
studio.extend(['inference.js','understand.js','linkage.js','registry.js','metrics.js','freeze.js','vision-eval.js','vault.js','vision.js','session.js','library-ui.js','matching-ui.js','studio.css',
        'test/跨批验收.py','test/learning.test.mjs','test/vault.test.mjs','test/freeze-metrics.test.mjs','test/patch-0161.test.mjs','test/patch-0162.test.mjs','test/patch-0163.test.mjs','test/production-audit.test.mjs','test/业务对账验收.py','test/ci-regression.mjs','先读我.txt','款式库上手指南.pdf','生成款式库指南.py','示例/生成跨批练习.py',
        '模型/README.md','模型/lock.json','模型/准备参照.py'])
studio.extend('示例/跨批练习/'+name for name in pair)
photo_examples=['01_聚水潭商品档案.xlsx','02_设计原表.xlsx','03_款号台账.xlsx','04_示例款图.xlsx','照片来源.json','README.md']
studio.extend('示例/实拍/'+name for name in photo_examples)
studio.extend(['agent.mjs','agent-columns.mjs','agent-inference.mjs','agent-review.mjs','agent-pixels.mjs','助手预览.py','助手操作说明.md','test/agent.test.mjs','test/助手验收.py'])
tagging=['tagging.js','tag-page.mjs','tagger.js','tagger.css','tag-relink.js','feature-vision.js','feature-stream.js','browser-model.js']
studio.extend(tagging+['tag-adapter.js','designer-web.js','tag-reader.js','tag-standalone.js','tag-stream.js','test/tagging.test.mjs','test/打标验收.py','test/feature.test.mjs','test/特征验收.py','模型/准备特征.py'])
optional=['合图双细节模板.xlsx','分图双细节模板.xlsx']
studio.extend('示例/'+n for n in optional)
studio.extend(['test/界面验收.py','款式图片.v0.7.1.schema.json','款式图片.v3.schema.json','collection.css','款式图片.v2.schema.json','示例/生成多视角案例.py','示例/合图与多视角案例.xlsx',
               '示例/分图模板.xlsx','示例/多视角/原图.zip','示例/多视角/款号清单.csv','test/multiview.test.mjs','test/多视角验收.py'])
models=json.loads((base/'工作台'/'模型'/'lock.json').read_text(encoding='utf-8'))
studio.extend(['quick-start.js','quick-start.css','test/quick-start.test.mjs','test/快速上手验收.py'])
studio.extend(['batch-tools.js','batch-ui.js','test/batch-tools.test.mjs','test/整批导入验收.py'])
studio.extend(['test/大批量核对验收.py','test/实拍示例.test.mjs'])
studio.extend(['test/scenarios.test.mjs','test/journey.test.mjs','test/cross-team.test.mjs','test/复盘验收.py'])
studio.extend(['assistant.js','assistant-ui.js','assistant.css','test/assistant.test.mjs','test/本机助手验收.py'])
assert set(models)=={'bge.LICENSE','clip.LICENSE','ort.LICENSE','ort.NOTICE','ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm',
                    'ort.wasm.min.js','vision.onnx','zh.onnx','vocab.txt','参照.json','款式特征.json'}
for name,digest in models.items():
    assert Path(name).name==name and hashlib.sha256((base/'工作台'/'模型'/name).read_bytes()).hexdigest()==digest
    studio.append('模型/'+name)
studio.extend(['test/桌面带图大表验收.py','test/入口验收.py'])
for group,items in [('数据准备',sel),('工作台',studio)]:
    for k in items:
        out=work/group/k
        out.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(base/group/k,out)
tmpl=work/'数据准备'/'入口模板.html'
tmpl.write_text(tmpl.read_text(encoding='utf8').replace('<a href="./galaxy_rfc_v3_6.html">按岗位分工</a>',''),encoding='utf-8',newline='\n')
for name in ['desktop.md','真实试点验收清单.md','images/desktop-start.png','images/desktop-departments.png','images/office-pick.png','images/erp-import.png','images/company-board.png','images/design-match.png','images/design-assign.png','images/design-labels.png','images/design-start.png','images/design-before.png',
             '款式历程与品牌经验.md','images/journey.png','images/purchase.png','部门与软件适配.md','images/departments.png','images/order-matrix.png','quick-start.md','images/office.png','images/office-result.png','images/start.png','images/result.png','images/assistant.png','images/tags.png','images/feature-review.png','images/columns.png','images/folder.png','images/download.svg']:
    path=work/'docs'/name
    path.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(base/'docs'/name,path)
intro=(base/'README.md').read_text(encoding='utf-8').split('<!-- 本地附录 -->')[0].strip()
(work/'README.md').write_text(intro+'\n',encoding='utf-8',newline='\n')
shutil.copyfile(base/'.gitignore',work/'.gitignore')
shutil.copyfile(base/'.gitattributes',work/'.gitattributes')
shutil.copyfile(base/'GitHub发布设置.json',work/'GitHub发布设置.json')
(work/'.github'/'workflows').mkdir(parents=True,exist_ok=True)
shutil.copyfile(base/'.github'/'workflows'/'ci.yml',work/'.github'/'workflows'/'ci.yml')
assistant_files=['聚水潭授权服务.mjs','AGENTS.md','自动整理.mjs','办公取数.mjs','start-office.mjs','openfuzhuang.cmd','交给AI整理.txt','LICENSE']
for name in [*assistant_files,'数据准备/聚水潭同机联调.cmd','聚水潭同机联调.mjs']:
    shutil.copyfile(base/name,work/name)
launcher=(work/'openfuzhuang.cmd').read_bytes()
assert launcher.count(b'\r\n')==launcher.count(b'\n')>0,'Windows 启动器必须保留 CRLF'
for task in ['数据准备/build.mjs','工作台/build.mjs']:
    flags=['--standalone','--department-kit'] if args.github and task=='工作台/build.mjs' else []
    subprocess.run(['node',task,*flags],cwd=work,check=True)
if args.github:
    # 带 Windows 运行时的构建只在 app 内存放独立工作台。
    group=work/'OpenFuZhuang-Departments.zip'
    docs={'LICENSE':work/'LICENSE','00_先看这里.txt':work/'数据准备'/'部门使用说明.txt'}
    docs.update({k:work/'数据准备'/k for k in sel if k.startswith('部门清单/') or k=='服装企业取数清单.xlsx'})
    docs.update({'虚构演练/'+Path(k).name:work/'数据准备'/k for k in practice})
    with zipfile.ZipFile(group) as z:
        assert z.testzip() is None and sorted(z.namelist())==sorted(docs)
        assert all(z.read(name)==src.read_bytes() for name,src in docs.items())
    shutil.move(str(group),str(dest/f'OpenFuZhuang-v{version}-Departments.zip'))
    single=work/'OpenFuZhuang.html'
    assert single.stat().st_size>100_000_000
    single_path=(staging_dir('ofz-studio-') if args.windows_runtime else dest)/single.name
    shutil.move(str(single),str(single_path))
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
    simple=kind in ('免安装','试用')
    if simple:
        entry='openfuzhuang.cmd' if kind=='免安装' else 'openfuzhuang.html'
        assert {p.name for p in folder.iterdir()}=={'app',entry}
    license_path='app/LICENSE' if simple else 'LICENSE'
    if (folder/license_path).read_bytes()!=project_license:
        raise ValueError(kind+'包与项目许可不一致')
    files=sorted(p for p in folder.rglob('*') if p.is_file())
    checkpaths([f for f in files if f.suffix in {'.md','.html'}])
    zname=dest/'openfuzhuang.zip' if kind=='免安装' else dest/(f'OpenFuZhuang-v{version}-{suffix[kind]}.zip' if args.github else f'Galaxy_清洗工作台_v{version}_{kind}.zip')
    with zipfile.ZipFile(zname,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as z:
        for p in files:
            b=p.read_bytes()
            if p.suffix=='.zip':
                with zipfile.ZipFile(p) as sub:
                    assert sub.testzip() is None and len(sub.namelist())==(5 if p.parent.name=='多视角' else 6) and all(s.endswith('.png') and '/' not in s for s in sub.namelist())
            if p.parent==folder/'app'/'runtime' and kind=='免安装':
                assert hashlib.sha256(b).hexdigest()==runtime_files[p.name]
            elif p.suffix not in {'.xlsx','.pdf','.zip','.png','.ico'} and 'vendor' not in p.parts and '模型' not in p.parts and '第三方许可' not in p.parts:
                text=b.decode('utf-8-sig')
                assert not any(f in text for f in ['\uFFFD', 'C:'+chr(92)+'Users'+chr(92), 'D:'+chr(92)+'Orca'+chr(92),'file:'+'///']),p
            info=zipfile.ZipInfo(p.relative_to(folder).as_posix(),(2026,12,26,0,0,0))
            z.writestr(info,b,compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
    with zipfile.ZipFile(zname) as z:
        if z.read(license_path)!=project_license:
            raise ValueError(kind+'压缩包中项目许可不一致')
        assert z.testzip() is None and len(z.namelist())==len(files)
        root=folder.resolve()
        for u in z.namelist():
            assert (folder/u).resolve().is_relative_to(root)
            assert z.read(u)==(folder/u).read_bytes()
    print(zname.name,len(files),zname.stat().st_size,hashlib.sha256(zname.read_bytes()).hexdigest())
assert not (work/'工作台'/'本地案例').exists()
if args.local_case:
    # 公开版工作台由干净白名单目录独立重建，必须和品牌案例完全分开。
    with zipfile.ZipFile(local/'多视角'/'原图.zip') as private,zipfile.ZipFile(work/'工作台'/'示例'/'多视角'/'原图.zip') as public:
        hashes=lambda z:{hashlib.sha256(z.read(n)).digest() for n in z.namelist()}
        assert hashes(private).isdisjoint(hashes(public))
package(work,'源码')
# 单独的助手包不重复嵌入 HTML 里的模型，只带本机命令、模拟数据、依赖及许可。
agent=staging_dir('galaxy-assistant-')
for name in assistant_files:
    shutil.copyfile(work/name,agent/name)
# 企业AI准备.md 引用的演练表随助手、办公取数和免安装包保留相同相对路径。
for name in office_runtime+[service_demo,'标准.json','core.js','reports.js','feishu.mjs','collect.mjs','commerce.mjs','office.mjs','metrics.mjs','transport.mjs']:
    (agent/'数据准备'/name).parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(work/'数据准备'/name,agent/'数据准备'/name)
allowed={'agent.mjs','agent-columns.mjs','agent-inference.mjs','agent-review.mjs','agent-pixels.mjs','助手预览.py','助手操作说明.md','批量.mjs',
         'node.mjs','local-file.mjs','xlsx-output.js','xlsx-images.js','album.js','catalog.js','department-exports.js','journey.js','journey-view.js','clean.js','comparison.js','image-check.js',
         'inference.js','intake.js','linkage.js','assistant.js','output.js','registry.js','metrics.js','freeze.js','vision-eval.js','rules.js','streams.js','understand.js','vault.js',
         '款式图片.schema.json','示例/三表练习.xlsx','batch-tools.js'}
for name in studio:
    if name in allowed or name in tagging or name.startswith('vendor/') or name.startswith('模型/') and (name[3:] in models or name=='模型/lock.json'):
        target=agent/'工作台'/name
        target.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(work/'工作台'/name,target)
smoke=subprocess.run(['node','自动整理.mjs','--demo'],cwd=agent,capture_output=True)
assert smoke.returncode==2 and json.loads(smoke.stdout)['stats']['read']==13,smoke.stderr[:300]
# 只读办公表的轻量包复用同一套清洗器，无需安装图片模型。
office=staging_dir('ofz-office-')
for file in sorted(agent.rglob('*')):
    if not file.is_file():continue
    rel=file.relative_to(agent)
    if rel.parts[0]=='工作台':
        if rel.parts[1] in ('模型','示例') or file.name in {'助手操作说明.md','助手预览.py'}:continue
    elif rel.parts[0]!='数据准备' and file.name not in {'办公取数.mjs','start-office.mjs','openfuzhuang.cmd','聚水潭授权服务.mjs','LICENSE'}:continue
    (office/rel).parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(file,office/rel)
guide=(work/'AGENTS.md').read_text('utf8').split('## 先确定资料范围')[0].split('## 明确要求')[1]
guide=guide.replace('已有本机原表就直接按下文整理。','原表和款图的离线导入请使用完整 AI 助手包或离线网页。')
(office/'AGENTS.md').write_text('# 明确要求'+guide.strip()+'\n',encoding='utf8',newline='\n')
(office/'先读我.txt').write_text(
    'OpenFuZhuang · 企业 AI 前置准备与办公取数\n'
    '整包解压后双击「openfuzhuang.cmd」。需要 Node.js 22。\n'
    'Windows 使用 Chrome 或 Edge 独立应用窗口。需要时点「全屏显示」，按 Esc 返回。\n'
    '首页可直接导入报表，选择对应的 ERP 可按款号和 SKU 核对图片。\n'
    '设计打标原表和款号台账各支持 2 GB 的带图 XLSX，分别计算。\n'
    '设计部可点「从飞书选款号台账」直接选同品牌多维表格，也能导入本机台账。\n'
    '核对子表，确认读取后自动匹配。点原图或台账图放大核对，确认合并后本机可看图打标。详见「数据准备/设计编号自动匹配.md」。\n'
    '设计经理点「设计打标」，上传款式表，勾选参加打标的同事。未选的款合成一张经理表。\n'
    '在「单独发给设计人」选择飞书、钉钉或企业微信，按提示授权，核对收件人和款式，点确认发送。\n'
    '每人仅收自己的打标表。企微使用智能机器人近期单聊。详见「数据准备/设计任务分发.md」。\n'
    '设计人点「收到任务」，打开自己的 XLSX，点选标签并保存交回表。经理点「导入打标表」合并。\n'
    '新款从初稿就加「款式标签」列。可下载空白初稿表，详见「数据准备/设计款式打标.md」。\n'
    '负责人点「设置企业」，选经营方式和产品来源，确认分工后按岗位生成任务单。\n'
    '需要分别投递时，为相应岗位选择经授权的本机文件夹。生成岗位任务单时不发消息。\n'
    '同事点「收到任务」，选择自己的任务单，再选择有权限的原表。异地只交回汇总回执。\n'
    '看板在本机保存。负责人点「查看进度」核对原始依据和交接问题。详见「数据准备/企业AI准备.md」。\n'
    '首页三个平台按钮下方可点「选择文件夹」，核对子表时也能改。请选项目目录以外的本机文件夹。\n'
    '工作台会记住保存位置，每批新建一个文件夹。点「恢复默认」可以改回原目录，已保存的资料不会移动。\n'
    '已有有效授权，点平台直接进入部门选择。首次授权时，在飞书或钉钉确认，企业微信用手机扫码。\n'
    '连接后选部门，点一份表格，核对子表后点「确认全量读取并清洗」。不用填品牌、编号或链接。\n'
    '选部门后，表格列表就在原页面。飞书选多维表格，钉钉选 AI 表格，企业微信选智能表格。\n'
    '也可点「去企微选表」，在企业微信打开智能表格，回原工作台点表名。没有更新可点「刷新列表」。\n'
    '选表页由本机工作台提供。企微先筛选最近浏览的文件列表，只显示智能表格，一分钟内短暂同步最近一项。\n'
    '所有可读行都在范围内，包括视图筛掉的行。请确认同一品牌并核对权限。设计开发的款图可同步到当前页，其他附件按需勾选。\n'
    '点记录、标签、保存文件、链接或待核事项的数字，就能查看对应内容。点图片可放大，点网址才会打开网页。\n'
    '日后可双击「查看本批资料.html」离线看索引。保留整个结果目录，避免丢失附件。Excel 里的「链接」页也可点开普通网址。\n'
    '点「打开结果文件夹」查看「部门清洗」。类型不明确的子表先做基础清洗，单独留待核对。\n'
    '需要指定视图、标准报表、文档正文或手动选列时，点「其他读取方式」。\n'
    '完整资料模式支持表格、标签、文档正文及可选附件下载。飞书个人授权会同时申请持续访问以自动续期。\n'
    '已有账号可能有编辑权限。工作台只会读取你确认的资料，不会改动平台上的文件。\n'
    '授权完成后回到原窗口继续。页面过期后重新双击「openfuzhuang.cmd」。\n'
    '员工无需输入应用凭据。授权前请核对企业和账号，确认列之前不会读取表中记录。\n'
    '管理员接入条件见「数据准备/办公取数.md」。请遵守 LICENSE。',
    encoding='utf-8-sig',newline='\r\n')
def check_office(folder,node='node'):
    assert (folder/'数据准备'/service_demo).read_bytes()==(work/'数据准备'/service_demo).read_bytes()
    for opt in ['--config','--check']:
        probe=subprocess.run([node,'办公取数.mjs',opt],cwd=folder,stdout=subprocess.PIPE,check=True)
        payload=json.loads(probe.stdout)
        if opt=='--check':
            assert payload['version']==version and payload['loginChecked'] is False
        else:
            assert payload['mcpServers']['openfuzhuang']['args']==[str(folder/'办公取数.mjs'),'--mcp']
    temp_batch=staging_dir('ofz-office-demo-')
    probe=subprocess.run([node,'--input-type=module','-e',
        "import {demoBatch} from './数据准备/office-batch.mjs';console.log(JSON.stringify((await demoBatch({root:process.argv[1]})).summary));",
        str(temp_batch)],cwd=folder,capture_output=True,check=True)
    demo=json.loads(probe.stdout)
    assert demo['demo'] and (demo['read'],demo['kept'],demo['held'],demo['bound'])==(6,5,1,3)
check_office(office)
check_office(agent)
package(office,'办公取数')
package(agent,'AI助手')
if args.windows_runtime:
    portable=staging_dir('ofz-windows-')
    app=portable/'app'
    shutil.copytree(office,app,ignore=shutil.ignore_patterns('openfuzhuang.cmd','先读我.txt'))
    shutil.copyfile(office/'openfuzhuang.cmd',portable/'openfuzhuang.cmd')
    shutil.copyfile(single_path,app/'工作台.html')
    runtime=app/'runtime'
    runtime.mkdir()
    with zipfile.ZipFile(args.windows_runtime) as upstream:
        for filename,expected in runtime_files.items():
            blob=upstream.read(node_home+'/'+filename)
            assert hashlib.sha256(blob).hexdigest()==expected
            (runtime/filename).write_bytes(blob)
    assert (app/'start-office.mjs').is_file()
    assert not any(app.rglob('*.cmd'))
    if sys.platform=='win32':
        check_office(app,str(runtime/'node.exe'))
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
if not args.local_case:
    (slim/'服装样图').mkdir()
    for name in photo_examples:
        shutil.copyfile(work/'工作台'/'示例'/'实拍'/name,slim/'服装样图'/name)
case=local if args.local_case else work/'工作台'/'示例'
shutil.copyfile((local if args.local_case else work/'工作台')/'品牌交图说明.pdf',slim/'品牌交图说明.pdf')
shutil.copyfile(case/'合图与多视角案例.xlsx',slim/'合图与多视角案例.xlsx')
(slim/'多视角').mkdir()
for item in ['原图.zip','款号清单.csv']:
    shutil.copyfile(case/'多视角'/item,slim/'多视角'/item)
for k in sel:
    if k in office_files:continue
    if k in ['build.mjs','navigation.mjs','共用导航.css','清单生成.py','部门演练.py','入口模板.html','test.mjs','connectors.test.mjs','reports.test.mjs']:continue
    out=slim/'数据准备'/k
    out.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(work/'数据准备'/k,out)
if args.windows_runtime:
    # 桌面版只提供一个启动器。内嵌部门清单的工作台取代普通页面，其余离线资料原样并入。
    for item in slim.rglob('*'):
        if not item.is_file() or item==slim/'工作台.html':continue
        rel=item.relative_to(slim)
        # 配置读取只需 choose.mjs 和随包运行时，原脚本依赖系统 Node.js。
        if rel.as_posix()=='数据准备/ReadData.cmd':continue
        target=app/rel
        if target.exists():
            assert target.read_bytes()==item.read_bytes(),target.name
            continue
        target.parent.mkdir(parents=True,exist_ok=True)
        if rel.as_posix() in ('index.html','数据准备/经营报表.md','数据准备/连接器说明.md'):
            info=item.read_text(encoding='utf-8')
            info=info.replace('在 Windows 双击本目录的','在 Windows 的 app/数据准备 文件夹打开终端，运行')
            info=info.replace('双击 `数据准备/ReadData.cmd`','在 app/数据准备 文件夹打开终端，运行 `ReadData.cmd`')
            info=info.replace('在「数据准备」文件夹运行','在「app/数据准备」文件夹打开终端，运行')
            target.write_text(info.replace('ReadData.cmd','../runtime/node.exe choose.mjs'),encoding='utf-8',newline='\n')
        else:
            shutil.copyfile(item,target)
    assert (app/'数据准备'/'choose.mjs').is_file()
    assert not any(app.rglob('*.cmd'))
    package(portable,'免安装')
else:
    offline=staging_dir('ofz-offline-entry-')
    shutil.copytree(slim,offline/'app')
    (offline/'openfuzhuang.html').write_text("""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>OpenFuZhuang</title>
<meta name="referrer" content="no-referrer">
<meta http-equiv="refresh" content="0;url=./app/工作台.html">
</head><body><p>请完整解压后<a href="./app/工作台.html">打开离线工作台</a>。</p></body></html>
    """,encoding='utf-8',newline='\n')
    package(offline,'试用')
# 品牌仅收交图资料和项目许可。交接时不带模型、脚本或其他部门的清单。
handoff=staging_dir('galaxy-photos-')
shutil.copyfile(work/'LICENSE',handoff/'LICENSE')
for name in ['品牌交图说明.pdf','品牌款图模板.xlsx','分图模板.xlsx','合图与多视角案例.xlsx']:
    shutil.copyfile(slim/name,handoff/name)
include_optional(handoff)
package(handoff,'品牌交图')
if args.github:
    photos_pack=staging_dir('galaxy-photo-examples-')
    shutil.copyfile(work/'LICENSE',photos_pack/'LICENSE')
    for name in photo_examples:
        shutil.copyfile(work/'工作台'/'示例'/'实拍'/name,photos_pack/name)
    (photos_pack/'先看这里.txt').write_text(
        f'OpenFuZhuang v{version} · 服装款图样表\n\n'
        '完整解压后，每次只选下面一步需要的文件。所有图片已嵌入 Excel。\n\n'
        '先看款式配图\n'
        '打开 Windows 桌面版，点「导入本机报表」→「选择报表」，选择 01_聚水潭商品档案.xlsx。\n'
        '预期看到 4 款、12 个 SKU、36 处图片引用。点牛仔夹克的细节图可以放大。\n\n'
        '试一次自动找款号\n'
        '点「设计打标 → 上传款式表」，选择 02_设计原表.xlsx。\n'
        '保留「同步显示款图」，确认整理。点「导入已有台账」，选择 03_款号台账.xlsx。\n'
        '4 款应全部匹配，左侧是正面、右侧是同款背面。核对后点「确认合并 4 行」。\n'
        '勾选小禾和小岚，生成本机任务表。小禾分到 2 款，小岚 1 款，经理 1 款。\n'
        '点小禾的「直接打标」即可练习，无需登录或发送任务。\n\n'
        '看五个角度\n'
        '在首页点「导入本机报表」→「款式库与示例」，直接在当前窗口使用。\n'
        '点「用示例试一遍」，试着问「这款为什么没过稿」。\n'
        '也可单独导入 04_示例款图.xlsx，只查看这件细条纹夹克的五张示例图。\n\n'
        f'工具可从发布页下载\nhttps://github.com/Trash-guy-coder/OpenFuZhuang/releases/tag/v{version}\n\n'
        '请将演示样表和企业数据分开。样表的款号、人员、尺码和业务记录均为虚构。\n'
        '17 张款图均由 AI 生成，仅供演练。\n'
        '逐款来源详见 README.md 和照片来源.json。\n',
        encoding='utf-8-sig',newline='\r\n')
    package(photos_pack,'款图样表')
attachments=sorted(p for p in dest.iterdir() if p.suffix in ('.zip','.html'))
assert len(attachments)==(7 if args.windows_runtime else 8 if args.github else 5)
if args.windows_runtime:
    assert (dest/'openfuzhuang.zip').is_file()
    assert not (dest/'OpenFuZhuang.html').exists() and not (dest/f'OpenFuZhuang-v{version}-Offline.zip').exists()
(dest/('SHA256SUMS.txt' if args.github else 'SHA256.txt')).write_text(''.join(hashlib.sha256(p.read_bytes()).hexdigest()+'  '+p.name+'\n' for p in attachments),encoding='utf-8',newline='\n')
