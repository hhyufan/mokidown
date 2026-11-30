# 启动性能与启动动画

## 问题

- 冷启动仍偏慢，欢迎页、恢复代码标签、Markdown 分栏的完整首帧时间不一致。
- 原生冷启动存在偶发长尾，部分耗时发生在取得主窗口句柄之前。
- 启动动画需要可关闭，并且关联 Markdown 文件打开时不能播放。

## 当前实现

- 会话恢复优先读取当前文件，Monaco 按语言预取，非关键预热移到首帧后。
- 原生窗口等待主题、字体、图标、编辑器、高亮、折叠状态就绪后再显示。
- 设置 → 常规 → 行为提供「启动动画」开关，默认开启。
- 双击关联 Markdown 文件时跳过启动动画，主窗口仍等待首帧完整。
- 最大化和还原交回 Windows 原生动画。

## 已知基线

- Windows Release 欢迎页冷启动中位数约 1.60s，热启动约 1.56s。
- 欢迎页完整首帧：冷 0.47s，热 0.21s。
- 恢复 Markdown 分栏仍是最慢场景，冷 1.15s、热 0.81s。

## 关键文件

- `src/mainEditor.jsx`
- `src-tauri/src/startup.rs`
- `src-tauri/src/startup_gate.rs`
- `src/services/editorSession.js`
- `src/utils/startupHandover.js`
- `src/store/useConfigStore.js`

## 待办

- [ ] 降低原生冷启动长尾，拆分并记录 WebView2 初始化耗时。
- [ ] 将 Markdown 分栏恢复降到接近 1s 以内。
- [ ] 用生产构建复测设置开关、关联文件打开、最大/还原。
- [ ] 补充启动动画首帧就绪与不闪白的回归截图。
