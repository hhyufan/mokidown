import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import useEditorStore from '@store/useEditorStore';
import useConfigStore from '@store/useConfigStore';
import { clearBuffer, getBuffer, registerEditorBufferFlusher, setBuffer } from '@utils/editorBuffer';
import { clearRecoverySnapshot, readFileContent, readRecoverySnapshot, writeRecoverySnapshot } from '@utils/tauriApi';
import { discardRecoverySnapshot, finishRecoveryReview, flushRecoverySnapshot, loadRecoveryCandidates, startRecoveryTracking } from './recoveryService';

vi.mock('@utils/tauriApi', () => ({
  clearRecoverySnapshot: vi.fn(), readFileContent: vi.fn(), readRecoverySnapshot: vi.fn(), writeRecoverySnapshot: vi.fn(),
  historyCapture: vi.fn().mockResolvedValue(undefined),
}));
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  window.__TAURI_INTERNALS__ = {};
  vi.clearAllMocks();
  useConfigStore.setState({ autoSave: true });
  clearBuffer('/recovery.md');
  useEditorStore.setState({ tabs: [], tabRenderList: [], activeTabId: null });
  useEditorStore.getState().openFile({ path: '/recovery.md', name: 'recovery.md', content: 'base' });
  setBuffer('/recovery.md', 'draft');
  useEditorStore.getState().markTabDirty('/recovery.md');
});
afterEach(async () => { vi.useRealTimers(); delete window.__TAURI_INTERNALS__; await finishRecoveryReview(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('does not overwrite a saved clean recovery state with an older pending hash operation', async () => {
  let finish, entered;
  const started = new Promise((resolve) => { entered = resolve; });
  const blocked = new Promise((resolve) => { finish = resolve; });
  const digest = webcrypto.subtle.digest.bind(webcrypto.subtle);
  vi.spyOn(webcrypto.subtle, 'digest').mockImplementationOnce(async (...args) => {
    entered(); await blocked; return digest(...args);
  });
  const old = flushRecoverySnapshot();
  await started;
  setBuffer('/recovery.md', 'newer content now saved');
  useEditorStore.getState().markTabSaved('/recovery.md', 'newer content now saved');
  await flushRecoverySnapshot();
  finish(); await old;
  expect(clearRecoverySnapshot).toHaveBeenCalled();
  expect(writeRecoverySnapshot).not.toHaveBeenCalled();
});

it('reads the current editor before hashing a recovery draft, then ignores it once disk matches', async () => {
  const unregister = registerEditorBufferFlusher(() => '/recovery.md', () => setBuffer('/recovery.md', 'last input'));
  await flushRecoverySnapshot(); unregister();
  const snapshot = writeRecoverySnapshot.mock.calls.at(-1)[0];
  expect(snapshot.tabs[0].content).toBe('last input');
  readRecoverySnapshot.mockResolvedValue(snapshot);
  readFileContent.mockResolvedValue({ success: true, content: 'last input' });
  expect(await loadRecoveryCandidates()).toEqual([]);
});

it('provides the full disk version for a Monaco comparison without modifying the recovery draft', async () => {
  await flushRecoverySnapshot();
  const snapshot = writeRecoverySnapshot.mock.calls.at(-1)[0];
  readRecoverySnapshot.mockResolvedValue(snapshot);
  const diskContent = `${'unchanged line\n'.repeat(80)}disk version`;
  readFileContent.mockResolvedValue({ success: true, content: diskContent });
  const candidates = await loadRecoveryCandidates();
  expect(candidates[0]).toMatchObject({ content: 'draft', diskContent, diskState: 'changed' });
  expect(snapshot.tabs[0]).not.toHaveProperty('diskContent');
  useEditorStore.getState().markTabSaved('/recovery.md', 'draft');
  await flushRecoverySnapshot();
  expect(clearRecoverySnapshot).not.toHaveBeenCalled();
  await finishRecoveryReview();
  expect(clearRecoverySnapshot).toHaveBeenCalledOnce();
});

it('keeps a draft without reading binary disk content into its comparison', async () => {
  await flushRecoverySnapshot();
  readRecoverySnapshot.mockResolvedValue(writeRecoverySnapshot.mock.calls.at(-1)[0]);
  readFileContent.mockResolvedValue({ success: false, blockedReason: 'binary' });
  const candidates = await loadRecoveryCandidates();
  expect(candidates[0]).toMatchObject({ content: 'draft', diskState: 'blocked' });
  expect(candidates[0]).not.toHaveProperty('diskContent');
});

it('keeps drafts awaiting review alongside new edits and when new edits are discarded', async () => {
  await flushRecoverySnapshot();
  readRecoverySnapshot.mockResolvedValue(writeRecoverySnapshot.mock.calls.at(-1)[0]);
  readFileContent.mockResolvedValue({ success: true, content: 'base' });
  await loadRecoveryCandidates();

  setBuffer('/recovery.md', 'new edit while reviewing drafts');
  await flushRecoverySnapshot();
  const snapshot = writeRecoverySnapshot.mock.calls.at(-1)[0];
  expect(snapshot.tabs.map(({ content }) => content)).toEqual(['draft', 'new edit while reviewing drafts']);
  expect(new Set(snapshot.tabs.map(({ recoveryId }) => recoveryId)).size).toBe(2);
  expect(snapshot.tabs[0]).not.toHaveProperty('diskContent');

  await discardRecoverySnapshot();
  expect(writeRecoverySnapshot.mock.calls.at(-1)[0].tabs.map(({ content }) => content)).toEqual(['draft']);
});

it('persists unresolved drafts when a single recovery comparison is resolved', async () => {
  useEditorStore.getState().markTabSaved('/recovery.md');
  const first = { recoveryId: 'first', name: 'one.md', content: 'one' };
  const second = { recoveryId: 'second', name: 'two.txt', content: 'two' };
  readRecoverySnapshot.mockResolvedValue({ tabs: [first, second] });
  await loadRecoveryCandidates();

  await finishRecoveryReview('first');
  expect(writeRecoverySnapshot.mock.calls.at(-1)[0].tabs).toEqual([second]);
  expect(clearRecoverySnapshot).not.toHaveBeenCalled();

  await finishRecoveryReview('second');
  expect(clearRecoverySnapshot).toHaveBeenCalledOnce();
});

/** 写入一次真实的恢复快照，再模拟重启后编辑器只持有磁盘原文的状态。 */
async function simulateRestart() {
  await flushRecoverySnapshot();
  const snapshot = writeRecoverySnapshot.mock.calls.at(-1)[0];
  readRecoverySnapshot.mockResolvedValue(snapshot);
  readFileContent.mockResolvedValue({ success: true, content: 'base' });
  useEditorStore.getState().replaceTabContent('/recovery.md', { content: 'base' });
  return snapshot;
}

it('自动保存接续同一会话中未被外部改写的文件，保存成功后移除快照', async () => {
  const snapshot = await simulateRestart();
  expect(snapshot.tabs[0].autoSave).toBe(true);
  const save = vi.fn(async (id) => {
    expect(getBuffer(id)).toBe('draft');
    useEditorStore.getState().markTabSaved(id, 'draft');
    return { ok: true };
  });
  expect(await loadRecoveryCandidates(save)).toEqual([]);
  expect(save).toHaveBeenCalledWith('/recovery.md');
  await vi.waitFor(() => expect(clearRecoverySnapshot).toHaveBeenCalled());
});

it.each(['旧版', '关闭开关', '外部修改', '本地修改', '文件丢失', '同路径多个版本', '未恢复会话'])('%s时保留对比，不自动覆盖磁盘或工作区', async (reason) => {
  const snapshot = await simulateRestart();
  const state = useEditorStore.getState();
  if (reason === '旧版') delete snapshot.tabs[0].autoSave;
  if (reason === '关闭开关') useConfigStore.setState({ autoSave: false });
  if (reason === '外部修改') readFileContent.mockResolvedValue({ success: true, content: 'external' });
  if (reason === '本地修改') setBuffer('/recovery.md', 'new edits');
  if (reason === '文件丢失') readFileContent.mockResolvedValue({ success: false, blockedReason: 'missing' });
  if (reason === '同路径多个版本') snapshot.tabs.push({ ...snapshot.tabs[0], recoveryId: 'older' });
  if (reason === '未恢复会话') state.closeTab('/recovery.md');
  const before = getBuffer('/recovery.md');
  const save = vi.fn();
  expect(await loadRecoveryCandidates(save)).toHaveLength(snapshot.tabs.length);
  expect(save).not.toHaveBeenCalled();
  expect(getBuffer('/recovery.md')).toBe(before);
});

it('关闭自动保存时记录的快照不能因重启时重新开启而自动写盘', async () => {
  useConfigStore.setState({ autoSave: false });
  await simulateRestart();
  useConfigStore.setState({ autoSave: true });
  const save = vi.fn();
  expect(await loadRecoveryCandidates(save)).toHaveLength(1);
  expect(save).not.toHaveBeenCalled();
});

it('连续输入也会定期记录正文，未保存图片不会阻止文本备份', async () => {
  // 先排空建标签时的真实计时器，后面的时间完全由假时钟推进。
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  vi.useFakeTimers();
  const state = useEditorStore.getState();
  state.openImageTab('blob:temporary', 'thumbnail.png');
  state.markTabDirty(useEditorStore.getState().activeTabId);
  const stop = startRecoveryTracking();
  try {
    for (let i = 0; i < 10; i++) {
      setBuffer('/recovery.md', 'text' + i);
      await vi.advanceTimersByTimeAsync(200);
    }
    // 此时距最后一次输入仅 200 毫秒。只等摘要计算，不能让普通的 350 毫秒防抖先到期。
    vi.useRealTimers();
    await vi.waitFor(() => expect(writeRecoverySnapshot).toHaveBeenCalled());
    expect(writeRecoverySnapshot.mock.calls[0][0].tabs).toMatchObject([{ content: 'text9' }]);
  } finally {
    stop();
  }
});

it('失焦时保存有路径的文本，重新开启自动保存会补存，退出时放弃的正文不会被页面隐藏重新写入', async () => {
  const save = vi.fn(async () => ({ ok: false }));
  const stop = startRecoveryTracking(save);
  try {
    window.dispatchEvent(new Event('blur'));
    expect(save).toHaveBeenCalledWith('/recovery.md');
    useConfigStore.setState({ autoSave: false });
    window.dispatchEvent(new Event('pagehide'));
    expect(save).toHaveBeenCalledTimes(1);
    useConfigStore.setState({ autoSave: true });
    expect(save).toHaveBeenCalledTimes(2);
    await discardRecoverySnapshot();
    window.dispatchEvent(new Event('pagehide'));
    await flushRecoverySnapshot();
    expect(save).toHaveBeenCalledTimes(2);
    expect(writeRecoverySnapshot).not.toHaveBeenCalled();
    setBuffer('/recovery.md', '继续编辑');
    await flushRecoverySnapshot();
    expect(writeRecoverySnapshot.mock.calls.at(-1)[0].tabs[0].content).toBe('继续编辑');
  } finally {
    stop();
  }
});

it('曾经出现磁盘冲突的版本即使再次匹配旧基线也等待人工确认', async () => {
  await simulateRestart();
  const save = vi.fn();
  readFileContent.mockResolvedValue({ success: true, content: 'external' });
  expect(await loadRecoveryCandidates(save)).toHaveLength(1);
  await flushRecoverySnapshot();
  const pending = writeRecoverySnapshot.mock.calls.at(-1)[0];
  expect(pending.tabs[0].autoSave).toBe(false);
  readRecoverySnapshot.mockResolvedValue(pending);
  readFileContent.mockResolvedValue({ success: true, content: 'base' });
  expect(await loadRecoveryCandidates(save)).toHaveLength(1);
  expect(save).not.toHaveBeenCalled();
});
