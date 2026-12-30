import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import useEditorStore from '@store/useEditorStore';
import useFileStore from '@store/useFileStore';
import useConfigStore from '@store/useConfigStore';
import { historyCapture, readFileContent } from '@utils/tauriApi';
import { clearBuffer, getBuffer, setBuffer } from '@utils/editorBuffer';
import { clearDiskBaselines, getDiskBaseline } from '@/services/localFileGuard';
import { reconcileFileChange } from '@/services/localFileOperations';
import { useFileManager } from './useFileManager';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

vi.mock('@/i18n', () => ({
  default: {
    /** 以稳定的翻译键或测试文案标识界面元素。 */
    t: (key) => key,
  },
}));

const path = 'C:\\notes\\unchanged.txt';
beforeEach(async () => {
  vi.clearAllMocks();
  clearBuffer(path);
  clearDiskBaselines();
  useEditorStore.setState({ tabs: [], tabRenderList: [], activeTabId: null, externalFileConflicts: new Map() });
  useFileStore.setState({ currentDir: '' });
  invoke.mockImplementation(async (command) => {
    if (command === 'read_file_content') return { success: true, content: 'unchanged' };
    if (command === 'get_file_info') return { size: 9 };
    if (['history_capture', 'start_file_watching'].includes(command)) return;
    throw new Error(`Unexpected command: ${command}`);
  });
  await readFileContent(path);
  vi.clearAllMocks();
});
afterEach(() => {
  clearBuffer(path);
  clearDiskBaselines();
});

it('forces the opening baseline once, and forces a new baseline after closing and reopening', async () => {
  const { result } = renderHook(() => useFileManager());
  await act(() => result.current.openFileFromPath(path, 'unchanged.txt'));
  expect(invoke).toHaveBeenCalledWith('history_capture', { filePath: path, content: 'unchanged', force: true });
  await act(() => result.current.openFileFromPath(path, 'unchanged.txt'));
  expect(invoke.mock.calls.filter(([command]) => command === 'history_capture')).toHaveLength(1);
  act(() => useEditorStore.getState().closeTab(path));
  await act(() => result.current.openFileFromPath(path, 'unchanged.txt'));
  const captures = invoke.mock.calls.filter(([command]) => command === 'history_capture');
  expect(captures.map(([, args]) => args.force)).toEqual([true, false, true]);
});

it('keeps periodic and exit captures deduplicated by default', async () => {
  await historyCapture(path, 'unchanged');
  expect(invoke).toHaveBeenCalledWith('history_capture', { filePath: path, content: 'unchanged', force: false });
});

it('外部只更换编码时，手动保存保留尚未收到监听通知的 BOM', async () => {
  const { result } = renderHook(useFileManager);
  await act(() => result.current.openFileFromPath(path, 'unchanged.txt'));
  setBuffer(path, '手动保存');
  useEditorStore.getState().markTabDirty(path);
  invoke.mockResolvedValueOnce({ success: true, content: 'unchanged', encoding: 'UTF-8-BOM' })
    .mockResolvedValueOnce({ success: true });
  await act(async () => expect(await result.current.saveTab(path)).toMatchObject({ ok: true }));
  expect(invoke).toHaveBeenCalledWith('save_file', {
    filePath: path, content: '手动保存', encoding: 'UTF-8-BOM',
  });
  expect(useEditorStore.getState().getActiveTab()).toMatchObject({
    encoding: 'UTF-8-BOM', modified: false,
  });
});

it('仅转码的通知不取消延迟保存，实际写入前仍重新确认编码', async () => {
  const { autoSave } = useConfigStore.getState();
  useConfigStore.setState({ autoSave: true });
  const { result } = renderHook(useFileManager);
  vi.useFakeTimers();
  try {
    await act(() => result.current.openFileFromPath(path, 'unchanged.txt'));
    setBuffer(path, '待保存');
    useEditorStore.getState().markTabDirty(path);
    result.current.triggerAutoSave(path);
    invoke.mockResolvedValueOnce({ success: true, content: 'unchanged', encoding: 'UTF-16LE' });
    expect(await reconcileFileChange(path)).toBe('unchanged');
    expect(useEditorStore.getState().getActiveTab()).toMatchObject({
      encoding: 'UTF-16LE', modified: true, content: '待保存',
    });
    invoke.mockResolvedValueOnce({ success: true, content: 'unchanged', encoding: 'UTF-16BE' })
      .mockResolvedValueOnce({ success: true });
    await vi.advanceTimersByTimeAsync(1000);
    expect(invoke).toHaveBeenCalledWith('save_file', {
      filePath: path, content: '待保存', encoding: 'UTF-16BE',
    });
    expect(useEditorStore.getState().getActiveTab()).toMatchObject({
      encoding: 'UTF-16BE', modified: false,
    });
  } finally {
    useConfigStore.setState({ autoSave });
    vi.useRealTimers();
  }
});

it.each([false, true])('rechecks external edits when reselecting a tab (dirty=%s)', async (dirty) => {
  const { result } = renderHook(useFileManager);
  await act(() => result.current.openFileFromPath(path, 'unchanged.txt'));
  if (dirty) {
    setBuffer(path, 'local');
    useEditorStore.getState().markTabDirty(path);
  }
  invoke.mockImplementationOnce(async () => ({ success: true, content: 'external' }));
  await act(() => result.current.openFileFromPath(path, 'unchanged.txt'));
  expect(getBuffer(path)).toBe(dirty ? 'local' : 'external');
  expect(getDiskBaseline(path).content).toBe(dirty ? 'unchanged' : 'external');
  expect(useEditorStore.getState().externalFileConflicts.get(path)?.diskContent)
    .toBe(dirty ? 'external' : undefined);
});

it.each(['binary', 'too-large', 'invalid-encoding', 'unreadable', 'not-file'])('rejects opening %s files without adding tabs, recents, history or watchers', async (kind) => {
  useFileStore.setState({ recentFiles: [] });
  invoke.mockRejectedValueOnce({ kind, message: 'blocked file' });
  const { result } = renderHook(() => useFileManager());
  await act(() => result.current.openFileFromPath(path, 'unchanged.txt'));
  expect(useEditorStore.getState().tabs).toEqual([]);
  expect(useFileStore.getState().recentFiles).toEqual([]);
  expect(invoke.mock.calls.map(([command]) => command)).toEqual(['read_file_content']);
});

it('passes the rollback source and forced capture through the native bridge', async () => {
  await historyCapture(path, 'restored', { force: true, restoredFrom: 123 });
  expect(invoke).toHaveBeenCalledWith('history_capture', {
    filePath: path, content: 'restored', force: true, restoredFrom: 123,
  });
});
