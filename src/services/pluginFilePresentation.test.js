import { expect, it, vi } from 'vitest';
import { presentPluginFiles } from './pluginFilePresentation';

const mocks = vi.hoisted(() => ({ read: vi.fn(), command: vi.fn() }));
vi.mock('@utils/tauriApi', () => ({ readFileHead: mocks.read }));
vi.mock('@utils/pluginBus', () => ({ executePluginCommand: mocks.command }));
vi.mock('@store/useEditorStore', () => ({
  default: {
    /** 提供被测模块需要的当前状态快照。 */
    getState: () => ({ tabs: [] }),
  },
}));

it('reads only matching file headers and removes hidden entries from the virtual list data', async () => {
  const entries = [
    { name: 'plain.txt', path: '/plain.txt' },
    { name: 'folder.demo', path: '/folder.demo', is_dir: true },
    { name: 'hidden.demo', path: '/hidden.demo' },
    { name: 'shown.DEMO', path: '/shown.DEMO' },
  ];
  mocks.read.mockImplementation(async (path) => new TextEncoder().encode(path.includes('hidden') ? 'hidden' : 'shown'));
  mocks.command.mockResolvedValue([{ hidden: true }, { badge: { text: 'Shown', color: '#22c55e' } }]);
  const files = await presentPluginFiles(entries, [{ pluginId: 'test.plugin', id: 'rating', extensions: ['demo'] }]);
  expect(mocks.read.mock.calls).toEqual([['/hidden.demo', 4096], ['/shown.DEMO', 4096]]);
  expect(mocks.command).toHaveBeenCalledWith('test.plugin', 'filePresentation:rating', [
    { name: 'hidden.demo', header: 'hidden' }, { name: 'shown.DEMO', header: 'shown' },
  ], 5000);
  expect(files).toEqual([...entries.slice(0, 2), { ...entries[3], pluginBadge: { text: 'Shown', color: '#22c55e' } }]);
});

it('forwards search context metadata to filePresentation providers when searching', async () => {
  const entries = [
    { name: 'secret.demo', path: '/secret.demo', matchedByName: false },
  ];
  mocks.read.mockResolvedValue(new TextEncoder().encode('Summary: orchard'));
  mocks.command.mockResolvedValue([{ hidden: false, badge: { text: 'Ready', color: '#22c55e', superscript: 'v2' } }]);
  const files = await presentPluginFiles(
    entries,
    [{ pluginId: 'test.plugin', id: 'rating', extensions: ['demo'] }],
    () => true,
    { query: 'orchard', mode: 'files', caseSensitive: false },
  );
  expect(mocks.command).toHaveBeenCalledWith('test.plugin', 'filePresentation:rating', [
    {
      name: 'secret.demo',
      header: 'Summary: orchard',
      search: { query: 'orchard', mode: 'files', caseSensitive: false, matchedByName: false },
    },
  ], 5000);
  expect(files[0].pluginBadge).toEqual({ text: 'Ready', color: '#22c55e', superscript: 'v2' });
});
