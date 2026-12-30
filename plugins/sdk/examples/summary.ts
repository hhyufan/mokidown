import { definePlugin, type PluginUiMessage } from '@mokidown/sdk';

// 清单中声明 ui.customEditors 和 clipboard.write，并将 mnote 加入 fileExtensions。
definePlugin(async (sdk) => {
  const viewId = 'example.summary';
  const { capabilities = [], sdkVersion = '' } = await sdk.context();
  if (!capabilities.includes('ui.customEditors')) return;
  const [major, minor] = sdkVersion.split('.').map(Number);
  const supportsControls = major > 1 || (major === 1 && minor >= 5);
  const canCopy = capabilities.includes('clipboard.write');
  const { component } = sdk.ui;

  // 先监听再注册视图，避免遗漏已经打开的文档发来的首次 viewReady。
  const stop = sdk.customEditors.onDidReceiveMessage<PluginUiMessage>(
    async ({ viewId: source, documentId, payload }) => {
      if (source !== viewId) return;
      if (payload.type === 'viewReady') {
        const count = Array.from(payload.content).length;
        const text = '字符数 ' + count;
        if (!supportsControls) {
          return sdk.customEditors.setViewModel(viewId, documentId, {
            blocks: [{ type: 'quote', text }],
          });
        }
        await sdk.customEditors.setViewModel(viewId, documentId, {
          blocks: [
            component('Text', { text }),
            component('Button', {
              id: 'copy',
              label: '复制字符数',
              value: count,
              disabled: !canCopy,
            }),
          ],
        });
      } else if (canCopy && payload.actionId === 'copy' && typeof payload.value === 'number') {
        await sdk.clipboard.writeText(String(payload.value));
      }
    },
  );
  sdk.onDispose(stop);
  return sdk.customEditors.register({
    id: viewId,
    title: '文档摘要',
    extensions: ['mnote'],
    kind: 'ui',
    defaultMode: 'split',
    newFileMode: 'edit',
  });
});
