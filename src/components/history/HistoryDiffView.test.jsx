import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { webcrypto } from 'node:crypto';
import useEditorStore from '@store/useEditorStore';
import useHistoryStore from '@store/useHistoryStore';
import HistoryDiffView from './HistoryDiffView';
import GitFileTimeline from './GitFileTimeline';

globalThis.React = React;
const mock = vi.hoisted(() => ({
  execute: vi.fn(), save: vi.fn(), invoke: vi.fn(), openFile: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mock.invoke }));
vi.mock('@utils/pluginBus', () => ({
  executePluginCommand: mock.execute,
  sendToPlugin: vi.fn(),
  broadcastToPlugins: vi.fn(),
}));
vi.mock('@hooks/useFileManager', () => ({
  /** 提供用例所需的文件操作替身，隔离真实文件管理器。 */
  useFileManager: () => ({ saveTab: mock.save, openFileFromPath: mock.openFile }),
}));
vi.mock('monaco-editor', () => ({ editor: {} }));
vi.mock('@utils/monacoShiki', () => ({
  /** 跳过真实语法资源下载，模拟着色器初始化完成。 */
  initMonacoShiki: () => new Promise(() => {}),
  /** 为测试编辑器提供稳定的 Monaco 主题名。 */
  getMonacoThemeName: () => '',
}));
vi.mock('@utils/tauriApi', () => ({
  historyCapture: vi.fn(),
  // 对比右侧会尝试从磁盘刷新；失败时保留对比快照，测试保持确定性。
  readFileContent: vi.fn(async () => ({ success: false })),
  writeFileContent: vi.fn(async () => {}),
  onFileChanged: vi.fn(async () => () => {}),
}));
vi.mock('@components/moki/MokiStatusEmpty', () => ({
  /** 在用例中省略 MokiStatusEmpty 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
}));
vi.mock('react-i18next', async (importOriginal) => {
  /** 以稳定的翻译键或测试文案标识界面元素。 */
  const t = (key) => key;
  return {
    ...(await importOriginal()),
    /** 为测试组件提供不依赖语言包的翻译入口。 */
    useTranslation: () => ({ t }),
  };
});
const actions = [
  ['local', '使用本地'],
  ['remote', '使用云端'],
  ['merged', '应用修改'],
].map(([choice, title]) => ({ id: choice, title, command: 'example.resolve', args: { choice } }));
afterEach(() => {
  cleanup();
  useHistoryStore.getState().clearDiff();
  useEditorStore.setState({ tabs: [], tabRenderList: [], activeTabId: null });
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
/** 准备历史版本和当前文档的比较状态。 */
function prepare() {
  vi.stubGlobal('crypto', webcrypto);
  useEditorStore.setState({
    tabs: [{ id: 'doc', path: '/notes/a.md', name: 'a.md', content: 'local', modified: false }],
    tabRenderList: [],
    activeTabId: 'doc',
  });
  useHistoryStore.getState().setDiff({
    pluginId: 'example.provider',
    tabId: 'doc',
    timestamp: 1,
    content: 'reference',
    label: 'Comparison',
    actions,
  });
  return render(<HistoryDiffView />);
}
for (const action of actions)
  it(`waits for plugin acknowledgement before closing ${action.title}`, async () => {
    let finish;
    mock.execute.mockImplementation(() => new Promise((resolve) => { (finish = resolve); }));
    prepare();
    expect(
      screen
        .getAllByRole('button')
        .map((node) => node.textContent)
        .filter((text) => ['使用本地', '使用云端', '应用修改'].includes(text)),
    ).toEqual(['使用本地', '使用云端', '应用修改']);
    fireEvent.click(screen.getByRole('button', { name: action.title }));
    await waitFor(() => expect(mock.execute).toHaveBeenCalled());
    expect(mock.execute).toHaveBeenCalledWith(
      'example.provider',
      'example.resolve',
      expect.objectContaining({
        choice: action.args.choice,
        document: expect.objectContaining({ id: 'doc', content: 'local' }),
      }),
    );
    expect(useHistoryStore.getState().diff).not.toBeNull();
    finish({ resolved: true });
    await waitFor(() => expect(useHistoryStore.getState().diff).toBeNull());
  });
it('keeps the comparison open and surfaces a failed plugin command', async () => {
  mock.execute.mockRejectedValue(new Error('Database offline'));
  prepare();
  fireEvent.click(screen.getByRole('button', { name: '使用本地' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Database offline');
  expect(useHistoryStore.getState().diff).not.toBeNull();
});

it('opens a standalone comparison without an editor tab or history restore actions', () => {
  useHistoryStore.getState().setDiff({
    tabId: null,
    timestamp: 2,
    content: 'left',
    external: {
      modified: 'right',
      originalName: 'before.md',
      modifiedName: 'after.md',
      originalPath: '/notes/before.md',
      modifiedPath: '/notes/after.md',
    },
  });
  render(<HistoryDiffView />);
  expect(screen.getByText('before.md')).toBeVisible();
  expect(screen.getByText('after.md')).toBeVisible();
  // 右上角不再有预览切换按钮（左下角已有模式切换）；外部对比改为可编辑 + 撤销更改。
  expect(screen.getByRole('button', { name: 'workspaceDiff.revertChanges' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'history.restore' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'history.closeDiff' }));
  expect(useHistoryStore.getState().diff).toBeNull();
  expect(mock.openFile).toHaveBeenCalledWith('/notes/after.md', 'after.md');
  expect(mock.save).not.toHaveBeenCalled();
});

it('opens independent recovery tabs and uses the comparison actions for the active draft', () => {
  const history = useHistoryStore.getState();
  const first = history.openFileComparison('source', 'disk', {
    recoveryId: 'first', originalPath: '/draft.md', modifiedPath: '/draft.md',
    modifiedName: 'draft.md', modified: 'draft',
  }, 'Recovery');
  const second = history.openFileComparison('source', 'disk', {
    recoveryId: 'second', originalPath: '/draft.md', modifiedPath: '/draft.md',
    modifiedName: 'draft.md', modified: 'other draft',
  }, 'Recovery');

  expect(useEditorStore.getState().tabs.map(({ id, name }) => [id, name])).toEqual([
    [first, 'draft.md'], [second, 'draft.md'],
  ]);
  expect(first).not.toBe(second);
  expect(useHistoryStore.getState().comparisonModes[first]).toBe('preview');

  const resolve = vi.fn();
  render(<HistoryDiffView onResolveRecovery={resolve} />);
  const close = screen.getByRole('button', { name: 'unsaved.discardDraft' });
  const check = screen.getByRole('button', { name: 'unsaved.restoreDraft' });
  expect(close.closest('header')).toBe(check.closest('header'));
  fireEvent.click(close);
  fireEvent.click(check);
  expect(resolve.mock.calls).toEqual([['second', false], ['second', true]]);
  expect(mock.save).not.toHaveBeenCalled();
  history.discardComparisons([first, second]);
});

it('closing a comparison activates the existing tab for its target without rereading the file', () => {
  vi.stubGlobal('crypto', webcrypto);
  const source = 'C:/notes/other.md';
  const target = 'C:/notes/after.md';
  useEditorStore.getState().openFile({ path: source, name: 'other.md', content: '' });
  useEditorStore.getState().openFile({ path: target, name: 'after.md', content: 'right' });
  useHistoryStore.getState().openFileComparison(source, 'left', {
    modified: 'right',
    originalPath: 'C:/notes/before.md',
    modifiedPath: 'c:\\NOTES\\after.md',
    modifiedName: 'after.md',
  });
  const comparison = useHistoryStore.getState().diff;
  render(<HistoryDiffView />);
  fireEvent.click(screen.getByRole('button', { name: 'history.closeDiff' }));
  expect(useEditorStore.getState().tabs.some((tab) => tab.id === comparison.tabId)).toBe(false);
  expect(useEditorStore.getState().activeTabId).toBe(target);
  expect(mock.openFile).not.toHaveBeenCalled();
});

it('replaces the comparison in place after the unopened target is read', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const editor = useEditorStore.getState();
  editor.openFile({ path: '/before.txt', name: 'before.txt', content: 'left' });
  useHistoryStore.getState().openFileComparison('/before.txt', 'left', {
    modified: 'stale snapshot',
    originalPath: '/before.txt',
    modifiedPath: '/after.txt',
    modifiedName: 'after.txt',
  });
  const comparison = useHistoryStore.getState().diff;
  editor.openFile({ path: '/neighbor.txt', name: 'neighbor.txt', content: 'neighbor' });
  editor.setActiveTab(comparison.tabId);
  let finishRead;
  mock.openFile.mockImplementationOnce((path, name, options) => new Promise((resolve) => {
    /** 释放阻塞的版本读取以验证过期结果处理。 */
    finishRead = () => resolve(editor.openFile({ path, name, content: 'current disk' }, options));
  }));
  render(<HistoryDiffView />);
  fireEvent.click(screen.getByRole('button', { name: 'history.closeDiff' }));
  expect(useEditorStore.getState().activeTabId).toBe(comparison.tabId);
  expect(useEditorStore.getState().tabs.map((tab) => tab.id))
    .toEqual(['/before.txt', comparison.tabId, '/neighbor.txt']);
  finishRead();
  await waitFor(() => expect(useHistoryStore.getState().diff).toBeNull());
  expect(useEditorStore.getState().tabs.map((tab) => tab.id))
    .toEqual(['/before.txt', '/after.txt', '/neighbor.txt']);
  expect(useEditorStore.getState().activeTabId).toBe('/after.txt');
  expect(useEditorStore.getState().getTabByPath('/after.txt').content).toBe('current disk');
});

it('switches the active comparison renderer even when another tab was last selected', () => {
  vi.stubGlobal('crypto', webcrypto);
  const editor = useEditorStore.getState();
  const history = useHistoryStore.getState();
  const external = { modified: 'Current', originalPath: '/old.md', modifiedPath: '/current.md' };
  history.openFileComparison(null, 'First version', { ...external, gitReference: 'first' });
  const first = useHistoryStore.getState().diff;
  editor.toggleEditPreview();
  expect(useHistoryStore.getState().viewMode).toBe('edit');
  history.openFileComparison(null, 'Second version', { ...external, gitReference: 'second' });
  const second = useHistoryStore.getState().diff;
  expect(useHistoryStore.getState().viewMode).toBe('preview');
  editor.setActiveTab(first.tabId);
  editor.toggleEditPreview();
  expect(useHistoryStore.getState()).toMatchObject({ diff: first, viewMode: 'preview' });
  editor.toggleEditPreview();
  history.activateComparison(second.tabId);
  expect(useHistoryStore.getState()).toMatchObject({ diff: second, viewMode: 'preview' });
  history.activateComparison(first.tabId);
  expect(useHistoryStore.getState()).toMatchObject({ diff: first, viewMode: 'edit' });
  useHistoryStore.getState().clearDiff(second);
});

it('opens a Git revision against the editable working copy at the current path', async () => {
  vi.stubGlobal('crypto', webcrypto);
  window.__TAURI_INTERNALS__ = {};
  useEditorStore.getState().openFile({ path: '/repo/new.md', name: 'new.md', content: 'Local' });
  mock.invoke.mockImplementation(async (command) => {
    if (command === 'git_file_history') return {
      root: '/repo',
      path: 'new.md',
      revisions: [{
        hash: '123456789', parent: '987654321', path: 'old.md', previousPath: 'older.md',
        subject: 'Original commit', author: 'Author', time: '2023-11-14T22:13:20Z',
      }],
    };
    if (command === 'git_compare_revisions') return { original: '', modified: 'Git reference' };
    if (command === 'git_workspace_read_worktree') return 'Local';
  });
  try {
    render(<GitFileTimeline />);
    await waitFor(() => expect(mock.invoke).toHaveBeenCalledWith(
      'git_file_history', expect.objectContaining({ file: '/repo/new.md' }),
    ));
    fireEvent.click(await screen.findByRole('button', { name: 'workspaceDiff.fileHistory' }));
    fireEvent.click(screen.getByRole('button', { name: /Original commit/ }));
    await waitFor(() => expect(useHistoryStore.getState().diff).toMatchObject({
      content: 'Git reference',
      external: {
        modified: 'Local',
        originalPath: '/repo/old.md',
        modifiedPath: '/repo/new.md',
        gitEdit: { path: 'new.md', layer: 'worktree', expectedMissing: false },
      },
    }));
  } finally {
    delete window.__TAURI_INTERNALS__;
  }
});

it('keeps the Git revert in the draft until apply and writes the selected Git layer', async () => {
  mock.invoke.mockResolvedValue(undefined);
  useHistoryStore.getState().setDiff({
    tabId: null,
    timestamp: 3,
    content: 'before',
    external: {
      modified: 'after',
      modifiedName: 'note.txt',
      modifiedPath: '/repo/note.txt',
      repository: '/repo',
      gitEdit: { gitPath: '', path: 'note.txt', layer: 'index', expectedMissing: false },
    },
  });
  render(<HistoryDiffView />);
  const revert = screen.getByRole('button', { name: 'workspaceDiff.revertChanges' });
  const apply = screen.getByRole('button', { name: 'history.applyChanges' });
  fireEvent.click(revert);
  expect(apply).toBeEnabled();
  expect(mock.invoke).not.toHaveBeenCalled();
  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true });
  expect(apply).toBeDisabled();
  fireEvent.click(revert);
  fireEvent.click(apply);
  await waitFor(() => expect(useHistoryStore.getState().diff).toBeNull());
  expect(mock.invoke).toHaveBeenCalledWith('git_workspace_apply', expect.objectContaining({
    directory: '/repo', layer: 'index', expected: 'after', content: 'before',
  }));
});

it('keeps the current comparison registered during close and ignores stale completions after reuse', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const history = useHistoryStore.getState();
  const external = { originalPath: '/old.png', modifiedPath: '/new.png', imageComparison: {} };
  const id = history.openFileComparison(null, '', external);
  const first = useHistoryStore.getState().diff;
  const missing = [];
  const stop = useHistoryStore.subscribe((state) => {
    const tab = useEditorStore.getState().getActiveTab();
    if (tab?.builtin === 'diff' && !state.comparisons[tab.id]) missing.push(tab.id);
  });
  try {
    expect(history.openFileComparison(id, '', external)).toBe(id);
    const latest = useHistoryStore.getState().diff;
    history.clearDiff(first);
    expect(useHistoryStore.getState().comparisons[id]).toBe(latest);
    history.closeComparison(latest, mock.openFile);
    expect(mock.openFile).not.toHaveBeenCalled();
    expect(useEditorStore.getState().activeTabId).toBeNull();
    expect(useHistoryStore.getState().comparisons[id]).toBeUndefined();
    const draft = { recoveryId: 'reopen', modifiedName: 'reopen.md' };
    const recovery = history.openFileComparison(null, 'old', draft);
    useEditorStore.getState().closeTab(recovery);
    history.openFileComparison(null, 'new', draft);
    await Promise.resolve();
    expect(useHistoryStore.getState().comparisons[recovery]?.content).toBe('new');
    expect(missing).toEqual([]);
  } finally {
    stop();
  }
});
