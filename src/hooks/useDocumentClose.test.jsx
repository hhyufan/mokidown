import { webcrypto } from 'node:crypto';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import useConfigStore from '@store/useConfigStore';
import useEditorStore from '@store/useEditorStore';
import {
  clearBuffer,
  getBuffer,
  registerEditorBufferFlusher,
  setBuffer,
} from '@utils/editorBuffer';
import { appWindow, writeRecoverySnapshot } from '@utils/tauriApi';
import { clearDiskBaselines } from '@/services/localFileGuard';
import { useFileManager } from './useFileManager';
import { useDocumentClose } from './useDocumentClose';

vi.mock('@/i18n', () => ({
  default: {
    /** 将翻译键原样返回，便于断言保存失败提示。 */
    t: (key) => key,
  },
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }));
vi.mock('@utils/tauriApi', async (original) => ({
  ...(await original()),
  appWindow: { close: vi.fn(), onCloseRequested: vi.fn(async () => () => {}) },
  writeRecoverySnapshot: vi.fn(),
}));

const store = useEditorStore.getState;
const disk = new Map();
const a = '/a.md';
const b = '/b.md';

/** 在标签缓冲区模拟用户输入并设置未保存标记。 */
function edit(id, text) {
  setBuffer(id, text);
  store().markTabDirty(id);
}

/** 创建已有磁盘基线的文档并加入待写入的修改。 */
function open(path) {
  disk.set(path, '原文');
  store().openFile({ path, name: path.slice(1), content: disk.get(path) });
  edit(path, '待保存');
}

/** 把文件管理器接入桌面关闭流程，供用例触发标签或整窗关闭。 */
function mount() {
  return renderHook(() => {
    const manager = useFileManager();
    return useDocumentClose({ isDesktopWindow: true, ...manager });
  }).result;
}

const write = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  disk.clear();
  clearDiskBaselines();
  useConfigStore.setState({ autoSave: true });
  useEditorStore.setState({
    tabs: [],
    tabRenderList: [],
    activeTabId: null,
    externalFileConflicts: new Map(),
  });
  write.mockReset().mockImplementation(async ({ filePath, content }) => {
    disk.set(filePath, content);
    return { success: true };
  });
  invoke.mockImplementation(async (command, args) => {
    if (command === 'read_file_content') return { success: true, content: disk.get(args.path) };
    if (command === 'save_file') return write(args);
    if (['history_capture', 'start_file_watching'].includes(command)) return;
    throw new Error(command);
  });
  open(a);
});
afterEach(() => {
  cleanup();
  for (const tab of store().tabs) clearBuffer(tab.id);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('定时保存已在写入时关闭，等待该回执并跳过重复写入', async () => {
  vi.useFakeTimers();
  const editor = renderHook(useFileManager).result;
  const close = mount();
  let finish;
  write.mockImplementationOnce(
    ({ filePath, content }) =>
      new Promise((resolve) => {
        /** 放行挂起的磁盘写入以复现保存回执与关闭请求交错。 */
        finish = () => {
          disk.set(filePath, content);
          resolve({ success: true });
        };
      }),
  );
  editor.current.triggerAutoSave(a);
  await vi.advanceTimersByTimeAsync(1000);
  const closing = close.current.requestTabsClose([a]);
  expect(store().activeTabId).toBe(a);
  await act(async () => {
    finish();
    await closing;
  });
  expect(disk.get(a)).toBe('待保存');
  expect(write).toHaveBeenCalledOnce();
  expect(store().tabs).toHaveLength(0);
});

it('输入后立即关闭，收回尚未发布的正文并在释放缓冲前写入，旧计时器不再写入', async () => {
  vi.useFakeTimers();
  // 编辑器的自动保存任务与顶层关闭入口属于两个不同的 Hook 实例。
  const editor = renderHook(useFileManager).result;
  editor.current.triggerAutoSave(a);
  const close = mount();
  const unregister = registerEditorBufferFlusher(
    () => a,
    () => {
      if (getBuffer(a) !== '最后一个字') edit(a, '最后一个字');
    },
  );
  try {
    await act(async () => close.current.requestTabsClose([a]));
  } finally {
    unregister();
  }
  expect(disk.get(a)).toBe('最后一个字');
  expect(store().tabs).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(5000);
  expect(write).toHaveBeenCalledTimes(1);
});

it.each(['标题栏', '系统'])('%s请求关闭窗口也等到后台标签保存完成', async (source) => {
  open(b);
  const close = mount();
  const event = { preventDefault: vi.fn() };
  await act(async () => {
    if (source === '标题栏') await close.current.requestWindowClose();
    else await appWindow.onCloseRequested.mock.calls[0][0](event);
  });
  if (source === '系统') expect(event.preventDefault).toHaveBeenCalledOnce();
  expect([...disk.values()]).toEqual(['待保存', '待保存']);
  expect(appWindow.close).toHaveBeenCalledOnce();
  expect(appWindow.close.mock.invocationCallOrder[0]).toBeGreaterThan(
    write.mock.invocationCallOrder[1],
  );
});

it.each(['写入失败', '外部冲突'])('%s会阻止关闭并保留原文档和本地输入', async (kind) => {
  if (kind === '写入失败') write.mockResolvedValueOnce({ success: false, message: 'disk full' });
  else disk.set(a, '外部版本');
  const close = mount();
  await act(async () => close.current.requestTabsClose([a]));
  expect(store().getActiveTab()).toMatchObject({ id: a, modified: true });
  expect(getBuffer(a)).toBe('待保存');
  if (kind === '外部冲突') {
    expect(store().externalFileConflicts.get(a)?.diskContent).toBe('外部版本');
    expect(write).not.toHaveBeenCalled();
  }
});

it('退出时写入被拒绝，允许取消或明确放弃，不会反复写同一个文件', async () => {
  write.mockResolvedValue({ success: false, message: 'os error 5' });
  const close = mount();
  await act(async () => close.current.requestWindowClose());
  expect(close.current.unsavedPrompt.failure.id).toBe(a);
  expect(appWindow.close).not.toHaveBeenCalled();
  act(() => close.current.unsavedPrompt.onCancel());
  expect(getBuffer(a)).toBe('待保存');
  await act(async () => close.current.requestWindowClose());
  await act(async () => close.current.unsavedPrompt.onDiscard());
  expect(write).toHaveBeenCalledTimes(2);
  expect(disk.get(a)).toBe('原文');
  expect(appWindow.close).toHaveBeenCalledOnce();
});

it('写入失败后取消另存仍能重试，另存成功后只关闭选定的标签', async () => {
  open(b);
  write.mockResolvedValueOnce({ success: false, message: 'permission denied' });
  const close = mount();
  await act(async () => close.current.requestTabsClose([a]));
  save.mockResolvedValueOnce(null).mockResolvedValueOnce('/copy.md');
  await act(async () => close.current.unsavedPrompt.onSaveAs());
  expect(close.current.unsavedPrompt.failure.id).toBe(a);
  await act(async () => close.current.unsavedPrompt.onSaveAs());
  expect(disk.get('/copy.md')).toBe('待保存');
  expect(disk.get(a)).toBe('原文');
  expect(store().tabs.map((tab) => tab.id)).toEqual([b]);
  expect(close.current.unsavedPrompt.open).toBe(false);
});

it('批量关闭遇到写入错误时，另存一个文件后继续询问其余未保存文件', async () => {
  open(b);
  write.mockResolvedValueOnce({ success: false, message: 'disk full' });
  const close = mount();
  await act(async () => close.current.requestTabsClose([a, b]));
  expect(close.current.unsavedPrompt.selectedTabIds).toEqual([a, b]);
  save.mockResolvedValueOnce('/copy.md');
  await act(async () => close.current.unsavedPrompt.onSaveAs());
  expect(close.current.unsavedPrompt.selectedTabIds).toEqual([b]);
  expect(disk.get(b)).toBe('原文');
  await act(async () => close.current.unsavedPrompt.onSaveSelected());
  expect(disk.get(b)).toBe('待保存');
  expect(store().tabs).toHaveLength(0);
});

it('关闭前读盘期间关闭自动保存，撤销补存并保留标签', async () => {
  const close = mount();
  invoke.mockImplementationOnce(async () => {
    useConfigStore.setState({ autoSave: false });
    return { success: true, content: '原文' };
  });
  await act(async () => close.current.requestTabsClose([a]));
  expect(write).not.toHaveBeenCalled();
  expect(store().getActiveTab()).toMatchObject({ id: a, modified: true });
});

it('整窗退出时未命名草稿只写恢复快照，快照期间继续编辑则取消退出', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  vi.stubGlobal('crypto', webcrypto);
  store().createUntitledTab({ name: '草稿.md', content: '无路径' });
  const draftId = store().activeTabId;
  const close = mount();
  writeRecoverySnapshot.mockImplementationOnce(async () => edit(draftId, '退出前的最后一笔'));
  await act(async () => close.current.requestWindowClose());
  expect(appWindow.close).not.toHaveBeenCalled();
  expect(getBuffer(draftId)).toBe('退出前的最后一笔');
  await act(async () => close.current.requestWindowClose());
  expect(save).not.toHaveBeenCalled();
  expect(writeRecoverySnapshot.mock.calls.at(-1)[0].tabs.map((tab) => tab.content)).toEqual([
    '退出前的最后一笔',
  ]);
  expect(appWindow.close).toHaveBeenCalledOnce();
});

it('批量关闭在最后一次写入后重新检查先前已保存的标签，保留等待时的新输入', async () => {
  open(b);
  write.mockImplementation(async ({ filePath, content }) => {
    disk.set(filePath, content);
    if (filePath === b) edit(a, '追加内容');
    return { success: true };
  });
  const close = mount();
  await act(async () => close.current.requestTabsClose([a, b]));
  expect(disk.get(a)).toBe('待保存');
  expect(store().getTabByPath(a)).toMatchObject({ modified: true });
  expect(getBuffer(a)).toBe('追加内容');
});

it('关闭自动保存时保留取消选择和明确放弃的语义，仅保存勾选的文档', async () => {
  useConfigStore.setState({ autoSave: false });
  open(b);
  const close = mount();
  await act(async () => close.current.requestTabsClose([a, b]));
  act(() => close.current.unsavedPrompt.onCancel());
  expect(store().tabs).toHaveLength(2);
  expect(write).not.toHaveBeenCalled();
  await act(async () => close.current.requestTabsClose([a, b]));
  act(() => close.current.unsavedPrompt.onToggleTab({ id: b }, false));
  await act(async () => close.current.unsavedPrompt.onSaveSelected());
  expect([...disk.values()]).toEqual(['待保存', '原文']);
  expect(store().tabs).toHaveLength(0);
});

it('混合关闭只为临时草稿询问，取消文件选择器后继续保留草稿，放弃草稿不影响有路径的文件', async () => {
  store().createUntitledTab({ name: '草稿.md', content: '无路径' });
  const draftId = store().activeTabId;
  const close = mount();
  await act(async () => close.current.requestTabsClose([a, draftId]));
  expect(close.current.unsavedPrompt.selectedTabIds).toEqual([draftId]);
  expect(save).not.toHaveBeenCalled();
  save.mockResolvedValueOnce(null);
  await act(async () => close.current.unsavedPrompt.onSaveSelected());
  expect(getBuffer(draftId)).toBe('无路径');
  expect(close.current.unsavedPrompt.open).toBe(true);
  await act(async () => close.current.unsavedPrompt.onDiscard());
  expect(save).toHaveBeenCalledOnce();
  expect(store().tabs).toHaveLength(0);
  expect(disk.get(a)).toBe('待保存');
});

it('用户明确放弃整窗修改时不会触发一次额外的保存', async () => {
  useConfigStore.setState({ autoSave: false });
  const close = mount();
  await act(async () => close.current.requestWindowClose());
  await act(async () => close.current.unsavedPrompt.onDiscard());
  expect(write).not.toHaveBeenCalled();
  expect(appWindow.close).toHaveBeenCalledOnce();
});

it('第一个草稿另存后取消第二个，重试只处理剩余草稿并按新路径关闭', async () => {
  store().createUntitledTab({ name: '草稿一.md', content: '第一篇' });
  store().createUntitledTab({ name: '草稿二.md', content: '第二篇' });
  const second = store().activeTabId;
  const close = mount();
  await act(async () => close.current.requestTabsClose(store().tabs.map((tab) => tab.id)));
  save
    .mockResolvedValueOnce('/one.md')
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce('/two.md');
  await act(async () => close.current.unsavedPrompt.onSaveSelected());
  expect(store().getTabByPath('/one.md')).toMatchObject({ modified: false });
  expect(close.current.unsavedPrompt.selectedTabIds).toEqual([second]);
  await act(async () => close.current.unsavedPrompt.onSaveSelected());
  expect([...disk.values()]).toEqual(['待保存', '第一篇', '第二篇']);
  expect(store().tabs).toHaveLength(0);
});

it('批量关闭取消时保留全部对比，确认后只消费所选恢复页标识', async () => {
  const onCloseRecovery = vi.fn();
  const first = 'mokidown:recovery:first';
  const second = 'mokidown:recovery:second';
  for (const id of [first, second]) store().openComparisonTab({ id, name: 'a.md', sourceTabId: a });
  useConfigStore.setState({ autoSave: false });
  const close = renderHook(() => useDocumentClose({ isDesktopWindow: true, onCloseRecovery })).result;
  await act(async () => close.current.requestTabsClose([a, first]));
  act(() => close.current.unsavedPrompt.onCancel());
  expect(onCloseRecovery).not.toHaveBeenCalled();
  expect(store().tabs).toHaveLength(3);
  await act(async () => close.current.requestTabsClose([a, first]));
  await act(async () => close.current.unsavedPrompt.onDiscard());
  expect(onCloseRecovery).toHaveBeenCalledWith(['first']);
  expect(store().tabs.map((tab) => tab.id)).toEqual([second]);
});
