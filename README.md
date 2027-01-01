<p align="center">
  <img src="src/assets/characters/moki-icon.png" width="136" height="136" alt="Moki" />
</p>

<h1 align="center">MokiDown</h1>

<p align="center">在同一个项目里写 Markdown、运行代码、查看修改历史。</p>

<p align="center">
  <a href="https://www.miaogu.xyz/">官网</a> ·
  <a href="https://www.miaogu.xyz/app/">在线编辑器</a> ·
  <a href="https://github.com/hhyufan/mokidown/releases/latest">下载安装包</a> ·
  <a href="https://www.miaogu.xyz/docs/plugins/">插件开发</a> ·
  <a href="README_EN.md">English</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--only-blue" alt="GPL-3.0-only" /></a>
  <img src="https://img.shields.io/badge/Tauri-2.x-24C8DB?logo=tauri" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/React-18.3.1-61DAFB?logo=react" alt="React 18.3.1" />
</p>

MokiDown 是本地优先的开源 Markdown 与代码编辑器。打开已有文件夹，笔记、图片和源文件都留在原来的位置。编辑和保存本地文档无需账号，也可以离线使用。

![在同一窗口对照 Markdown 源码和渲染结果](screenshots/editor.png)

**先试一篇笔记**　进入[在线编辑器](https://www.miaogu.xyz/app/)，点击「打开示例笔记」。把任务列表中的截图项勾上，修改流程图里的一段文字，再用全局搜索找到文中提到的链接。示例会打开成一份新草稿。

[最近更新](#最近更新) · [写作与图表](#写作与图表) · [代码与补全](#代码与补全) · [版本对比](#版本对比) · [知识树](#知识树) · [截图与外观](#截图与外观) · [插件与同步](#插件与同步) · [安装与开发](#安装与开发)

## 最近更新

本页展示主分支的界面。已发布版本的功能和平台包以[发行记录](https://github.com/hhyufan/mokidown/releases)为准。点击截图可看原图。

### 从工作区回到上次编辑的位置

欢迎页显示项目名称和路径，列出常用操作、实际快捷键和最近文件。同名文件可以按目录区分。用方向键在两栏间移动，按 Enter 打开选中项。

| 浅色工作区 | 深色工作区 |
| --- | --- |
| ![浅色工作区](screenshots/welcome-light.png) | ![深色工作区](screenshots/welcome-dark.png) |

### 搜索文件或正文

按 **Ctrl+P** 打开全局搜索。输入前会提示可搜索的内容，最近文件留在欢迎页和侧栏中。用 **Alt+1** 搜文件名或部分路径，用 **Alt+2** 搜正文。可切换工作区和已打开文件，按大小写筛选，再按 Enter 跳到匹配行。

| 输入关键词之前 | 跨文件查找「预览」 |
| --- | --- |
| ![输入关键词之前](screenshots/search.png) | ![跨文件查找「预览」](screenshots/search-results.png) |

### 在项目树里管理文件

双击文件或目录名称，或选中后按 **F2** 原位重命名。文件扩展名单独保留，目录名中的点按原样处理。按 Enter 确认，Esc 取消。右键目录也能改名，展开的子目录和打开的文件随新路径更新。

| 文件夹右键菜单 | 直接修改目录名 |
| --- | --- |
| ![文件夹右键菜单](screenshots/project-menu.png) | ![直接修改目录名](screenshots/rename.png) |

### Windows 文件对话框

在「设置 → 通用」切换 MokiDown 文件对话框和系统对话框。自带对话框读取资源管理器的快速访问位置，支持路径输入、目录导航、搜索、多选、类型筛选和右键文件操作。选图片时切换到缩略图视图，按 **Alt+P** 开关预览窗格。

| 详细信息与快速访问 | 缩略图与大图预览 |
| --- | --- |
| ![详细信息与快速访问](screenshots/file-picker.png) | ![缩略图与大图预览](screenshots/thumbnails.png) |

## 写作与图表

**同一份 Markdown 有三种编辑方式。** 在正文里直接编辑标题、引用、表格、任务列表、图片和脚注。需要精确修改标记时切到 Monaco 源码，或分栏对照排版。标题、列表和代码块可以折叠，点击大纲定位到对应内容。

![在分栏、所见即所得和源码之间切换](screenshots/mode-switch.gif)

HTML 块可以单独打开编辑，高度跟随内容。连续编辑相邻块时，可直接点下一块的编辑按钮。大纲跳转时下划线跟随文字宽度，居中的 HTML 标题保持原位。

| 按内容高度展开 HTML 块 | 从大纲定位到正文标题 |
| --- | --- |
| ![按内容高度展开 HTML 块](screenshots/html-edit.png) | ![从大纲定位到正文标题](screenshots/outline.png) |

### 用 Mermaid 画流程图

新建一个标为 `mermaid` 的代码块。在分栏模式下，给最后一步加上 `--> C[整理]`，再把「整理」改成「归档」。右侧图表会随源码更新。

![实录，从记录和验证两个节点开始，新增整理节点，再改为归档](screenshots/mermaid.gif)

````markdown
```mermaid
flowchart LR
A[记录] --> B[验证] --> C[归档]
```
````

在「设置 → 笔记」中可以切换绘制风格、配色和背板图案。Agentic Mermaid 无法绘制的图表会交给 Mermaid 13。数学公式用 KaTeX 渲染，支持行内和独立公式。也可以使用[甘特图](docs/mermaid-gantt.md)记录项目进度。

| 同一页中的流程图和公式 | 图表样式和笔记标记 |
| --- | --- |
| ![同一页中的流程图和公式](screenshots/diagram.png) | ![图表样式和笔记标记](screenshots/notes.png) |

<details>
<summary>查看完整操作录屏，包括代码运行、Mermaid、主题切换和知识树跳转</summary>

![从空白页开始书写、运行示例和定位代码](screenshots/hero-demo.gif)

</details>

## 代码与补全

### 在笔记里运行片段，或直接运行文件

桌面版可在支持的 Markdown 代码块下方显示输出。打开独立的 JavaScript、Python、C#、Java、Kotlin 或 Rust 文件，按 **F5** 运行当前编辑内容，**Shift+F5** 停止。输出面板支持输入、复制和清空。按 **Ctrl+J** 开关底部面板，在终端中执行项目命令。

| 代码块下方的运行结果 | 在集成终端运行检查脚本 |
| --- | --- |
| ![代码块下方的运行结果](screenshots/code-run.png) | ![在集成终端运行检查脚本](screenshots/terminal.png) |

先安装对应的[本地运行环境](docs/本地脚本运行.md)。代码会以本机用户权限执行，请只运行可信内容。

### 语言服务和 AI 行内补全

- **语言服务**　在「设置 → 插件」按需安装。打开包含项目配置的目录，装好依赖后，在符号上悬停查看类型、签名与文档，跳转到定义或查看诊断。可用信息取决于语言服务器、项目索引和依赖。对比编辑器也接入了语言服务。
- **支持的服务**　JavaScript / TypeScript、HTML、CSS、Python、C#、Java、Kotlin、Rust 和 Markdown。Markdown 使用 Marksman 辅助检查链接。各服务的运行环境和排错步骤见[语言服务](docs/语言服务.md)。
- **AI 行内补全**　在「设置 → AI」选择插件或兼容 Chat Completions 的模型服务。按 `Alt+\` 请求或重新生成，**Tab** 接受，**Esc** 取消。补全会参考光标前后的内容，过滤相邻重复，按当前缩进插入多行建议。

| 在引用处查看 TypeScript 签名与文档 | 多行补全与快捷操作 |
| --- | --- |
| ![在引用处查看 TypeScript 签名与文档](screenshots/language-hover.png) | ![多行补全与快捷操作](screenshots/inline-completion.png) |

启用 AI 补全后，光标附近的文本会发送给所选的模型服务或插件。处理私有项目时，请先确认哪些内容允许发送。

## 版本对比

本地历史可查看和恢复文件快照。文件在磁盘上发生变化时，先对照外部版本和当前草稿，再决定保留哪些修改。对比在单独的标签中打开，Markdown 默认按渲染结果展示，也可以切回源码。右侧草稿可编辑，支持逐处撤销和整体回退。

| 对照 Markdown 正文修改 | 对照源码和行级变更 |
| --- | --- |
| ![对照 Markdown 正文修改](screenshots/comparison.png) | ![对照源码和行级变更](screenshots/code-diff.png) |

在 Git 仓库中，「变动」面板区分暂存区和工作区，可筛选 Markdown 文件、切换分支并查看文件历史。沿重命名前的路径追溯提交时，可以对比不同分支上的版本。

## 知识树

大纲跟随当前文档的标题与列表。知识树允许自己安排阅读顺序。在 `课程.md` 旁新建 `课程.mgtree`，用缩进表示层级。下面两个子节点分别指向文中第一段和下一段 JavaScript 代码。

```text
链接检查
  读取文件 >javascript[1]
  汇总结果 >javascript++
```

点击节点会定位到目标代码块并保留高亮。也可以把树写进 Markdown 的 `tree` 围栏中。详见[文件关联和跳转语法](docs/knowledge-tree.md)。

![左边编辑层级和跳转标记，右边查看知识树](screenshots/tree.png)

## 截图与外观

选中代码或 Markdown 正文，按 **Ctrl+Alt+S** 进入截图编辑。可以调整背景、留白和窗口装饰，再复制或保存图片。把常用样式配在「设置 → 快速截图」，用 **Ctrl+Alt+Shift+S** 直接导出。

| 快速截图和效果预览 | 外观、背景与角色设置 |
| --- | --- |
| ![快速截图和效果预览](screenshots/snapshot.png) | ![外观、背景与角色设置](screenshots/moki-settings.png) |

界面支持中文和英文。源码和正文字号可独立调整，明暗主题可以分别设置背景透明度。欢迎页的角色与周围符号可在外观设置中调整。按 **Ctrl+,** 打开设置，按 **F1** 打开命令面板。文中的快捷键以 Windows 默认键位为例。

<details>
<summary>查看快捷键配置和深色分栏</summary>

| 修改快捷键 | 深色分栏 |
| --- | --- |
| ![修改快捷键](screenshots/shortcuts.png) | ![深色分栏](screenshots/editor-dark.png) |

</details>

## 插件与同步

| 管理语言服务和插件 | 选择行内补全服务 |
| --- | --- |
| ![管理语言服务和插件](screenshots/plugins.png) | ![选择行内补全服务](screenshots/completion.png) |

**可选同步**　桌面版内置的 [MokiDown 增量同步服务](https://github.com/hhyufan/incremental-sync) 默认关闭。在「设置 → 插件」启用，填写自建服务地址与访问密钥，选择授权目录。同步时插件会与该服务交换文档数据。

**插件开发**　[SDK 2.6.0](plugins/sdk/README.md) 使用 API 1，按清单权限提供命令、状态栏、编辑器、文件图标、Markdown 样式和声明式界面等能力。运行下面的命令创建 TypeScript + TSX 项目。已有本仓库源码时，也可以运行 `npm run plugin:create`。

```bash
npx --yes github:hhyufan/create-mokidown-plugin
```

[脚手架](https://github.com/hhyufan/create-mokidown-plugin) · [官方模板](plugins/_template/README.md) · [插件示例](plugins/examples/) · [SDK 指南](plugins/SDK.md) · [在线组件文档](https://www.miaogu.xyz/docs/plugins/)

## 安装与开发

| 环境 | 如何开始 |
| --- | --- |
| Windows、macOS、Linux | 从 [Releases](https://github.com/hhyufan/mokidown/releases) 选择对应平台的安装包。语言服务器、运行环境和项目依赖按需安装。 |
| Android | 安装 APK，通过系统文件选择器授予目录或文件访问权限。桌面终端、本地脚本等能力受平台限制。 |
| 浏览器 | [打开在线版](https://www.miaogu.xyz/app/) 或 [GitHub Pages 预览](https://hhyufan.github.io/mde-server/app/)。可编辑示例、切换视图和主题。打开和保存本地文件取决于浏览器支持及授权。Git、本地执行和语言服务请使用桌面版。 |

安装器和[官网](https://www.miaogu.xyz/)共用 21 幕动态演示，分别介绍[语言服务](https://www.miaogu.xyz/#feature-plugins)、[插件生态](https://www.miaogu.xyz/#feature-ecosystem)等功能。在官网向下滚动即可逐幕观看。安装器自动播放，也可以点击下方圆点选看。海报使用本地示例，不会执行代码或读取你的项目。

| 安装器浅色预览 | 安装器深色预览 |
| --- | --- |
| ![安装器浅色预览](screenshots/installer-light.png) | ![安装器深色预览](screenshots/installer-dark.png) |

### 从源码运行

准备 Node.js 22、Rust 稳定版和当前平台的 Tauri 2 依赖。Windows 还需要 MSVC C++ 工具链、Windows SDK 和 WebView2。

```bash
git clone https://github.com/hhyufan/mokidown.git
cd mokidown
npm ci --legacy-peer-deps
npm run tauri:dev
```

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 只启动前端开发服务器 |
| `npm run build` | 更新插件文档，构建应用前端 |
| `npm run check:sdk` | 校验 SDK 类型、示例和协议 |
| `npm run check` | 检查规范、测试、构建、体积与 Rust 代码 |
| `npm run tauri:build` | 打包当前桌面平台的应用和安装器，默认输出到 `src-tauri/target/release/react/` |
| `npm run web:build` | 构建官网演示、网页编辑器和插件文档，写入同级 `mde-server` 仓库或 `MDE_SERVER_DIR` 指定的仓库 |

## 文档与贡献

- [跨平台构建](docs/platform-builds.md) · [默认快捷键](src/configs/hotkeys.js) · [大目录处理](docs/large-directories.md) · [质量与性能验证](docs/质量与性能验证.md)
- [功能实现索引](docs/Function/README.md) 中部分账号与同步章节为历史设计。当前同步配置以[插件仓库](https://github.com/hhyufan/incremental-sync)为准。
- [全部截图](screenshots/) · [窄屏欢迎页](screenshots/welcome-mobile.png) · [大纲与分栏](screenshots/main.png) · [所见即所得](screenshots/wysiwyg.png) · [截图与录制说明](screenshots/README.md)

截图取自运行中的应用，使用示例项目。文件选择器、终端输出、对比内容、语言服务响应和 AI 建议使用本地样例。主录屏中的 JavaScript 由录制机上的 Node.js 执行，安装器画面来自交互预览。

欢迎在 [Issues](https://github.com/hhyufan/mokidown/issues) 提交复现步骤或发起 Pull Request。提交前请阅读[贡献规范](CONTRIBUTING.md)，为自定义方法添加中文文档注释，并执行 `npm run check:standards`。

[GNU General Public License v3.0](LICENSE)
