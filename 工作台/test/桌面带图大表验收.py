"""桌面带图导表验收。默认每份 32 MiB，加 --stress 实测每份正好 2 GiB。只用虚构文件和本机服务。"""
import argparse
import base64
import hashlib
import http.client
import io
import json
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
import zipfile
import zlib
from contextlib import contextmanager
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
TWO_GIB = 2**31
BASE = """import {createReviewWorkbook} from './工作台/xlsx-output.js';
import {fflate} from './工作台/node.mjs';
import {sampleImage} from './数据准备/示例/七家ERP多图虚构导出.mjs';
const {sheet,finish}=createReviewWorkbook(fflate),photos=[];
const n=Number(process.argv[1]),mode=process.argv[2],design=mode==='original'||mode==='ledger';
const rows=[design?['品牌','款号','SKU','款名','款图','品类']:['款号','SKU编码','颜色','尺码','主图']];
for(let i=0;i<n;i++){
 const num=String(mode==='ledger'?n-i:i+1).padStart(4,'0');
 rows.push(design?['演练',mode==='ledger'?'SIZE'+num:'','CODE'+num,'样衣'+num,'','上衣']:['SIZE'+num,'CODE'+num,'蓝','M','']);
 photos.push({row:i+2,column:5,image:{ext:'png',width:2048,height:1365,bytes:sampleImage(0,0).bytes}});
}
sheet(design?'设计款式':'商品色码表',rows,design?[15,18,16,20,22,14]:[19,18,12,9,22],[],false,[0,1],photos);
process.stdout.write(finish());"""
DRIVER = """import {createOffice} from './数据准备/office-service.mjs';
import {realpath} from 'node:fs/promises';
const root=await realpath(process.argv[1]);
let opened=0;
const svc=await createOffice({
  root, full:true, desktop:true, autoLaunch:false, driver:{providers:()=>({})},
  launch:async p=>{if(!p.startsWith(root))throw Error();opened++},
  erpOptions:{env:{},vault:null,fetcher:async()=>{throw Error('offline')}}
});
console.log(svc.address);
process.stdin.once('data',()=>{
  svc.close();
  console.log(JSON.stringify({maxMiB:Math.round(process.resourceUsage().maxRSS/1024),opened}));
  setTimeout(()=>process.exit(0),250);
});"""


def chunk(t, data):
    return struct.pack('>I', len(data)) + t + data + struct.pack('>I', zlib.crc32(data, zlib.crc32(t)))


def png(i, height, need=0, ledger=False):
    # 真实 RGB 像素和静态 PNG 数据，只有末图使用少量说明字节对齐边界。
    color = bytes(((i * 11 + 29 + int(ledger)) % 256, (i * 7 + 12) % 256, i % 256))
    row = b'\0' + color * 2048
    body = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>2I5B', 2048, height, 8, 2, 0, 0, 0))
    body += chunk(b'IDAT', zlib.compress(row * height, 0))
    if need:
        extra = need - len(body) - 24
        assert 9 <= extra <= 16384
        body += chunk(b'tEXt', b'Comment\0' + b'x' * (extra - 8))
    return body + chunk(b'IEND', b'')


def make(path, limit, count, mode='erp'):
    base = subprocess.check_output(['node', '--input-type=module', '-e', BASE, str(count), mode], cwd=ROOT)
    hashes, media = [], []
    with zipfile.ZipFile(io.BytesIO(base)) as src, zipfile.ZipFile(path, 'w', allowZip64=False) as dest:
        remaining = limit - 22 - sum(76 + 2 * len(k.encode()) for k in src.namelist())
        for name in src.namelist():
            if name.startswith('xl/media/'):
                media.append(name)
            else:
                data = src.read(name)
                remaining -= len(data)
                dest.writestr(name, data)
        assert len(media) == count
        for i, name in enumerate(media):
            last = i + 1 == count
            data = png(i, (remaining - 1300) // 6145 if last else 1365, remaining if last else 0, mode == 'ledger')
            hashes.append(hashlib.sha256(data).hexdigest())
            dest.writestr(name, data)
            remaining -= len(data)
        assert remaining == 0
    assert path.stat().st_size == limit and len(set(hashes)) == count
    return hashes


@contextmanager
def api(dest):
    proc = subprocess.Popen(['node', '--input-type=module', '-e', DRIVER, str(dest)], cwd=ROOT,
                            encoding='utf8', stdout=subprocess.PIPE, stdin=subprocess.PIPE)
    try:
        url = urlsplit(proc.stdout.readline().strip())
        assert url.hostname == '127.0.0.1' and url.scheme == 'http'

        def post(body, size=0, expected=200, kind='goods-local-xlsx'):
            server = http.client.HTTPConnection(url.hostname, url.port, timeout=400)
            try:
                path = '/prep-file/' + kind if size else '/local'
                headers = {'Origin': 'http://' + url.netloc, 'X-Office-Session': url.fragment,
                           'Content-Type': 'application/octet-stream' if size else 'application/json'}
                if size:
                    headers['Content-Length'] = str(size)
                server.request('POST', path, body if size else json.dumps(body).encode(), headers)
                response = server.getresponse()
                payload = json.loads(response.read())
                assert response.status == expected, (response.status, payload.get('error'))
                return payload
            finally:
                server.close()

        def act(key, **kwargs):
            return post({'action': 'erp', 'command': dict(type=key, source='local', **kwargs)})

        yield post, act
    finally:
        if proc.poll() is None:
            try:
                usage = json.loads(proc.communicate(input='!\n', timeout=20)[0].strip())
                print('服务峰值内存', usage['maxMiB'], 'MiB')
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
                raise


def run(stress):
    limit, n = (TWO_GIB, 256) if stress else (2**25, 4)
    with tempfile.TemporaryDirectory(prefix='ofz-large-test-') as d:
        dest = Path(d)
        if shutil.disk_usage(dest).free < 4 * limit:
            raise RuntimeError('临时盘空闲空间不足。完整压力测试建议预留 8 GiB。')
        src = dest / 'input.xlsx'
        hashes = make(src, limit, n)
        print('输入', limit, '字节，图片', n, '张', flush=True)
        with api(dest) as (post, act):
            act('connect')
            over = post(b'', TWO_GIB + 1, 413)
            assert '2 GB' in over['error']
            with src.open('rb') as f:
                v = post(f, limit)
            assert v['read'] == v['kept'] == n
            p = v['pictures']
            assert p['bound'] == p['unique'] == p['eligible'] == p['embedded'] == p['skus'] == p['styles'] == n
            assert not p['unresolved']
            selection = dict(fileId=v['fileId'], preview=v['preview'])
            for i in [0, n // 2, n - 1]:
                item = act('pictures', **selection, offset=i)['items'][0]
                assert item['style'] == 'SIZE%04d' % (i + 1)
                assert hashlib.sha256(base64.b64decode(item['url'].split(',')[1])).hexdigest() == hashes[i]
            result = act('saveFile', **selection, confirm=True, includePictures=True)['summary']
            assert result['pictures']['saved'] == n
            folder = Path(result['folder'])
            book = folder / result['book']
            assert book.resolve().is_relative_to(dest.resolve())
            act('open', kind='book')
            meta = json.loads((folder / '本批完成.json').read_text(encoding='utf8'))
            with book.open('rb') as f:
                assert hashlib.file_digest(f, 'sha256').hexdigest() == meta['files'][book.name]
            with zipfile.ZipFile(book) as z:
                assert len([k for k in z.namelist() if k.startswith('xl/media/')]) == n
                for i, digest in enumerate(hashes):
                    assert hashlib.sha256(z.read('xl/media/picture%d.png' % (i + 1))).hexdigest() == digest
                for path in z.namelist():
                    if not path.startswith('xl/media/'):
                        z.read(path)
            assert not list(dest.glob('.未完成_*'))
            print('首中末预览、超限拒绝、整表保存、逐张图片校验均通过。')


def file_hash(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def design_run(stress):
    limit, n = (TWO_GIB, 256) if stress else (2**25, 4)
    with tempfile.TemporaryDirectory(prefix='ofz-design-test-') as d:
        folder = Path(d)
        if shutil.disk_usage(folder).free < 6 * limit:
            raise RuntimeError('临时盘空闲空间不足。设计双表压力测试建议预留 12 GiB。')
        dest = folder / '清洗结果'
        dest.mkdir()
        src, other = folder / '原表.xlsx', folder / '款号台账.xlsx'
        a, b = make(src, limit, n, 'original'), make(other, limit, n, 'ledger')
        assert len(set(a + b)) == 2 * n
        before = [file_hash(src), file_hash(other)]
        print('原表与倒序台账各', limit, '字节，各', n, '张不同图片', flush=True)
        work = {}

        def prep(key, **values):
            r = post({'action': 'prep', 'command': dict(type=key, **values)})
            if 'work' in r:
                work.update(r['work'])
            return r

        def job(key, **values):
            return prep(key, id=work['id'], rev=work['rev'], **values)

        def picture(item, kind, digest):
            assert item['kind'] == kind
            url = job('designPicture', image=item['id'])['url']
            assert url.startswith('data:image/png;base64,')
            assert hashlib.sha256(base64.b64decode(url.split(',')[1])).hexdigest() == digest

        samples = [0, n // 2, n - 1]
        with api(dest) as (post, _):
            assert '128 MiB' in post(b'', 128*1024**2+1, 413, 'xlsx')['error']
            prep('designStart')
            for kind in ('return', 'inbox', 'csv', 'match-csv', 'xls', 'match-xls', 'tsv', 'match-tsv'):
                assert '24 MiB' in post(b'', 24*1024**2+1, 413, kind)['error']
            for kind in ('xlsx', 'match-xlsx'):
                assert '2 GB' in post(b'', TWO_GIB + 1, 413, kind)['error']
            with src.open('rb') as f:
                v = post(f, limit, kind='xlsx')
            assert v['sheets'][0]['pictures'] == n
            delivery = prep('submit', id=v['id'], index=0, confirm=True, pictures=True)['delivery']
            prep('designOpen', id=delivery['designId'])
            assert work['pictureRows'] == work['counts']['noCode'] == n
            assert work['localPhotos'] == dict(pictures=n, missing=0)
            rows = job('designTrace')['rows']
            for i in samples:
                picture(rows[i]['images'][0], 'original', a[i])
            print('原表保存并预览通过，空款号', n, '行', flush=True)
            with other.open('rb') as f:
                plan = post(f, limit, kind='match-xlsx')
            assert plan['ready'] == n and not plan['checkable'] and not plan['blocked']
            assert plan['localPhotos'] == dict(pictures=n, missing=0)
            for i, row in enumerate(plan['rows']):
                assert row['to'] == '款号 SIZE%04d' % (i + 1)
                if i in samples:
                    picture(row['images'][0], 'original', a[i])
                    picture(row['compare'][0], 'ledger', b[n-1-i])
            job('designLink', preview=plan['id'], choices=[], sameBrand=True, confirm=True)
            assert work['counts']['total'] == n and not work['counts']['noCode']
            job('designAssign', selected=[], routes=[])
            assert len(work['tasks']) == 1 and work['tasks'][0]['total'] == n
            task = work['tasks'][0]['id']
            item = job('designRows', task=task)['rows'][0]
            assert len(item['images']) == 2
            job('designSave', task=task, updates=[dict(id=item['id'], labels=['图案款', '结构款'])])
            assert work['counts']['done'] == 1
            print('倒序台账自动匹配、双图对照、合并、分工和打标通过', flush=True)
        assert before == [file_hash(src), file_hash(other)]
        src.unlink()
        other.unlink()
        with api(dest) as (post, _):
            prep('designOpen', id=delivery['designId'])
            assert work['counts']['done'] == 1 and work['pictureRows'] == n
            rows = job('designTrace')['rows']
            assert len(rows) == n
            for i, row in enumerate(rows):
                assert row['auto'] and row['current'] == '款号 SIZE%04d' % (i+1)
                assert len(row['images']) == 2
                if i in samples:
                    picture(row['images'][0], 'original', a[i])
                    picture(row['images'][1], 'ledger', b[n-1-i])
            data = json.loads((dest / '设计分工' / (work['id'] + '.local.json')).read_text(encoding='utf8'))['job']['data']
            assert len(data['rows']) == n
            for i, row in enumerate(data['rows']):
                assert row['style'] == 'SIZE%04d' % (i+1)
                assert row['localPictures'][0]['key'] == a[i] and row['ledgerPictures'][0]['key'] == b[n-1-i]
            files = list(dest.rglob('附件/*.png'))
            assert len(files) == n * 2 and {p.stem for p in files} == set(a + b)
            assert all(file_hash(p) == p.stem for p in files)
            assert not list(dest.rglob('.未完成_*'))
            print('重启后复核', n, '款与', len(files), '张图的内容和归属全部通过。')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--stress', action='store_true', help='生成正好 2 GiB 的带图 XLSX，临时盘需 8 GiB')
    if not __debug__:
        raise RuntimeError('请正常运行，避免 -O 跳过校验。')
    parser.add_argument('--design', action='store_true', help='原表和倒序台账各一份，配合 --stress 时临时盘需 12 GiB')
    options = parser.parse_args()
    (design_run if options.design else run)(options.stress)
