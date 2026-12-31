import { definePlugin } from '@mokidown/sdk';

/** 忽略空白字符并按 Unicode 码点统计长度。 */
function count(source: string) {
  return Array.from(source.replace(/\s/g, '')).length;
}

/** 通过 JSX 生成宿主原生界面，按钮载荷与当前预览一致。 */
function Summary({ value }: { value: number }) {
  return (
    <space>
      <text>正文共 {value} 个字符</text>
      <button id="copy" value={value} variant="primary">
        复制字符数
      </button>
    </space>
  );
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
      return source == null ? null : { blocks: [<Summary value={count(source)} />] };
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
