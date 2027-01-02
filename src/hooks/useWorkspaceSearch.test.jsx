import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import useEditorStore from '@store/useEditorStore';
import useFileStore from '@store/useFileStore';
import useConfigStore from '@store/useConfigStore';
import usePluginContributions from '@store/usePluginContributions';
import { finishPluginCommand, registerPluginSender, unregisterPluginSender } from '@utils/pluginBus';
import { setBuffer } from '@utils/editorBuffer';
import { searchFiles, cancelSearch, readFileHead } from '@utils/tauriApi';
import { isWebDemo } from '@utils/webDemo';
import useWorkspaceSearch from './useWorkspaceSearch';
vi.mock('@utils/webDemo', () => ({ isWebDemo: vi.fn(() => false) }));
vi.mock('@utils/tauriApi', () => ({ searchFiles: vi.fn(), readFileHead: vi.fn(), isWebPath: vi.fn(() => false), cancelSearch: vi.fn(() => Promise.resolve()) }));
const args = { open: true, query: 'needle', mode: 'files', scope: 'project', caseSensitive: false, includeExcluded: false };
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks();
  useEditorStore.setState({ tabs: [], tabRenderList: [], tabsRevision: 0 });
  useFileStore.setState({ currentDir: 'C:/project/src', dirHistory: ['C:/project'], recentFiles: [] });
  useConfigStore.setState({ workspacePath: '' });
  searchFiles.mockResolvedValue({ results: [] });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });
/** 推进搜索防抖计时并等待异步结果。 */
const tick = async () => act(async () => { await vi.advanceTimersByTimeAsync(180); });
it('applies plugin file presentation to global results, including matched content', async () => {
  const plugin = 'test.search-presentation';
  const secret = { path: 'C:/project/one.demo', name: 'one.demo', matched_line: 'needle' };
  const shown = { path: 'C:/project/two.demo', name: 'two.demo', matched_line: 'needle' };
  const badge = { text: 'Review', color: '#f59e0b' };
  searchFiles.mockResolvedValue({ results: [secret, shown] });
  readFileHead.mockImplementation(async (path) => new TextEncoder().encode(path === secret.path ? 'hidden' : 'shown'));
  registerPluginSender(plugin, ({ requestId, args }) => finishPluginCommand(plugin, {
    requestId, value: args.map(({ header }) => header === 'hidden' ? { hidden: true } : { badge }),
  }));
  usePluginContributions.getState().registerFilePresentation(plugin, { id: 'display', extensions: ['demo'] });
  try {
    const { result } = renderHook(() => useWorkspaceSearch({ ...args, mode: 'content' }));
    await tick();
    expect(result.current.results).toEqual([{ ...shown, source: 'disk', pluginBadge: badge }]);
  } finally {
    act(() => usePluginContributions.getState().clearPlugin(plugin));
    unregisterPluginSender(plugin);
  }
});
it('keeps project scope independent of folder navigation and supports current-folder scope', async () => {
  const { rerender } = renderHook((props) => useWorkspaceSearch(props), { initialProps: args });
  await tick(); expect(searchFiles.mock.calls[0][0]).toBe('C:/project');
  rerender({ ...args, scope: 'folder' }); await tick(); expect(searchFiles.mock.calls[1][0]).toBe('C:/project/src');
});
it('finishes local matching when a web demo cannot scan a native directory', async () => {
  isWebDemo.mockReturnValueOnce(true);
  const { result } = renderHook(() => useWorkspaceSearch(args));
  await tick();
  expect(result.current).toMatchObject({ results: [], loading: false, error: '' });
  expect(searchFiles).not.toHaveBeenCalled();
});
it('cancels debounce on clearing or closing and never runs a pending stale search', async () => {
  const { result, rerender } = renderHook((props) => useWorkspaceSearch(props), { initialProps: args });
  rerender({ ...args, query: '' }); await tick(); expect(searchFiles).not.toHaveBeenCalled();
  rerender(args); rerender({ ...args, open: false }); await tick();
  expect(searchFiles).not.toHaveBeenCalled(); expect(result.current.loading).toBe(false);
});
it('clears open and recent matches immediately and ignores delayed responses after clearing', async () => {
  const tab = { id: 'open', name: 'needle.md', path: 'C:/project/needle.md' };
  useEditorStore.setState({ tabs: [tab], tabRenderList: [tab] });
  useFileStore.setState({ recentFiles: [{ name: 'needle.txt', path: 'C:/project/needle.txt' }] });
  let finish;
  searchFiles.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const { result, rerender } = renderHook((props) => useWorkspaceSearch(props), { initialProps: args });
  await tick();
  expect(result.current.results).toHaveLength(2);
  rerender({ ...args, query: '  ' });
  expect(result.current).toMatchObject({ results: [], loading: false, error: '' });
  expect(cancelSearch).toHaveBeenCalledTimes(1);
  await act(async () => finish({ results: [tab] }));
  await tick();
  expect(result.current.results).toEqual([]);
  expect(searchFiles).toHaveBeenCalledTimes(1);
});
it('ignores obsolete errors and results while a newer request is loading', async () => {
  let rejectOld, resolveNew;
  searchFiles.mockImplementationOnce(() => new Promise((_, reject) => { rejectOld = reject; }))
    .mockImplementationOnce(() => new Promise((resolve) => { resolveNew = resolve; }));
  const { result, rerender } = renderHook((props) => useWorkspaceSearch(props), { initialProps: args });
  await tick(); rerender({ ...args, query: 'new' }); await tick();
  await act(async () => rejectOld(new Error('obsolete')));
  expect(result.current.error).toBe(''); expect(result.current.loading).toBe(true);
  expect(cancelSearch).toHaveBeenCalledTimes(1);
  await act(async () => resolveNew({ results: [{ path: 'C:/project/new.kt', name: 'new.kt', score: 0 }] }));
  expect(result.current.results[0].name).toBe('new.kt'); expect(result.current.loading).toBe(false);
});
it('replaces disk hits with unsaved buffer results, including removal of obsolete disk hits', async () => {
  const tab = { id: 'tab', name: 'main.kt', path: 'C:/project/main.kt', modified: true };
  useEditorStore.setState({ tabs: [tab], tabRenderList: [tab] }); setBuffer('tab', 'changed\nneedle');
  searchFiles.mockResolvedValue({ results: [{ name: tab.name, path: tab.path, matched_line: 'needle', line_number: 1 }] });
  const { result } = renderHook(() => useWorkspaceSearch({ ...args, mode: 'content' }));
  await tick(); expect(result.current.results).toHaveLength(1); expect(result.current.results[0].line_number).toBe(2);
  await act(async () => { setBuffer('tab', 'gone'); await vi.advanceTimersByTimeAsync(181); });
  expect(result.current.results).toHaveLength(0);
});
it('searches untitled buffers without a folder and exposes disk errors without erasing local results', async () => {
  const tab = { id: 'untitled', name: 'untitled.md', path: '' };
  useEditorStore.setState({ tabs: [tab], tabRenderList: [tab] }); setBuffer(tab.id, 'needle');
  useFileStore.setState({ currentDir: '', dirHistory: [] });
  const { result, rerender } = renderHook((props) => useWorkspaceSearch(props), { initialProps: { ...args, mode: 'content' } });
  await tick(); expect(result.current.results).toHaveLength(1); expect(searchFiles).not.toHaveBeenCalled();
  searchFiles.mockRejectedValue(new Error('Permission denied'));
  await act(async () => useFileStore.setState({ currentDir: 'C:/project', dirHistory: ['C:/project'] }));
  rerender({ ...args, mode: 'files' }); await tick();
  expect(result.current.error).toContain('Permission denied');
});

it('passes extraExtensions and search query context to filePresentation plugins', async () => {
  const plugin = 'test.search-visibility';
  const hiddenFile = { path: 'C:/project/secret.demo', name: 'secret.demo', matchedByName: false };
  searchFiles.mockResolvedValue({ results: [hiddenFile] });
  readFileHead.mockResolvedValue(new TextEncoder().encode('Summary: orchard'));
  registerPluginSender(plugin, ({ requestId, args }) => finishPluginCommand(plugin, {
    requestId,
    value: args.map((entry) => ({
      hidden: !entry.search?.query,
      badge: { text: 'Ready', color: '#22c55e' },
    })),
  }));
  usePluginContributions.getState().registerFilePresentation(plugin, { id: 'visibility', extensions: ['demo'] });
  try {
    const { result } = renderHook(() => useWorkspaceSearch({ ...args, query: 'orchard', mode: 'files' }));
    await tick();
    expect(searchFiles.mock.calls[0][5]).toMatchObject({ extraExtensions: ['demo'] });
    expect(result.current.results).toHaveLength(1);
    expect(result.current.results[0].name).toBe('secret.demo');
  } finally {
    act(() => usePluginContributions.getState().clearPlugin(plugin));
    unregisterPluginSender(plugin);
  }
});

it('limits both tour search modes to the example buffer without scanning disk or other tabs', async () => {
  const { createUntitledTab, closeTabs } = useEditorStore.getState();
  const own = createUntitledTab({ name: 'needle private.md', content: 'needle: private' });
  const demo = createUntitledTab({ name: 'needle demo.md', content: 'needle: example' }, { tour: true });
  const options = { ...args, scope: 'open', tabId: demo };
  const { result, rerender, unmount } = renderHook((props) => useWorkspaceSearch(props), { initialProps: options });
  try {
    await tick();
    expect(result.current.results.map((file) => file.tabId)).toEqual([demo]);
    rerender({ ...options, mode: 'content' });
    await tick();
    expect(result.current.results.map((file) => file.matched_line)).toEqual(['needle: example']);
    expect(searchFiles).not.toHaveBeenCalled();
  } finally {
    unmount();
    closeTabs([own, demo]);
  }
});
