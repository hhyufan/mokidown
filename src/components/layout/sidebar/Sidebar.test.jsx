import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import useEditorStore from '@store/useEditorStore';
import useFileStore from '@store/useFileStore';



import i18n from '@/i18n';
import Sidebar from './Sidebar';
import { playSidebar } from '@components/onboarding/sidebarPlayback';

globalThis.React = React;
const openFile = vi.hoisted(() => vi.fn());
const createNewTab = vi.hoisted(() => vi.fn());
const createFileWithDialog = vi.hoisted(() => vi.fn());
const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', async (original) => ({ ...await original(), invoke }));
vi.mock('@hooks/useFileManager', () => ({
  /** 提供用例所需的文件操作替身，隔离真实文件管理器。 */
  useFileManager: () => ({ openFileFromPath: openFile, createNewTab, createFileWithDialog }),
}));
vi.mock('./explorer/FileTree', () => ({
  /** 在用例中省略 FileTree 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
}));

vi.mock('@components/ui/FileTypeIcon', () => ({
  /** 在用例中省略 FileTypeIcon 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('walks the sample directory and outline without writing user navigation or opening files', async () => {
  await i18n.changeLanguage('en');
  const tab = { id: 'tour', name: 'Tour notes.md', content: '# First\n\n## Last', tour: {} };
  useEditorStore.setState({ tabs: [tab], activeTabId: tab.id, sidebarView: 'recent', sidebarVisible: true });
  useFileStore.setState({ currentDir: '/notes', explorerMode: 'project', dirHistory: ['/notes'] });
  const real = useFileStore.getState();
  const { container } = render(<Sidebar />);
  const jump = vi.fn();
  window.addEventListener('outline:jump', jump);
  let stop;
  /** 等待跳过动画的步骤完成，保留相同的最终视图。 */
  async function show(step) {
    const done = vi.fn();
    act(() => {
      stop?.();
      stop = playSidebar(step, { fast: true, done }, 'en');
    });
    await waitFor(() => expect(done).toHaveBeenCalledOnce());
    return container.querySelector('[data-tour-panel]');
  }
  try {
    const files = await show('files');
    expect(files.querySelector('[data-tour-note]')).toHaveAttribute('aria-current', 'true');
    expect(files.querySelector('[data-tour-note]')).toHaveTextContent('Reading list.md');
    fireEvent.click(files.querySelector('[data-hotkey="explorerBack"]'));
    expect(files.querySelector('[data-tour-folder]')).toHaveTextContent('Articles');
    const tree = await show('project');
    expect(tree.querySelector('[data-tour-folder]')).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(tree.querySelector('[data-tour-folder]'));
    expect(tree.querySelector('[data-tour-note]')).toBeNull();
    await show('outline');
    expect(jump.mock.calls[0][0].detail).toMatchObject({ tabId: tab.id, text: 'Last' });
    const recent = await show('recent');
    const entries = recent.querySelectorAll('.sidebar__recent-item');
    expect(entries.length).toBe(3);
    expect(entries[1]).toHaveTextContent('Tour notes.md');
    fireEvent.click(entries[0]);
    expect(container.querySelector('[data-tour-panel] [aria-current]')).toHaveTextContent('Reading list.md');
    expect(openFile).not.toHaveBeenCalled();
    expect(useFileStore.getState()).toBe(real);
  } finally {
    act(() => stop?.());
    window.removeEventListener('outline:jump', jump);
  }
  expect(container.querySelector('[data-tour-panel]')).toBeNull();
  expect(screen.getByRole('tab', { name: 'Recent' })).toHaveAttribute('aria-selected', 'true');
});

it('keeps recent-file identity and clicks correct when the list is reordered without key warnings', () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  i18n.changeLanguage('zh');
  
  useEditorStore.setState({ sidebarView: 'recent', sidebarVisible: true });
  
  
  const first = { name: 'first.py', path: 'C:/first.py', ext: 'py' };
  const second = { name: 'second.kt', path: 'C:/second.kt', ext: 'kt' };
  useFileStore.setState({ recentFiles: [first, second] });
  render(<React.StrictMode><Sidebar /></React.StrictMode>);
  act(() => useFileStore.setState({ recentFiles: [second, first] }));
  fireEvent.click(screen.getByText('second.kt'));
  expect(openFile).toHaveBeenCalledWith('C:/second.kt', 'second.kt');
  expect(errors.mock.calls.flat().join(' ')).not.toMatch(/unique.*key|same key|findDOMNode|Maximum update depth/);
});

it('updates the outline when an open Markdown tab receives content without changing its id', () => {
  const tab = { id: 'late', name: 'Title', path: '/notes/Title.MD', content: '' };
  useEditorStore.setState({ tabs: [tab], activeTabId: tab.id, sidebarView: 'outline', sidebarVisible: true });
  const { container } = render(<Sidebar />);
  /** 获取侧边栏中需要断言的分区标题。 */
  const heading = () => container.querySelector('.outline__jump')?.textContent;
  act(() => useEditorStore.setState({ tabs: [{ ...tab, content: '# First' }] }));
  expect(heading()).toBe('First');
  act(() => useEditorStore.setState({ tabs: [{ ...tab, path: '', ext: 'md', content: '# Second' }] }));
  expect(heading()).toBe('Second');
});

it('shows outline only for Markdown and falls back to files when it becomes unavailable', () => {
  i18n.changeLanguage('en');
  const markdown = { id: 'md', name: 'note.md', path: '/note.md', content: '# Title' };
  const code = { id: 'code', name: 'main.java', path: '/main.java', content: 'class Main {}' };
  useEditorStore.setState({ tabs: [markdown, code], activeTabId: markdown.id, sidebarView: 'outline', sidebarVisible: true });
  render(<Sidebar />);
  expect(screen.getByRole('tab', { name: 'Outline' })).toHaveAttribute('aria-selected', 'true');
  act(() => useEditorStore.setState({ activeTabId: code.id }));
  expect(screen.queryByRole('tab', { name: 'Outline' })).not.toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Files' })).toHaveAttribute('aria-selected', 'true');
  act(() => useEditorStore.setState({ activeTabId: markdown.id }));
  expect(screen.getByRole('tab', { name: 'Outline' })).toHaveAttribute('aria-selected', 'true');
});

it('shows Changes only for the currently opened Git folder', async () => {
  await i18n.changeLanguage('en');
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  invoke.mockImplementation((command, { directory } = {}) =>
    Promise.resolve(command === 'git_workspace_available' && directory === '/repo'));
  useEditorStore.setState({ sidebarView: 'recent', sidebarVisible: true });
  useFileStore.setState({ currentDir: '/repo' });
  render(<Sidebar />);
  expect(await screen.findByRole('tab', { name: 'Changes' })).toBeInTheDocument();
  act(() => useFileStore.setState({ currentDir: '/plain' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('git_workspace_available',
    expect.objectContaining({ directory: '/plain' })));
  expect(screen.queryByRole('tab', { name: 'Changes' })).not.toBeInTheDocument();
});

it('uses immediate creation for a configured name and a naming field when the name is empty', async () => {
  await i18n.changeLanguage('en');
  useEditorStore.setState({ sidebarView: 'explorer', sidebarVisible: true });
  useFileStore.setState({ currentDir: '/docs', explorerMode: 'files', folderFileDefaults: {} });
  render(<Sidebar />);
  const create = screen.getByRole('button', { name: i18n.t('sidebar.explorer.newFile') });
  fireEvent.click(create);
  expect(createFileWithDialog).toHaveBeenCalledOnce();
  expect(createNewTab).not.toHaveBeenCalled();

  act(() => useFileStore.getState().setFolderFileDefaults('/docs', { stem: '12', extension: '.md' }));
  fireEvent.click(create);
  expect(createNewTab).toHaveBeenCalledOnce();
  expect(createFileWithDialog).toHaveBeenCalledOnce();
});
