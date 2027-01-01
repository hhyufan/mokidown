# 视口与跳转

## 1　代码块跳到末尾，光标不能留在屏幕外

用 55 行代码测试。先落在首行，再直接把选区移到末行，不发输入事件。原来视口仍在首行，插入点却在页面顶部以下约 1,251 像素处。等到输入才滚动，容易写错地方。

| 移至末行后，旧版 | 同一次操作，修复后 |
| --- | --- |
| ![旧版仍显示首行](media/cm-before-end.png) | ![左上至底部分别是第 40 至 55 行](media/cm-after-end.png) |

参考了 Azulene V 的[外层滚动容器与光标可见性处理](https://github.com/TwAzuremy/Azulene-Vanadium-Editor/blob/c84890e4ccc8497ffc302ce36549d62ed3131972/src/components/ui/editor/scrollCursorIntoView.ts)。MokiDown 有嵌套的代码编辑区，先检查内部是否溢出，再根据布局更新后的坐标滚动正文。选区已经改变、焦点已转移或用户正在滚轮浏览时放弃过期的定位任务。反向跳回首行也做了验证。

## 2　长文可以把最后一行滚到中间，短文不靠空白撑出滚动条

参考 [Azulene V 的文末留白处理](https://github.com/TwAzuremy/Azulene-Vanadium-Editor/blob/c84890e4ccc8497ffc302ce36549d62ed3131972/src/components/ui/editor/codeMirrorEditor.ts)。只在正文已经超出视口的编辑区增加可滚动余量。内容和容器大小变化时重算，扣除上次设置的留白。这个余量只限显示，不会写进文件。只读视图和差异对比不增加留白。

| 原来滚到底 | 现在滚到底 |
| --- | --- |
| ![末行在靠下的位置](media/scroll-before-last.png) | ![末行能移到视口中部](media/scroll-after-last.png) |

短文和放大窗口后都检查了实际滚动高度。缩窄窗口时会跟随光标。手动上滚时暂停跟随，继续输入会回到原选区。

![短文在当前高度下不滚动](media/scroll-after-short.png)

## 3　收起 HTML 编辑后第一次点击运行

按下按钮时，临时空段提前被移除，按钮从纵坐标 119.5 移到 85，导致抬起指针时点不中按钮。改到点击完成再清理。

| 按下之前 | 旧版按下时 | 修复后按下时 |
| --- | --- | --- |
| ![按下前的位置](media/run-before-0.png) | ![旧版按钮向上跳](media/run-before-1.png) | ![修复后按钮没有跳](media/run-after-1.png) |

![第一次点击即出现运行面板，浏览器显示仅限桌面版](media/run-after-2.png)

浏览器测试页没有桌面执行器。图中提示说明已收到首次点击，测试只验证点击与结果面板的打开、清除，没有执行本地代码。

复测入口为 [视口用例](../../tests/e2e/wysiwyg-viewport.spec.mjs)、[连续输入](../../tests/e2e/milkdown-editing-flow.spec.mjs) 和 [HTML 与代码块边界](../../tests/e2e/milkdown-markdown-boundaries.spec.mjs)。
