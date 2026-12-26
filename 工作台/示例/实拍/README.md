# 用服装实拍试一次配图和打标

[下载 4 份 Excel 样表](https://github.com/Trash-guy-coder/OpenFuZhuang/releases/download/v0.16.0/OpenFuZhuang-v0.16.0-Photo-Examples.zip) · [Windows 桌面版 v0.16.0](https://github.com/Trash-guy-coder/OpenFuZhuang/releases/download/v0.16.0/OpenFuZhuang-v0.16.0-Office-MCP.zip) · [单文件离线工作台](https://github.com/Trash-guy-coder/OpenFuZhuang/releases/download/v0.16.0/OpenFuZhuang.html)

先解压样表，再选下面任意一种练习。**每次只打开这一步要用的文件。** 照片已嵌入表格，断网也能看。示例工作室、款号、SKU、尺码、人员、标签和评审意见均为虚构，请与企业资料分开使用。

## 验证 ERP 报表里的款图

打开桌面版，点「选择报表」，选择 `01_聚水潭商品档案.xlsx`。这是按聚水潭常用表头制作的练习表。切换同一款的 S、M、L 三个尺码，应看到同一件衣服的正面、背面和细节。4 款共 12 个 SKU，36 处图片引用对应 12 张照片。

## 给设计人分款

1. 点「设计打标 → 上传款式表」，选择 `02_设计原表.xlsx`，保留「同步显示款图」，确认整理。原表只有 SKU 和正面照，款号一列故意留空。
2. 点「导入已有台账」，选择 `03_款号台账.xlsx`。台账行序与原表不同。原表第 2 行的 SKU `JK01-S` 对应台账第 4 行，款号为 `JK-26001`。核对左右两张图，确认合并 4 行。
3. 勾选小禾和小岚，仅生成本机打标表。小禾领 2 款，小岚领 1 款，设计经理接手剩余 1 款。点小禾的「直接打标」，可放大牛仔夹克和盘扣上衣的正面与背面。

## 看同款的五个角度

用 Chrome 或 Edge 打开 `OpenFuZhuang.html`，点「用示例试一遍」。可查看细条纹宽袖夹克的正面平铺、人台正面、人台背面、前襟绳结和斜袋。想单独导入五张图时，先退出示例，再拖入 `04_实拍款图.xlsx`。

## 照片来自哪里

照片来自史密森学会美国国家非裔美国人历史与文化博物馆（Smithsonian National Museum of African American History and Culture）。馆方在 [Smithsonian Open Access](https://www.si.edu/openaccess/faq) 将本次选用的 17 张照片标为 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。项目按馆方提供的 JPEG 展示，未改绘服装。人台照在表里归为「模特上身多视角」。馆方和原设计者未参与虚构的业务演示。

| 演示编号 | 示例款名 | 馆藏记录 | 嵌入的照片 |
| --- | --- | --- | --- |
| JK-26001 | 双袋牛仔夹克 | [2007.3.899](https://nmaahc.si.edu/object/nmaahc_2007.3.899) | 正面、背面、领口与胸袋 |
| JK-26002 | 立领皮夹克 | [2007.3.649](https://nmaahc.si.edu/object/nmaahc_2007.3.649) | 正面、背面、门襟与内里 |
| JK-26003 | 提花盘扣上衣 | [2007.3.656](https://nmaahc.si.edu/object/nmaahc_2007.3.656) | 正面、背面、提花与盘扣 |
| JK-26004 | 系带衬衫裙 | [2007.3.64ab](https://nmaahc.si.edu/object/nmaahc_2007.3.64ab) | 正面、背面、腰带 |
| JK001 | 细条纹宽袖夹克 | [2007.3.67.2](https://nmaahc.si.edu/object/nmaahc_2007.3.67.2) | 平铺、两张人台照、两张细节照 |

[照片来源清单](./照片来源.json) 列出每张图的馆藏编号、图片标识和 SHA-256。表格和说明中的项目原创部分沿用项目许可，照片保留馆方的 CC0 标记。
