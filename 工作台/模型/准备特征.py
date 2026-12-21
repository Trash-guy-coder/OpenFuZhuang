"""从固定版本的 CLIP 文本编码器生成多标签视觉参照。仅使用以下短语，不读企业图片。"""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer


axes = {
 '基础': (
   ['a simple everyday wardrobe staple with a classic cut','a minimalist basic garment in a conventional shape','a timeless understated piece of clothing'],
   ['a fashion statement piece with unusual design details','an avant-garde elaborate runway garment','ornate fashion clothing with dramatic details']),
 '主图案':(
   ['a garment dominated by a large graphic print','fashion apparel with a bold illustration or colorful all-over motif','clothing with a prominent decorative print or embroidery'],
   ['a garment in one plain solid color without a dominant print','plain clothing with no graphics on the body','clothing with a plain surface or just a tiny logo']),
 '质感':(
   ['a fashion garment with a distinctive textured fabric surface','clothing showcasing a tactile rib knit, boucle or fuzzy material','a piece of clothing defined by the rich visual texture of its fabric'],
   ['a piece of clothing made of ordinary smooth fabric','clothing with a flat untextured surface','plain standard smooth fabric garment']),
 '结构':(
   ['a garment with dramatic sculptural shape and unusual construction','asymmetrical cut and creative draped panels on a garment','fashion design featuring a complex silhouette with unusual proportions'],
   ['a classic garment with a simple symmetric cut','clothing with a standard silhouette and conventional construction','a garment with a familiar basic shape and regular fit']),
 '局部绣花':(
   ['a close-up of a small embroidered emblem on fabric','a close-up photo of a small decorative logo sewn on clothing','a small stitched illustration on a fabric surface'],
   ['a close-up of plain material without embroidery','a close-up of a plain garment fastening or button','an undecorated garment detail without a motif']),
 '条格':(
   ['a shirt patterned with stripes or checks','a striped or plaid garment','clothes covered with a repeating line pattern'],
   ['a solid color shirt','plain clothing without stripes or plaid','a garment without a repeating line pattern']),
 '服装':(
   ['catalog photo of a garment laid flat on a plain background','a fashion model wearing clothing in a product photo','a garment shown alone or on a fashion model'],
   ['a landscape, a building or a vehicle','a screenshot of text, a table of numbers or an empty page','an object unrelated to fashion or clothes']),
 '肌理':(
   ['a close-up of the weave of a textured fabric','macro view of the pile of a fuzzy or ribbed textile','a close-up of visibly textured yarns or loops in clothing'],
   ['close-up of a garment button or zipper','a small embroidered badge on smooth fabric','a picture of flat plain material'])}


def build(source, dest):
    def checked(file, digest):
        if hashlib.sha256(file.read_bytes()).hexdigest() != digest:
            raise ValueError('请核对本机文本模型版本')
        return str(file)

    tok = Tokenizer.from_file(checked(source / 'ctok.json', 'f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd'))
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = opts.inter_op_num_threads = 1
    net = ort.InferenceSession(checked(source / 'text.onnx', '73baab855d406190da9faa498cfedf65f15cf309f4cc7385b7b032e6d08e5c3a'),
                               sess_options=opts, providers=['CPUExecutionProvider'])

    def encode(s):
        data = np.asarray([tok.encode(s).ids], dtype=np.int64)
        v = net.run(None, {'input_ids': data})[0][0]
        if len(v) != 512 or not np.isfinite(v).all():
            raise ValueError('特征维度错误')
        return np.rint(v / np.linalg.norm(v) * 10000).astype(int).tolist()

    result = {'version': 'clip-style/1', 'axes': {
        name: [[encode(s) for s in group] for group in pair] for name, pair in axes.items()}}
    payload = (json.dumps(result, ensure_ascii=False, separators=(',', ':')) + '\n').encode('utf8')
    dest.write_bytes(payload)
    print(dest.name, hashlib.sha256(payload).hexdigest())


if __name__ == '__main__':
    build(Path(sys.argv[1]), Path(__file__).with_name('款式特征.json'))
