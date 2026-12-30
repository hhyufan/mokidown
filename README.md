<p align="center">
  <img src="src/assets/characters/moki-icon.png" width="200" height="200" alt="MokiDown · Moki 图标" />
</p>

<h1 align="center">MokiDown</h1>

<p align="center">本地优先的个人工作台：写作、代码、版本与知识整理都在一个窗口里。</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--only-blue" alt="GPL-3.0-only License" /></a>
  <img src="https://img.shields.io/badge/Tauri-2.x-24C8DB?logo=tauri" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/React-18.3.1-61DAFB?logo=react" alt="React 18.3.1" />
</p>

<p align="center">
  <a href="https://www.miaogu.xyz/">在线体验</a> ·
  <a href="https://github.com/hhyufan/mokidown/releases">下载</a> ·
  <a href="#-界面截图">截图演示</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="docs/Function/README.md">功能文档</a> ·
  <a href="README_EN.md">English</a>
</p>

## 简介

MokiDown 是基于 Tauri 2、React、Monaco 与 Milkdown 的开源 Markdown 编辑器。本地优先：默认读写本地文件，无需登录、无需联网。

<p align="center">
  <img src="screenshots/hero-demo.gif" width="1920" alt="MokiDown 动态演示：所见即所得编辑与代码运行、分屏编辑、明暗主题、知识树编辑与代码跳转" />
</p>

## 功能

* **三种编辑模式**：源码、所见即所得与分屏，支持 GFM、LaTeX 公式和 Mermaid 图表。

* **可执行代码块**：桌面端可运行 C#、JavaScript、Python、Java、Kotlin、Rust，支持输出、交互输入与停止；需安装对应语言环境。

* **语言服务**：在「设置 → 插件」按需安装 LSP 插件，提供代码补全、悬停提示与诊断。

* **插件开发**：用 [GitHub 脚手架](https://github.com/hhyufan/create-mokidown-plugin) 运行 `npx --yes github:hhyufan/create-mokidown-plugin`，也可在源码目录运行 `npm run plugin:create` 生成[官方模板](plugins/_template/README.md)，用 [SDK 2.0](plugins/sdk/README.md) 注册命令、自定义编辑器和文件展示规则。声明式界面可复用宿主控件和主题。

* **知识树**：用 `.mgtree` 整理笔记层级，支持节点编辑与跳转到文档代码块。

* **文件与工作区**：多标签页、目录浏览、大纲、全局搜索、书签与自动保存。

* **个性化**：支持明暗主题与中英双语界面。

## 📸 界面截图

|                晴笺 · 浅色欢迎页               |               夜读 · 深色欢迎页               |
| :-------------------------------------: | :------------------------------------: |
| ![浅色欢迎页](screenshots/welcome-light.png) | ![深色欢迎页](screenshots/welcome-dark.png) |

|     三模式编辑（源码 / WYSIWYG / 分屏）     |          树编辑器（mgtree）         |
| :------------------------------: | :---------------------------: |
| ![三模式编辑](screenshots/editor.png) | ![树编辑器](screenshots/tree.png) |

|                代码块运行               |
| :--------------------------------: |
| ![代码块运行](screenshots/code-run.png) |

|                 深色编辑                 |                 外观与角色设置                |
| :----------------------------------: | :------------------------------------: |
| ![深色编辑](screenshots/editor-dark.png) | ![角色设置](screenshots/moki-settings.png) |

截图来自运行中的实际界面，使用示例文档；代码输出使用演示数据展示真实组件，不代表浏览器可启动桌面执行引擎。[移动端欢迎页](screenshots/welcome-mobile.png) · [设计与截图说明](docs/character-design/moki-integration.md)

## 安装

前往 [Releases](https://github.com/hhyufan/mokidown/releases) 查看可用安装包。Windows 请选择 `MokiDown_<版本>_x64-setup.exe`，其他平台的安装包以发布页实际提供为准。

[在线体验](https://www.miaogu.xyz/) 可免安装查看界面；浏览器演示不具备桌面端的本地代码执行能力。Android 的文件访问与本地脚本运行等能力也有差异。

## 快速开始

本地编辑无需登录或部署服务器。需要同步时，在桌面版 **设置 → 插件** 中找到「MokiDown 增量同步服务」。该插件随应用提供，默认关闭。首次启用后，在插件详情填写自建服务地址和访问密钥，选择授权目录并保存。同步时插件会与配置的服务器交换文档数据。详见[增量同步插件仓库](https://github.com/hhyufan/incremental-sync)。

### 本地开发

准备 Node.js（推荐与 CI 一致的 22）、Rust 稳定版及对应平台的 Tauri 构建依赖。Windows 还需 MSVC C++ 工具链、Windows SDK 与 WebView2。

在仓库根目录执行：

```bash
npm ci --legacy-peer-deps
npm run tauri:dev
```

仅调试前端可运行 `npm run dev`。常用命令：

| 命令                    | 用途                        |
| --------------------- | ------------------------- |
| `npm run build`       | 生成插件文档，构建主应用和拖拽预览入口 |
| `npm run check:sdk`   | 校验插件 SDK 类型和示例，运行协议测试 |
| `npm run tauri:build` | 打包 Windows、macOS 或 Linux 当前平台的 React 安装器 |
| `npm run check`       | 运行前端、SDK、文档和 Rust 检查，构建应用与安装器前端并检查体积 |

桌面安装包输出到 `src-tauri/target/release/react/`。在线演示另用 `npm run web:build`，需要同级的 `mde-server` 仓库或通过 `MDE_SERVER_DIR` 指定其位置。

### macOS、Linux 和 Android

macOS 与 Linux 使用同一套 React 安装界面。Android 使用 APK，文件读写通过系统文件选择器授权。环境检查、工具链安装、开发、打包和平台差异见[跨平台开发与打包](docs/platform-builds.md)。

## 文档与贡献

* [代码与提交规范](CONTRIBUTING.md) · 每个自定义方法都要有中文文档注释。提交前执行 `npm run check:standards`。

* [功能文档](docs/Function/README.md) · [语言服务](docs/语言服务.md) · [本地脚本运行](docs/本地脚本运行.md)

* [插件 SDK](plugins/SDK.md) · [质量与性能验证](docs/质量与性能验证.md)

* [插件示例](plugins/examples/) · [默认快捷键](src/configs/hotkeys.js) · [更多截图](screenshots/)

* 欢迎通过 [Issues](https://github.com/hhyufan/mokidown/issues) 反馈问题或提交 Pull Request。

本项目采用 [GNU General Public License v3.0](LICENSE) 许可证。
