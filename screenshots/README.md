# 界面截图与录屏

[中文说明](../README.md)和[英文说明](../README_EN.md)共用本目录的图片。所有编辑器画面都在隔离浏览器中打开示例项目，使用「昼夜双生的星光书页」壁纸。桌面截图为 1600 × 1000，窄屏为 390 × 844。安装器使用自己的浅色和深色界面。

| 画面 | 如何重拍 |
| --- | --- |
| 欢迎页、搜索初始状态、分栏、所见即所得、知识树、Markdown 历史对比、代码运行和外观 | `node scripts/capture-moki.mjs` |
| 项目重命名、Windows 文件对话框与缩略图、内容搜索、HTML 编辑、大纲、图表、悬停、补全、终端与源码对比 | `node scripts/capture-workflows.mjs` |
| 双主题安装器和安装完成状态检查 | `npm run installer:build` 后执行 `node scripts/capture-installer.mjs` |
| 从空白页开始的完整录屏和 Mermaid 片段 | `npm run capture:hero` |
| 官网首页的 WebP 截图 | 完成上述截图后执行 `node scripts/capture-gallery.mjs` |

## 重拍步骤

在仓库根目录安装项目依赖，并准备好 Microsoft Edge。另开一个终端启动干净的开发服务器，录制期间避免热更新。

```powershell
npm run dev -- --host 127.0.0.1 --port 1437 --strictPort
```

在第二个 PowerShell 窗口中准备录制工具，按上表执行所需步骤。工具单独安装到缓存目录。

```powershell
npm install --prefix .cache/hero-tools sharp@0.34 ghost-cursor@1 ffmpeg-static@5
$env:MDE_SCREENSHOT_RUNTIME = (Resolve-Path .cache/hero-tools).Path
$env:MDE_SCREENSHOT_URL = 'http://127.0.0.1:1437'
$env:MDE_HERO_URL = $env:MDE_SCREENSHOT_URL
```

## 核对画面

- 打开 [Mermaid 片段](mermaid.gif)，检查从「记录 → 验证」开始，新增「整理」再改成「归档」。确认结束围栏未出现在图表里。
- 对照[目录菜单](project-menu.png)与[重命名](rename.png)、[缩略图](thumbnails.png)与[详细信息](file-picker.png)，核对焦点、选中项和文字没有被遮挡。
- 完成后执行 `node --test scripts/documentation-links.test.mjs`，检查中英文图片与文档链接。

文件选择器、终端、代码输出截图、对比记录、语言服务和行内补全使用本地测试数据。完整录屏中的 JavaScript 由录制机器的 Node.js 执行。安装器使用交互预览，不执行系统安装。旧版的 `sync-*.png` 只保留作历史参考。
