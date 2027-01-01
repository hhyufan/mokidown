# 图片和 HTML 编辑

[打开 Markdown 样稿](../../tests/fixtures/wysiwyg/media-edit.md)

使用实际的 Milkdown 编辑器检查 HTML 源码面板、图片加载和图源修改。样稿中的 `.invalid` 图片由 Edge 测试拦截并模拟成功或失败，不访问外部图床。

## 1. 退出 HTML 面板后续写

在「预览区」下编辑 HTML，改成 `<div>修改后的内容</div>`，按 Ctrl + Enter 回到正文，随后输入「补写段落」。原先退出时选中了整个 HTML 节点，输入会删掉刚刚修改的 HTML，并把文字接到前一个标题上。Esc 和 Ctrl + Shift + Enter 也有相同风险，「完成」按钮则会把光标送回编辑前的位置。

![修复前，标题变成了预览区补写段落，HTML 已消失](media/image-html-before.png)

现在复用跨块导航，Ctrl + Enter、Esc 和「完成」落在块后，Ctrl + Shift + Enter 落在块前。相邻普通段落可直接复用，遇到标题会分配临时正文落点。单独退出不把空段写进 Markdown。

![修复后，标题、修改过的 HTML 和后加的段落彼此独立](media/image-html-after.png)

![从打开源码、修改 HTML、退出到续写的 5 帧操作记录](media/image-html.gif)

## 2. 连续打开面板两次，撤销一次

连续把第一稿改成第二稿，关闭面板，再打开改成第三稿，快速按一次 Ctrl + Z。过去两次都被撤销了。

![修复前，直接回到第一稿](media/image-undo-before.png)

现在每次打开面板后的首次输入都会开始新的撤销记录。一次撤销只退回第二稿。

![修复后，恢复第二稿](media/image-undo-after.png)

## 3. 让行内样式跟随文字

原来一对 HTML 标签被拆成两个独立预览，`<mark>` 的黄色背景落在文字前面，键名也没有样式。下面两图中间的空白处还有一张没有说明的断网图片。

![原始样稿，标记偏移且缺少中间图片](media/image-before.png)

现在只在同一段内匹配无属性的成对排版标签。标签仍留在源码中，键帽和高亮使用现有预览样式，文字可以直接修改。原有 HTML 消毒逻辑保留，装饰不复制 HTML 属性。

![同一份 Markdown，键名和高亮文字恢复，缺图位置也可以点击](media/image-after.png)

以下样稿还组合了高亮、加粗和下标。末两行刻意把开始与结束标签分在不同段落，高亮不会跨段泄漏。

![组合标记与跨段未配对标记](media/image-inline-mixed.png)

在 Edge 中逐一点击以下 14 种标签的中文字，插入一个字，再撤销。每次都比对了完整 Markdown，确认没有多出粗体符号、反引号或其他标记。覆盖 `kbd`、`mark`、`sup`、`sub`、`s`、`b`、`i`、`strong`、`em`、`ins`、`del`、`u`、`small` 和 `code`。

![深色主题下的 14 种行内 HTML 排版标签](media/image-inline-tags.png)

## 4. 断网或空地址也能修图源

损坏的图片没有替代说明时，Edge 测得宽高均为 0，原先无法用鼠标选中。现在在原处显示缺图提示，点击后可以直接修改地址。错误文案只用于显示，源码和说明输入框都不会自动填入这句话。

![网络失败后出现可点击的缺图入口](media/image-network-after.png)

![点击后直接修改图片说明和地址](media/image-repair.png)

![换源成功，图片恢复显示](media/image-replaced.png)

连续执行换源、撤销、重做，正常图片和缺图提示随地址切换。只读模式不提供编辑入口。

![换源和撤销重做的 6 帧实际操作](media/image-repair.gif)

手写 `![附图]()` 的加号原先只能通过右键菜单补充地址。现在左键也能直接打开。

| 原来点击后 | 现在点击后 |
| --- | --- |
| ![空地址按钮未响应](media/image-empty-before.png) | ![直接打开说明和地址输入框](media/image-empty-after.png) |

## 5. 窄栏工具与宽 HTML

在 306 像素宽的视口中，正文只剩下 222 像素。原来图片说明、地址和四个图标挤在一行，输入框只能看见几个字。现在根据工具栏所在列的宽度切换布局，两个输入框各占一整行，操作按钮放在下方。

| 原布局 | 窄栏布局 |
| --- | --- |
| ![原先只剩几个字](media/image-narrow-before.png) | ![两个完整宽度的输入框](media/image-narrow-after.png) |

同样在窄窗口里，将一个 780 像素宽的 HTML 区块放进 316 像素宽的正文。以前超出窗口就被裁掉。现在可以在块内横向滚动到「文件清单」，标题和后续正文保持原位。

| 原先右侧不可达 | 滚动到末端 |
| --- | --- |
| ![内容在右边被裁切](media/image-wide-before.png) | ![块内浏览至最后一列](media/image-wide-after.png) |

## 6. 一次粘贴两张图片

在「待插图」末尾换行，通过浏览器剪贴板事件传入两个 PNG 文件。测试确认蓝色和橙色按原顺序出现，文件名和 Base64 数据写进 Markdown。一次撤销可同时移除，重做并重新载入后两张图片和尾段仍在。

![实际粘贴的两张小色块，蓝色在前，橙色在后](media/image-paste.png)

## 复测与边界

本轮新增的 13 项媒体与 HTML 编辑用例全部通过。与列表、任务、原有媒体、行内语法和 Markdown 边界用例合跑，91 项全部通过。

[Edge 回归用例](../../tests/e2e/wysiwyg-media-edit.spec.mjs) 使用独立的测试页、模拟图片网络响应和浏览器内构造的 PNG 文件。没有实际连接图床、写入系统剪贴板或访问用户图片。

```sh
npx playwright test --config tests/playwright.config.mjs wysiwyg-media-edit.spec.mjs milkdown-media.spec.mjs milkdown-markdown-boundaries.spec.mjs
```

通用跨块导航修复后，另外核对了在两个标题之间编辑 HTML，按 Ctrl + Enter 立即输入文字，以及停顿 650 毫秒再输入。两种情况下第一次撤销都只删除新正文，第二次还原 HTML。重做两次可完整恢复，没有额外空行。

行内 HTML 只为同段、无属性且配对的排版标签提供文字装饰。未处理跨段样式或任意属性。所有交互均在 Windows Edge 中验证。
