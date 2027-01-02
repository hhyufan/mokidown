import { beforeEach, afterEach, expect, it, vi } from 'vitest';

const disk = vi.hoisted(() => ({ read: vi.fn(), watch: vi.fn() }));
vi.mock('@utils/tauriApi', () => ({ readFileContent: disk.read, startFileWatching: disk.watch,
  /** 在模拟文件系统中区分 Android 授权地址和普通路径。 */
  isSafUri: (path) => path.startsWith('content://'), historyCapture: vi.fn().mockResolvedValue(undefined) }));


let stop;
let useEditorStore, getBuffer, getDocumentViewState, setDocumentViewState, registerDocumentViewState;
beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  localStorage.clear();
  ({ default: useEditorStore } = await import('@store/useEditorStore'));
  ({ getBuffer } = await import('@utils/editorBuffer'));
  ({ getDocumentViewState, setDocumentViewState, registerDocumentViewState } = await import('@utils/documentViewState'));
  useEditorStore.setState({ tabs: [], tabRenderList: [], activeTabId: null });
  disk.read.mockReset();
  disk.read.mockImplementation(async (path) => ({ success: path !== '/missing.md', content: `disk:${path}` }));
  disk.watch.mockResolvedValue(true);
});
afterEach(() => { stop?.(); stop = null; vi.useRealTimers(); });
/** 写入用于启动恢复的测试会话。 */
const save = (tabs, activeTabId, views = {}) => localStorage.setItem('mokidown-session', JSON.stringify({ version: 1, tabs, activeTabId, views }));
/** 构造包含文件元数据的会话标签。 */
const tab = (path) => ({ id: path, path, name: path.slice(1), ext: 'md' });

it('restores order, current tab and view state while skipping missing files and rereading disk', async () => {
  save([tab('/a.md'), tab('/missing.md'), tab('/b.md')], '/b.md', { '/b.md': { monaco: { cursorState: ['saved'] } } });
  const session = await import('./editorSession');
  expect(session.restoreEditorSession()).toBe(session.restoreEditorSession());
  await session.restoreEditorSession();
  const state = useEditorStore.getState();
  expect(state.tabs.map((tab) => tab.id)).toEqual(['/a.md', '/b.md']);
  expect(state.tabRenderList.map((tab) => tab.id)).toEqual(['/a.md', '/b.md']);
  expect(state.activeTabId).toBe('/b.md');
  expect(getBuffer('/a.md')).toBe('disk:/a.md');
  const views = await import('@utils/documentViewState');
  expect(views.getDocumentViewState('/b.md', 'monaco')).toEqual({ cursorState: ['saved'] });
  expect(disk.read).toHaveBeenCalledTimes(3);
});

it('reuses the active read slot and publishes all tabs together in saved order', async () => {
  const tabs = Array.from({ length: 24 }, (_, index) => tab(`/file-${index}.md`));
  const active = tabs[15];
  save(tabs, active.id);
  let running = 0;
  let peak = 0;
  disk.read.mockImplementation((path) => new Promise((resolve) => {
    running++;
    peak = Math.max(peak, running);
    setTimeout(() => {
      running--;
      resolve({ success: true, content: path });
    }, 10);
  }));

  const { restoreEditorSession } = await import('./editorSession');
  const start = Date.now();
  const restore = restoreEditorSession().then(() => Date.now() - start);
  expect(disk.read.mock.calls.map(([path]) => path)).toEqual([
    active.path, tabs[0].path, tabs[1].path, tabs[2].path,
  ]);
  // 受控时钟下，24 个文件应分 6 批读完，期间不向界面发布残缺的标签栏。
  await vi.advanceTimersByTimeAsync(59);
  expect(useEditorStore.getState().tabs).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(200);
  expect(await restore).toBe(60);
  expect(peak).toBe(4);
  expect(disk.read).toHaveBeenCalledTimes(tabs.length);
  const state = useEditorStore.getState();
  expect(state.tabs.map((item) => item.id)).toEqual(tabs.map((item) => item.id));
  expect(state.activeTabId).toBe(active.id);
});

it('keeps a valid editor selected when settings and a missing document were open', async () => {
  localStorage.setItem('mokidown-session', JSON.stringify({
    version: 1, tabs: [tab('/a.md'), tab('/missing.md')], activeTabId: '/missing.md',
    settingsOpen: true, settingsActive: false,
  }));
  const session = await import('./editorSession');
  await session.restoreEditorSession();
  expect(useEditorStore.getState().activeTabId).toBe('/a.md');
  useEditorStore.getState().setActiveTab('/missing.md');
  expect(useEditorStore.getState().activeTabId).toBe('/a.md');
});

it('skips blocked clean files while preserving legacy unsaved text without watching the blocked path', async () => {
  save([tab('/binary.md'), { ...tab('/draft.md'), modified: true, content: 'unsaved text' }, tab('/normal.md')], '/normal.md');
  disk.watch.mockClear();
  window.__TAURI_INTERNALS__ = {};
  disk.read.mockImplementation(async (path) => path === '/normal.md'
    ? { success: true, content: 'normal' } : { success: false, blockedReason: 'binary' });
  try {
    const session = await import('./editorSession');
    await session.restoreEditorSession();
    expect(useEditorStore.getState().tabs.map((tab) => tab.path)).toEqual(['/draft.md', '/normal.md']);
    expect(getBuffer('/draft.md')).toBe('unsaved text');
    expect(disk.watch.mock.calls).toEqual([['/normal.md']]);
  } finally { delete window.__TAURI_INTERNALS__; }
});

it('cannot overwrite the previous snapshot before asynchronous restoration completes', async () => {
  save([tab('/a.md')], '/a.md');
  let complete;
  disk.read.mockReturnValue(new Promise((resolve) => { complete = resolve; }));
  const session = await import('./editorSession');
  const pending = session.restoreEditorSession();
  session.flushEditorSession();
  expect(JSON.parse(localStorage.getItem('mokidown-session')).tabs).toHaveLength(1);
  // 文件读取期间手动打开的标签应保留焦点。
  useEditorStore.getState().openFile({ path: '/new.md', name: 'new.md', content: 'new' });
  complete({ success: true, content: 'read' });
  await pending;
  expect(useEditorStore.getState().activeTabId).toBe('/new.md');
});

it('persists structural changes immediately and coalesces view changes without document bodies', async () => {
  const session = await import('./editorSession');
  await session.restoreEditorSession();
  const views = await import('@utils/documentViewState');
  stop = session.startEditorSessionTracking();
  useEditorStore.getState().openFile({ path: '/a.md', name: 'a.md', content: 'LARGE CONTENT'.repeat(10000) });
  let saved = JSON.parse(localStorage.getItem('mokidown-session'));
  expect(saved.tabs.map((tab) => tab.id)).toEqual(['/a.md']);
  expect(saved.tabs[0]).not.toHaveProperty('content');
  for (let i = 1; i <= 50; i++) views.setDocumentViewState('/a.md', 'preview', { top: i });
  await vi.advanceTimersByTimeAsync(700);
  saved = JSON.parse(localStorage.getItem('mokidown-session'));
  expect(saved.views['/a.md'].preview.top).toBe(50);
  useEditorStore.getState().closeTab('/a.md');
  expect(JSON.parse(localStorage.getItem('mokidown-session')).tabs).toEqual([]);
});

it('omits the temporary tour tab until the user edits it and keeps the original selection', async () => {
  save([tab('/a.md'), tab('/b.md')], '/a.md');
  const session = await import('./editorSession');
  await session.restoreEditorSession();
  stop = session.startEditorSessionTracking();
  const editor = useEditorStore.getState();
  const id = editor.createUntitledTab({ name: 'Tour.md', content: 'demo' }, { tour: true });
  let saved = JSON.parse(localStorage.getItem('mokidown-session'));
  expect(saved.tabs.map((item) => item.id)).toEqual(['/a.md', '/b.md']);
  expect(saved.activeTabId).toBe('/a.md');

  editor.createUntitledTab({ name: 'Reading list.md', content: 'books' }, { tour: true });
  session.flushEditorSession();
  saved = JSON.parse(localStorage.getItem('mokidown-session'));
  expect(saved.tabs.map((item) => item.id)).toEqual(['/a.md', '/b.md']);
  expect(saved.activeTabId).toBe('/a.md');
  editor.setActiveTab(id);

  const { setBuffer } = await import('@utils/editorBuffer');
  setBuffer(id, 'user draft');
  editor.markTabDirty(id);
  session.flushEditorSession();
  saved = JSON.parse(localStorage.getItem('mokidown-session'));
  expect(saved.activeTabId).toBe(id);
  expect(saved.tabs.at(-1)).toMatchObject({ id, name: 'Tour.md', path: '' });
  expect(saved.tabs.at(-1)).not.toHaveProperty('tour');
  expect(saved.tabs.at(-1)).not.toHaveProperty('content');
});

it('recovery replaces a clean reopened tab instead of duplicating it', () => {
  useEditorStore.getState().openFile({ path: '/a.md', name: 'a.md', content: 'disk' });
  const id = useEditorStore.getState().restoreRecoveredTab({ tabId: '/a.md', path: '/a.md', content: 'draft' });
  expect(id).toBe('/a.md');
  expect(useEditorStore.getState().tabs).toHaveLength(1);
  expect(useEditorStore.getState().tabs[0]).toMatchObject({ content: 'disk', contentRevision: 1 });
  expect(useEditorStore.getState().getActiveTab()).toMatchObject({ content: 'draft', modified: true });
});

it('recovers a separate draft when the same file has a newer unsaved working copy', () => {
  const store = useEditorStore.getState();
  store.openFile({ path: '/a.md', name: 'a.md', content: 'disk' });
  store.markTabDirty('/a.md');
  const id = store.restoreRecoveredTab({ tabId: '/a.md', path: '/a.md', name: 'a.md', content: 'draft' });
  expect(id).not.toBe('/a.md');
  expect(useEditorStore.getState().getActiveTab()).toMatchObject({ path: '', content: 'draft', modified: true });
  expect(useEditorStore.getState().getTabByPath('/a.md')).toMatchObject({ content: 'disk', modified: true });
});

it('persists a reordered tab strip without changing the active document', async () => {
  const session = await import('./editorSession');
  await session.restoreEditorSession();
  stop = session.startEditorSessionTracking();
  useEditorStore.getState().openFile({ path: '/a.md', name: 'a.md', content: 'a' });
  useEditorStore.getState().openFile({ path: '/b.md', name: 'b.md', content: 'b' });
  useEditorStore.getState().reorderTabs('/b.md', '/a.md');
  const saved = JSON.parse(localStorage.getItem('mokidown-session'));
  expect(saved.tabs.map((tab) => tab.id)).toEqual(['/b.md', '/a.md']);
  expect(saved.activeTabId).toBe('/b.md');
});

it('captures a mounted view before renaming its tab', () => {
  const unregister = registerDocumentViewState('preview', () => '/a.md', () => ({ top: 123 }));
  useEditorStore.getState().openFile({ path: '/a.md', name: 'a.md', content: '' });
  setDocumentViewState('/a.md', 'preview', { top: 1 });
  useEditorStore.getState().updateTabPath('/a.md', '/b.md', 'b.md');
  expect(getDocumentViewState('/b.md', 'preview')).toEqual({ top: 123 });
  unregister();
});

it('restores legacy untitled identities and creates new drafts with the current localized name', async () => {
  save([{ id: 'untitled-old', name: 'Untitled-8', path: '', ext: 'md' }], 'untitled-old');
  const session = await import('./editorSession');
  await session.restoreEditorSession();
  expect(useEditorStore.getState().activeTabId).toBe('untitled-old');
  useEditorStore.getState().createUntitledTab();
  const { untitledFileName } = await import('@utils/untitledFileName');
  expect(useEditorStore.getState().getActiveTab().name).toBe(untitledFileName());
});

it('refreshes a legacy saved tab from disk instead of retaining its stale snapshot', async () => {
  useEditorStore.getState().openFile({ path: '/a.md', name: 'a.md', content: 'stale' });
  localStorage.setItem('mokidown-editor', JSON.stringify({ state: {
    tabs: useEditorStore.getState().tabs, activeTabId: '/a.md',
  } }));
  const session = await import('./editorSession');
  await session.restoreEditorSession();
  expect(useEditorStore.getState().getActiveTab().content).toBe('disk:/a.md');
});
