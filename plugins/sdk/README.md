# @mokidown/sdk 2

在 MokiDown 仓库根目录运行 `npm run plugin:create`，先选 TypeScript 或 JavaScript，再选择是否开启依赖注入。生成项目包含示例文档、本地 SDK 依赖、开发服务和打包命令。以下最小示例使用 `commands`、`editor.read` 与 `ui.notifications` 权限。

```js
import { plugin, service, command } from '@mokidown/sdk';

const stats = service('stats', () => ({
  count: source => Array.from(source).length,
}));

const showCount = command('reading.count', '统计字符', async ({ api, get }) => {
  const doc = await api.editor.getActiveDocument();
  if (!doc) return;
  const count = get(stats).count(doc.content);
  await api.notifications.show(doc.name + ' 共 ' + count + ' 个字符');
});

export default plugin(stats, showCount);
```

## 组合模块

- `plugin(...features)` 按声明顺序启动模块，可传入嵌套数组。由配套打包器加载默认导出。每次激活使用独立的服务表和清理栈。
- `service(name, create)` 支持异步工厂。用 `get(stats)` 取得已启动的服务。服务对象本身是键，同名服务也可以独立工作。
- `command(id, title, run)` 和 `on(event, handler)` 的回调先接收作用域，再接收参数或事件。模块也可以直接写成 `async ({ api, get, signal, onDispose }) => { … }`，用于定时器、异步加载或动态注册。
- 自定义模块可返回清理函数，也可调用 `onDispose`。停用或初始化失败时按逆序调用。将异步任务绑定到 `signal`。
- `view({ id, extensions, render, actions })` 支持单个控件、控件数组、完整视图模型或空结果。使用 `jsx: "react-jsx"` 和 `jsxImportSource: "@mokidown/sdk"`，即可用 TSX 描述宿主控件，无需 React。按钮 `<button id="copy">复制</button>` 的事件交给 `actions.copy(scope, action)`。配置变化时用 `api.customEditors.refreshView(viewId, documentId)` 刷新，SDK 按文档丢弃迟到的结果。

## 兼容与迁移

通信协议仍为 API 1。旧工程可继续使用 `definePlugin(activate)`、`definePlugin({ activate, deactivate })`、位置参数命令、手动消息和 HTML 视图。迁移时把入口换为 `export default plugin(...)`，删除原来的握手调用，把已有逻辑包进一个模块后逐步拆分。原生视图底层仍提供 `customEditors.registerView`。编辑正文时，`editor.editDocument` 将修改绑定到本次读取的快照，不自动重试冲突。下文的 `sdk` 即作用域中的 `api`。

## 资源与错误

- `sdk.sdkVersion` 是插件打包时的 SDK 版本。宿主版本取自 `await sdk.context()`，可用 `await sdk.capabilities.has('editor.selection')` 检查能力。
- `register` 异步返回注销函数。重新注册同一类型和 ID 后，旧注销函数不会移除新版本。命令和文件展示提供者都需要回调。订阅事件同步返回取消订阅函数，同一事件重复订阅同一函数时仅最后一次订阅有效。
- 注册和注销按类型及 ID 排队。首次注册超时，SDK 会请求撤销。替换或注销超时，SDK 会重发上一次成功注册时的定义快照。恢复请求先于后续同名操作发送，只尝试一次。若恢复失败，需重新注册以同步宿主状态。
- 普通设置变化通过 `sdk.configuration.onDidChange` 送达。更换工作区、服务地址或凭据时，宿主会销毁旧沙箱并重新执行插件入口。
- 通过 `sdk.onDispose(callback)` 登记本地清理动作，方法返回传入的函数本身。停用时先中止 `sdk.signal`，再逆序调用清理函数。清理应同步释放定时器、监听器等资源，宿主不会等待异步清理完成。
- SDK 以请求编号匹配响应。宿主按顺序处理同一插件的普通请求，排队时间计入默认的 35 秒等待上限。超时会收到 `PluginError`，其 `code` 为 `RPC_TIMEOUT`。写操作超时后应先重读状态。停用时未完成的调用及后续请求以 `PLUGIN_STOPPED` 拒绝。

## 插件界面组件

从 SDK 1.5.0 起，插件可以在自定义编辑器里通过 `api.ui` 创建界面。宿主会按当前主题渲染，`api.ui.components` 列出可用的组件名。项目内也可以从 `@mokidown/sdk` 导入 `ui` 来构建同样的视图数据。

```js
const { component } = api.ui;
const blocks = [
  component('Space', { vertical: true }, [
    component('PreviewGroup', {}, [
      component('Image', { src: './assets/cover.png', label: '封面' }),
      component('Image', { src: './assets/inside.png', label: '内页' }),
    ]),
    component('Button', {
      id: 'save', label: '保存', icon: 'SaveOutlined', variant: 'primary',
    }),
  ]),
];
await api.customEditors.setViewModel(viewId, documentId, { blocks });
```

交互控件的 `id` 对应消息里的 `actionId`。通过 `api.customEditors.onDidReceiveMessage` 接收事件，检查 `viewId`、`documentId` 和 `payload.type === 'uiAction'`。输入框、开关和选择器会把新值放在 `payload.value` 中。

在视图注册成功后调用 `setViewModel`。切换到其他标签时仍可更新已打开的文档。同名 UI 视图更新时保留模型，改为 HTML 视图、注销视图或关闭文档时释放对应模型。文档已关闭或没有对应 UI 视图时，更新返回 `false`。回写同一输入控件的值时保持它的 `id` 和层级位置稳定。

处理 `Input`、`Password` 和 `TextArea` 的事件时，请按接收顺序回写 `payload.value`，也可只提交最新值。宿主为每个控件保留最近 32 条待确认输入，总长度最多 1,048,576 个 UTF-16 码元。当 `value` 变化时，宿主确认最早匹配的记录及之前的输入，保留用户后续输入的文字和选区。若没有匹配记录，宿主采用插件提供的新值并清空记录。

异步处理时请丢弃过期结果，避免乱序回写。移除已传入的 `value` 可以清空草稿。如果需要强制重置为尚待确认的旧值，可使用新的控件 `id`，此时控件会重新挂载并失去焦点和选区。

图片默认支持悬停预览、拖动、滚轮与双指缩放、翻转、旋转和复原。多图放在同一个 `PreviewGroup` 中即可用方向键切换。按 `0` 复原，按 `1` 以原图像素显示，按 `Esc` 关闭。

属性和子节点使用可序列化数据。支持的属性见 [UiComponentProps](./index.d.ts)。宿主统一处理样式、图标和事件，插件无需传入 HTML、CSS 或浏览器回调。

完整的 [TypeScript 文档摘要示例](./examples/summary.tsx) 演示如何用 `view` 处理首帧、渲染界面并响应复制按钮。将它作为插件项目的入口，并在清单中声明 `"permissions": ["editor.read", "ui.customEditors", "clipboard.write"]` 和 `"fileExtensions": ["mnote"]`。在 MokiDown 源码根目录运行 `npm run check:sdk` 可以校验类型、示例和消息协议测试。

## 2.1 宿主绘制

在原生视图的 `render` 中返回 `ui.markdown(text, { linkActionId: 'visit' })`，由宿主预览器解析并应用当前文档样式。通过 `api.capabilities.has('markdown.syntax')` 检测支持，再用 `api.markdown.analyze(text)` 读取语法树、大纲、折叠和围栏，或用 `api.markdown.languages()` 获取预览高亮语言。API 版本仍为 1。

- 文字和标记可用 `ui.dye`、`ui.palette`、`ui.highlight`、DyeText 与 ScrollArea。
- 空状态使用 `ui.empty`，图片过滤使用 `ui.mask`。不要向需要完全隐藏的条目传入取色源。
- 文件行在 `filePresentation.register` 回调中返回 `trailing`。工作台控件通过 `ui.slots` 权限和 `api.slots.set` 注册。交互控件还要注册同名命令。
- 原生视图沿用宿主组件和 CSS。独立画布可读取 `api.theme.tokens()`，隔离页面会收到主题变量。

参阅[语法与分析](https://www.miaogu.xyz/docs/plugins/syntax.html)、[工作台插槽](https://www.miaogu.xyz/docs/plugins/locations.html)和[宿主绘制示例](https://www.miaogu.xyz/docs/plugins/component-block-legend.html)。

## 按语言开启依赖注入

先选语言，再选择是否使用 DI。两种语言默认使用组合函数，视图由宿主渲染。传入 `--di` 后，脚手架根据语言配置依赖。

| 参数 | 实现 | 入口与服务 |
| --- | --- | --- |
| `-l ts --di` | SDK 模块、装饰器和构造器注入 | `src/index.ts` 组装模块，控制器从 `src/services` 注入统计服务 |
| `-l js --di` | Jimple 1.5.0 | `src/di/container.js` 每次激活装配一个容器，工厂从容器取出剪贴板 |
| `-l ts --no-di` 或 `-l js --no-di` | SDK 组合函数 | `src/features` 处理命令与事件，`src/views` 绘制摘要 |

```sh
npx --yes github:hhyufan/create-mokidown-plugin sync local.sync -l ts --di
npx --yes github:hhyufan/create-mokidown-plugin notes local.notes -l js --di
```

TypeScript 保留 `experimentalDecorators`，用 `@Inject(StatsService)` 指明运行时令牌。参见[增量同步](https://github.com/hhyufan/mokidown-plugins/tree/main/plugins/incremental-sync/src)。

JavaScript 选择 `--di` 时，脚手架会将 Jimple 写入项目依赖。用 `container.set(key, factory)` 注册普通同步工厂，首次 `get(key)` 创建实例，后续访问复用它。将容器放在 SDK 的 `service()` 回调内，防止热更新后沿用旧客户端。

[NovelAI V5](https://github.com/hhyufan/mokidown-plugins/tree/main/plugins/novelaiv5-prompt/src) 演示 `-l js --no-di`。`service()` 在每次激活时创建独立的分级缓存。`features/preview.jsx` 处理文档操作，`views/PromptView.jsx` 负责渲染。

## TypeScript 模块与依赖注入

用 `npx --yes github:hhyufan/create-mokidown-plugin studio local.studio -l ts --di` 创建模块化 TypeScript 工程。保持 `experimentalDecorators: true`，使用显式构造参数令牌。容器运行在插件沙箱内，无需 Node 服务、NestJS 运行时或 reflect-metadata。

```ts
import { Command, Controller, Inject, Injectable, Module, PLUGIN_API, nestPlugin, type PluginApi } from '@mokidown/sdk';

@Injectable()
class Notes {
  /** 读取当前插件被授权访问的文档。 */
  constructor(@Inject(PLUGIN_API) private readonly api: PluginApi) {}
  /** 获取活动文档名称。 */
  async name() { return (await this.api.editor.getActiveDocument())?.name; }
}

@Controller()
class Commands {
  /** 注入本次启用的文档服务。 */
  constructor(@Inject(Notes) private readonly notes: Notes) {}
  /** 响应文档名称查询。 */
  @Command('notes.name', '文档名称')
  current() { return this.notes.name(); }
}

@Module({providers: [Notes], controllers: [Commands]})
class AppModule {}

export default nestPlugin(AppModule);
```

示例清单需要 `editor.read` 和 `commands`。子模块通过 `exports` 暴露服务，调用方把子模块列入 `imports`。服务可以是装饰过的类、旧的 `service()` 或带 `provide` 的 `useValue`、`useClass`、`useFactory` 提供者。异步工厂的 `inject` 按参数顺序列出令牌。构造器使用 `@Inject(PLUGIN_SCOPE)` 可获得当前模块作用域。

控制器可用 `@On('didSave')` 订阅事件，或在 `features()` 返回 `[view(...)]`。已有的命令和视图也可直接放进模块的 `features`。每次激活独立构造服务，`useValue` 原样复用。初始化时可实现 `onModuleInit()`。停用或激活失败时，按登记的逆序调用 `onModuleDestroy()` 和清理函数。宿主不会等待异步清理。

## SDK 界面校验

脚手架的所有模板都注册了 `npm run check:ui`，不生成安装包。开发启动、每次热更新和生产打包自动检查当前工程实际依赖的 SDK 声明。升级 SDK 后重启开发服务即可使用新版本的工具与定义。编辑器安装或重新启用旧包时按宿主版本重新检查。

例如，`const props = { label: '保存', style: { color: 'red' } }` 配合 `<button {...props} />` 可以通过 TypeScript 检查，但 `style` 未在 SDK 中声明。界面校验会追踪静态常量、对象展开和项目内的导入，在使用控件的位置报告 `SDK_UI_UNDEFINED`。首次检查失败时开发服务不会监听端口。热更新失败时 `/package` 返回 503，修正后自动恢复。只有运行时才确定的字段由宿主接收界面消息时复查。

`manifest.json` 顶层的 `strictSdkUI` 默认为 `true`。使用 SDK 声明的标签、属性、界面块和作用域内的 Markdown 样式不需要例外。自定义组件组合这些控件时也不需要例外。自带样式的隔离 HTML 视图可以只为这一条定义声明例外。

```js
// @mokidown-allow-custom-ui
const panel = {
  id: 'sample.legacy',
  kind: 'html',
  extensions: ['mnote'],
  html: '<p style="letter-spacing: 1px">Legacy</p>',
};
await api.customEditors.register(panel);
```

注释须单独写在定义上一行，不向子节点、相邻定义或其他模块传递。整个插件都需要自定义样式时，可在清单顶层明确写 `"strictSdkUI": false`。关闭规则不会放宽权限、HTML 沙箱或宿主属性过滤，也不会注册未知的原生控件。TypeScript 类型检查仍独立生效。
