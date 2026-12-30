import { command, on, plugin } from '@mokidown/sdk';

/** 根据阅读内容刷新插件状态。 */
async function update({ api }) {
  const doc = await api.editor.getActiveDocument();
  if (!doc) return api.statusBar.remove('reading.count');
  const count = Array.from(doc.content.replace(/\s/g, '')).length;
  await api.statusBar.set('reading.count', {
    documentId: doc.id,
    text: count + ' 字符',
    command: 'reading.quote',
  });
}

/** 为阅读视图选择样式。 */
function style({ api }, config) {
  return api.styles.setMarkdown(
    'font-size',
    ':scope { font-size: ' + (config.fontSize || 16) + 'px; }',
  );
}

export default plugin(
  command('reading.quote', '将选中文本设为引用', async ({ api }) => {
    const selection = await api.editor.getSelection();
    if (!selection?.text) return;
    const { documentId, checksum, from, to, text } = selection;
    await api.editor.applyEdits(documentId, checksum, [
      {
        from,
        to,
        text: text
          .split('\n')
          .map((line) => '> ' + line)
          .join('\n'),
      },
    ]);
  }),
  on('documentsChanged', update),
  on('documentContentChanged', update),
  on('configurationChanged', style),
  async (scope) => {
    await style(scope, await scope.api.configuration.get());
    await update(scope);
  },
);
