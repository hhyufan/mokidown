import { command, on, type PluginScope } from '@mokidown/sdk';
import { stats } from '../services/stats.js';

/** 根据当前文档刷新状态栏统计。 */
async function update({ api, get }: PluginScope) {
  const doc = await api.editor.getActiveDocument();
  if (!doc?.name.endsWith('.mnote')) {
    await api.statusBar.remove('stats.count');
    return;
  }
  await api.statusBar.set('stats.count', {
    documentId: doc.id,
    text: get(stats).count(doc.content) + ' 字符',
    command: 'stats.copy',
  });
}

export const status = [
  command('stats.copy', '复制字符数', async ({ api, get }) => {
    const doc = await api.editor.getActiveDocument();
    if (doc?.name.endsWith('.mnote')) await get(stats).copy(get(stats).count(doc.content));
  }),
  on('documentsChanged', update),
  on('documentContentChanged', update),
  update,
];
