import { definePlugin } from '@mokidown/sdk';
import { Summary } from './views/summary.js';

/** 忽略空白字符并按 Unicode 码点统计长度。 */
function count(source: string) {
  return Array.from(source.replace(/\s/g, '')).length;
}

definePlugin(async (api) => {
  /** 每次切换或编辑文档时刷新状态栏。 */
  async function update() {
    const doc = await api.editor.getActiveDocument();
    if (!doc?.name.endsWith('.mnote')) {
      await api.statusBar.remove('stats.count');
      return;
    }
    await api.statusBar.set('stats.count', {
      documentId: doc.id,
      text: count(doc.content) + ' 字符',
      command: 'stats.copy',
    });
  }

  const command = await api.commands.register('stats.copy', '复制字符数', async () => {
    const doc = await api.editor.getActiveDocument();
    if (doc?.name.endsWith('.mnote')) await api.clipboard.writeText(String(count(doc.content)));
  });
  const docs = api.on('documentsChanged', update);
  const content = api.on('documentContentChanged', update);
  await update();
  const preview = await api.customEditors.registerView({
    id: 'stats.summary',
    title: '文档摘要',
    extensions: ['mnote'],
    defaultMode: 'split',
    newFileMode: 'edit',
    /** 优先读取尚未落盘的正文快照。 */
    async render({ documentId, content }) {
      const source = content ?? (await api.editor.getDocument(documentId))?.content;
      return source == null ? null : { blocks: [<Summary count={count(source)} />] };
    },
    /** 仅处理本视图声明的复制操作。 */
    async onAction({ actionId, value }) {
      if (actionId === 'copy' && typeof value === 'number')
        await api.clipboard.writeText(String(value));
    },
  });
  return () => {
    preview();
    content();
    docs();
    command();
  };
});
