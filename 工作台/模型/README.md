# OpenFuZhuang 的本机模型

已把推理所需的文件随源码和离线网页交付。企业使用时无需联网、安装 Python、下载模型或提供密钥。打开网页后按需创建推理会话。在表头和图片任务之外，不自动加载推理引擎。

|组件|已固定的来源|随包文件和用途|
|---|---|---|
|中文列名|[Xenova/bge-small-zh-v1.5 对应版本](https://huggingface.co/Xenova/bge-small-zh-v1.5/tree/75c43b069aac4d136ba6bc1122f995fedcfd2781)，原模型 [BAAI/bge-small-zh-v1.5](https://huggingface.co/BAAI/bge-small-zh-v1.5)|`onnx/model_quantized.onnx` 保存为 `zh.onnx`，同版 `vocab.txt` 用于编码表头。[项目许可副本](./bge.LICENSE)|
|款图|[Xenova/clip-vit-base-patch32 对应版本](https://huggingface.co/Xenova/clip-vit-base-patch32/tree/6b7c523703ae26e39be4b03774966f8571c7f523)，原模型 [OpenAI CLIP](https://huggingface.co/openai/clip-vit-base-patch32)|`onnx/vision_model_quantized.onnx` 保存为 `vision.onnx`。用于近似图检索、图片类型与品类建议和款式特征预选。[项目许可副本](./clip.LICENSE)|
|浏览器推理|[onnxruntime-web 1.23.2](https://www.npmjs.com/package/onnxruntime-web/v/1.23.2)，[加载选项](https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html)|npm 包 dist 目录中的 `ort.wasm.min.js`、`ort-wasm-simd-threaded.mjs` 和同名 WASM。[许可](./ort.LICENSE)及[第三方声明](./ort.NOTICE)，对照[上游声明](https://github.com/microsoft/onnxruntime/blob/v1.23.2/ThirdPartyNotices.txt)|
|服装行业参照|[项目自写短语和生成代码](./准备参照.py)|[参照.json](./参照.json) 包含 43 组表头参照、三类图片的九个兼容角度代码和一组排除提示、12 组品类参照。不包含企业训练样本。|
|款式特征参照|[项目自写短语和生成代码](./准备特征.py)|[款式特征.json](./款式特征.json) 含八组正反短语向量，版本 `clip-style/1`。只用于四个特征，不含款式角色或企业样本。|

## 构建与复验

在项目根目录运行 `node 工作台/build.mjs` 即可。构建脚本先校验 [lock.json](./lock.json) 中的 SHA256。请保持原始字节，尤其不要让 Git 自动转换模型词表或上游库的行尾。运行时再次核对读取的权重和 WASM 文件。摘要可以检查文件一致性，分发包来源仍需单独确认。

网页在独立 Worker 内单线程运行 WASM，在内存中把加载器的相对 WASM 地址改成备用文件名，并直接传入已校验的本机字节。原始 MJS 保持不变。HTML 中不使用第三方 CDN，模型默认不访问外部地址。若浏览器不能运行 WASM，仍可使用表头规则和列值特征。看图失败时可以回到原编号、人工选列和明确类型的命名方式。

用户无须重新生成参照。开发者修改提示语时，可在独立 Python 环境中使用 numpy 2.2.6、tokenizers 0.21.4、onnxruntime 1.23.2。只为开发过程准备上表固定版 CLIP 仓库中的 `onnx/text_model_quantized.onnx` 与 `tokenizer.json`，在单独的本机目录内分别命名为 `text.onnx`、`ctok.json`。这两个文件未随包分发。生成脚本检查其摘要。

```powershell
python 工作台/模型/准备参照.py 已下载的文本模型目录
Get-FileHash 工作台/模型/参照.json -Algorithm SHA256
python 工作台/模型/准备特征.py 已下载的文本模型目录
Get-FileHash 工作台/模型/款式特征.json -Algorithm SHA256
```

不同平台或推理版本可能产生数值差异。改变参照后需要评估、复核和更新锁文件。更换图像模型、量化方式或预处理时，应同步升级特征版本并用原图重建索引，禁止混合两个不可比的向量空间。

## 图像预选的复核边界

[判别代码](../feature-vision.js) 复用图像模型，对照基础、主体图案、条格、质感、肌理、结构、局部绣花、是否为服装八组短语。每组各有三条正例和反例，计算余弦差和九次成对比较。只有整款图通过服装判断才往下做。平铺和上身同时存在时各自先取均值，再按 0.62 和 0.38 加权，单组则只用该组。只有一张整款图时，提高语义判断的门槛。细节图可佐证肌理或局部点缀。

对干净背景的平铺图，另看轮廓对称程度、面积和纹理分布。正反合图尝试左右各识别一次，背景复杂时省略轮廓规则。空白、图片归属待核、仅有细节图、短边不足 96 像素时不据此预选。与近似图检索分开处理。

这些阈值是启发式规则。搭配单品、褶皱、模特姿势、淡色花纹、画面加字都可能影响判断。质感仅指可见肌理，无法据此承诺成分、手感或工艺质量。建议只供核对，校正记录留在本机品牌库。上线前建议用本品牌独立人工标注样本，逐标签核对误选、漏选和无建议的占比。

## 使用边界

- 中文模型按列名单独编码。明细只参与本地值形态统计，选取安全的样本判断尺码、日期、颜色、重复程度等。43 组参照含干扰项，列名建议仅对开放的字段使用。账号、平台统计口径和金额单位仍按规则核实。不会从自由文字推测买家信息。
- 图片短边小于 40 像素不建特征。单图按比例放在白色 224 × 224 画布内，提取 512 维向量和 10 × 10 色彩概况。新建索引时另存等比例 JPEG 预览，长边最多 384 像素，压缩后每张最多 24 KiB。已保存的旧预览仍可读，清晰度沿用原索引。原图摘要相同单列为 100 分。近似图使用向量余弦和像素差异排序，最高 99 分。文字和图像合并后另算候选顺序，最多给出五款，分数不代表概率。
- CLIP 为通用模型。相同模特、背景、色系、版型及近似图案都可能造成误判。图片类型建议仅供参考。图片参照版本 `clip-b32-q8/3` 在原有正面平铺图、背面平铺图、设计细节图、模特上身正面和模特上身背面的基础上追加正反面平铺合图、模特上身侧面、模特上身多视角、平铺图。按三类交付，多张上身图不要求判定正侧背。相同原图优先展示已有类型。未训练任何企业专属模型，也不向服务商提交业务数据或自动修改原文件。
- 索引和缩略图仍属于内部资料。网页使用浏览器 [IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API) 和 [Web Crypto](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/deriveKey)。数据按批分段，使用单库随机盐、PBKDF2-SHA256 600000 次和 [AES-GCM](https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams) 保护。每段使用独立随机 IV，关联库、批次与页号。品牌代号、盐、版本标识、加密段计数等元数据可见。校验通过后才写入恢复库。这里记载的是工程实现和功能测试边界，尚未接受独立安全审计。
