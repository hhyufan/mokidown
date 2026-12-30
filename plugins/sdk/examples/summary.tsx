import { plugin, service, view } from '@mokidown/sdk';

const canCopy = service('copy', ({ api }) => api.capabilities.has('clipboard.write'));

/** 绘制文档摘要和复制操作。 */
function Summary({ count, enabled }: { count: number; enabled: boolean }) {
  return (
    <space>
      <text>字符数 {count}</text>
      <button id="copy" value={count} disabled={!enabled}>
        复制字符数
      </button>
    </space>
  );
}

export default plugin(
  canCopy,
  view({
    id: 'example.summary',
    title: '文档摘要',
    extensions: ['mnote'],
    defaultMode: 'split',
    newFileMode: 'edit',
    /** 从文档内容构建摘要视图。 */
    async render({ api, get }, { documentId, content }) {
      const source = content ?? (await api.editor.getDocument(documentId))?.content;
      if (source == null) return null;
      return <Summary count={Array.from(source).length} enabled={get(canCopy)} />;
    },
    actions: {
      /** 响应摘要中的复制操作。 */
      async copy({ api, get }, { value }) {
        if (get(canCopy) && typeof value === 'number') await api.clipboard.writeText(String(value));
      },
    },
  }),
);
