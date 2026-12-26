"""只在新的临时目录生成合成负载，绝不访问企业资料。大工作簿示例见验收记录。"""
import argparse
import hashlib
import json
import random
import struct
import tempfile
import zlib
from pathlib import Path
from zipfile import ZipFile

import xlsxwriter

VIEWS = ['正面平铺图', '背面平铺图', '设计细节图', '模特上身正面', '模特上身背面', '模特上身侧面']


def section(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))


def pattern(n, width, height):
    # 可复现的 RGB 测试纹理，填充真正的 IDAT 像素。无空洞、无尾部填充。
    rng = random.Random(n)
    scan = b''.join(b'\0' + rng.randbytes(width * 3) for _ in range(height))
    return b''.join([b'\x89PNG\r\n\x1a\n', section(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)),
                     section(b'IDAT', zlib.compress(scan, 0)), section(b'IEND', b'')])


def build(root, count, width, height, rows):
    root.mkdir(parents=True, exist_ok=False)
    target = root / '大款图.xlsx'
    manifest = {}
    with tempfile.TemporaryDirectory(dir=root) as temp:
        wb = xlsxwriter.Workbook(target, {'use_zip64': True, 'tmpdir': temp})
        sh = wb.add_worksheet('款式图片')
        sh.set_column(0, len(VIEWS), 24)
        sh.write_row(0, 0, ['款号', *VIEWS])
        for i in range(count):
            row, view = i // len(VIEWS) + 1, i % len(VIEWS)
            code = f'{row:07}'
            if view == 0:
                sh.set_row(row, 104)
                sh.write_string(row, 0, code)
            image = Path(temp) / f'{code}_{VIEWS[view]}.png'
            data = pattern(i, width, height)
            image.write_bytes(data)
            manifest[hashlib.sha256(data).hexdigest()] = (code, view)
            if view % 2:
                sh.embed_image(row, view + 1, str(image))
            else:
                sh.insert_image(row, view + 1, str(image), {'x_scale': 110 / width, 'y_scale': 110 / height,
                                                          'x_offset': 6, 'y_offset': 6, 'object_position': 1})
        print('写入工作簿', count, flush=True)
        wb.close()
    # 清单只对应本测试程序刚生成的纹理文件。
    permits=['素材代号,授权版次,文件版本,授权依据,用途,权限范围,到期日,款号,文件摘要']
    for i,(h,(code,_)) in enumerate(manifest.items()):
        permits.append(f'IMG{i},V1,V1,SYNTH,内部预览、本机识别,内部预览、本机识别,2099-01-01,{code},{h}')
    (root/'练习授权.csv').write_text('\n'.join(permits),encoding='utf-8-sig')
    (root / '期望.json').write_text(json.dumps(manifest), encoding='utf-8')
    with ZipFile(target) as z:
        assert len([n for n in z.namelist() if n.startswith('xl/media/')]) == len(manifest) == count
    print(target.name, target.stat().st_size, '字节', flush=True)
    if rows:
        xlsx = root / '大色码.xlsx'
        with xlsxwriter.Workbook(xlsx, {'constant_memory': True}) as wb:
            sh = wb.add_worksheet('商品色码')
            sh.write_row(0, 0, ['款号', 'SKU编码', '颜色', '尺码', '款名'])
            for n in range(rows):
                sh.write_row(n + 1, 0, [f'{n // 8 + 1:07}', f'S-{n:07}', ['米白', '墨黑'][n % 2],
                                        ['S', 'M', 'L', 'XL'][n % 8 // 2], '纯虚构大表演练'])
        print(xlsx.name, rows, xlsx.stat().st_size, flush=True)


def many(root, n):
    root.mkdir(parents=True, exist_ok=False)
    with ZipFile(root / '图片.zip', 'w') as z:
        for i in range(n):
            code = f'K{i//len(VIEWS):06}'
            z.writestr(f'{code}_{VIEWS[i%len(VIEWS)]}.png', pattern(i, 8, 8))
    (root / '清单.csv').write_text('款号\n' + '\n'.join(f'K{i:06}' for i in range((n+len(VIEWS)-1)//len(VIEWS))), encoding='utf8')


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('directory', type=Path)
    p.add_argument('--count', type=int, default=64)
    p.add_argument('--width', type=int, default=1024)
    p.add_argument('--height', type=int, default=960)
    p.add_argument('--rows', type=int, default=0)
    p.add_argument('--many', type=int, help='改用小尺寸的真实 PNG，测试大数量的图片 ZIP')
    args = p.parse_args()
    if args.many:
        many(args.directory, args.many)
    else:
        build(args.directory, args.count, args.width, args.height, args.rows)
