# MokiDown 插件 SDK 2.4（API 1）

完整网页文档：官网 `/docs/plugins/`；编辑器「语言服务 → 插件开发 → 插件开发文档」可离线打开。执行 `npm run plugin:docs` 从同一份能力清单生成网页，执行 `npm run plugin:docs:sync` 同步到同级 mde-server。

## 远程开发工具

在任意目录使用 `npx --yes github:hhyufan/create-mokidown-plugin` 或 `npm create --yes github:hhyufan/mokidown-plugin` 启动向导。需要 Node.js 22.13+、npm 和 Git。免 Git 方式见[插件工坊](https://github.com/hhyufan/create-mokidown-plugin)。

```sh
npx --yes github:hhyufan/create-mokidown-plugin studio local.studio -l ts --di
cd studio
npm install
npm run check
npm run dev
```

TypeScript 默认使用 [SDK 装饰器](./sdk/README.md)，向导选择“否”或传 `--no-di` 可改用组合函数。JavaScript 用 `-l js`，跳过 DI 步骤，视图保留 JSX。`-t legacy` 生成经典入口。连接本机开发地址，打开 `example.mnote` 验证视图和命令。停止服务后执行 `npm run build`。项目通过 GitHub Release 安装配套 SDK 和构建命令，换一台机器后可用 `npm ci` 恢复依赖。已有插件也可以直接运行 `npx --yes github:hhyufan/create-mokidown-plugin build ./studio` 或 `npx --yes github:hhyufan/create-mokidown-plugin dev ./studio`。

## 本机源码开发

运行 `npm run plugin:create` 打开终端向导。默认的[官方模板](_template/README.md)包含 TypeScript、TSX、共享服务、命令和原生视图。[模块组合与迁移示例](sdk/README.md)介绍了如何组织复杂插件。下面以阅读助手为例。

```sh
npm run plugin:create -- ./my-plugins/reading example.reading -t reading
npm run plugin:dev -- ./my-plugins/reading
```

在「设置 → 语言服务 → 插件开发」中连接终端打印的本机 HTTP 地址。编辑源码并保存后，宿主会校验并重新加载开发包。在生成的项目内执行 `npm install` 安装 SDK 类型，用 `npm run dev` 或 `npm run build` 调用源码工具。若移动了项目，设置 `MOKIDOWN_TOOLS` 指向 MokiDown 的 `scripts` 目录。

- 暂停插件会停止轮询。开发会话不会在下次启动时自动恢复。
- 构建失败会保留上次可用包。若清单新增权限，先断开会话，再重新连接。只刷新或重复连接无法扩大权限。
- 正式安装同 ID 的插件时，校验通过后会结束旧开发会话，保留现有设置。正式包默认未启用，确认权限后再启用。旧请求即使稍后返回也无法覆盖新包。安装校验失败时开发会话仍可使用。

`sdk.sdkVersion` 表示打包时使用的 SDK 版本，`(await sdk.context()).sdkVersion` 表示宿主支持的版本。调用扩展能力前可通过 `sdk.capabilities.has(name)` 判断。旧宿主未提供能力列表时，`sdk.capabilities.get()` 返回空数组。

完整声明见 [index.d.ts](sdk/index.d.ts)。从 MokiDown 源码根目录运行 `npm run check:sdk`，可检查 TypeScript 示例、包导出和 SDK 消息测试。

应用内的「插件开发文档」支持按方法、参数、权限或中文说明筛选。点击方法名或聚焦后按 Enter，可查看完整签名、返回类型和使用限制。重载分别展示。例如搜索 `expectedChecksum` 可同时看到移动选区与批量编辑所需的校验参数。

维护 SDK 时，在 [类型声明](sdk/index.d.ts) 中写明方法的中文说明。跨读写权限的方法还需在[文档分组](../scripts/plugin-api-reference.mjs)中指定归属。运行 `npm run plugin:docs` 更新随应用分发的文档，再用 `npm run check:plugin-docs` 只读核对。自动化测试会将文档中的成员与实际客户端逐项比较。

官方增量同步插件随应用内置，默认关闭。在「语言服务 → 服务插件」配置服务地址、访问密钥、授权目录后启用。无需登录或访问 GitHub。GitHub 用于分发独立插件包；第三方插件可从清单安装或导入本地包。

维护宿主或排查重载与卸载时，参阅[插件会话与宿主维护](../docs/插件会话与宿主维护.md)。

## 开发与打包

插件是独立源码目录，不导入主应用内部模块。运行时 JavaScript 在无网络权限的隔离 iframe 内执行，通过消息通道调用宿主；关闭后卸载 iframe、网络请求、编辑器贡献和样式。

```json
{
  "id": "example.reading",
  "name": "阅读助手",
  "version": "1.0.0",
  "entry": "src/index.mjs",
  "permissions": ["editor.read", "editor.write", "styles.markdown", "commands", "ui.statusBar"],
  "styles": [{ "id": "reading", "target": "markdown", "path": "reading.css" }]
}
```

从仓库根目录执行：

```sh
npm run plugin:pack -- ./my-plugin ./releases/my-plugin
```

打包器内置 `@mokidown/sdk` 别名，使用 esbuild 将本地模块和 npm 依赖合并成单文件 IIFE，不需要自行配置构建工具。独立项目使用的 npm 依赖先在该项目安装。纯样式插件省略 entry 即可，参见 [Markdown 样式示例](examples/markdown-style)。CSS 在 manifest.styles 中声明，不使用 JS import CSS。

```js
import { command, plugin } from '@mokidown/sdk';

const quote = command('reading.quote', '插入引用', async ({ api }) => {
  const doc = await api.editor.getActiveDocument();
  if (doc) await api.editor.editDocument(doc.id, () => [
    { from: 0, to: 0, text: '> 阅读笔记\n\n' },
  ]);
});

export default plugin(quote);
```

## 可用接口与权限

| 接口 | 权限 | 返回值 / 约束 |
| --- | --- | --- |
| `context()` | 无 | endpoint、workspace 布尔值、workspaceId、apiVersion、permissions；不提供密钥 |
| `storage.get(key)` / `set(key,value)` | storage | 插件独立持久存储。key 为 1–80 个英文字母、数字、点、下划线或横线。值须可序列化为 JSON，序列化后最多 16 × 1024² 个 UTF-16 代码单元 |
| `workspace.list(path='')` | workspace.read | `{name,directory}[]`；只访问授权目录 |
| `workspace.read(path)` | workspace.read | `{content,checksum}`，不存在时均为 null |
| `workspace.moves()` | workspace.read | 最近 256 条移动中的授权记录，顺序为旧到新。用 id 去重，from 和 to 是相对路径 |
| `workspace.move(path,destination,expectedHash)` | workspace.write | 源摘要必须匹配，目标不能已存在或在编辑器打开。成功后接续本地历史 |
| `workspace.write(path,content,expectedHash=null)` / `delete(path,expectedHash)` | workspace.write | SHA-256 乐观锁；创建文件 expectedHash=null；拒绝覆盖未保存的编辑器内容 |
| `net.request('/path',{method:'GET',body})` | network | `{status,data}`；只访问用户配置的服务；宿主附加密钥；不跟随携带密钥的重定向 |
| `editor.getActiveDocument()` | editor.read | null 或 `{id,path,name,content,checksum,language}` |
| `editor.applyEdits(id,checksum,edits)` | editor.write | 源码编辑器中可撤销。范围使用 UTF-16 偏移，包含 from、不包含 to，最多 1000 项且不能重叠。返回 `{documentId, checksum}`，校验失败需重新读取 |
| `editor.onDidSave(callback)` | 无 | 返回取消订阅函数；事件 `{path,name}` |
| `styles.setMarkdown(id,css)` / `remove(id)` | styles.markdown | 样式只作用于 Markdown 预览和富文本内容；单张样式最多 128 KiB |
| `commands.register(id,title,callback)` | commands | Promise 返回注销函数；状态栏项目可指定 command |
| `statusBar.set(id,{documentId,text,title,command,args,actions,icon,tone,busy})` / `remove(id)` | ui.statusBar | 支持 info、success、warning、error。text 最多 80 个字符，title 最多 120 个字符 |
| `fileIcons.set(id,{extensions,paths,svg})` / `remove(id)` | ui.fileIcons | SVG ≤4096 字符；插件卸载时撤销贡献 |
| `onDispose(callback)` / `signal` | 无 | 清理回调 / AbortSignal；插件应自行释放定时器和资源 |

文件读写须声明 fileExtensions，例如 `["md","markdown","txt"]`。禁止绝对路径、`..` 和符号链接逃逸。文件最大 32 MiB，HTTP 请求体和响应体各不超过 4 MiB，网络超时 30 秒。SDK RPC 默认等待 35 秒。普通富文本视图支持样式注入。选区操作需要源码编辑器，应用文本编辑还支持由自定义编辑器接管的文件。

## 文档状态和对比操作

插件运行在隐藏容器中，状态和操作注入编辑器，不创建独立页面。通过 editor.listDocuments() 获取已打开文档的 id、path、relativePath、active。relativePath 仅在文档位于授权目录内时存在；editor.onDidChangeDocuments() 在标签打开、关闭、切换时通知。

`editor.getSelection()` 在同一份快照上读取选区、文字和校验值。Monaco 会将插入内容的换行符统一为目标文档的格式。`applyEdits` 返回实际写入后的校验值，可交给下一次操作。若后续偏移依赖新文本，先调用 `getDocument(id)` 确认换行和位置。

`statusBar.set` 的 `documentId` 可绑定一个文档。编辑器仅在对应标签激活时显示该状态。短于 180ms 的忙碌状态会合并，已显示的加载状态至少保留 450ms，避免闪动。

只有 `command` 时，点击状态栏会直接执行命令。提供非空的 `actions` 后，点击会展开操作菜单。默认命令排在首位，其他动作按数组顺序显示。每个动作可以提供 `{id, title, command, args, group, disabled}`。相邻的同名分组显示在一起。禁用或尚未注册的命令不可选。任务面板中的 `tasks.set` 同样支持 `command` 和 `args`，命令只能来自当前插件。

editor.showDiff({path,content,label,actions}) 在编辑区显示通用可编辑对比。actions 按数组顺序展示，标题、命令和参数完全由插件声明。每个动作格式为 {id,title,command,args}。用户点击动作时，编辑器保存尚未落盘的当前正文，然后把 document:{id,path,content,checksum}、draftContent（右侧编辑稿）和 referenceContent（左侧参考稿）交给该插件命令。

命令可以同步返回结果，也可以返回 Promise。异步操作应等待业务完成后再返回，宿主收到成功回执才关闭对比。抛出异常或拒绝 Promise 会显示错误并保留界面。调用 `editor.reloadDocument(id)` 需要 `editor.write` 和 `workspace.read`，存在未保存改动时会拒绝覆盖。

```js
await sdk.commands.register('example.apply', '应用编辑结果', async (args) => {
  await applyDomainChange(args.document.checksum, args.draftContent);
  await sdk.editor.reloadDocument(args.document.id);
  return { complete: true };
});
await sdk.editor.showDiff({
  path: '/workspace/note.md', content: referenceText, label: '文档对比',
  actions: [{id:'apply.edits',title:'应用修改',command:'example.apply',args:{revision:42}}],
});
```

用 `editor.showVersions({ path, items })` 为已打开的文档展示版本列表，省略 `path` 时使用活动文档。用户选择版本会触发 `versions.onDidSelect`。条目包含字符串 `content` 时，宿主还会自动打开对比，插件无需再次调用 `editor.showDiff`。

在版本列表打开的对比里，单处回退沿用历史记录的保存方式，已有编辑稿时先更新草稿。直接调用 `editor.showDiff` 打开的对比会将单处回退留在草稿中。两种对比都可通过 `sdk.on('diffClosed', ({ path }) => { /* 清理对应状态 */ })` 监听用户关闭。停用插件时，宿主会清理该插件的对比，保留原文档。

## Markdown 样式

选择器自动限定到 `.md-preview` 内容区域。`:root` / `:scope` 单独使用时指向 Markdown 容器，适合定义 CSS 变量。支持普通规则、@media、@supports；嵌套 CSS 应先展开。不支持外部 url、@import、@font-face、转义 token、fixed/sticky。样式不用于修改应用工具栏。禁用/卸载时全部撤销；不同插件的样式相互独立，后启用的规则遵循 CSS 层叠。

```css
:root { --reading-accent: #647eea; }
h1, h2 { color: var(--reading-accent); }
blockquote { border-left: 4px solid var(--reading-accent); }
```

## 包格式、更新与分发

v2 包使用 `apiVersion:1`、`assets.script`、`assets.styles`；包内包含 `integrity:{mode:"canonical-json-v1",sha256}`。校验对象为移除顶层 integrity 后，递归按键排序的紧凑 JSON，数组顺序保留，字符串内容保持原样。JSON 缩进和文件换行不会影响校验。SDK 打包器负责此过程，无需手算。

文件名包含 id、版本和内容摘要，发布后不得覆盖。清单条目包括 id/name/version/url/sha256/checksumMode。清单 sha256 是规范化内容摘要；发布目录 SHA256SUMS 则是文件原始字节摘要，用于手动校验。应先上传包，再更新清单。版本变化必须递增 version。安装前验证包内部摘要和清单摘要；失败保留原版本和配置。仍兼容 v1 包的原始字节校验，但建议升级 v2。

`npm run plugin:pack -- <directory> [output-directory]` 打包独立插件。官方服务端与业务插件位于独立仓库，主项目只保留通用宿主、SDK、开发工具与资源描述。不要将服务端或同步策略导回编辑器。

## 从 SDK 1.x 升级到 2.0

保持 API 1 和 v2 包格式。旧的函数入口、位置参数命令和 HTML 消息接口仍可使用。新工程默认导出 `plugin(...features)`，可将 `service`、`command`、`on`、`view` 和自定义异步函数拆分到独立文件，停用时由 SDK 清理订阅和注册。定时器等外部资源交给 `onDispose`，旧版对象入口可声明 `deactivate`。

原生视图用 `customEditors.registerView`。在 `render` 中返回模型，按 `onAction` 的 `documentId` 处理控件操作。SDK 会接收注册回执之前的首帧，丢弃被新渲染取代的旧结果。配置变化后可调用 `refreshView(viewId, documentId)` 主动刷新，此时 `content` 缺省。

读写同一份正文可使用 `editor.editDocument`，需要读写两项授权。构建器返回空数组或 null 就跳过写入。若正文已变，重新读取后再决定如何处理。选区编辑仍使用选区自带的校验值。

## SDK 1.3 新能力

| 接口 | 权限与约束 |
| --- | --- |
| `editor.getDocument(id)` | editor.read，读取指定已打开标签的最新缓冲区 |
| `editor.getSelection(id?)` | editor.read，源码模式，返回 UTF-16 范围、text 和 checksum |
| `editor.setSelection(id,checksum,from,to?)` | editor.write，校验正文未变化并定位源码 |
| `editor.focusDocument(id)` | editor.write，仅聚焦已打开标签 |
| `editor.onDidChangeContent(cb)` | editor.read，输入暂停 120ms 后返回 `{documentIds}` |
| `theme.get()` / `onDidChange(cb)` | 无，返回 light/dark；卸载时撤销监听 |
| `configuration.get()` | 无，只返回已声明的非密钥、非目录配置与默认值 |
| `notifications.show(message,{tone,duration})` | ui.notifications，每 10 秒最多 8 条，展示 1.5–10 秒 |
| `storage.keys()` / `delete(key)` | storage，删除会持久化 |
| `fileBadges.set(id,decoration)` / `remove(id)` | ui.fileIcons，与文件图标相同；无直接 DOM 访问 |
| `tasks.set(id,task)` / `remove(id)` | ui.statusBar，任务可带 progress、command、reveal |
| `versions.set(source)` / `remove(path)` | editor.read，侧边栏按插件和完整 `path` 区分版本源，更新和移除时请传入相同的路径字符串 |
| `versions.onDidSelect(cb)` / `onDidRequestRefresh(cb)` | editor.read，选择、刷新回调交给插件 |

配置支持 text、boolean、number、select。三个保留键 `endpoint`、`credential`、`workspace` 必须分别使用 url、secret、directory 类型，服务地址可读，密钥及工作区路径不进入公开配置。最多 32 个字段，键不得重复。select 使用 `{label,value}[]`，number 可声明 min/max，非密钥字段可声明 default。普通设置通过 `configuration.onDidChange` 实时更新。更换服务地址、工作区或凭据时，宿主会销毁旧沙箱，再以新配置启动插件。

## 注册、并发与卸载

- 组合入口由打包工具自动握手，旧版入口调用 `definePlugin` 一次。宿主在 12 秒内等待握手，声明 `ui.filePresentation` 的插件还需在此期间成功注册至少一个文件展示提供者。之后可按需注销。正式插件启动失败会停用，开发会话会等待修复后的构建。
- 命令、语言、文件展示提供者和自定义编辑器的 `register` 异步返回注销函数。同类型同 ID 的操作依次提交，宿主拒绝替换时保留前一个有效注册。调用旧注销函数不会移除新版本。命令和文件展示必须提供回调。
- SDK 在调用 `register` 时保存定义快照。首次注册超时后，SDK 会请求撤销该注册。替换或注销超时后，SDK 会重发上一次成功注册的定义。恢复请求先于后续同名操作发送，不延长原请求的等待时间。SDK 只尝试恢复一次，失败时记录错误，停用后不再发送。
- 事件订阅同步返回取消订阅函数。同一事件重复订阅同一个函数只保留最后一次，旧的取消函数不会移除新订阅。回调可能并发执行，写入前应校验文档 ID 和最新校验和。命令的返回值应可通过结构化克隆传输。
- `sdk.onDispose(callback)` 返回传入的函数本身。插件停止时先中止 `sdk.signal`，随后关闭端口、拒绝未完成的请求并按逆序调用清理函数。已停止后登记的清理函数立即执行。释放资源时不要依赖新的宿主调用或异步操作完成。
- `PluginError.code` 可区分 `PERMISSION_DENIED`、`RPC_TIMEOUT` 和 `PLUGIN_STOPPED`。同一端口可同时等待多条请求，宿主按接收顺序处理普通请求，等待时间包含排队。超时后宿主仍可能执行原请求，重试写入前应重读目标状态。命令回执及激活失败报告不参与普通请求排队。

## SDK 1.4 新能力（自定义文件格式、源码高亮与预览视图）

| 接口 | 权限与约束 |
| --- | --- |
| `languages.register(definition)` / `remove(id)` | `languages`，注册 Monaco 语言、扩展名映射、语言配置、声明式 Monarch 分词器、浅深主题 `tokenRules`，支持 `features: { markdownImages, base64Fold, imagePasteAlt }` |
| `customEditors.register(definition)` / `setViewModel(viewId, documentId, viewModel)` / `remove(id)` | `ui.customEditors`，支持 `kind: 'ui'` 直接复用编辑器原生 `.md-preview` Markdown 样式（`heading`/`inlineCodes`/`codeBlock`/`quote`/`imageGallery`）、薄涂染色（`tokens[].dye`）与右下角图例框（`viewModel.legend`），或 `kind: 'html'` 沙箱视图 |
| `configuration.update(patch)` / `onDidChange(cb)` | 无需额外权限。只可更新本插件声明的普通公开字段，密钥、目录与服务地址须由用户配置。回调收到过滤后的公开配置 |
| `editor.readImageAsset(documentId, src)` | `editor.read`，解析相对或工作区图片路径并返回安全 `data:` URL（≤16 MiB） |
| `editor.pickImages(options?)` | `editor.write` 或 `ui.customEditors`，打开本地图片选择器并返回相对路径与 `data:` URL |
| `clipboard.writeText(text)` | `clipboard.write`，写入纯文本到系统剪贴板 |

## SDK 1.5 的原生控件和文件展示

`sdk.ui.components` 列出可用的宿主控件，`sdk.ui.component(name, props, children)` 生成可序列化的视图节点。新工程推荐 `view` 配合 TSX。手动处理消息时，声明 `ui.customEditors` 后先监听 `customEditors.onDidReceiveMessage`，再注册 `kind: 'ui'` 视图。当 `message.payload.type === 'viewReady'` 时，按消息里的 `viewId` 和 `documentId` 调用 `setViewModel`。当 `message.payload.type === 'uiAction'` 时，控件的 `id` 对应 `message.payload.actionId`，新值在 `message.payload.value`。参见[完整示例](sdk/examples/summary.tsx)。

视图注册后，可以为已打开的后台标签更新模型。切换标签或更新同名 UI 视图会保留数据。关闭文档会回收它的所有视图模型，注销视图或将其改为 HTML 视图会回收该视图的所有模型。若文档已关闭，或当前插件没有注册对应的 UI 视图，`setViewModel` 返回 `false`。异步操作结束时应使用最初收到的 `documentId`，避免把结果写入另一个标签。

页头用 `header.tags` 添加短标签，传入 `{ text, color }`。颜色支持六位十六进制值，例如 `#4582eb`，缺省或无效时沿用普通标签。分区可以用 `section.badge` 补充简短的状态或数量。代码块用 `codeBlock.language` 标明语言，`tokens` 决定分段着色，复制内容始终取自 `text`。

筛选栏和图库通过 `uiAction` 上报操作。插件处理事件后用 `setViewModel` 回写最新值。保持输入控件的 `id` 和层级位置稳定，方便宿主在更新期间保留编辑焦点。

| 区块 | `actionId` 来源 | `value` 含义 |
| --- | --- | --- |
| `filterBar` | 区块的 `id` | 选中的选项值。回写到 `selected` |
| `imageGallery` | `captionActionId` | 回车或失焦时提交的图片说明，空字符串表示清除 |
| `imageGallery` | `tagAddActionId` | 点击添加或回车后去除首尾空白的标签，忽略空白输入 |
| `imageGallery` | `tagRemoveActionId` | 被移除标签的原文 |

图库的上述事件同时携带图片的 `itemId` 和可选的 `meta`。只声明需要的操作即可，未声明的编辑入口不会显示。

为文件列表提供动态标签，需要清单权限 `ui.filePresentation` 和对应的 `fileExtensions`。回调收到文件名、前 4 KiB 的文本，以及可选的搜索上下文。每批最多 48 项，按顺序返回等长数组，返回 `null` 的条目沿用原样。宿主等待每批结果的上限为 5 秒。

```js
const stop = await sdk.filePresentation.register(
  { id: 'notes.draft', extensions: ['mnote'] },
  (files) => files.map(({ header }) => header.startsWith('draft')
    ? { badge: { text: '草稿', color: '#647eea' } }
    : null),
);
sdk.onDispose(stop);
```
