<p align="center">
  <img src="src/assets/characters/moki-icon.png" width="200" height="200" alt="MokiDown · Moki icon" />
</p>

<h1 align="center">MokiDown</h1>

<p align="center">A local-first personal workbench: writing, code, versions, and knowledge in one window.</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--only-blue" alt="GPL-3.0-only License" /></a>
  <img src="https://img.shields.io/badge/Tauri-2.x-24C8DB?logo=tauri" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/React-18.3.1-61DAFB?logo=react" alt="React 18.3.1" />
</p>

<p align="center">
  <a href="https://www.miaogu.xyz/">Live demo</a> ·
  <a href="https://github.com/hhyufan/mokidown/releases">Download</a> ·
  <a href="#-screenshots">Screenshots</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/Function/README.md">Feature docs</a> ·
  <a href="README.md">中文</a>
</p>

## Overview

MokiDown is a **local-first personal workbench**.

It starts from Markdown editing, but is no longer just an editor: files, code, version history, plugins, and reading views are organized around the same local workspace. The daily loop of *write → run → compare → roll back* stays in one window, without moving content between separate tools.

The workbench follows four principles:

* **Files are the source of truth**: read and write local files directly, with no private database; the workspace opens on any machine.

* **Keep the workflow in place**: edit, run code, inspect Git changes, compare history, and write back without leaving the workspace.

* **Extend rather than pile up**: language services, sync, file icons, and Markdown styles plug in around a small core.

* **Offline by default**: no login and no network required; history and versions stay on your machine.

<p align="center">
  <img src="screenshots/hero-demo.gif" width="1920" alt="MokiDown in action: create a blank note, write task lists, code blocks and tables, run code in WYSIWYG, edit in split view, switch themes, edit knowledge trees and navigate to code" />
</p>

## Capabilities

### Writing and rendering

* **Three editing modes**: source, WYSIWYG, and split view, with GFM, LaTeX math, and Mermaid diagrams.

* **Virtual rendering**: inline code, bold, italic, strikethrough, links, and math render in place, with delimiters that follow the caret.

* **Math**: inline math adds a KaTeX live preview bubble, symbol completion, and paired input gestures; block math shares one layout with preview.

* **Markdown preview**: tables, task lists, footnotes, quotes, images, Mermaid, and KaTeX; code blocks wrap instead of scrolling horizontally.

* **Folding and outline**: headings, task lists, regular lists, and code blocks fold; the outline follows the caret.

* **Typographic details**: Monaco and code blocks share rainbow indentation (auto-detects 2/4-space units), and a blue I-beam cursor is shared by editor and preview.

### Code and execution

* **Runnable code blocks**: on desktop, run C#, JavaScript, Python, Java, Kotlin, and Rust with output, interactive input, and stop; the matching language runtime must be installed.

* **Language services**: install LSP plugins in **Settings → Plugins** for completion, hover info, and diagnostics.

* **Source editing**: Monaco provides multi-cursor, find and replace, folding, and code navigation.

* **Terminal**: an integrated terminal runs commands in the current workspace.

* **Command palette**: common actions, file jumps, and view switches in one entry point.

### Versions and history

* **Git workspace**: the Changes panel lists staged and working-tree changes by file mtime and watches the repository automatically, with a Markdown-only filter, branch switching, and open on GitHub.

* **History comparison**: Markdown files open in rendered diff by default; the right side is editable with per-line revert, save, and revert-all. Each comparison gets its own tab and does not overwrite the file being edited.

* **Local history**: file snapshots and version lists stay on the machine and can roll back to any version.

* **Git file history**: tracks local branches, remote-tracking branches, and the checked-out commit for a file, following renames across paths.

### Extensions and plugins

* **[Plugin SDK 2.0](plugins/sdk/README.md)** exposes API 1 capabilities according to the permissions in the plugin manifest. Use `npx --yes github:hhyufan/create-mokidown-plugin` from any directory or `npm run plugin:create` from this checkout to scaffold the [official TypeScript + TSX starter](plugins/_template/README.md).

* **Plugin management** is available in **Settings → Plugins**. The bundled incremental sync plugin is off by default.

* **Extension points** include commands, the status bar, file icons, Markdown styles and custom editors. Declarative views can use the host's themed controls.

### Files and workspace

* **Tabs**: open files and comparisons side by side without stealing the current tab.

* **File and project trees**: directory browsing, breadcrumb jumps, context menus, and file operations.

* **Find and locate**: global search, outline, bookmarks, and recent files.

* **Auto-save**: external-change detection and conflict handling, backed by local history.

* **Reading and split view**: multi-window reader, web split view, and live HTML preview.

* **Knowledge trees**: organize note hierarchy with `.mgtree` files, with node editing and jumps to document code blocks.

* **Import paths**: file drop, image insertion, and Markdown paste conversion.

### Personalization and mobile

* **Theme and appearance**: light / dark themes, wallpapers and opacity, Chinese / English UI, fonts, line height, and indent width.

* **Interaction preferences**: custom hotkeys, command palette, and settings search.

* **Android**: responsive layout with platform-specific file access; see the build section below.

## 📸 Screenshots

|            Sunny note · Light welcome           |           Night read · Dark welcome           |
| :---------------------------------------------: | :-------------------------------------------: |
| ![Light welcome](screenshots/welcome-light.png) | ![Dark welcome](screenshots/welcome-dark.png) |

| Three editing modes (source / WYSIWYG / split) |         Tree editor (mgtree)         |
| :--------------------------------------------: | :----------------------------------: |
| ![Three editing modes](screenshots/editor.png) | ![Tree editor](screenshots/tree.png) |

|                Running code blocks               |
| :----------------------------------------------: |
| ![Running code blocks](screenshots/code-run.png) |

|                 Dark editing                 |           Appearance and character settings          |
| :------------------------------------------: | :--------------------------------------------------: |
| ![Dark editing](screenshots/editor-dark.png) | ![Character settings](screenshots/moki-settings.png) |

Captured from the running application with sample documents. Code output uses demonstration data in the real components; these images do not indicate browser access to the desktop execution engine. [Mobile welcome](screenshots/welcome-mobile.png) · [Design and capture notes](docs/character-design/moki-integration.md)

## Installation

Download `MokiDown_<version>_x64-setup.exe` for Windows from [Releases](https://github.com/hhyufan/mokidown/releases). Check the release assets for other platforms.

The [live demo](https://www.miaogu.xyz/) shows the interface without installing; the browser demo cannot execute code locally the way the desktop app does. Android also differs in file access and local script execution.

## Quick start

Local editing requires no login or server. For optional sync, open **Settings → Plugins** on desktop and enable the bundled incremental sync plugin. Open its details, enter your server address and access key, choose the authorized folder and save. The plugin exchanges document data with your server during sync. See the [incremental sync plugin repository](https://github.com/hhyufan/incremental-sync).

### Local development

Prepare Node.js (22 is recommended, matching CI), a stable Rust toolchain, and the Tauri build dependencies for your platform. On Windows you also need the MSVC C++ toolchain, the Windows SDK, and WebView2.

From the repository root:

```bash
npm ci --legacy-peer-deps
npm run tauri:dev
```

To debug the frontend only, run `npm run dev`. Common commands:

| Command               | Purpose                                        |
| --------------------- | ---------------------------------------------- |
| `npm run build`       | Generate the plugin docs and build the main app and drag preview |
| `npm run check:sdk`   | Check SDK types and examples and run the protocol tests |
| `npm run tauri:build` | Build the React installer for the current Windows, macOS or Linux host |
| `npm run check`       | Run frontend, SDK, documentation and Rust checks, including app and installer frontend builds and bundle size checks |

Desktop installers are written to `src-tauri/target/release/react/`. The separate `npm run web:build` command builds the browser demo and copies it into a sibling `mde-server` checkout. Set `MDE_SERVER_DIR` if the checkout is elsewhere.

### macOS, Linux and Android

macOS and Linux share the React installer. Android uses APK packages and the system document picker. See the [platform build guide](docs/platform-builds.md) for setup, development commands, artifacts and feature support.

## Docs and contributing

* [Feature docs](docs/Function/README.md) · [Language services](docs/语言服务.md) · [Local script execution](docs/本地脚本运行.md)

* [Plugin API](plugins/SDK.md) · [Plugin examples](plugins/examples/) · [Default shortcuts](src/configs/hotkeys.js) · [More screenshots](screenshots/)

* Report problems or open a Pull Request via [Issues](https://github.com/hhyufan/mokidown/issues).

Licensed under the [GNU General Public License v3.0](LICENSE).
