// 通过包名导入，确保打包清单暴露的声明可以直接用于严格模式的 TypeScript 项目。
import {
  createPluginClient,
  definePlugin,
  PluginError,
  ui,
  type PluginApi,
  type PluginUiMessage,
  type Unsubscribe,
} from '@mokidown/sdk';

definePlugin(async (sdk) => {
  const stop: Unsubscribe = sdk.on('documentContentChanged', ({ documentIds }) => {
    for (const id of documentIds) void sdk.editor.getDocument(id);
  });
  sdk.onDispose(stop);
  sdk.onDispose(
    await sdk.commands.register<{ query: string }>('docs.search', '搜索', ({ query }) => query),
  );
  sdk.onDispose(
    await sdk.filePresentation.register({ id: 'docs', extensions: ['md'] }, (files) =>
      files.map(({ header }) => (header.startsWith('draft') ? { hidden: true } : null)),
    ),
  );
  sdk.versions.onDidSelect(({ rev, timestamp }) => {
    if (rev != null && timestamp != null) void sdk.storage.set('last', { rev, timestamp });
  });
  sdk.customEditors.onDidReceiveMessage<PluginUiMessage>(({ payload }) => {
    if (payload.type === 'uiAction') void sdk.storage.set('lastAction', payload.actionId);
  });
  await sdk.customEditors.postMessage({ viewId: 'html', payload: 'hello' });
  await sdk.customEditors.postMessage('html', null, { type: 'refresh' });
  return sdk.languages.register({
    id: 'docs',
    extensions: ['mnote'],
    monarch: { tokenizer: { root: [[/^#.*/, 'heading']] } },
  });
});

/** 让编译器校验 SDK 客户端的参数和返回类型。 */
export function verifyClient(port: MessagePort) {
  const sdk: PluginApi = createPluginClient(port, { timeoutMs: 500 });
  const doc = sdk.editor.getDocument('one');
  void doc.catch((error: unknown) => {
    if (error instanceof PluginError && error.code === 'PLUGIN_STOPPED') return;
    throw error;
  });
  // @ts-expect-error 控件名称必须存在于 SDK 目录。
  ui.component('Unknown');
  const browserHandlers = {
    /** 模拟误传给沙箱组件的原生点击处理器。 */
    onClick() {},
  };
  // @ts-expect-error 仅接受数据，不能跨沙箱传递浏览器事件处理函数。
  ui.component('Button', browserHandlers);
  // @ts-expect-error 写入前需要明确提供校验和。
  void sdk.editor.applyEdits('one', []);
  sdk.dispose();
}
