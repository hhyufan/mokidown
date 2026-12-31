import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import FileTree from './FileTree';
import ProjectExplorer from './ProjectExplorer';
import useFileStore from '@store/useFileStore';
import useEditorStore from '@store/useEditorStore';
import { getBuffer, setBuffer } from '@utils/editorBuffer';
import usePluginContributions from '@store/usePluginContributions';
import useExtensionStore from '@store/useExtensionStore';
import { deleteFile, getDirectoryContents, readDirectoryPage, readFileHead } from '@utils/tauriApi';
import { finishPluginCommand, registerPluginSender, unregisterPluginSender } from '@utils/pluginBus';
import { confirm } from '@tauri-apps/plugin-dialog';

globalThis.React = React;
const mock = vi.hoisted(() => ({
  loadDirectory: vi.fn(async () => {}),
  create: vi.fn(async () => ({ ok: true })),
  createNext: vi.fn(),
  nextName: vi.fn(),
  openFileFromPath: vi.fn(),
  notify: vi.fn(),
}));
vi.mock('@hooks/useFileManager', () => ({
  getNextNewFileName: mock.nextName,
  /** 提供用例所需的文件操作替身，隔离真实文件管理器。 */
  useFileManager: () => ({
    loadDirectory: mock.loadDirectory,
    openFileFromPath: mock.openFileFromPath,
    createFileInCurrentDir: mock.create,
    createNextFileInDirectory: mock.createNext,
  }),
}));
vi.mock('@components/ui/FileTypeIcon', () => ({
  /** 用标记元素代替异步加载的文件图标。 */
  default: () => <span data-rich-icon="true" />,
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ confirm: vi.fn() }));
vi.mock('@utils/tauriApi', () => ({
  deleteFile: vi.fn(),
  getDirectoryContents: vi.fn(),
  historyCapture: vi.fn(async () => {}),
  readDirectoryPage: vi.fn(),
  readFileHead: vi.fn(),
  closeDirectoryIndex: vi.fn(async () => {}),
  /** 在模拟文件系统中区分 Android 授权地址和普通路径。 */
  isSafUri: () => false,
  /** 为授权目录地址提供可断言的显示名称。 */
  safDisplayName: (path) => path,
}));
vi.mock('@store/useNotificationStore', () => ({
  default: {
    /** 提供被测模块需要的当前状态快照。 */
    getState: () => ({ notify: mock.notify }),
  },
}));

vi.mock('react-i18next', () => ({
  /** 为测试组件提供不依赖语言包的翻译入口。 */
  useTranslation: () => ({
    /** 以稳定的翻译键或测试文案标识界面元素。 */
    t: (key) => key,
  }),
  // @/i18n 初始化时要用它。缺了它，只要有依赖链把 @/i18n 拉进来
  // （测试 → useEditorStore → untitledFileName → @/i18n）就会整体报错。
  initReactI18next: {
    type: '3rdParty',
    /** 为测试中的国际化初始化保留兼容入口。 */
    init: () => {},
  },
}));
vi.mock('@/i18n', () => ({ default: {
  /** 以稳定的翻译键或测试文案标识界面元素。 */
  t: (key) => key } }));
beforeEach(() => {
  vi.clearAllMocks();
  usePluginContributions.setState({ fileBadges: [], filePresentations: [] });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      /** 模拟观察器开始监听目标节点，便于用例控制通知时机。 */
      observe() {}
      /** 模拟组件卸载时解除观察器订阅。 */
      disconnect() {}
    },
  );
  useFileStore.setState({
    currentDir: '/notes',
    directoryIndex: null,
    directoryLoading: false,
    directoryError: '',
    folderFileDefaults: {},
    files: [{ path: '/notes/test.md', name: 'test.md', is_dir: false }],
    dirHistory: ['/notes'],
    historyIndex: 0,
  });
  deleteFile.mockResolvedValue({ success: true });
});

it.each([['file list', FileTree], ['project tree', ProjectExplorer]])('shows only plugin-approved search rows in the %s until the search closes', async (_mode, Explorer) => {
  const pluginId = 'test.search-only';
  const visible = { path: '/notes/plain.md', name: 'plain.md', is_dir: false };
  const indexed = { path: '/notes/one.custom', name: 'one.custom', is_dir: false };
  const denied = { path: '/notes/two.custom', name: 'two.custom', is_dir: false };
  const files = [visible, indexed, denied];
  getDirectoryContents.mockResolvedValue(files);
  readFileHead.mockResolvedValue(new TextEncoder().encode('Label: Orchard'));
  useFileStore.setState({ files, createdFiles: [] });
  registerPluginSender(pluginId, (request) => finishPluginCommand(pluginId, {
    requestId: request.requestId,
    value: request.args.map(({ name, search }) => ({
      hidden: name === denied.name || search?.query !== 'Orchard' || search.matchedByName,
      badge: { text: 'OK', color: '#227755' },
    })),
  }));
  usePluginContributions.getState().registerFilePresentation(pluginId, { id: 'labels', extensions: ['custom'] });
  try {
    const { container } = render(<Explorer />);
    await waitFor(() => expect(container.querySelector('[data-path="/notes/plain.md"]')).toBeTruthy());
    expect(container.querySelector('[data-path="/notes/one.custom"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'sidebar.project.search' }));
    const input = screen.getByRole('textbox', { name: 'sidebar.project.search' });
    fireEvent.change(input, { target: { value: 'Orchard' } });
    await waitFor(() => expect(container.querySelector('.explorer-search__count')).toHaveTextContent('1/1'));
    await waitFor(() => expect(container.querySelector('[data-path="/notes/one.custom"]')).toBeTruthy());
    expect(await screen.findByRole('img', { name: 'OK' })).toBeVisible();
    expect(container.querySelector('[data-path="/notes/two.custom"]')).toBeNull();
    fireEvent.change(input, { target: { value: 'other' } });
    await waitFor(() => expect(container.querySelector('[data-path="/notes/one.custom"]')).toBeNull());
    fireEvent.change(input, { target: { value: 'Orchard' } });
    await waitFor(() => expect(container.querySelector('[data-path="/notes/one.custom"]')).toBeTruthy());
    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => expect(container.querySelector('[data-path="/notes/one.custom"]')).toBeNull());
    expect(container.querySelector('[data-path="/notes/plain.md"]')).toBeTruthy();
  } finally {
    unregisterPluginSender(pluginId);
  }
});

it('displays provider badges and updates the dense file list when a provider changes visibility', async () => {
  const pluginId = 'test.file-presentation';
  let hide = false;
  registerPluginSender(pluginId, (request) => finishPluginCommand(pluginId, {
    requestId: request.requestId,
    value: request.args.map(({ header }) => ({
      hidden: hide && header === 'Restricted',
      badge: { text: 'R-18**', mark: '18', color: '#ef4444', superscript: '**' },
    })),
  }));
  readFileHead.mockImplementation(async () => new TextEncoder().encode('Restricted'));
  usePluginContributions.getState().registerFilePresentation(pluginId, { id: 'labels', extensions: ['custom'] });
  useFileStore.setState({ files: [
    { path: '/notes/example.custom', name: 'example.custom' },
    { path: '/notes/test.md', name: 'test.md' },
  ] });
  try {
    const { container } = render(<FileTree />);
    const badge = await screen.findByRole('img', { name: 'R-18**' });
    expect(badge).toHaveClass('plugin-badge--file');
    expect([...badge.querySelectorAll('text')].map((label) => label.textContent)).toEqual(['18', '**']);
    expect(container.querySelectorAll('[data-path]')).toHaveLength(2);
    hide = true;
    act(() => usePluginContributions.getState().refreshFilePresentation(pluginId, 'labels'));
    expect(container.querySelector('[data-path="/notes/example.custom"]')).toBeNull();
    await waitFor(() => expect(container.querySelector('[data-path="/notes/test.md"]')).toHaveAttribute('aria-setsize', '1'));
  } finally {
    unregisterPluginSender(pluginId);
  }
});

it.each([['file list', FileTree], ['project tree', ProjectExplorer]])('never paints raw rows in the %s while the enabled plugin is registering and classifying the directory', async (_mode, Explorer) => {
  const pluginId = 'test.loading-presentation';
  const previous = useExtensionStore.getState().installed;
  const restricted = { path: '/notes/restricted.custom', name: 'restricted.custom' };
  const plain = { path: '/notes/test.md', name: 'test.md' };
  useFileStore.setState({ files: [restricted, plain] });
  useExtensionStore.setState({ installed: [{ enabled: true, package: { id: pluginId, permissions: ['ui.filePresentation'] } }] });
  readFileHead.mockResolvedValue(new TextEncoder().encode('header'));
  const send = vi.fn();
  registerPluginSender(pluginId, send);
  try {
    const { container } = render(<Explorer />);
    expect(container.querySelectorAll('[data-path]')).toHaveLength(0);
    act(() => usePluginContributions.getState().registerFilePresentation(pluginId, { id: 'labels', extensions: ['custom'] }));
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(container.querySelectorAll('[data-path]')).toHaveLength(0);
    const { requestId } = send.mock.calls[0][0];
    await act(async () => finishPluginCommand(pluginId, { requestId, value: [{ hidden: true }] }));
    expect(container.querySelector('[data-path="/notes/restricted.custom"]')).toBeNull();
    await waitFor(() => expect(container.querySelector('[data-path="/notes/test.md"]')).toBeInTheDocument());
  } finally {
    unregisterPluginSender(pluginId);
    useExtensionStore.setState({ installed: previous });
  }
});

it.each([['file list', FileTree], ['project tree', ProjectExplorer]])('retains the %s during same-directory classification without exposing new raw rows', async (_mode, Explorer) => {
  const pluginId = 'test.refresh-presentation';
  const send = vi.fn();
  registerPluginSender(pluginId, send);
  usePluginContributions.getState().registerFilePresentation(pluginId, { id: 'labels', extensions: ['custom'] });
  readFileHead.mockResolvedValue(new TextEncoder().encode('header'));
  try {
    const { container } = render(<Explorer />);
    /** 准备待删除路径上的已有文档。 */
    const existing = () => container.querySelector('[data-path="/notes/test.md"]');
    await waitFor(() => expect(existing()).toBeInTheDocument());
    const original = existing();
    const fresh = { name: 'secret.custom', path: '/notes/secret.custom' };
    act(() => useFileStore.getState().setFiles([...useFileStore.getState().files, fresh]));
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(existing()).toBe(original);
    expect(container.querySelector('[data-path="/notes/secret.custom"]')).toBeNull();
    expect(original.closest('[inert]')).not.toBeNull();
    const { requestId } = send.mock.calls[0][0];
    await act(async () => finishPluginCommand(pluginId, { requestId, value: [{ hidden: true }] }));
    await waitFor(() => expect(existing().closest('[inert]')).toBeNull());
    expect(existing()).toBe(original);
    expect(container.querySelector('[data-path="/notes/secret.custom"]')).toBeNull();
  } finally {
    unregisterPluginSender(pluginId);
  }
});

it('opens the new file draft without reloading or changing the current file rows', () => {
  useEditorStore.setState({ activeTabId: '/notes/test.md' });
  const { container } = render(<FileTree />);
  const existing = container.querySelector('[data-path="/notes/test.md"]');
  act(() => window.dispatchEvent(new Event('explorer:newFileRequest')));
  expect(container.querySelector('.file-tree__footer input')).toBeInTheDocument();
  expect(container.querySelector('[data-path="/notes/test.md"]')).toBe(existing);
  expect(existing).toHaveAttribute('aria-current', 'true');
  expect(container.querySelector('.file-tree__current-indicator')).toHaveStyle({ opacity: '1' });
  expect(mock.create).not.toHaveBeenCalled();
  expect(mock.loadDirectory).not.toHaveBeenCalled();
});

it('commits each draft once and waits for its write before choosing the next number on a rapid click', async () => {
  useFileStore.getState().setFolderFileDefaults('/notes', { stem: '12', extension: '.md' });
  mock.nextName.mockResolvedValueOnce({ stem: '12 (2)', name: '12 (2).md', index: 2 })
    .mockResolvedValueOnce({ stem: '12 (3)', name: '12 (3).md', index: 3 });
  let finish;
  mock.createNext.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  render(<FileTree />);
  /** 从文件树触发删除请求。 */
  const request = () => window.dispatchEvent(new Event('explorer:newFileRequest'));
  act(request);
  const previous = await screen.findByDisplayValue('12 (2)');
  fireEvent.blur(previous);
  act(request);

  expect(mock.createNext).toHaveBeenCalledExactlyOnceWith('/notes',
    { name: '12 (2).md', stem: '12', extension: '.md', startIndex: 2 }, { reveal: undefined });
  expect(mock.nextName).toHaveBeenCalledTimes(1);
  await act(async () => finish({ ok: true, path: '/notes/12 (2).md' }));
  const next = await screen.findByDisplayValue('12 (3)');
  expect(next).not.toBe(previous);
  expect(mock.createNext).toHaveBeenCalledTimes(1);
});

it.each([['file list', FileTree], ['project tree', ProjectExplorer]])(
  'scrolls the %s to the newly created file outside the rendered rows',
  async (_mode, Explorer) => {
    useFileStore.setState({ files: Array.from({ length: 100 }, (_, index) => ({
      path: `/notes/old-${index}.md`, name: `old-${index}.md`, is_file: true, is_dir: false,
    })) });
    const { container } = render(<Explorer />);
    const list = await screen.findByRole(_mode === 'project tree' ? 'tree' : 'list');
    expect(list.scrollTop).toBe(0);
    const entry = {
      name: 'New (2).md', path: '/notes/New (2).md', is_file: true, is_dir: false,
      presentationProviders: usePluginContributions.getState().filePresentations,
    };
    act(() => useFileStore.setState({
      createdFiles: [entry], createdFileReveal: { directory: '/notes', entry },
    }));
    await waitFor(() => expect(container.querySelector('[data-path="/notes/New (2).md"]')).toBeInTheDocument());
    expect(list.scrollTop).toBeGreaterThan(0);
    expect(mock.loadDirectory).not.toHaveBeenCalled();
  },
);
afterEach(() => {
  cleanup();
  useEditorStore.setState({ tabs: [], tabRenderList: [], activeTabId: null });
  useFileStore.getState().clearDirectory();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
/** 展开删除确认框并等待可交互。 */
function openConfirmation() {
  const view = render(<FileTree />);
  fireEvent.click(view.container.querySelector('.file-tree__item-del'));
  return view;
}
it('opens an in-app dialog and cancelling never invokes deletion or native confirmation', async () => {
  openConfirmation();
  expect(screen.getByRole('dialog')).toHaveTextContent('test.md');
  expect(deleteFile).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'sidebar.explorer.cancelDelete' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(deleteFile).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
});
it('waits for frontend confirmation and submits exactly once while deletion is pending', async () => {
  let complete;
  deleteFile.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const deleted = { id: '/notes/test.md', path: '/notes/test.md', name: 'test.md', modified: true };
  const other = { id: '/notes/other.md', path: '/notes/other.md', name: 'other.md' };
  useEditorStore.setState({ tabs: [other, deleted], tabRenderList: [other, deleted], activeTabId: deleted.id });
  setBuffer(deleted.id, 'Unsaved changes');
  openConfirmation();
  const button = screen.getByRole('button', { name: 'sidebar.explorer.confirmDelete' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(deleteFile).toHaveBeenCalledExactlyOnceWith('/notes/test.md');
  expect(useEditorStore.getState().activeTabId).toBe(deleted.id);
  expect(screen.getByRole('button', { name: 'sidebar.explorer.cancelDelete' })).toBeDisabled();
  await act(async () => complete({ success: true }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(useEditorStore.getState().tabs).toEqual([other]);
  expect(useEditorStore.getState().activeTabId).toBe(other.id);
  expect(getBuffer(deleted.id)).toBe('');
  expect(mock.loadDirectory).toHaveBeenCalledWith('/notes');
  expect(confirm).not.toHaveBeenCalled();
});
it('retains the dialog for retry when deletion fails', async () => {
  deleteFile.mockResolvedValueOnce({ success: false, error: 'Access denied' });
  openConfirmation();
  fireEvent.click(screen.getByRole('button', { name: 'sidebar.explorer.confirmDelete' }));
  await waitFor(() =>
    expect(mock.notify).toHaveBeenCalledWith(
      'error',
      'notification.error',
      expect.stringContaining('Access denied'),
    ),
  );
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'sidebar.explorer.cancelDelete' })).not.toBeDisabled();
});

it('reacts to plugin badge updates and removes them when the plugin unloads', async () => {
  const view = render(<FileTree />);
  const badge = { id: 'document-state', paths: ['test.md'], svg: '<svg />', title: 'Completed' };
  act(() => usePluginContributions.getState().addFileBadge('example.plugin', badge));
  fireEvent.mouseOver(view.container.querySelector('.file-tree__item-badge'));
  await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Completed'));
  act(() =>
    usePluginContributions.getState().addFileBadge('example.plugin', { ...badge, title: 'Failed' }),
  );
  await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Failed'));
  act(() => usePluginContributions.getState().clearPlugin('example.plugin'));
  expect(view.container.querySelector('.file-tree__item-badge')).toBeNull();
});

it('opens the final file in a ten-million-entry paged directory without materializing the listing', async () => {
  // 预置首页与末页：直接注入 directoryIndex 时没有经过 loadWorkspaceFiles，
  // 分页 reader 未初始化；这里给虚拟列表首尾页数据，聚焦验证虚拟化本身。
  const firstPage = Array.from({ length: 256 }, (_, index) => ({
    name: `note${index}.md`,
    path: `/notes/note${index}.md`,
    is_dir: false,
  }));
  // 最后一页从页边界开始：39062 * 256 = 9999872，共 128 条到 9999999。
  const lastPageStart = 39062 * 256;
  const lastPage = Array.from({ length: 10_000_000 - lastPageStart }, (_, index) => ({
    name: `note${lastPageStart + index}.md`,
    path: `/notes/note${lastPageStart + index}.md`,
    is_dir: false,
  }));
  useFileStore.setState({
    files: [],
    directoryIndex: {
      id: 'large',
      total: 10_000_000,
      pageSize: 256,
      path: '/notes',
      pages: new Map([
        [0, firstPage],
        [39062, lastPage],
      ]),
    },
  });
  readDirectoryPage.mockImplementation(async (_id, offset, limit) =>
    Array.from({ length: Math.min(limit, 10_000_000 - offset) }, (_, index) => ({
      name: `note${offset + index}.md`,
      path: `/notes/note${offset + index}.md`,
      is_dir: false,
    })),
  );
  const view = render(<FileTree />);
  await screen.findByText('note0.md');
  fireEvent.keyDown(screen.getByRole('list'), { key: 'End' });
  await screen.findByText('note9999999.md');
  expect(view.container.querySelectorAll('.file-tree__item').length).toBeLessThan(30);
  expect(useFileStore.getState().files).toHaveLength(0);
  // The fast-scroll details handoff may recycle the name node during findBy's
  // async act flush. Click the current row rather than retaining that old node.
  fireEvent.click(view.container.querySelector('[data-path="/notes/note9999999.md"]'));
  expect(mock.openFileFromPath).toHaveBeenCalledWith('/notes/note9999999.md', 'note9999999.md');
});

it('keeps filenames and actions during fast scrolling and restores rich icons and plugin badges after idle', async () => {
  vi.useFakeTimers();
  let frameId = 0;
  const frames = new Map();
  vi.stubGlobal('requestAnimationFrame', (callback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  vi.stubGlobal('cancelAnimationFrame', (id) => frames.delete(id));
  const lastPage = Array.from({ length: 128 }, (_, index) => ({
    name: `note${9_999_872 + index}.md`,
    path: `/notes/note${9_999_872 + index}.md`,
    is_dir: false,
  }));
  useFileStore.setState({
    files: [],
    directoryIndex: {
      id: 'layered',
      total: 10_000_000,
      pageSize: 256,
      path: '/notes',
      pages: new Map([
        [0, [{ name: 'note0.md', path: '/notes/note0.md', is_dir: false }]],
        [39062, lastPage],
      ]),
    },
  });
  readDirectoryPage.mockResolvedValue([{ name: 'prefetched.md' }]);
  usePluginContributions.getState().addFileBadge('example.plugin', {
    id: 'status',
    paths: ['note9999999.md'],
    svg: '<svg />',
    title: 'Completed',
  });
  const view = render(<FileTree />);
  fireEvent.keyDown(screen.getByRole('list'), { key: 'End' });
  await act(async () => {
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach((callback) => callback(performance.now() + 16));
  });
  const last = screen.getByText('note9999999.md');
  const row = last.closest('[role=listitem]');
  expect(row).toHaveAttribute('data-details', 'deferred');
  expect(row.querySelector('[data-rich-icon]')).toBeNull();
  expect(row.querySelector('.file-tree__item-badge')).toBeNull();
  fireEvent.click(last);
  expect(mock.openFileFromPath).toHaveBeenCalledWith('/notes/note9999999.md', 'note9999999.md');
  act(() => vi.advanceTimersByTime(120));
  expect(row).toHaveAttribute('data-details', 'ready');
  expect(row.querySelector('[data-rich-icon]')).toBeInTheDocument();
  expect(row.querySelector('.file-tree__item-badge')).toBeInTheDocument();
  expect(view.container.querySelectorAll('.file-tree__item').length).toBeLessThan(30);
});
