import { view } from '@mokidown/sdk';
import { stats } from '../services/stats.js';
import { Summary } from '../views/summary.js';

export const summary = view({
  id: 'stats.summary',
  title: '文档摘要',
  extensions: ['mnote'],
  defaultMode: 'split',
  newFileMode: 'edit',
  /** 从文档内容构建摘要视图。 */
  async render({ api, get }, { documentId, content }) {
    const source = content ?? (await api.editor.getDocument(documentId))?.content;
    if (source == null) return null;
    return <Summary count={get(stats).count(source)} />;
  },
  actions: {
    /** 响应摘要中的复制操作。 */
    async copy({ get }, { value }) {
      if (typeof value === 'number') await get(stats).copy(value);
    },
  },
});
