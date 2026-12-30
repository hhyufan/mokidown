import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import useEditorStore from '@store/useEditorStore';
import useFileStore from '@store/useFileStore';
import useConfigStore from '@store/useConfigStore';
import useNotificationStore from '@store/useNotificationStore';
import { clearBuffer, getBuffer, setBuffer } from '@utils/editorBuffer';
import { clearDiskBaselines } from '@/services/localFileGuard';
import { getNextNewFileName, useFileManager } from './useFileManager';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));
const language = vi.hoisted(() => ({ current: 'en' }));
vi.mock('@/i18n', () => ({
  default: {
    /** 以稳定的翻译键或测试文案标识界面元素。 */
    t: (key) =>
      key === 'file.untitledName' ? (language.current === 'zh' ? '未命名.md' : 'Untitled.md') : key,
  },
}));

let disk;
beforeEach(() => {
  vi.clearAllMocks(); language.current = 'en'; disk = new Map(); clearDiskBaselines();
  useEditorStore.setState({ tabs: [], tabRenderList: [], activeTabId: null, sidebarVisible: false, sidebarView: 'outline' });
  useFileStore.setState({
    currentDir: '', files: [], createdFiles: [], createdFileReveal: null, recentFiles: [], folderFileDefaults: {},
    explorerMode: 'files', projectCreationFolder: null,
  });
  useConfigStore.setState({ autoSave: true });
  invoke.mockImplementation(async (command, args) => {
    if (command === 'check_file_exists') return disk.has(args.path);
    if (command === 'write_file_content') { disk.set(args.path, args.content); return; }
    if (command === 'save_file') { disk.set(args.filePath, args.content); return { success: true }; }
    if (command === 'read_file_content') return { success: true, content: disk.get(args.path) || '', encoding: 'UTF-8' };
    if (command === 'get_directory_contents') return [];
    if (command === 'get_file_info') return { size: 0 };
    if (['history_capture', 'start_file_watching', 'stop_file_watching'].includes(command)) return;
    throw new Error(`Unexpected command ${command}`);
  });
});
afterEach(() => { cleanup(); for (const tab of useEditorStore.getState().tabs) clearBuffer(tab.id); vi.restoreAllMocks(); });

it('waits for the Android provider to check each candidate filename', async () => {
  const calls = [];
  window.AndroidSaf = {
    /** 模拟消息通道发送，供用例检查发出的数据。 */
    postMessage(raw) {
      const { id, method, args } = JSON.parse(raw);
      calls.push([method, ...args]);
      queueMicrotask(() => this.onmessage({
        data: JSON.stringify({ id, result: args[1] === 'Notes.md' }),
      }));
    },
  };
  const directory = 'content://provider/tree/primary%3ADocuments';
  try {
    await expect(getNextNewFileName(directory, { stem: 'Notes' })).resolves.toMatchObject({
      name: 'Notes (2).md', index: 2,
    });
    expect(calls).toEqual([
      ['childExists', directory, 'Notes.md'],
      ['childExists', directory, 'Notes (2).md'],
    ]);
  } finally {
    delete window.AndroidSaf;
  }
});

it('creates an empty Markdown file in the open directory even when Explorer is hidden', async () => {
  useFileStore.setState({ currentDir: 'C:\\notes' });
  const { result } = renderHook(useFileManager);
  await act(async () => result.current.createNewTab());
  expect(disk.get('C:\\notes\\Untitled.md')).toBe('');
  expect(useEditorStore.getState().getActiveTab()).toMatchObject({ path: 'C:\\notes\\Untitled.md', ext: 'md' });
  expect(useFileStore.getState().createdFiles).toEqual([expect.objectContaining({ name: 'Untitled.md' })]);
  expect(invoke.mock.calls.some(([command]) => command === 'get_directory_contents')).toBe(false);
  expect(open).not.toHaveBeenCalled(); expect(save).not.toHaveBeenCalled();
});

it('serializes rapid new-tab clicks and never replaces an existing file', async () => {
  useFileStore.setState({ currentDir: '/notes' }); disk.set('/notes/Untitled.md', 'keep me');
  const { result } = renderHook(useFileManager);
  await act(async () => Promise.all([result.current.createNewTab(), result.current.createNewTab()]));
  expect([...disk.entries()]).toEqual([['/notes/Untitled.md', 'keep me'], ['/notes/Untitled (2).md', ''], ['/notes/Untitled (3).md', '']]);
  expect(useEditorStore.getState().tabs).toHaveLength(2);
  expect(useEditorStore.getState().getActiveTab().path).toBe('/notes/Untitled (3).md');
});

it('opens the latest saved draft while the next draft owns the Explorer position', async () => {
  useFileStore.setState({ currentDir: '/notes' });
  const { result } = renderHook(useFileManager);
  await act(async () => {
    await result.current.createNextFileInDirectory(
      '/notes',
      { stem: '12', extension: '.md' },
      {
        /** 模拟新建文件暂时无法在目录中定位。 */
        reveal: () => false,
      },
    );
    await result.current.createNextFileInDirectory(
      '/notes',
      { stem: '12', extension: '.md' },
      {
        /** 模拟目录展开后仍未定位到目标文件。 */
        reveal: () => false,
      },
    );
  });
  expect(useFileStore.getState().createdFileReveal).toBeNull();
  expect(useEditorStore.getState().activeTabId).toBe('/notes/12 (2).md');
  expect(useEditorStore.getState().newlyCreatedTabId).toBe('/notes/12 (2).md');
});

it('uses the same selected project folder and naming preset for the tab-bar plus', async () => {
  const parent = { path: '/notes/drafts', ancestors: [] };
  useFileStore.setState({ currentDir: '/notes', explorerMode: 'project', projectCreationFolder: parent });
  useFileStore.getState().setFolderFileDefaults('/notes/drafts', { stem: 'Outline', extension: 'txt' });
  const { result } = renderHook(useFileManager);
  await act(async () => result.current.createNewTab());
  expect(disk.get('/notes/drafts/Outline.txt')).toBe('');
  expect(useEditorStore.getState().activeTabId).toBe('/notes/drafts/Outline.txt');
  expect(useFileStore.getState().createdFileReveal).toMatchObject({ directory: '/notes', parent });
});

it('advances the automatic name if the chosen path is taken during creation and reveals the actual file', async () => {
  useFileStore.setState({ currentDir: '/notes' });
  const perform = invoke.getMockImplementation();
  invoke.mockImplementation(async (command, args) => {
    if (command === 'write_file_content' && args.path === '/notes/Untitled.md') {
      disk.set(args.path, 'created elsewhere');
      throw new Error('Already exists');
    }
    return perform(command, args);
  });
  const { result } = renderHook(useFileManager);
  await act(async () => {
    expect(await result.current.createNewTab()).toMatchObject({ ok: true, path: '/notes/Untitled (2).md' });
  });
  expect(disk.get('/notes/Untitled.md')).toBe('created elsewhere');
  expect(disk.get('/notes/Untitled (2).md')).toBe('');
  expect(useEditorStore.getState().getActiveTab().path).toBe('/notes/Untitled (2).md');
  expect(useFileStore.getState().createdFileReveal).toMatchObject({
    directory: '/notes', entry: { path: '/notes/Untitled (2).md' },
  });
});

it('uses the saved folder name and extension for collision checks independently per folder', async () => {
  useFileStore.getState().setFolderFileDefaults('C:/Notes/', { stem: 'Draft', extension: 'txt' });
  useFileStore.setState({ currentDir: 'C:\\notes' });
  disk.set('C:\\notes\\Draft.txt', 'keep me');
  const { result } = renderHook(useFileManager);
  await act(async () => result.current.createNewTab());

  expect(disk.get('C:\\notes\\Draft.txt')).toBe('keep me');
  expect(disk.get('C:\\notes\\Draft (2).txt')).toBe('');
  expect(useEditorStore.getState().getActiveTab()).toMatchObject({ ext: 'txt' });

  useFileStore.setState({ currentDir: 'C:\\other' });
  await act(async () => result.current.createNewTab());
  expect(disk.has('C:\\other\\Untitled.md')).toBe(true);
});

it('moves the file watcher to the new path on Save As', async () => {
  const { result } = renderHook(useFileManager);
  const path = '/notes/old.txt';
  const copy = '/notes/copy.txt';
  disk.set(path, 'original');
  await act(() => result.current.openFileFromPath(path, 'old.txt'));
  save.mockResolvedValueOnce(copy);
  await act(() => result.current.saveAsDialog());
  expect(invoke).toHaveBeenCalledWith('stop_file_watching', { filePath: path });
  expect(invoke).toHaveBeenCalledWith('start_file_watching', { filePath: copy });
  expect(useEditorStore.getState().getActiveTab().path).toBe(copy);
});

it('reports denied autosaves once and leaves the local draft dirty', async () => {
  const { result } = renderHook(useFileManager);
  const path = '/readonly/auto.md';
  disk.set(path, 'original');
  await act(() => result.current.openFileFromPath(path, 'auto.md'));
  setBuffer(path, 'edited');
  useEditorStore.getState().markTabDirty(path);
  const normal = invoke.getMockImplementation();
  invoke.mockImplementation(async (command, args) => command === 'save_file'
    ? { success: false, message: '拒绝访问。 (os error 5)' } : normal(command, args));
  useNotificationStore.setState({ notifications: [] });
  vi.useFakeTimers();
  try {
    for (let i = 0; i < 2; i++) {
      result.current.triggerAutoSave(path);
      await vi.advanceTimersByTimeAsync(1100);
    }
    expect(useNotificationStore.getState().notifications).toHaveLength(1);
    expect(useEditorStore.getState().getActiveTab()).toMatchObject({ modified: true, content: 'edited' });
    expect(disk.get(path)).toBe('original');
  } finally {
    vi.useRealTimers();
    useNotificationStore.setState({ notifications: [] });
  }
});

it('offers Save As for the denied document even if the user switches tabs', async () => {
  const { result } = renderHook(useFileManager);
  const path = '/readonly/original.md';
  const copy = '/notes/saved.md';
  disk.set(path, 'original');
  await act(() => result.current.openFileFromPath(path, 'original.md'));
  setBuffer(path, 'edited');
  const normal = invoke.getMockImplementation();
  invoke.mockImplementation(async (command, args) => {
    if (command === 'save_file' && args.filePath === path)
      return { success: false, message: 'Access is denied. (os error 5)' };
    return normal(command, args);
  });
  await act(async () => { expect(await result.current.saveTab(path)).toMatchObject({ ok: false }); });
  const { action } = useNotificationStore.getState().notifications.at(-1);
  expect(disk.get(path)).toBe('original');
  expect(getBuffer(path)).toBe('edited');
  await act(() => useEditorStore.getState().openFile({ path: '/other.md', name: 'other.md', content: 'other' }));
  save.mockResolvedValueOnce(copy);
  await act(() => action.run());
  expect(disk.get(copy)).toBe('edited');
  expect(useEditorStore.getState().activeTabId).toBe('/other.md');
});

it('opens a fresh empty file when a deleted preset path still has an editor tab', async () => {
  const path = '/notes/Draft.md';
  useFileStore.setState({ currentDir: '/notes' });
  useFileStore.getState().setFolderFileDefaults('/notes', { stem: 'Draft', extension: 'md' });
  disk.set(path, 'old saved content');
  const { result } = renderHook(useFileManager);
  await act(async () => result.current.openFileFromPath(path, 'Draft.md'));
  act(() => {
    setBuffer(path, 'old unsaved changes');
    useEditorStore.getState().markTabDirty(path);
  });
  disk.delete(path);

  const written = Promise.withResolvers();
  const finishCreate = Promise.withResolvers();
  const perform = invoke.getMockImplementation();
  invoke.mockImplementation(async (command, args) => {
    const response = await perform(command, args);
    if (command === 'write_file_content' && args.path === path) {
      written.resolve();
      await finishCreate.promise;
    }
    return response;
  });
  await act(async () => {
    const creating = result.current.createNewTab();
    await written.promise;
    const savingOldTab = result.current.saveTab(path);
    finishCreate.resolve();
    await expect(creating).resolves.toMatchObject({ ok: true, path });
    await expect(savingOldTab).resolves.toMatchObject({ ok: false, conflict: false });
  });

  const editor = useEditorStore.getState();
  expect(disk.get(path)).toBe('');
  expect(editor.getActiveTab()).toMatchObject({ path, content: '', modified: false });
  expect(getBuffer(path)).toBe('');
  const draft = editor.tabs.find((tab) => !tab.path);
  expect(draft).toMatchObject({ name: 'Draft.md', modified: true });
  expect(getBuffer(draft.id)).toBe('old unsaved changes');
});

it('creates unique temporary Markdown tabs without opening a dialog or writing files', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(1234);
  const { result } = renderHook(useFileManager);
  await act(async () => { await result.current.createNewTab(); await result.current.createNewTab(); });
  const tabs = useEditorStore.getState().tabs;
  expect(new Set(tabs.map((tab) => tab.id)).size).toBe(2);
  expect(tabs.every((tab) => !tab.path && tab.name.endsWith('.md') && tab.ext === 'md')).toBe(true);
  expect(disk.size).toBe(0); expect(save).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled();
});

it('keeps a temporary file in memory until manual Save chooses a path, then writes the latest text', async () => {
  const { result } = renderHook(useFileManager);
  await act(async () => result.current.createNewTab());
  const tab = useEditorStore.getState().getActiveTab(); setBuffer(tab.id, 'latest draft');
  act(() => result.current.triggerAutoSave(tab.id));
  expect(save).not.toHaveBeenCalled(); expect(disk.size).toBe(0);
  // Opening a directory later must not silently choose a destination for this draft.
  useFileStore.setState({ currentDir: '/notes' });
  useEditorStore.setState({ sidebarVisible: true, sidebarView: 'explorer' });
  save.mockResolvedValueOnce('/chosen/my-note.md');
  await act(async () => result.current.saveTab(tab.id));
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: tab.name }));
  expect(disk.get('/chosen/my-note.md')).toBe('latest draft');
  expect(useEditorStore.getState().getActiveTab()).toMatchObject({ path: '/chosen/my-note.md', modified: false });
});

it('keeps the draft and its text when the Save dialog is cancelled', async () => {
  const { result } = renderHook(useFileManager); await act(async () => result.current.createNewTab());
  const tab = useEditorStore.getState().getActiveTab(); setBuffer(tab.id, 'unsaved text'); save.mockResolvedValueOnce(null);
  await act(async () => { expect(await result.current.saveTab(tab.id)).toMatchObject({ cancelled: true }); });
  expect(useEditorStore.getState().getActiveTab().path).toBe('');
  expect(getBuffer(tab.id)).toBe('unsaved text'); expect(disk.size).toBe(0);
});

it('uses the directory captured when + was clicked without switching the user back to it', async () => {
  useFileStore.setState({ currentDir: '/first' });
  const { result } = renderHook(useFileManager);
  await act(async () => { const creating = result.current.createNewTab(); useFileStore.setState({ currentDir: '/second' }); await creating; });
  expect(disk.has('/first/Untitled.md')).toBe(true);
  expect(useFileStore.getState().currentDir).toBe('/second');
});

it.each(['zh', 'en'])('localizes both disk and temporary default names for %s', async (lng) => {
  language.current = lng;
  const name = lng === 'zh' ? '未命名.md' : 'Untitled.md';
  const { result } = renderHook(useFileManager);
  await act(async () => result.current.createNewTab());
  expect(useEditorStore.getState().getActiveTab().name).toBe(name);
  useFileStore.setState({ currentDir: '/notes' });
  await act(async () => result.current.createNewTab());
  expect(disk.has(`/notes/${name}`)).toBe(true);
});
