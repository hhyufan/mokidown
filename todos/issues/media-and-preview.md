# 媒体、SVG 与网页预览

## 问题

- 图片需要从 Markdown 图片、源码链接、放大预览统一打开到标签页。
- SVG 需要源码编辑和分屏预览，不能只按图片处理。
- 网页主题需要跟随编辑器，而不是跟随系统。
- 插件开发文档等 HTML 预览的透明背景和主题与普通网页不一致。

## 当前实现

- 图片文件以只读标签打开，Markdown 右键和预览均可打开图片标签。
- SVG 使用 Monaco XML 源码 + `MediaFilePreview` 分屏实时预览。
- HTML 文件支持编辑/分屏/预览三模式；网页支持 iframe 与 Windows 原生 WebView2。
- iframe 通过 `color-scheme` 强制 `prefers-color-scheme`；原生 WebView2 调用 `SetPreferredColorScheme`。
- 插件开发文档使用 `preview-wallpaper`、独立主题上报和半透明背景。
- 网页预览接入壁纸、透明度与 `preview-wallpaper`。

## 关键文件

- `src/components/editor/MediaFilePreview.jsx`
- `src/components/editor/NativeWebPage.jsx`
- `src/components/editor/WebPageView.jsx`
- `src/hooks/usePreviewFrame.js`
- `src/hooks/useOpenImageTab.js`
- `src/utils/previewFrameBridge.js`
- `src-tauri/src/native_web_preview.rs`
- `src/components/layout/content/EditorContent.jsx`

## 待办

- [ ] 明确网页手动主题（data-theme/localStorage）无法跟随的边界并写入文档。
- [ ] 补 SVG 元素与源码联动、属性快捷编辑的后续设计。
- [ ] 验证跨域 iframe 在非 Windows 环境下的透明降级。
- [ ] 补齐图片入口与网页透明/主题回归。
- [ ] 评估把旧图片预览调用统一迁移到 `useOpenImageTab`。
