import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import useEditorStore from '@store/useEditorStore';
import useConfigStore from '@store/useConfigStore';
import { clearBuffer, setBuffer } from '@utils/editorBuffer';
import { saveExistingFile } from '@/services/localFileOperations';

import { useFileManager } from './useFileManager';

vi.mock('@/i18n', () => ({
  default: {
    /** 以稳定的翻译键或测试文案标识界面元素。 */
    t: (key) => key,
  },
}));
vi.mock('@/services/localFileOperations', () => ({ saveExistingFile: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks();
  useConfigStore.setState({ autoSave: true });
  const tabs = ['a', 'b'].map((id) => ({ id, path: `/${id}.md`, name: `${id}.md`, content: 'old', encoding: 'UTF-8', modified: true }));
  useEditorStore.setState({ tabs, tabRenderList: tabs, activeTabId: 'b', externalFileConflicts: new Map() });
  setBuffer('a', 'latest A'); setBuffer('b', 'latest B');
  saveExistingFile.mockImplementation(async (_path, content) => ({ success: true, savedContent: content }));
});
afterEach(() => { cleanup(); clearBuffer('a'); clearBuffer('b'); vi.useRealTimers(); });

it('saves the originating tab after switching, without canceling another pending save', async () => {
  const { result } = renderHook(useFileManager);
  act(() => { result.current.triggerAutoSave('a'); result.current.triggerAutoSave('b'); });
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(saveExistingFile.mock.calls.map(([path, content]) => [path, content])).toEqual([
    ['/a.md', 'latest A'], ['/b.md', 'latest B'],
  ]);
});

it('持续输入五秒写入最新内容，随后停顿仍按一秒保存', async () => {
  const { result } = renderHook(useFileManager);
  for (let i = 0; i < 10; i++) {
    setBuffer('a', '正文' + i);
    result.current.triggerAutoSave('a');
    await vi.advanceTimersByTimeAsync(500);
  }
  expect(saveExistingFile).toHaveBeenCalledTimes(1);
  expect(saveExistingFile.mock.calls[0].slice(0, 2)).toEqual(['/a.md', '正文9']);
  setBuffer('a', '末尾');
  result.current.triggerAutoSave('a');
  await vi.advanceTimersByTimeAsync(999);
  expect(saveExistingFile).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(saveExistingFile.mock.calls[1].slice(0, 2)).toEqual(['/a.md', '末尾']);
});

it('定时保存遇到输入法组词，等待后重新取最新缓冲区', async () => {
  const { result } = renderHook(useFileManager);
  saveExistingFile.mockResolvedValueOnce({ success: false, superseded: true, composing: true });
  result.current.triggerAutoSave('a');
  await vi.advanceTimersByTimeAsync(1000);
  setBuffer('a', '完整的词');
  await vi.advanceTimersByTimeAsync(1000);
  expect(saveExistingFile.mock.calls.map(call => call[1])).toEqual(['latest A', '完整的词']);
});

it('同一文件写入缓慢时合并多轮到期任务，补存只取最新正文', async () => {
  const { result } = renderHook(useFileManager);
  let finish;
  saveExistingFile.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  result.current.triggerAutoSave('a');
  await vi.advanceTimersByTimeAsync(1000);
  for (const text of ['编辑中', '继续编辑', '最终正文']) {
    setBuffer('a', text);
    result.current.triggerAutoSave('a');
    await vi.advanceTimersByTimeAsync(1000);
  }
  expect(saveExistingFile).toHaveBeenCalledTimes(1);
  finish({ success: true });
  await vi.advanceTimersByTimeAsync(5000);
  expect(saveExistingFile.mock.calls.map(call => call[1])).toEqual(['latest A', '最终正文']);
});

it.each([
  ['手动保存', state => {
    state.markTabSaved('a', 'latest A');
    state.markTabDirty('a');
  }],
  ['关闭后同路径重开', state => {
    useEditorStore.setState({ tabs: [state.tabs[1]] });
    useEditorStore.setState({ tabs: [...state.tabs] });
  }],
  ['外部替换', state => state.replaceTabContent('a', { content: '新版本' }, { modified: true })],
  ['发生冲突', (state, hook) => {
    state.setExternalFileConflict({ path: '/a.md', tabId: 'a', kind: 'modified' });
    hook.result.current.triggerAutoSave('a');
    state.clearExternalFileConflict('/a.md');
  }],
  ['关闭再开启自动保存', () => {
    useConfigStore.setState({ autoSave: false });
    useConfigStore.setState({ autoSave: true });
  }],
  ['卸载', (_, hook) => hook.unmount()],
])('%s 会取消旧定时器', async (_, invalidate) => {
  const hook = renderHook(useFileManager);
  hook.result.current.triggerAutoSave('a');
  invalidate(useEditorStore.getState(), hook);
  await vi.advanceTimersByTimeAsync(5500);
  expect(saveExistingFile).not.toHaveBeenCalled();
});

it('核对版本期间关闭自动保存会使排队的写入失效', async () => {
  const { result } = renderHook(useFileManager);
  let finish;
  saveExistingFile.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  result.current.triggerAutoSave('a');
  await vi.advanceTimersByTimeAsync(1000);
  const { signal } = saveExistingFile.mock.calls[0][5];
  expect(signal.aborted).toBe(false);
  useConfigStore.setState({ autoSave: false });
  expect(signal.aborted).toBe(true);
  finish({ success: false, superseded: true, composing: true });
  useConfigStore.setState({ autoSave: true });
  await vi.advanceTimersByTimeAsync(1100);
  expect(saveExistingFile).toHaveBeenCalledTimes(1);
});


