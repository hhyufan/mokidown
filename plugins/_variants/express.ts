import { expressPlugin, type PluginScope } from '@mokidown/sdk';
import { stats } from './services/stats.js';
import { summary } from './features/preview.js';

const app = expressPlugin();
app.mount(stats);

/** 在首次激活和文档变化时将统计结果同步到状态栏。 */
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

// 热重载会中止旧请求，只把仍在运行的命令和事件错误上报给宿主。
app.use(async ({ signal }, next) => {
  try {
    return await next();
  } catch (error) {
    if (!signal.aborted) throw error;
  }
});

app.command('stats.copy', '复制字符数', async ({ api, get }) => {
  const doc = await api.editor.getActiveDocument();
  if (doc?.name.endsWith('.mnote')) await get(stats).copy(get(stats).count(doc.content));
});

app.on('documentsChanged', update);
app.on('documentContentChanged', update);
app.mount(update, summary);

export default app;
