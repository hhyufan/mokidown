import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import useEditorStore from '@store/useEditorStore';
import {
  clearBuffer,
  getBuffer,
  setBuffer,
  registerEditorBufferFlusher,
} from '@utils/editorBuffer';
import { saveFile } from '@utils/tauriApi';
import { clearDiskBaselines, getDiskBaseline, rememberDiskBaseline } from './localFileGuard';
import {
  createFileChangeObserver,
  reconcileFileChange,
  restoreExternalDisk,
  saveExistingFile,
  setLocalFileComposing,
} from './localFileOperations';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const path = 'C:\\notes\\code.js';
let diskContent;
let observers;
/** 创建可由用例手动完成的异步文件操作。 */
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

beforeEach(() => {
  diskContent = 'base';
  observers = [];
  clearDiskBaselines();
  setLocalFileComposing(false);
  clearBuffer(path);
  useEditorStore.setState({ tabs: [], tabRenderList: [], externalFileConflicts: new Map() });
  useEditorStore.getState().openFile({ path, name: 'code.js', content: diskContent });
  rememberDiskBaseline(path, diskContent);
  invoke.mockImplementation(async (command, args) => {
    if (command === 'read_file_content')
      return diskContent === null ? { success: false } : { success: true, content: diskContent };
    if (command === 'save_file') {
      diskContent = args.content;
      return { success: true };
    }
    throw new Error(`Unexpected command: ${command}`);
  });
});

afterEach(() => {
  observers.forEach((observer) => observer.dispose());
  setLocalFileComposing(false);
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('local file save/watch coordination', () => {
  it.each([
    ['base', 'unchanged', false],
    ['本地修改', 'unchanged', true],
    ['相同修改', 'converged', false],
  ])('监听到外部转码时保留编辑缓冲区，正文为 %s', async (editor, outcome, dirty) => {
    const before = useEditorStore.getState();
    setBuffer(path, editor);
    if (editor !== 'base') before.markTabDirty(path);
    const content = outcome === 'converged' ? editor : 'base';
    invoke.mockResolvedValueOnce({ success: true, content, encoding: 'UTF-16LE' });
    expect(await reconcileFileChange(path)).toBe(outcome);
    const state = useEditorStore.getState();
    expect(state.tabs[0]).toMatchObject({ encoding: 'UTF-16LE', modified: dirty, content });
    expect(state.tabRenderList[0]).toMatchObject({ encoding: 'UTF-16LE', modified: dirty });
    expect(state.tabsRevision).toBe(before.tabsRevision);
    expect(state.tabs[0].contentRevision).toBe(before.tabs[0].contentRevision);
    expect(getBuffer(path)).toBe(editor);
    expect(state.externalFileConflicts.size).toBe(0);
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('自动保存核对磁盘后沿用新编码，保留写入期间的后续输入', async () => {
    const entered = deferred();
    const reply = deferred();
    setBuffer(path, '第一版');
    useEditorStore.getState().markTabDirty(path);
    invoke.mockResolvedValueOnce({ success: true, content: 'base', encoding: 'UTF-16BE' });
    invoke.mockImplementationOnce(() => {
      entered.resolve();
      return reply.promise;
    });
    const save = saveExistingFile(path, '旧的定时快照', undefined, path, 0);
    await entered.promise;
    setBuffer(path, '第二版');
    reply.resolve({ success: true });
    expect(await save).toMatchObject({ success: true });
    expect(invoke).toHaveBeenCalledWith('save_file', {
      filePath: path,
      content: '第一版',
      encoding: 'UTF-16BE',
    });
    expect(useEditorStore.getState().tabs[0]).toMatchObject({
      content: '第一版',
      encoding: 'UTF-16BE',
      modified: true,
    });
    expect(getBuffer(path)).toBe('第二版');
  });

  it.each([
    ['CP936', 'CP936'],
    ['UTF-8-BOM', 'UTF-8'],
    ['UTF-16LE', 'UTF-8'],
  ])(
    '纯 ASCII 字节无法区分本机编码和 UTF-8，但可识别 BOM 被移除（%s）',
    async (original, expected) => {
      useEditorStore.getState().replaceTabContent(path, { encoding: original });
      const disk = { success: true, content: 'base', encoding: 'UTF-8' };
      invoke.mockResolvedValueOnce(disk);
      expect(await reconcileFileChange(path)).toBe('unchanged');
      expect(useEditorStore.getState().getActiveTab().encoding).toBe(expected);
      setBuffer(path, '下一次输入中文');
      invoke.mockResolvedValueOnce(disk);
      await saveExistingFile(path, '下一次输入中文', undefined, path);
      expect(invoke).toHaveBeenCalledWith('save_file', {
        filePath: path,
        content: '下一次输入中文',
        encoding: expected,
      });
    },
  );

  it('正文相同也执行明确请求的编码转换，只在写入成功后更新标签', async () => {
    const disk = { success: true, content: 'base', encoding: 'UTF-8-BOM' };
    invoke.mockResolvedValueOnce(disk).mockResolvedValueOnce({ success: false });
    /** 请求按 UTF-16LE 写入相同正文以校验编码转换。 */
    const convert = () => saveExistingFile(path, 'base', 'UTF-16LE', path);
    expect(await convert()).toMatchObject({ success: false });
    expect(useEditorStore.getState().tabs[0].encoding).toBe('UTF-8');
    invoke.mockResolvedValueOnce(disk);
    expect(await convert()).toMatchObject({ success: true });
    expect(invoke).toHaveBeenLastCalledWith('save_file', {
      filePath: path,
      content: 'base',
      encoding: 'UTF-16LE',
    });
    expect(useEditorStore.getState().getActiveTab().encoding).toBe('UTF-16LE');
    expect(useEditorStore.getState().tabRenderList[0].encoding).toBe('UTF-16LE');
  });

  it('外部冲突正文再次转码时更新冲突快照，不覆盖编辑器或磁盘', async () => {
    setBuffer(path, '本地');
    for (const encoding of ['UTF-8', 'UTF-16LE']) {
      invoke.mockResolvedValueOnce({ success: true, content: '外部', encoding });
      expect(await reconcileFileChange(path)).toBe('conflict');
      expect(useEditorStore.getState().externalFileConflicts.get(path)).toMatchObject({
        diskContent: '外部',
        encoding,
      });
    }
    expect(getBuffer(path)).toBe('本地');
    expect(useEditorStore.getState().tabs[0].encoding).toBe('UTF-8');
    expect(invoke.mock.calls.every(([command]) => command === 'read_file_content')).toBe(true);
  });

  it('keeps the live buffer untouched until a comparison replacement is saved', async () => {
    clearDiskBaselines();
    setBuffer(path, 'working copy');
    invoke.mockImplementationOnce(async () => ({ success: true, content: diskContent }));
    invoke.mockRejectedValueOnce(new Error('write failed'));
    /** 提交当前编辑内容以验证文件操作队列顺序。 */
    const save = () =>
      saveExistingFile(path, 'working copy', 'UTF-8', path, 0, { replacement: 'comparison draft' });
    await expect(save()).rejects.toThrow('write failed');
    expect(getBuffer(path)).toBe('working copy');
    expect(diskContent).toBe('base');
    await expect(save()).resolves.toMatchObject({
      success: true,
      savedContent: 'comparison draft',
    });
    expect(getBuffer(path)).toBe('comparison draft');
    expect(diskContent).toBe('comparison draft');
  });

  it.each(['binary', 'too-large', 'invalid-encoding', 'unreadable', 'not-file'])(
    'preserves the buffer and baseline when disk becomes %s, then resumes after recovery',
    async (kind) => {
      setBuffer(path, 'my unsaved edits');
      invoke.mockRejectedValueOnce({ kind, message: 'blocked disk' });
      expect(await reconcileFileChange(path)).toBe('blocked');
      expect(getBuffer(path)).toBe('my unsaved edits');
      expect(getDiskBaseline(path).content).toBe('base');
      expect(useEditorStore.getState().externalFileConflicts.get(path)).toMatchObject({
        kind: 'blocked',
        blockedReason: kind,
      });
      expect(useEditorStore.getState().externalFileConflicts.get(path)).not.toHaveProperty(
        'diskContent',
      );
      invoke.mockRejectedValueOnce({ kind, message: 'blocked disk' });
      expect(await saveExistingFile(path)).toMatchObject({ success: false, conflict: true });
      expect(invoke.mock.calls.some(([command]) => command === 'save_file')).toBe(false);
      expect(await saveExistingFile(path)).toMatchObject({ success: true });
      expect(diskContent).toBe('my unsaved edits');
      expect(useEditorStore.getState().externalFileConflicts.get(path)).toBeUndefined();
    },
  );

  it('keeps unresolved changes for different tabs independently', async () => {
    const other = 'C:\\notes\\other.js';
    useEditorStore.getState().openFile({ path: other, name: 'other.js', content: 'base' });
    rememberDiskBaseline(other, 'base');
    setBuffer(path, 'first unsaved');
    setBuffer(other, 'other unsaved');
    diskContent = 'disk edit';
    expect(await reconcileFileChange(path)).toBe('conflict');
    expect(await reconcileFileChange(other)).toBe('conflict');
    const conflicts = useEditorStore.getState().externalFileConflicts;
    expect(conflicts.get(path)?.diskContent).toBe('disk edit');
    expect(conflicts.get(other)?.diskContent).toBe('disk edit');
    expect(await restoreExternalDisk(conflicts.get(path))).toBe(true);
    expect(useEditorStore.getState().externalFileConflicts.get(other)).toBe(conflicts.get(other));
    useEditorStore.getState().closeTab(other);
    expect(useEditorStore.getState().externalFileConflicts.size).toBe(0);
  });

  it('does not read files after their editor tab has closed', async () => {
    useEditorStore.setState({ tabs: [], tabRenderList: [] });
    expect(await reconcileFileChange(path)).toBe('superseded');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('flushes a delayed editor before writing and clears dirty state for that exact snapshot', async () => {
    const stop = registerEditorBufferFlusher(
      () => path,
      () => {
        setBuffer(path, 'latest editor text');
        useEditorStore.getState().markTabDirty(path);
      },
    );
    try {
      expect(await saveExistingFile(path, 'old buffer', 'UTF-8', path)).toMatchObject({
        success: true,
        savedContent: 'latest editor text',
      });
      expect(diskContent).toBe('latest editor text');
      expect(useEditorStore.getState().tabRenderList[0].modified).toBe(false);
      expect(useEditorStore.getState().tabs[0].content).toBe(diskContent);
      expect(getDiskBaseline(path).content).toBe(diskContent);
      expect(await reconcileFileChange(path)).toBe('unchanged');
      expect(useEditorStore.getState().externalFileConflicts.get(path)).toBeUndefined();
    } finally {
      stop();
    }
  });
  it('skips a previously scheduled autosave while IME is composing, then saves the committed buffer', async () => {
    setLocalFileComposing(true);
    expect(await saveExistingFile(path, 'unfinished', 'UTF-8', path)).toMatchObject({
      superseded: true,
      composing: true,
    });
    expect(invoke).not.toHaveBeenCalled();
    setBuffer(path, '中文');
    setLocalFileComposing(false);
    expect(await saveExistingFile(path, 'unfinished', 'UTF-8', path)).toMatchObject({
      savedContent: '中文',
    });
    expect(diskContent).toBe('中文');
  });

  it('等待磁盘核对时取消自动保存，跳过写入且保留编辑内容', async () => {
    setBuffer(path, '本地修改');
    const controller = new AbortController();
    const reading = deferred();
    const disk = deferred();
    invoke.mockImplementationOnce(() => {
      reading.resolve();
      return disk.promise;
    });
    const save = saveExistingFile(path, '本地修改', undefined, path, 0, {
      signal: controller.signal,
    });
    await reading.promise;
    controller.abort();
    disk.resolve({ success: true, content: 'base' });
    expect(await save).toMatchObject({ success: false, superseded: true });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(getBuffer(path)).toBe('本地修改');
    expect(diskContent).toBe('base');
  });

  it('写入后迟到的自动保存回执不能标记同路径的新标签或清除新冲突', async () => {
    const controller = new AbortController();
    const entered = deferred();
    const reply = deferred();
    setBuffer(path, '正在写入');
    invoke.mockImplementation(async (command, args) => {
      if (command === 'read_file_content') return { success: true, content: diskContent };
      diskContent = args.content;
      entered.resolve();
      return reply.promise;
    });
    const save = saveExistingFile(path, '正在写入', undefined, path, 0, {
      signal: controller.signal,
    });
    await entered.promise;
    controller.abort();
    useEditorStore.getState().closeTabs([path]);
    useEditorStore.getState().openFile({ path, name: 'code.js', content: '重新打开' });
    const conflict = { tabId: path, path, kind: 'modified', diskContent: '外部版本' };
    useEditorStore.getState().setExternalFileConflict(conflict);
    reply.resolve({ success: true });
    expect(await save).toMatchObject({ success: true, superseded: true });
    expect(useEditorStore.getState().tabs[0]).toMatchObject({
      content: '重新打开',
      modified: false,
    });
    expect(useEditorStore.getState().externalFileConflicts.get(path)).toMatchObject(conflict);
    expect(getDiskBaseline(path).content).toBe('正在写入');
  });

  it('waits for our write acknowledgement before checking a watcher event during continued typing', async () => {
    setBuffer(path, 'first word');
    const entered = deferred();
    const acknowledged = deferred();
    invoke.mockImplementation(async (command, args) => {
      if (command === 'read_file_content') return { success: true, content: diskContent };
      diskContent = args.content;
      entered.resolve();
      await acknowledged.promise;
      return { success: true };
    });
    const save = saveExistingFile(path, 'first word', 'UTF-8', path);
    await entered.promise;
    setBuffer(path, 'first word next');
    const watcher = reconcileFileChange(path);
    acknowledged.resolve();
    await save;
    expect(await watcher).toBe('unchanged');
    expect(useEditorStore.getState().externalFileConflicts.get(path)).toBeUndefined();
    expect(getDiskBaseline(path).content).toBe('first word');
    expect(useEditorStore.getState().tabs[0]).toMatchObject({
      content: 'first word',
      modified: true,
    });
    expect(getBuffer(path)).toBe('first word next');
  });

  it('serializes queued autosaves and uses the current buffer instead of an old debounced snapshot', async () => {
    setBuffer(path, 'newest text');
    const manual = saveExistingFile(path, 'newest text', 'UTF-8', path);
    const staleAutoSave = saveExistingFile(path, 'old text', 'UTF-8', path);
    await manual;
    expect(await staleAutoSave).toMatchObject({ success: true, savedContent: 'newest text' });
    expect(diskContent).toBe('newest text');
    expect(invoke.mock.calls.filter(([cmd]) => cmd === 'save_file')).toHaveLength(1);
    expect(useEditorStore.getState().externalFileConflicts.get(path)).toBeUndefined();
  });

  it('also coordinates writes from save-as/sync using the common native file API', async () => {
    const entered = deferred();
    const acknowledged = deferred();
    invoke.mockImplementation(async (command, args) => {
      if (command === 'read_file_content') return { success: true, content: diskContent };
      diskContent = args.content;
      entered.resolve();
      await acknowledged.promise;
      return { success: true };
    });
    const save = saveFile(path, 'written snapshot', 'UTF-8');
    await entered.promise;
    setBuffer(path, 'subsequent typing');
    const watcher = reconcileFileChange(path);
    acknowledged.resolve();
    await save;
    expect(await watcher).toBe('unchanged');
    expect(useEditorStore.getState().externalFileConflicts.get(path)).toBeUndefined();
  });

  it('rechecks the baseline if the user acknowledges a version while an async read is pending', async () => {
    const entered = deferred();
    const read = deferred();
    diskContent = 'external';
    setBuffer(path, 'my edits');
    invoke.mockImplementationOnce(async () => {
      entered.resolve();
      return read.promise;
    });
    const watcher = reconcileFileChange(path);
    await entered.promise;
    rememberDiskBaseline(path, 'acknowledged version');
    diskContent = 'acknowledged version';
    read.resolve({ success: true, content: 'external' });
    expect(await watcher).toBe('unchanged');
    expect(getDiskBaseline(path).content).toBe('acknowledged version');
    expect(useEditorStore.getState().externalFileConflicts.get(path)).toBeUndefined();
  });

  it('uses edits made during the disk read instead of reloading over them', async () => {
    diskContent = 'external';
    const entered = deferred();
    const read = deferred();
    invoke.mockImplementationOnce(async () => {
      entered.resolve();
      return read.promise;
    });
    const watcher = reconcileFileChange(path);
    await entered.promise;
    setBuffer(path, 'IME committed word');
    read.resolve({ success: true, content: diskContent });
    expect(await watcher).toBe('conflict');
    expect(getBuffer(path)).toBe('IME committed word');
  });

  it('blocks writing a genuine external conflict and preserves both versions', async () => {
    diskContent = 'external';
    setBuffer(path, 'my edits');
    expect(await saveExistingFile(path, 'my edits', 'UTF-8', path)).toMatchObject({
      conflict: true,
      success: false,
    });
    expect(diskContent).toBe('external');
    expect(getBuffer(path)).toBe('my edits');
    expect(getDiskBaseline(path).content).toBe('base');
    expect(useEditorStore.getState().externalFileConflicts.get(path)).toMatchObject({
      diskContent: 'external',
    });
    expect(invoke.mock.calls.every(([cmd]) => cmd !== 'save_file')).toBe(true);
  });

  it('reloads a real external-only change and clears an obsolete conflict', async () => {
    diskContent = 'external';
    useEditorStore.getState().setExternalFileConflict({ path, diskContent: 'previous' });
    expect(await reconcileFileChange(path)).toBe('external-only');
    expect(getBuffer(path)).toBe('external');
    expect(useEditorStore.getState().externalFileConflicts.get(path)).toBeUndefined();
  });

  it('checks unpublished editor changes before choosing whether to reload', async () => {
    const stop = registerEditorBufferFlusher(
      () => path,
      () => setBuffer(path, 'unpublished edit'),
    );
    try {
      diskContent = 'external';
      expect(await reconcileFileChange(path)).toBe('conflict');
      expect(getBuffer(path)).toBe('unpublished edit');
    } finally {
      stop();
    }
  });

  it('restores the latest readable disk version instead of the reviewed snapshot', async () => {
    diskContent = 'first external version';
    setBuffer(path, 'unsaved edits');
    expect(await reconcileFileChange(path)).toBe('conflict');
    const externalFileConflict = useEditorStore.getState().externalFileConflicts.get(path);
    diskContent = 'latest external version';
    expect(await reconcileFileChange(path)).toBe('conflict');
    expect(await restoreExternalDisk(externalFileConflict)).toBe(true);
    expect(getBuffer(path)).toBe(diskContent);
    expect(getDiskBaseline(path).content).toBe(diskContent);
    expect(useEditorStore.getState().tabs[0]).toMatchObject({
      content: diskContent,
      modified: false,
    });
    expect(useEditorStore.getState().externalFileConflicts.get(path)).toBeUndefined();
  });

  it('ignores an autosave queued before the same tab received recovered content', async () => {
    useEditorStore
      .getState()
      .restoreRecoveredTab({ path, tabId: path, content: 'recovered unsaved draft' });
    expect(await saveExistingFile(path, undefined, undefined, path, 0)).toMatchObject({
      superseded: true,
    });
    expect(invoke).not.toHaveBeenCalled();
    expect(getBuffer(path)).toBe('recovered unsaved draft');
    expect(diskContent).toBe('base');
  });

  it('updates a background tab during sustained writes and delivers the final version', async () => {
    vi.useFakeTimers();
    const observer = createFileChangeObserver();
    observers.push(observer);
    const other = 'C:\\notes\\foreground.js';
    useEditorStore
      .getState()
      .openFile({ path: other, name: 'foreground.js', content: 'foreground' });
    for (let index = 1; index <= 10; index++) {
      diskContent = `version ${index}`;
      observer({ path, kind: 'modified' });
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(getBuffer(path)).toBe('version 8');
    await vi.advanceTimersByTimeAsync(100);
    expect(getBuffer(path)).toBe('version 10');
    expect(useEditorStore.getState().getActiveTab()).toMatchObject({
      id: other,
      content: 'foreground',
    });
    clearBuffer(other);
  });

  it('does not republish unchanged clean tabs during focus checks', async () => {
    const { tabs, tabRenderList } = useEditorStore.getState();
    expect(await reconcileFileChange(path)).toBe('unchanged');
    expect(useEditorStore.getState().tabs).toBe(tabs);
    expect(useEditorStore.getState().tabRenderList).toBe(tabRenderList);
  });

  it('reads current disk content for delayed events from earlier saves', async () => {
    setBuffer(path, 'first');
    await saveExistingFile(path, 'first', 'UTF-8', path);
    setBuffer(path, 'second');
    await saveExistingFile(path, 'second', 'UTF-8', path);
    setBuffer(path, 'third, still editing');
    vi.useFakeTimers();
    const observer = createFileChangeObserver({ delay: 10 });
    observers.push(observer);
    observer({ path, kind: 'modified', modifiedAt: 1, size: 5 });
    await vi.advanceTimersByTimeAsync(10);
    expect(getDiskBaseline(path).content).toBe('second');
    expect(getBuffer(path)).toBe('third, still editing');
    expect(useEditorStore.getState().externalFileConflicts.get(path)).toBeUndefined();
  });

  it('does not acknowledge a failed write, and releases the queue for a retry', async () => {
    setBuffer(path, 'my edits');
    invoke.mockImplementationOnce(async () => ({ success: true, content: diskContent }));
    invoke.mockRejectedValueOnce(new Error('write failed'));
    await expect(saveExistingFile(path, 'my edits', 'UTF-8', path)).rejects.toThrow('write failed');
    expect(getDiskBaseline(path).content).toBe('base');
    expect(diskContent).toBe('base');
    expect(await saveExistingFile(path, 'my edits', 'UTF-8', path)).toMatchObject({
      success: true,
    });
    expect(diskContent).toBe('my edits');
  });

  it('does not report the temporary missing-file gap in an atomic replacement', async () => {
    vi.useFakeTimers();
    const observer = createFileChangeObserver({ delay: 10 });
    observers.push(observer);
    diskContent = null;
    observer({ path, kind: 'removed' });
    await vi.advanceTimersByTimeAsync(10);
    expect(useEditorStore.getState().externalFileConflicts.get(path)).toBeUndefined();
    diskContent = 'base';
    observer({ path, kind: 'renamed' });
    await vi.advanceTimersByTimeAsync(30);
    expect(useEditorStore.getState().externalFileConflicts.get(path)).toBeUndefined();
  });

  it('reports a deletion only after a second disk check confirms it', async () => {
    vi.useFakeTimers();
    const observer = createFileChangeObserver({ delay: 10 });
    observers.push(observer);
    diskContent = null;
    observer({ path, kind: 'removed' });
    await vi.advanceTimersByTimeAsync(10);
    expect(useEditorStore.getState().externalFileConflicts.get(path)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(10);
    expect(useEditorStore.getState().externalFileConflicts.get(path)).toMatchObject({
      kind: 'removed',
      path,
    });
  });

  it('does not deliver a pending conflict after the observer is disposed', async () => {
    vi.useFakeTimers();
    const observer = createFileChangeObserver({ delay: 10 });
    diskContent = 'external';
    setBuffer(path, 'my edits');
    observer({ path });
    observer.dispose();
    await vi.advanceTimersByTimeAsync(30);
    expect(useEditorStore.getState().externalFileConflicts.get(path)).toBeUndefined();
  });

  it('defers external reloads during IME composition and protects the committed word', async () => {
    vi.useFakeTimers();
    let composing = true;
    const observer = createFileChangeObserver({
      delay: 10,
      /** 由用例控制输入法是否仍处于组合状态。 */
      isComposing: () => composing,
    });
    observers.push(observer);
    diskContent = 'external';
    observer({ path });
    await vi.advanceTimersByTimeAsync(30);
    expect(getBuffer(path)).toBe('base');
    expect(invoke).not.toHaveBeenCalled();
    setBuffer(path, '中文');
    composing = false;
    await vi.advanceTimersByTimeAsync(10);
    expect(getBuffer(path)).toBe('中文');
    expect(useEditorStore.getState().externalFileConflicts.get(path)).toMatchObject({
      diskContent: 'external',
    });
  });
});
