# @mokidown/sdk

插件通过 `definePlugin` 接收独立的 API 1 客户端。项目的 `manifest.json` 声明入口和权限，MokiDown 打包工具会将 SDK 与入口代码打进同一个文件。下例需要 `commands`、`editor.read` 与 `ui.notifications`。

```js
import { definePlugin } from '@mokidown/sdk';

definePlugin(async (sdk) => {
  const unregister = await sdk.commands.register('reading.count', '统计字符', async () => {
    const document = await sdk.editor.getActiveDocument();
    if (!document || sdk.signal.aborted) return;
    const count = Array.from(document.content).length;
    await sdk.notifications.show(document.name + ' 共 ' + count + ' 个字符');
    return { count };
  });
  return unregister;
});
```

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

完整的 [TypeScript 文档摘要示例](./examples/summary.ts) 演示如何监听 `viewReady`、渲染界面并响应复制按钮。将它作为插件项目的入口，并在清单中声明 `"permissions": ["ui.customEditors", "clipboard.write"]` 和 `"fileExtensions": ["mnote"]`。在 MokiDown 源码根目录运行 `npm run check:sdk` 可以校验类型、示例和消息协议测试。
