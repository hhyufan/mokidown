import { view } from '@mokidown/sdk';
import { stats } from './stats.js';

function Summary({ count }: { count: number }) {
  return (
    <space>
      <text>正文共 {count} 个字符</text>
      <button id="copy" value={count} variant="primary">
        复制字符数
      </button>
    </space>
  );
}

export const summary = view({
  id: 'stats.summary',
  title: '文档摘要',
  extensions: ['mnote'],
  defaultMode: 'split',
  newFileMode: 'edit',
  async render({ api, get }, { documentId, content }) {
    const source = content ?? (await api.editor.getDocument(documentId))?.content;
    if (source == null) return null;
    return <Summary count={get(stats).count(source)} />;
  },
  actions: {
    async copy({ get }, { value }) {
      if (typeof value === 'number') await get(stats).copy(value);
    },
  },
});
