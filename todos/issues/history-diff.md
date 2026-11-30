# 历史对比与撤销

## 问题

- Markdown 预览对比使用块级粒度，单行修改可能整块显示为替换，缺少行内差异。
- 对比箭头写回文件后，Ctrl+Z 未稳定撤销；切换源码/预览后也应继续可撤销。
- Monaco 源码对比里的 Base64 长行需要折叠。
- 任务列表、换行和渲染高度不同会造成左右错位。
- 加减号标记需要和 MokiDown 预览样式统一。

## 当前实现

- 写回文件后支持 Ctrl+Z/Ctrl+Shift+Z，切换源码与预览仍可继续撤销。
- Markdown 对比按实际渲染高度对齐 Monaco 匹配出的差异块，补齐任务列表高度差。
- Base64/超长行折叠扩展到非 Markdown 源码。
- Git 应用支持 revision 校验和删除目标，避免重复应用与误删。
- 源码对比恢复 `+ / −` 标记，准备与预览统一。

## 关键文件

- `src/components/history/HistoryDiffView.jsx`
- `src/components/history/MarkdownHistoryDiff.jsx`
- `src/components/history/markdownHistoryModel.js`
- `src/components/history/markdownHistoryComparison.js`
- `src/components/editor/milkdownComparisonLayout.js`
- `src/utils/markdownUndo.js`
- `src-tauri/src/workspace_git.rs`

## 待办

- [ ] 把 Markdown 预览对比从块级改为行级 + 行内（词/字符）diff。
- [ ] 块级只用于布局对齐，撤销绑定到具体行。
- [ ] 源码对比编辑器对 Base64 启用与编辑器一致的折叠。
- [ ] 统一源码与预览的 `+ / −` 字形、字号和颜色。
- [ ] 补充长任务删除、相同任务、CRLF、撤销/重做回归。
