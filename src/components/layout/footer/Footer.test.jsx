import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import useEditorStore from '@store/useEditorStore';
import { getDirectoryContents } from '@utils/tauriApi';
import i18n from '@/i18n';
import Footer from './Footer';

globalThis.React = React;
const openFile = vi.hoisted(() => vi.fn());
const loadDirectory = vi.hoisted(() => vi.fn());
vi.mock('@hooks/useFileManager', () => ({
  /** 提供用例所需的文件操作替身，隔离真实文件管理器。 */
  useFileManager: () => ({ openFileFromPath: openFile, loadDirectory }),
}));
vi.mock('@components/ui/SyncStatusIndicator', () => ({
  /** 以同步占位符隔离远程服务。 */
  default: () => <span>sync</span>,
}));
vi.mock('@components/ui/FileTypeIcon', () => ({
  /** 提供用于检查页脚布局的图标占位符。 */
  default: () => <span>icon</span>,
}));
vi.mock('@utils/tauriApi', () => ({
  getDirectoryContents: vi.fn(),
  /** 在模拟文件系统中区分 Android 授权地址和普通路径。 */
  isSafUri: () => false,
  /** 为授权目录地址提供可断言的显示名称。 */
  safDisplayName: () => '',
  showInExplorer: vi.fn(),
}));

beforeEach(() => {
  i18n.changeLanguage('zh');
  vi.stubGlobal(
    'ResizeObserver',
    class {
      /** 模拟观察器开始监听目标节点，便于用例控制通知时机。 */
      observe() {}
      /** 模拟目标节点从观察集合移除。 */
      unobserve() {}
      /** 模拟组件卸载时解除观察器订阅。 */
      disconnect() {}
    },
  );
  useEditorStore.setState({
    activeTabId: 'file', viewMode: 'edit',
    tabRenderList: [{ id: 'file', name: 'note.md', ext: 'md', path: 'C:\\Notes\\note.md' }],
  });
  getDirectoryContents.mockResolvedValue([{ name: 'other.md', path: 'C:\\Notes\\other.md', ext: 'md' }]);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('footer breadcrumb triggers', () => {
  it('opens paths and tooltips in StrictMode without findDOMNode warnings', async () => {
    const warnings = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<React.StrictMode><Footer /></React.StrictMode>);
    const segment = screen.getByText('Notes');
    fireEvent.mouseOver(segment);
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('C:\\Notes'), { timeout: 1500 });
    fireEvent.mouseOut(segment);
    fireEvent.click(segment);
    await waitFor(() => expect(screen.getByText('other.md')).toBeVisible());
    fireEvent.click(screen.getByText('other.md'));
    expect(openFile).toHaveBeenCalledWith('C:\\Notes\\other.md', 'other.md');
    expect(warnings.mock.calls.flat().join(' ')).not.toMatch(/findDOMNode|Maximum update depth|does not support refs/);
  });

  it('opens a breadcrumb folder in the explorer from its context menu', async () => {
    useEditorStore.setState({ sidebarVisible: false, sidebarView: 'recent' });
    render(<Footer />);
    fireEvent.contextMenu(screen.getByText('Notes'));
    fireEvent.click(await screen.findByText('打开文件夹'));
    await waitFor(() => expect(loadDirectory).toHaveBeenCalledWith('C:\\Notes'));
    expect(useEditorStore.getState().sidebarVisible).toBe(true);
    expect(useEditorStore.getState().sidebarView).toBe('explorer');
  });

  it('does not offer to open a folder from the current file segment', async () => {
    render(<Footer />);
    fireEvent.contextMenu(screen.getByText('note.md'));
    expect(await screen.findByText('在文件管理器中打开')).toBeVisible();
    expect(screen.queryByText('打开文件夹')).toBeNull();
  });
});
