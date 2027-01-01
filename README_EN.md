<p align="center">
  <img src="src/assets/characters/moki-icon.png" width="136" height="136" alt="Moki" />
</p>

<h1 align="center">MokiDown</h1>

<p align="center">Write Markdown, run code and review changes in the same project.</p>

<p align="center">
  <a href="https://www.miaogu.xyz/">Website</a> ·
  <a href="https://www.miaogu.xyz/app/">Web editor</a> ·
  <a href="https://github.com/hhyufan/mokidown/releases/latest">Download</a> ·
  <a href="https://www.miaogu.xyz/docs/plugins/">Plugin docs</a> ·
  <a href="README.md">简体中文</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--only-blue" alt="GPL-3.0-only" /></a>
  <img src="https://img.shields.io/badge/Tauri-2.x-24C8DB?logo=tauri" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/React-18.3.1-61DAFB?logo=react" alt="React 18.3.1" />
</p>

MokiDown is an open-source, local-first Markdown and code editor. Open an existing folder and keep notes, images and source files in place. Local editing and saving work offline without an account.

![Markdown source beside the live preview](screenshots/editor.png)

**Try a note**　In the [web editor](https://www.miaogu.xyz/app/), choose **Open sample note**. Check off the screenshot task, rename a step in the diagram and search for “links” in the note. The example opens as a fresh draft.

[What’s new](#recent-changes) · [Writing](#writing-and-diagrams) · [Code](#code-and-completion) · [History](#version-comparison) · [Knowledge trees](#knowledge-trees) · [Snapshots](#snapshots-and-appearance) · [Plugins](#plugins-and-sync) · [Setup](#installation-and-development)

## Recent changes

This tour follows the main branch. See [Releases](https://github.com/hhyufan/mokidown/releases) for the features and packages in each published version. Open any screenshot at full size for details.

### Resume work in a folder

The welcome screen shows the active folder, its path, shortcuts and recent files. Parent paths distinguish files with the same name. Use the arrow keys to move between columns and Enter to open a row.

| Light workspace | Dark workspace |
| --- | --- |
| ![Light workspace](screenshots/welcome-light.png) | ![Dark workspace](screenshots/welcome-dark.png) |

### Find a file or a line of text

Press **Ctrl+P** for global search. An empty query shows a hint. Recent files stay on the welcome screen and in the sidebar. **Alt+1** searches names and partial paths. **Alt+2** searches text. Choose the workspace or open files, toggle case sensitivity and press Enter to jump to a match.

| Before typing | Matches across open notes |
| --- | --- |
| ![Before typing](screenshots/search.png) | ![Matches across open notes](screenshots/search-results.png) |

### Manage files in the project tree

Double-click a file or folder name, or press **F2**, to rename it in place. The file extension stays separate. Dots in folder names remain editable. Enter confirms and Esc cancels. You can also rename folders from the context menu. Open tabs and expanded paths follow the move.

| Folder context menu | Inline rename |
| --- | --- |
| ![Folder context menu](screenshots/project-menu.png) | ![Inline rename](screenshots/rename.png) |

### Windows file picker

Choose the MokiDown picker or the system dialog in **Settings → General** on Windows. The custom picker reads Explorer Quick Access, accepts typed paths and offers search, multi-select, file filters and context menus. For images, switch to thumbnails and toggle the preview pane with **Alt+P**.

| Details and Quick Access | Thumbnails and preview pane |
| --- | --- |
| ![Details and Quick Access](screenshots/file-picker.png) | ![Thumbnails and preview pane](screenshots/thumbnails.png) |

## Writing and diagrams

**One Markdown document, three views.** Edit headings, quotes, tables, tasks, images and footnotes in place. Switch to Monaco for exact control over the markup or use split view to check the result. Fold headings, lists and code blocks, or jump from the outline.

![Switching between split, WYSIWYG and source views](screenshots/mode-switch.gif)

Edit an HTML block at its natural height, then click the edit button on the next block. Outline jumps underline the target text without shifting a centered HTML heading.

| Editing an HTML block | Navigating to a heading |
| --- | --- |
| ![Editing an HTML block](screenshots/html-edit.png) | ![Navigating to a heading](screenshots/outline.png) |

### Draw a Mermaid flowchart

Create a fenced block marked `mermaid`. In split view, append `--> C[整理]` and change the last label to `归档` (Archive). The diagram updates beside the source.

![Live edit adding a third node and renaming it to Archive](screenshots/mermaid.gif)

````markdown
```mermaid
flowchart LR
A[Capture] --> B[Verify] --> C[Archive]
```
````

In **Settings → Notes**, choose a drawing style, palette and background pattern. Diagrams unsupported by Agentic Mermaid fall back to Mermaid 13. KaTeX renders inline and display math. See [Gantt charts](docs/mermaid-gantt.md) for project schedules.

| Flowchart and equation in a note | Diagram styles and note markers |
| --- | --- |
| ![Flowchart and equation in a note](screenshots/diagram.png) | ![Diagram styles and note markers](screenshots/notes.png) |

<details>
<summary>Watch the full recording with code execution, Mermaid, theme switching and tree navigation</summary>

![Writing from a blank note, running a snippet and navigating to code](screenshots/hero-demo.gif)

</details>

## Code and completion

### Run a snippet or a source file

On desktop, supported Markdown code blocks show output below the snippet. Open a JavaScript, Python, C#, Java, Kotlin or Rust file and press **F5** to run the current buffer or **Shift+F5** to stop. Send input, copy output or clear the console. Toggle the bottom panel with **Ctrl+J** to run commands in the terminal.

| Output below a code block | Checking links in the integrated terminal |
| --- | --- |
| ![Output below a code block](screenshots/code-run.png) | ![Checking links in the integrated terminal](screenshots/terminal.png) |

Install the required [local runtimes](docs/本地脚本运行.md) first. Code runs with your local user permissions. Only run code you trust.

### Language servers and AI suggestions

- **Language services** install on demand under **Settings → Plugins**. Open the project folder with its configuration and dependencies. Hover for types, signatures and docs, jump to definitions or inspect diagnostics. Results depend on the server and its index. Diff editors also support language services.
- **Available servers** cover JavaScript / TypeScript, HTML, CSS, Python, C#, Java, Kotlin, Rust and Markdown. Marksman checks Markdown links. See [language service requirements](docs/语言服务.md) for setup and troubleshooting.
- **AI suggestions** use a plugin or a Chat Completions compatible endpoint under **Settings → AI**. Press `Alt+\` to request or regenerate, **Tab** to accept and **Esc** to dismiss. Suggestions use both sides of the caret, filter adjacent repetitions and adapt multiline indentation.

| TypeScript signature and docs at a call site | Multiline suggestion and keyboard controls |
| --- | --- |
| ![TypeScript signature and docs at a call site](screenshots/language-hover.png) | ![Multiline suggestion and keyboard controls](screenshots/inline-completion.png) |

AI completion sends nearby text to the configured service or plugin. Check what you can share before using it with private projects.

## Version comparison

Browse and restore snapshots from local history. If a file changes on disk, compare the external version with the draft before choosing what to keep. The comparison opens in its own tab. Markdown starts in rendered view and can switch to source. Edit the right pane or revert individual changes or the whole draft.

| Rendered Markdown comparison | Source comparison with line changes |
| --- | --- |
| ![Rendered Markdown comparison](screenshots/comparison.png) | ![Source comparison with line changes](screenshots/code-diff.png) |

In a Git repository, the Changes panel separates staged and working-tree changes. Filter Markdown files, switch branches and inspect file history. Follow renames to compare versions of a file across branches.

## Knowledge trees

The outline follows the headings and lists in your document. A knowledge tree can follow a different reading order. Create `lesson.mgtree` beside `lesson.md` and indent the child nodes. These two children target the first JavaScript block and the next one.

```text
Check links
  Read the files >javascript[1]
  Report totals >javascript++
```

Select a node to jump to and highlight its target block. You can also embed a tree in a Markdown fence named `tree`. See [file associations and jump syntax](docs/knowledge-tree.md).

![Editing a tree and previewing its structure](screenshots/tree.png)

## Snapshots and appearance

Select code or Markdown and press **Ctrl+Alt+S** to style a snapshot. Adjust the backdrop, spacing and window details, then copy or save the image. Save defaults in **Settings → Quick snapshot** and export directly with **Ctrl+Alt+Shift+S**.

| Quick snapshot preview | Appearance, wallpaper and mascot |
| --- | --- |
| ![Quick snapshot preview](screenshots/snapshot.png) | ![Appearance, wallpaper and mascot](screenshots/moki-settings.png) |

Choose a Chinese or English interface, adjust the source and preview font sizes independently, and set wallpaper opacity per theme. Appearance controls the welcome mascot and its surrounding symbols. **Ctrl+,** opens Settings. **F1** opens the command palette. Shortcuts here use Windows defaults.

<details>
<summary>Show shortcut settings and dark split view</summary>

| Custom shortcuts | Dark split view |
| --- | --- |
| ![Custom shortcuts](screenshots/shortcuts.png) | ![Dark split view](screenshots/editor-dark.png) |

</details>

## Plugins and sync

| Manage language services and plugins | Select a completion provider |
| --- | --- |
| ![Manage language services and plugins](screenshots/plugins.png) | ![Select a completion provider](screenshots/completion.png) |

**Optional sync**　The bundled [incremental sync service](https://github.com/hhyufan/incremental-sync) is off by default. Enable it in **Settings → Plugins**, enter your server URL and access key, and authorize a folder. Sync exchanges document data with that server.

**Plugin development**　[SDK 2.6.0](plugins/sdk/README.md) uses API 1. Manifest permissions govern commands, status items, editors, icons, Markdown styles and declarative views. Generate a TypeScript + TSX starter with the command below, or run `npm run plugin:create` from this checkout.

```bash
npx --yes github:hhyufan/create-mokidown-plugin
```

[Scaffolder](https://github.com/hhyufan/create-mokidown-plugin) · [Starter](plugins/_template/README.md) · [Examples](plugins/examples/) · [SDK guide](plugins/SDK.md) · [Component reference](https://www.miaogu.xyz/docs/plugins/)

## Installation and development

| Environment | Getting started |
| --- | --- |
| Windows, macOS, Linux | Choose the package for your platform from [Releases](https://github.com/hhyufan/mokidown/releases). Install runtimes, language servers and project dependencies as needed. |
| Android | Install the APK and grant file or folder access through the system picker. Desktop terminal and local execution have platform restrictions. |
| Browser | [Open the editor](https://www.miaogu.xyz/app/) or [GitHub Pages preview](https://hhyufan.github.io/mde-server/app/). Edit the sample and switch views or themes. File access depends on browser support and permissions. Use desktop for Git, local execution and language services. |

The installer and [website](https://www.miaogu.xyz/) share 21 animated demos, including separate walkthroughs for [language services](https://www.miaogu.xyz/#feature-plugins) and the [plugin ecosystem](https://www.miaogu.xyz/#feature-ecosystem). Scroll through individual demos on the website. The installer plays them automatically and lets you jump to a demo using the dots. The demos use local examples and never execute code or read your projects.

| Installer preview in light mode | Installer preview in dark mode |
| --- | --- |
| ![Installer preview in light mode](screenshots/installer-light.png) | ![Installer preview in dark mode](screenshots/installer-dark.png) |

### Run from source

Use Node.js 22, stable Rust and the Tauri 2 prerequisites for your platform. Windows also requires the MSVC C++ toolchain, Windows SDK and WebView2.

```bash
git clone https://github.com/hhyufan/mokidown.git
cd mokidown
npm ci --legacy-peer-deps
npm run tauri:dev
```

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start only the front-end dev server |
| `npm run build` | Refresh plugin docs and build the app front end |
| `npm run check:sdk` | Check SDK types, examples and protocol |
| `npm run check` | Run standards, tests, builds, size budgets and Rust checks |
| `npm run tauri:build` | Package the current desktop app and installer under `src-tauri/target/release/react/` by default |
| `npm run web:build` | Build the site demo, web editor and plugin docs into the sibling `mde-server` checkout or the path in `MDE_SERVER_DIR` |

## Documentation and contributions

- [Platform builds](docs/platform-builds.md) · [Default shortcuts](src/configs/hotkeys.js) · [Large folders](docs/large-directories.md) · [Quality and performance](docs/质量与性能验证.md)
- Some account and sync sections of the [implementation index](docs/Function/README.md) describe earlier designs. See the [sync plugin](https://github.com/hhyufan/incremental-sync) for current setup.
- [All screenshots](screenshots/) · [Narrow welcome screen](screenshots/welcome-mobile.png) · [Outline and split view](screenshots/main.png) · [WYSIWYG](screenshots/wysiwyg.png) · [Capture notes](screenshots/README.md)

Screenshots show the running UI with sample files. The picker, terminal output, comparisons, language server responses and AI suggestions use local fixtures. The recording runs JavaScript with Node.js on the capture machine. Installer screenshots show the interactive preview.

Report reproducible problems in [Issues](https://github.com/hhyufan/mokidown/issues) or open a pull request. Read [CONTRIBUTING](CONTRIBUTING.md), document custom methods in Chinese and run `npm run check:standards` before committing.

[GNU General Public License v3.0](LICENSE)
