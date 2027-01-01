# 剪贴板里的标题、列表和隐藏注释

在 Windows Edge 打开所见即所得编辑器，使用[中文样稿](../../tests/fixtures/wysiwyg/clipboard.md)和几段短文本。用浏览器的 `ClipboardEvent` 传入剪贴板内容，经过编辑器实际的复制和粘贴处理。每组对比图都取自相同尺寸的编辑区。

## 1. 用带标题的内容替换选区

在「今日记录：待替换。」中选中「待替换。」并粘贴下面两段。原先三级标题会连到冒号后面。现在保留三级标题，后文和加粗标记都在原处。普通行内文字依旧能接在光标处。

```md
### 操作步骤

打开 **设置**。
```

| 修复前 | 修复后 |
| --- | --- |
| ![标题变成正文](media/clipboard-selection-before.png) | ![三级标题独立成行](media/clipboard-selection-after.png) |

## 2. 在一句话中间粘贴有序列表

把从 7 起始的两项列表贴在「左侧文字」和「右侧文字」之间。之前第一项失去编号，右侧文字变成第二项的一部分。现在 Markdown 保留 7 和 8，编辑器依照当前样式显示为罗马数字。

| 修复前 | 修复后 |
| --- | --- |
| ![仅第二项仍在列表里](media/clipboard-ordered-before.png) | ![保留两项编号与前后两段](media/clipboard-ordered-after.png) |

## 3. 跨段落替换为网页片段

从开头段落中间选到结尾段落中间，粘贴含标题、粗体、链接和列表的网页片段。用浏览器已解析的富文本节点，保留网页结构，只允许普通段落与选区外的正文相接。

| 修复前 | 修复后 |
| --- | --- |
| ![标题并入开头，结尾并入列表](media/clipboard-web-before.png) | ![首尾正文、标题和列表各自独立](media/clipboard-web-after.png) |

下图依次显示原文、跨段选区、粘贴结果、撤销和重做。撤销时选区也会回到起点，能够再次替换。

![网页片段跨段落替换、撤销和重做的五帧实录](media/clipboard-web.gif)

## 4. 全选并复制包含 HTML 的 Markdown

全选包含 `<kbd>`、`<mark>`、`<!-- 内部备注 -->` 和加粗的整篇文档，再粘贴到空白文档。原先编辑器误以为用户只在网页预览内拖选，把格式与隐藏注释全部丢弃。现在从编辑器复制时保留源码。图中的「HTML」是注释块的占位提示，测试会另行检查完整注释文本。

| 修复前 | 修复后 |
| --- | --- |
| ![只有纯文本和空行](media/clipboard-whole-before.png) | ![标题、快捷键、标记、注释和粗体都保留](media/clipboard-whole-after.png) |

## 5. 识别独立的 Markdown 剪贴板格式

有的应用把源码放在 `text/markdown` 或 `text/x-markdown`，另附渲染后的纯文本与网页。这里用「默认渲染结果」代替网页中的文字，确保可以分辨实际读取的格式。现在优先使用非空的 Markdown，只有 Markdown 格式时也能粘贴。

| 修复前 | 修复后 |
| --- | --- |
| ![误用了网页中的斜体提示](media/clipboard-mime-before.png) | ![读到 Markdown 中的完整内容](media/clipboard-mime-after.png) |

## 6. 局部选择与换行

在 HTML 预览中用鼠标拖过「复制」两个字，剪贴板只得到这两个字。另将含 Windows 换行、单独回车、空行与行尾双空格的片段粘到空白页，再用序列化的 Markdown 重新打开。编辑器会统一换行符，硬换行保留反斜杠，重开后仍为两段五行。

| 预览内局部拖选 | 粘贴混合换行 |
| --- | --- |
| ![实际选中的两个字](media/clipboard-native.png) | ![首段两行和次段三行](media/clipboard-lines.png) |

## 复测与边界

本轮新增 20 项剪贴板用例，另合跑 11 项表格、图片、加粗与网页边界用例，再单测 3 种整块代码复制，34 项全部通过。相关 4 个单测文件合计 50 项通过。

[Edge 回归用例](../../tests/e2e/wysiwyg-clipboard.spec.mjs) 将全选复制后得到的 Markdown 与复制前的编辑器序列化结果比较。列表符号、行尾和换行表示可能按编辑器现有规则规范化。浏览器事件使用内存中的 `DataTransfer`，没有写入系统剪贴板，也未验证其他应用或操作系统是否会传递自定义格式。

```sh
npx playwright test --config tests/playwright.config.mjs wysiwyg-clipboard.spec.mjs
```
