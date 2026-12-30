# Markdown 语言服务

Markdown 的源码高亮、括号配对、代码围栏语言菜单、大纲和折叠均可在未安装 Marksman 时使用。
需要跨文件补全、跳转或诊断时，在桌面版启用 Marksman。

## 桌面版的 Marksman

在桌面版的「设置 → 语言服务」中搜索 **Markdown · Marksman**，点击安装即可。
安装后默认启用。插件清单声明了 `.md`、`.markdown`、`.mdown`、`.mdwn`、`.mkd`、`.mkdn`。
Marksman 使用独立程序，不需要额外安装 Node.js 或 .NET。

[Monaco 源码编辑器](../src/components/editor/MonacoEditor.jsx)在源码编辑和分栏模式下按模型语言绑定服务。
若安装了多个 Markdown 服务，优先使用设置中选定且已启用的服务。
[LSP 适配器](../src/services/monacoLsp.js)在请求前先发送待同步的修改，按服务端声明的能力提供功能，
丢弃文档版本变化或请求取消后才到达的结果。

在 Markdown 链接路径、`#` 标题锚点及 `[[Wiki 链接]]` 中输入时可以触发补全，
也可以使用编辑器的补全快捷键。定义跳转、引用查找和悬停入口接入同一个服务。
无效文档引用的诊断显示在编辑器和问题面板中。禁用或卸载服务会清理贡献和诊断。
所见即所得模式使用 Milkdown 的渲染和输入规则，暂不显示 Marksman 补全菜单。

普通 Markdown 链接的 `.` / `./` 以当前文档所在目录为起点，`..` / `../` 指向其上级目录。
[路径补全](../src/services/markdownLspPaths.js)合并本地目录和 Marksman 的候选，将工作区路径转换成文档相对路径。
目录候选带 `/`，选择后继续补全目录内容。文件名中的空格、中文和 `#` 会按路径段编码，支持 Ctrl+点击打开。

[桌面端](../src-tauri/src/lsp.rs)从文档目录向上查找最近的 `.marksman.toml` 或 `.git`，找不到时以文档目录为工作区。
跨目录笔记建议在根目录放置空的 `.marksman.toml`。未保存文档使用应用的临时文件目录，建议保存后再使用跨文件链接。
原生 LSP 启动时的源码和单条协议消息各有 16 MiB 上限，与下文的后台分析阈值相互独立。

[内置插件清单](../src/configs/language-plugins.json)固定使用 `2026-02-08` 发布版本，
由现有插件安装器按平台选择官方 Windows、Linux 或 macOS 程序。
平台资产选择失败时会明确报错，不会下载其他架构的文件。

## 代码围栏和高亮

- [源码输入](../src/components/editor/monacoMarkdownPairs.js)在启用反引号配对时为起始围栏提供语言菜单。
  选择语言会补齐结束围栏并把光标放到正文。输入法组字期间暂停配对和菜单补全。
- [Monaco 高亮](../src/utils/monacoShikiAssets.js)使用 Shiki 的 TextMate 语法和 One Light、One Dark Pro 主题。
  首个模型为 Markdown 时，先准备 Markdown、HTML、YAML、JSON 及其依赖。
  [恢复会话](../src/utils/monacoRuntimeBoot.js)时，若首次加载源码编辑器且已有活动文件读取任务，
  还会从开头最多 65,536 个 UTF-16 码元中预取围栏语法。
- [分词器](../src/utils/monacoShiki.js)随后只在 Monaco 正在分词的行中查找反引号或波浪线围栏，
  按支持的语言名和别名加载缺少的语法。并发请求共用一次加载，完成后刷新分词，保留正文和撤销历史。
  围栏范围由 TextMate 判断，围栏内的高亮不会启动对应语言的 LSP。
- [分栏只读预览](../src/components/editor/MarkdownPreview.jsx)使用 Prism 分批高亮普通代码块。
  Mermaid 图表由专用组件渲染。
- [Monaco](../src/components/editor/mermaidMonaco.js) 支持独立的 `.mmd`、`.mermaid` 文件和 Markdown 中的 Mermaid 围栏。
  [Milkdown 的 Mermaid 代码块](../src/components/editor/mermaidCodeMirror.js)通过 CodeMirror 接入同一套[按图表类型加载的高亮与补全](../src/services/mermaidLanguage/index.js)。
  关闭语言服务总开关会停用 Mermaid 补全，高亮仍保留。

## 长文档的大纲、折叠和分栏预览

[分流条件](../src/utils/markdownSize.js)按 UTF-16 码元计数。正文超过 200,000 个码元，
或达到 32,000 个码元且至少含 1,000 个换行符 `\n` 时，交给后台 Worker 处理。较短文档在当前线程计算。
[源码折叠](../src/components/editor/monacoMarkdownFolding.js)先按压缩了长 Base64 图片地址的模型文本判断，
需要后台分析时再传入还原后的原文。

[后台分析](../src/workers/markdownAnalysis.worker.js)复用[按预览规则解析的区块](../src/components/editor/markdownSections.js)，
同时生成大纲、结构折叠范围和可选的预览数据。源码将标题、代码块和嵌套列表的折叠范围与 Monaco 缩进折叠合并。
复用同一版正文时，调整制表宽度只需重算缩进。若后台处理失败，仍在使用的视图会就地补算。

[分析服务](../src/services/markdownAnalysis.js)按标签和正文复用任务。每个标签只保留最新的排队版本。
[大纲和预览](../src/hooks/useMarkdownAnalysis.js)以及源码折叠各自通过 `AbortSignal` 取消等待。
取消或版本被取代时，`analyze` 返回 `null`，调用方需核对当前版本。最后一个使用者离开时会移除尚未发送的任务。
例如快速从 A 切到 B 再切到 C，若 A 仍在运行且 B 已无人查看，A 结束后会直接处理 C。
切换视图保留正在执行的任务。关闭标签或更名导致旧缓冲区释放时，服务会清理相应的任务和缓存。
已完成的结果按最近使用顺序最多缓存 4 份，原文合计不超过 4,000,000 个码元。线程空闲 30 秒后释放。

分栏预览等待新版本时可继续显示同一文档的上一版，切换标签后立即清空旧内容。
后台分析确认全文至少有 128 个区块且全部为单行标题或段落时，可使用[轻量预览](../src/workers/textPreviewPlan.js)，
支持加粗、斜体、删除线和行内代码。含链接、表格、公式、HTML 等复杂结构时，整篇文档走完整渲染流程，保留跨段引用和安全过滤。

## 验证

已安装 Marksman 时，可在仓库根目录将下方路径替换为本机程序路径，运行[真实服务器验证脚本](../scripts/markdown-lsp-smoke.mjs)。

```powershell
node scripts/markdown-lsp-smoke.mjs 'C:\path\to\marksman.exe'
```

脚本创建隔离的临时笔记目录，验证链接补全、相对路径读回、跨文件定义跳转及不存在文档的诊断，结束后清理。
[Rust 在线插件测试](../src-tauri/src/language_plugins.rs)默认跳过，运行时需显式设置 `MOKIDOWN_PLUGIN_SMOKE=mde.marksman`
才能覆盖 Marksman 的下载、安装、初始化和卸载。

参考：[Marksman 功能](https://github.com/artempyanykh/marksman/blob/main/docs/features.md)、
[官方发布](https://github.com/artempyanykh/marksman/releases/tag/2026-02-08)。
