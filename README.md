<h1 align="center">OpenFuZhuang</h1>

<p align="center">
  <strong>服装企业的离线数据整理工作台</strong><br>
  把报表、款图和过稿意见按款号放在一起。员工沿用原表，只核对拿不准的地方。
</p>

<p align="center">
  <a href="https://github.com/Trash-guy-coder/OpenFuZhuang/releases/download/v0.8.0/OpenFuZhuang.html"><img src="./docs/images/download.svg" width="246" height="52" alt="下载单文件工作台 OpenFuZhuang.html"></a><br>
  <sub>v0.8.0　·　约 164 MB，含本机模型　·　下载后用电脑上的 Chrome 或 Edge 打开</sub>
</p>

<p align="center">
  <a href="./docs/quick-start.md">图文教程</a>　 ·　 <a href="#交给-ai-助手">交给 AI 助手</a>　 ·　 <a href="#按部门分工">部门清单</a>　 ·　 <a href="https://github.com/Trash-guy-coder/OpenFuZhuang/releases/tag/v0.8.0">其他下载</a>
</p>

![工作台首页。可选择本地报表、粘贴表格，或使用雾蓝条纹衬衫的五张自绘款图练习](./docs/images/start.png)

## 先试一款

1. **打开** `OpenFuZhuang.html`，点 **用示例试一遍**。不用安装、注册或准备自家资料。
2. **看结果**。示例衬衫 `JK001` 有 3 个尺码、5 张图和 2 次评审。第一版为什么没过，第二版改了哪里，都能回到原记录看。
3. **下载 Excel**。先看第一张「使用说明」。想换自己的表，点右上角 **退出示例**。

![示例结果。左侧对照款图、色码和两次评审，右侧可下载 Excel、补标或另存原图](./docs/images/result.png)

## 换成自己的报表

先从商品同事手里拿一张 **商品色码表**。同一款不同颜色、尺码用同一个款号，每个色码保留自己的 SKU 编码。

| 款号 | SKU编码 | 颜色 | 尺码 |
| --- | --- | --- | --- |
| 00127 | 0012701 | 雾蓝色 | S |
| 00127 | 0012702 | 雾蓝色 | M |

直接拖入 Excel、CSV，或从 WPS、飞书、钉钉复制表头和明细，在首页按 **Ctrl + V**。有图就一起选，没图也可以先出表。普通业务表的列都能明确对应时，工作台会自动整理。遇到多义列、未识别的列或受限资料，会留给你核对。

[看「货号」怎么选、图片怎么交、结果在哪找](./docs/quick-start.md)　·　[下载品牌交图模板](https://github.com/Trash-guy-coder/OpenFuZhuang/releases/download/v0.8.0/OpenFuZhuang-v0.8.0-Photo-Templates.zip)

## 看图打标

缺少角色或需要核对特征时，点 **款式打标**。有已配好的整款图时，本机模型会尝试预选特征并说明理由。绿色表示建议，经人确认才会写入正式特征。原表已有的明确角色会保留。

![款式打标。左侧切换款图，右侧核对款式特征，选择一个经营角色](./docs/images/tags.png)

| 操作 | 快捷键 |
| --- | --- |
| 多选特征 | `1` 基础款　`2` 图案款　`3` 质感款　`4` 结构款 |
| 单选角色 | `7` 引流款　`8` 动销款　`9` 利润款 |
| 翻款 | `空格` 按页面提示确认或跳过　`V` 上一款 |

## 交给 AI 助手

下载 [AI 助手包](https://github.com/Trash-guy-coder/OpenFuZhuang/releases/download/v0.8.0/OpenFuZhuang-v0.8.0-AI-Assistant.zip) 并解压。让能在本机运行 **Node.js 22** 的助手打开项目，复制下面这段话，把文件夹改成你授权的本批资料位置。

> 请先读 AGENTS.md，只在本机整理「本批资料」中的报表和款图。原件不动，结果放新目录。按款号和 SKU 配款，生成带图核对页。遇到不明确的地方，按原因合并后列给我。缺角色或有特征待确认时，给我打开款式打标页。不要外传资料。

[完整提示词](./交给AI整理.txt)　·　[助手命令与打标回填](./工作台/助手操作说明.md)

## 按部门分工

先选一个部门，发给同事对应的 Excel。清单告诉他从哪里取哪些列，已有报表可以直接用。也可在工作台左上角点「部门清单」领取。

| 部门清单 | 第一次先拿什么 | 部门清单 | 第一次先拿什么 |
| --- | --- | --- | --- |
| [设计开发](./数据准备/部门清单/01_设计开发导出清单.xlsx) | 设计评审与过稿理由 | [直播投放](./数据准备/部门清单/05_直播投放导出清单.xlsx) | 直播场次 |
| [生产采购](./数据准备/部门清单/02_生产采购导出清单.xlsx) | 采购订单与初次承诺 | [仓储物流](./数据准备/部门清单/06_仓储物流导出清单.xlsx) | 库存快照 |
| [商品运营](./数据准备/部门清单/03_商品运营导出清单.xlsx) | 商品色码表 | [财务](./数据准备/部门清单/07_财务导出清单.xlsx) | 单款贡献汇总 |
| [客服售后](./数据准备/部门清单/04_客服售后导出清单.xlsx) | 退款退货汇总 | [人事行政](./数据准备/部门清单/08_人事行政导出清单.xlsx) | 岗位交接经验 |

## 其他用法

<details>
<summary><strong>完整离线包、款式库和大批量交图</strong></summary>

下载 [完整离线包](https://github.com/Trash-guy-coder/OpenFuZhuang/releases/download/v0.8.0/OpenFuZhuang-v0.8.0-Offline.zip) 并全部解压。打开 `工作台.html` 整理资料，`款式打标.html` 可单独打标，`index.html` 可查部门清单和连接配置。

- 第一次想存历史，先新建品牌款式库。以后打开同一个库，只交新增资料。清理浏览器或换电脑前请另存加密备份，口令和原图分开保管。
- 每款最多 6 张图，正反平铺可合可分，模特上身角度不限，细节图默认 1 张、最多 2 张。支持带图 XLSX 或商品表加图片 ZIP。
- 单个 XLSX 或图片 ZIP 的读取上限为 8 GiB，整批 16 GiB，每张表 12 万行。实际容量受电脑内存、浏览器和图片尺寸影响。

[款式库上手指南](./工作台/款式库上手指南.pdf) · [第一批练习](./工作台/示例/跨批练习/01_商品评审与款图.xlsx) · [第二批练习](./工作台/示例/跨批练习/02_验货与商品日报.xlsx) · [款图与大文件](./工作台/款图与大文件.md) · [完整使用说明](./工作台/使用说明.md)

</details>

<details>
<summary><strong>办公软件、ERP 与电商报表</strong></summary>

- 本地可读 CSV、TSV、XLS、XLSX。WPS 的 ET 请先另存为 XLSX。
- 连接配置涵盖飞书多维表格、钉钉 AI 表格、企业微信智能表格、聚水潭、快麦、旺店通企业版、淘宝天猫和抖店。可读对象受平台和账号授权范围限制。
- 生意参谋店铺昨日汇总、巨量千川全域账户和计划素材可按授权配置。电商罗盘商品日表、直播场报使用导出文件。
- 在线连接器只通过模拟响应测试，尚未用真实企业账号验收。项目不自动读取个人微信，不默认启动定时任务。

[导出总表](./数据准备/服装企业取数清单.xlsx) · [连接器说明](./数据准备/连接器说明.md) · [三家经营报表](./数据准备/经营报表.md) · [取数标准](./数据准备/标准.json)

</details>

<details>
<summary><strong>从源码运行与验证</strong></summary>

在项目根目录运行，使用 Node.js 22，无需 `npm install`。GitHub 自动生成的源码压缩包不含构建后的网页。

```sh
node 数据准备/build.mjs
node 工作台/build.mjs --standalone
node 自动整理.mjs --demo
```

构建会生成 `OpenFuZhuang.html`、`工作台.html` 和 `款式打标.html`。助手演练另用三表样例，故意保留一条待核，退出码 2 符合预期。

[含离线网页的源码包](https://github.com/Trash-guy-coder/OpenFuZhuang/releases/download/v0.8.0/OpenFuZhuang-v0.8.0-Source-Offline.zip) · [校验值](https://github.com/Trash-guy-coder/OpenFuZhuang/releases/download/v0.8.0/SHA256SUMS.txt) · [验收记录](./工作台/验收记录.md) · [技术选型](./工作台/研究/开源选型与源码研究.md) · [试点方案](./工作台/方案.md)

</details>

## 资料和许可

**仅使用已授权、已去除个人信息的资料。** 本机工作台无需联网。请勿将业务原表、原图、口令、备份、核对页或打标结果提交到公开仓库、Issues 或外部模型。页面中的图片均为自绘示例。

项目采用 [OpenFuZhuang 企业内用许可 1.0](./LICENSE)，按源码可用方式发布。企业可免费内用和二次开发，外包可按项目收实施人工费。禁止销售软件、改版、模板包或提供收费托管。NO CLAUDE 条款限制 Anthropic 为自身利益使用、抓取、训练或评测，独立用户可自选工具。该许可不属于 OSI 开源许可。[第三方组件沿用各自许可](./工作台/第三方说明.md)。

<sub>灵策 Galaxy　·　Galaxy Apparel AI-Native Starter</sub>
