import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import useEditorStore from '@store/useEditorStore';
import useFileStore from '@store/useFileStore';
import useConfigStore from '@store/useConfigStore';
import {
  getBuffer,
  clearBuffer,
  registerEditorBufferFlusher,
  setBuffer,
} from '@utils/editorBuffer';
import {
  clearDiskBaselines,
  getDiskBaseline,
  rememberDiskBaseline,
} from '@/services/localFileGuard';
import { onTabMoved } from '@/services/workspaceMoves';
import { useFileManager } from './useFileManager';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock('@/i18n', () => ({
  default: {
    /** 以稳定的翻译键或测试文案标识界面元素。 */
    t: (key) => key,
  },
}));

const original = '/notes/a.md';
const renamed = '/notes/b.md';
let disk, writes, waitForWrite, waitForMove, unsubscribe, editor, explorer;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  clearDiskBaselines();
  disk = new Map([[original, '原文']]);
  writes = [];
  waitForWrite = null;
  waitForMove = null;
  invoke.mockImplementation(async (command, args) => {
    if (command === 'check_file_exists') return disk.has(args.path);
    if (command === 'read_file_content')
      return { success: disk.has(args.path), content: disk.get(args.path) };
    if (command === 'save_file') {
      writes.push([args.filePath, args.content]);
      await waitForWrite;
      disk.set(args.filePath, args.content);
      return { success: true };
    }
    if (command === 'rename_file') {
      await waitForMove;
      for (const [path, content] of [...disk]) {
        if (path !== args.oldPath && !path.startsWith(args.oldPath + '/')) continue;
        disk.set(args.newPath + path.slice(args.oldPath.length), content);
        disk.delete(path);
      }
      return { success: true, file_path: args.newPath };
    }
    if (command === 'get_directory_contents') return [];
    if (command === 'transfer_dropped_entry') return { status: 'unchanged' };
    if (['history_capture', 'start_file_watching', 'stop_file_watching'].includes(command)) return;
    throw new Error(command);
  });
  const tabs = [{ id: original, path: original, name: 'a.md', content: '原文', modified: true }];
  useConfigStore.setState({ autoSave: true });
  useEditorStore.setState({
    tabs,
    tabRenderList: tabs,
    activeTabId: original,
    externalFileConflicts: new Map(),
  });
  useFileStore.setState({
    currentDir: '',
    recentFiles: [{ path: original }],
    bookmarkedPaths: [original],
  });
  setBuffer(original, '未保存正文');
  rememberDiskBaseline(original, '原文');
  // 用两个实例模拟始终挂载的编辑区和改名后即可卸载的侧栏。
  editor = renderHook(useFileManager);
  explorer = renderHook(useFileManager);
  unsubscribe = onTabMoved(editor.result.current.triggerAutoSave);
});
afterEach(() => {
  unsubscribe();
  cleanup();
  for (const tab of useEditorStore.getState().tabs) clearBuffer(tab.id);
  vi.useRealTimers();
});

it.each([false, true])('改名后从新路径接续自动保存（已触发延迟保存 %s）', async (queued) => {
  useFileStore.setState({ currentDir: '/other' });
  if (queued) editor.result.current.triggerAutoSave(original);
  await vi.advanceTimersByTimeAsync(250);
  expect(await explorer.result.current.renameEntry(original, 'b.md')).toEqual({
    ok: true,
    path: renamed,
  });
  explorer.unmount();
  editor.result.current.triggerAutoSave(original);
  expect(getDiskBaseline(original)).toBeNull();
  expect(getDiskBaseline(renamed)?.content).toBe('原文');
  expect(useEditorStore.getState().activeTabId).toBe(renamed);
  expect(useFileStore.getState().recentFiles[0].path).toBe(renamed);
  expect(useFileStore.getState().bookmarkedPaths[0].path).toBe(renamed);
  await vi.advanceTimersByTimeAsync(1500);
  expect(writes).toEqual([[renamed, '未保存正文']]);
  expect(useEditorStore.getState().tabs[0].modified).toBe(false);
});

it('慢盘写入未完成时移动整个目录，旧目录不会重建，写入后的追加内容仍会落盘', async () => {
  let finish;
  waitForWrite = new Promise((resolve) => {
    finish = resolve;
  });
  editor.result.current.triggerAutoSave(original);
  await vi.advanceTimersByTimeAsync(1000);
  expect(writes).toHaveLength(1);
  const moving = explorer.result.current.renameEntry('/notes', 'archive');
  await vi.advanceTimersByTimeAsync(100);
  expect(disk.has(original)).toBe(true);
  setBuffer(original, '追加的文字');
  finish();
  expect(await moving).toMatchObject({ ok: true });
  await vi.advanceTimersByTimeAsync(1500);
  expect([...disk]).toEqual([['/archive/a.md', '追加的文字']]);
  expect(writes).toEqual([
    [original, '未保存正文'],
    ['/archive/a.md', '追加的文字'],
  ]);
});

it('改名不清除未处理的外部修改，也不自动覆盖磁盘', async () => {
  const conflict = { path: original, tabId: original, kind: 'modified', diskContent: '外部内容' };
  disk.set(original, conflict.diskContent);
  useEditorStore.getState().setExternalFileConflict(conflict);
  await explorer.result.current.renameEntry(original, 'b.md');
  await vi.advanceTimersByTimeAsync(5100);
  const conflicts = useEditorStore.getState().externalFileConflicts;
  expect([...conflicts]).toEqual([[renamed, { ...conflict, path: renamed, tabId: renamed }]]);
  expect(getBuffer(renamed)).toBe('未保存正文');
  expect(disk.get(renamed)).toBe('外部内容');
  expect(writes).toHaveLength(0);
});

it('关闭自动保存时改名只移动磁盘原文，编辑内容继续留在内存', async () => {
  useConfigStore.setState({ autoSave: false });
  await explorer.result.current.renameEntry(original, 'b.md');
  await vi.advanceTimersByTimeAsync(5100);
  expect(getBuffer(renamed)).toBe('未保存正文');
  expect(disk.get(renamed)).toBe('原文');
  expect(writes).toHaveLength(0);
});

it('改名时先收回富文本尚未发布的最后一次输入', async () => {
  setBuffer(original, '原文');
  useEditorStore.getState().markTabDirty(original, false);
  const unregister = registerEditorBufferFlusher(
    () => original,
    () => {
      expect(useEditorStore.getState().getTabByPath(original)).not.toBeNull();
      setBuffer(original, '最后一次输入');
      useEditorStore.getState().markTabDirty(original);
    },
  );
  try {
    await explorer.result.current.renameEntry('/notes', 'moved');
    expect(getBuffer('/moved/a.md')).toBe('最后一次输入');
    await vi.advanceTimersByTimeAsync(1200);
    expect(writes).toEqual([['/moved/a.md', '最后一次输入']]);
  } finally {
    unregister();
  }
});

it.each([
  [original, 'b.md', renamed],
  ['/notes', 'elsewhere', '/elsewhere/a.md'],
])('阻止把 %s 改到已被未保存标签占用的文件或目录', async (from, name, target) => {
  const state = useEditorStore.getState();
  state.openFile({ path: target, name: 'other.md', content: '旧文件' });
  setBuffer(target, '另一份未保存正文');
  state.markTabDirty(target);
  expect(await explorer.result.current.renameEntry(from, name)).toMatchObject({ ok: false });
  expect(disk.get(original)).toBe('原文');
  expect(getBuffer(original)).toBe('未保存正文');
  expect(getBuffer(target)).toBe('另一份未保存正文');
  expect(invoke.mock.calls.some(([cmd]) => cmd === 'rename_file')).toBe(false);
});

it('原生改名完成前才打开的同名标签会保留为独立草稿', () => {
  const state = useEditorStore.getState();
  state.openFile({ path: renamed, name: 'b.md', content: '旧内容' });
  setBuffer(renamed, '竞态中的编辑');
  state.markTabDirty(renamed);
  state.updateTabPath(original, renamed, 'b.md', { preserveConflict: true });
  const { tabs, getTabByPath } = useEditorStore.getState();
  expect(new Set(tabs.map((tab) => tab.id)).size).toBe(tabs.length);
  expect(getTabByPath(renamed)?.content).toBe('未保存正文');
  expect(tabs.find((tab) => !tab.path)).toMatchObject({ content: '竞态中的编辑', modified: true });
});

it('Windows 路径别名复用正在编辑的标签，Linux 文件名保留大小写差异', () => {
  const state = useEditorStore.getState();
  const path = 'C:/Docs/old.md';
  const alias = 'c:\\docs\\OLD.md';
  state.openFile({ path, name: 'old.md', content: '原文' });
  setBuffer(path, '保留最新编辑');
  state.markTabDirty(path);
  state.openFile({ path: alias, name: 'OLD.md', content: '原文' });
  expect(useEditorStore.getState().activeTabId).toBe(path);
  expect(state.getTabByPath(alias)).toMatchObject({
    path,
    content: '保留最新编辑',
    modified: true,
  });
  state.openFile({ path: '/notes/A.md', name: 'A.md', content: '区分大小写' });
  expect(useEditorStore.getState().tabs.map((tab) => tab.path)).toEqual([
    original,
    path,
    '/notes/A.md',
  ]);
});

it('同名另存为排在改名之后时不会覆盖刚迁入的文件', async () => {
  let finish;
  waitForMove = new Promise((resolve) => {
    finish = resolve;
  });
  const other = '/another.md';
  useEditorStore.getState().openFile({ path: other, name: 'another.md', content: '不可覆盖目标' });
  save.mockResolvedValueOnce(renamed);
  const moving = explorer.result.current.renameEntry(original, 'b.md');
  await vi.advanceTimersByTimeAsync(10);
  const saving = editor.result.current.saveAsDialog();
  await vi.advanceTimersByTimeAsync(10);
  expect(writes).toHaveLength(0);
  finish();
  await Promise.all([moving, saving]);
  expect(disk.get(renamed)).toBe('原文');
  expect(getBuffer(renamed)).toBe('未保存正文');
  expect(getBuffer(other)).toBe('不可覆盖目标');
  expect(writes).toHaveLength(0);
});

it('目录拖回原父目录时，即使有已打开的子文档也不提示重名冲突', async () => {
  const resolveConflict = vi.fn();
  await explorer.result.current.moveDroppedPathsToExplorer(['/notes'], {
    directory: '/',
    effect: 'move',
    resolveConflict,
  });
  expect(resolveConflict).not.toHaveBeenCalled();
  expect(invoke.mock.calls.some(([cmd]) => cmd === 'transfer_dropped_entry')).toBe(true);
  expect(getBuffer(original)).toBe('未保存正文');
});

it('等待旧路径重新核对期间改名，不恢复旧路径的最近记录和文件监听', async () => {
  let finish;
  waitForMove = new Promise((resolve) => {
    finish = resolve;
  });
  const moving = explorer.result.current.renameEntry(original, 'b.md');
  const opening = editor.result.current.openFileFromPath(original, 'a.md');
  await vi.advanceTimersByTimeAsync(10);
  finish();
  await moving;
  expect(await opening).toBe(false);
  expect(useFileStore.getState().recentFiles.map((file) => file.path)).toEqual([renamed]);
  expect(invoke.mock.calls.filter(([cmd]) => cmd === 'start_file_watching')).toHaveLength(1);
});
