# 截图工坊

## 问题

- 截图预览的卡片、窗口外框和背景需要与外观设置一致。
- 滑块、底轨和分段控件的外观曾与设置页不一致。
- 关闭装饰边框时，截图预览里的窗口卡片外框也应一起关闭。
- 背景宽度、卡片宽度、导出清晰度等控件需要稳定可验证。

## 当前实现

- 支持代码卡片 / 渲染卡片、背景风格、卡片主题、窗口样式。
- 支持背景宽度、卡片宽度、导出倍率、项目背景、文件名称/类型开关。
- 使用 `MediaFilePreview`、`SnapshotCodePreview`、`SnapshotMarkdownBody` 分别渲染内容。
- 截图导出走 canvas/foreignObject，背景可读取内置默认壁纸或自定义图片。
- `componentBorders` 控制装饰边框，截图卡片外框纳入统一开关。

## 关键文件

- `src/components/overlays/SnapshotStudioView.jsx`
- `src/components/overlays/SnapshotModal.jsx`
- `src/components/overlays/QuickSnapshotSettings.jsx`
- `src/components/overlays/SnapshotCodePreview.jsx`
- `src/components/overlays/SnapshotMarkdownBody.jsx`
- `src/utils/snapshotCapture.js`
- `src/utils/snapshotExport.js`

## 待办

- [ ] 统一滑块底轨、填充色和 handle，与设置/侧栏确认最终视觉。
- [ ] 验证边框关闭时卡片标题栏、控件边界仍可辨识。
- [ ] 检查内置壁纸在浅色/深色截图中的透明度和裁切。
- [ ] 补齐截图导出与边框开关的浏览器回归。
