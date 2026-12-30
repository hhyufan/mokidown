import { command, plugin } from '@mokidown/sdk';

export default plugin(
  command('example.inspect', 'Inspect active document', async ({ api }) => {
    const doc = await api.editor.getActiveDocument();
    await api.statusBar.set('example.status', { text: doc?.name || 'No document', tone: 'info' });
  }),
);
