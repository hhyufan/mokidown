import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';
import { useAppearancePreview } from '@store/useAppearancePreview';
import useEditorStore from '@store/useEditorStore';
import useNotificationStore from '@store/useNotificationStore';
import { clearBuffer, getBuffer, registerEditorBufferFlusher, setBuffer } from '@utils/editorBuffer';
import { open } from '@tauri-apps/plugin-dialog';
import { readFile } from '@tauri-apps/plugin-fs';
import {
  readBackgroundImage,
  saveBackgroundImage,
  deleteBackgroundImage,
  validateBackgroundImage,
} from '@utils/backgroundImage';
import i18n from '@/i18n';
import { normalizeMarkdownPairs } from '@utils/markdownPairs';

globalThis.React = React;
vi.mock('@components/ui/JsonCodeEditor', () => ({
  /** 在用例中省略 JsonCodeEditor 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
}));
const { default: SettingsModal } = await import('./SettingsModal');
const managedFiles = vi.hoisted(() => ({ load: vi.fn(), open: vi.fn() }));
vi.mock('@/services/settingsDocuments', () => ({ loadSettingsDocument: managedFiles.load }));
vi.mock('@hooks/useFileManager', () => ({
  /** 提供用例所需的文件操作替身，隔离真实文件管理器。 */
  useFileManager: () => ({ openFileFromPath: managedFiles.open }),
}));
vi.mock('@hooks/useResponsiveLayout', () => ({
  /** 固定用例使用的布局条件，避免受测试窗口尺寸影响。 */
  useResponsiveLayout: () => ({ isMobileLayout: false, isPortrait: false }),
}));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: vi.fn(async () => 'test') }));
vi.mock('./LanguageServices', () => ({
  /** 在用例中省略 LanguageServices 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock('@tauri-apps/plugin-fs', () => ({
  readFile: vi.fn(),
  readTextFile: vi.fn(),
  writeTextFile: vi.fn(),
}));
vi.mock('@utils/backgroundImage', async (original) => ({
  ...(await original()),
  readBackgroundImage: vi.fn(async () => new Blob(['image'])),
  saveBackgroundImage: vi.fn(async () => 'new-image'),
  deleteBackgroundImage: vi.fn(async () => {}),
  validateBackgroundImage: vi.fn(async () => {}),
}));
beforeEach(() => {
  i18n.changeLanguage('zh');
  localStorage.removeItem('mokidown-settings-view');
  useConfigStore.setState({ fontSize: 14, previewFontSize: 14, previewZoomSync: false });
  useConfigStore.setState({
    backgroundImage: '',
    backgroundImageName: '',
    backgroundEnabled: false,
    defaultBackgroundEnabled: false,
    defaultBackgroundTransparency: { light: 40, dark: 40 },
    backgroundTransparency: { light: 80, dark: 80 },
  });
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() });
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    /** 兼容旧式媒体查询订阅。 */
    addListener() {},
    /** 模拟取消旧式媒体查询监听。 */
    removeListener() {},
    /** 接受被测组件的事件订阅并模拟事件源。 */
    addEventListener() {},
    /** 模拟卸载时解除事件响应函数。 */
    removeEventListener() {},
  }));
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
  const computedStyle = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => computedStyle(element));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  delete window.__TAURI_INTERNALS__;
});

describe('切换配置文件目录', () => {
  const initial = 'C:\\old';
  const target = 'C:\\new';
  const local = {
    id: 'local',
    path: initial + '\\editor-settings\\local-settings.jsonc',
    content: '{}',
  };
  const language = {
    id: 'language',
    path: initial + '\\editor-settings\\language-plugins.jsonc',
    content: '{}',
  };
  const ordinary = { id: 'note', path: initial + '\\notes\\local-settings.jsonc', modified: true };
  const notify = vi.fn();
  /** 构造供设置页选择的目录数据。 */
  const directory = () =>
    screen.getByPlaceholderText(i18n.t('settings.documents.directoryPlaceholder'));
  let editor, config, notifications;

  beforeEach(() => {
    editor = useEditorStore.getState();
    config = useConfigStore.getState();
    notifications = useNotificationStore.getState();
    useConfigStore.setState({ settingsDocumentDirectory: initial });
    useNotificationStore.setState({ notify });
    const tabs = [ordinary, local, language];
    useEditorStore.setState({
      tabs,
      tabRenderList: tabs,
      activeTabId: ordinary.id,
      externalFileConflicts: new Map(),
    });
  });

  afterEach(() => {
    cleanup();
    clearBuffer(local.id);
    useEditorStore.setState(editor, true);
    useConfigStore.setState(config, true);
    useNotificationStore.setState(notifications, true);
  });

  /** 在目录控件中输入目标位置。 */
  function enterDirectory(value) {
    const field = directory();
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  }

  it.each(['已修改', '冲突', '待写回的空内容'])(
    '配置标签存在%s时恢复输入框并保留所有标签',
    async (reason) => {
      const state = useEditorStore.getState();
      if (reason === '已修改') state.markTabDirty(local.id);
      if (reason === '冲突') state.setExternalFileConflict({ path: local.path, tabId: local.id });
      const release = registerEditorBufferFlusher(
        () => local.id,
        () => {
          if (reason === '待写回的空内容') setBuffer(local.id, '');
        },
      );
      try {
        const before = useEditorStore.getState();
        await act(async () => render(<SettingsModal />));
        enterDirectory(initial + ' ');
        expect(notify).not.toHaveBeenCalled();
        enterDirectory(target);
        expect(useConfigStore.getState().settingsDocumentDirectory).toBe(initial);
        expect(directory()).toHaveValue(initial);
        expect(useEditorStore.getState().tabs).toBe(before.tabs);
        expect(useEditorStore.getState().externalFileConflicts).toBe(before.externalFileConflicts);
        if (reason === '待写回的空内容') expect(getBuffer(local.id, local.content)).toBe('');
        expect(notify).toHaveBeenCalledWith(
          'warning',
          i18n.t('settings.title'),
          i18n.t('settings.documents.directoryDirty'),
        );
      } finally {
        release();
      }
    },
  );

  it('目录选择器返回后重新检查编辑状态，确认无修改时只关闭原配置标签', async () => {
    await act(async () => render(<SettingsModal />));
    /** 触发选择器并提交模拟选项。 */
    const pick = () =>
      fireEvent.click(within(directory().closest('.setting-row')).getByRole('button'));
    let choose;
    open.mockReturnValueOnce(
      new Promise((resolve) => {
        choose = resolve;
      }),
    );
    pick();
    act(() => useEditorStore.getState().markTabDirty(language.id));
    await act(async () => choose(target));
    expect(useConfigStore.getState().settingsDocumentDirectory).toBe(initial);
    expect(useEditorStore.getState().tabs).toHaveLength(3);
    expect(notify).toHaveBeenCalledOnce();
    act(() => useEditorStore.getState().markTabDirty(language.id, false));
    enterDirectory(target);
    expect(directory()).toHaveValue(target);
    expect(useEditorStore.getState().tabs).toEqual([ordinary]);
  });

  it.each([target, initial])(
    '目录切换后忽略原请求，仍可打开当前目录 %s 的文件',
    async (current) => {
      let finish;
      managedFiles.load.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      await act(async () => render(<SettingsModal />));
      /** 通过设置界面的文件入口选择测试文件。 */
      const openFile = () =>
        fireEvent.click(screen.getByRole('button', { name: /打开本地设置文件/ }));
      openFile();
      enterDirectory(target);
      if (current === initial) enterDirectory(initial);
      const name = 'local-settings.jsonc';
      await act(async () => finish({ path: local.path, name }));
      expect(managedFiles.open).not.toHaveBeenCalled();
      const path = current + '\\editor-settings\\' + name;
      managedFiles.load.mockResolvedValueOnce({ path, name });
      await act(async () => {
        openFile();
      });
      expect(managedFiles.open).toHaveBeenCalledWith(path, name);
    },
  );
});

it('chooses whether associated Markdown files open in the project editor or a single reader', async () => {
  useConfigStore.setState({ associatedOpenMode: 'editor' });
  await act(async () => render(<SettingsModal open onClose={vi.fn()} />));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '关联 Markdown 打开方式' }));
  fireEvent.click(await screen.findByText('单 MD 只读窗口'));
  expect(useConfigStore.getState().associatedOpenMode).toBe('reader');
});

it('persists the desktop startup animation preference', async () => {
  window.__TAURI_INTERNALS__ = {};
  useConfigStore.setState({ startupAnimation: true });
  await act(async () => render(<SettingsModal />));
  const toggle = screen.getByRole('switch', { name: '启动动画' });
  expect(toggle).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-checked', 'false');
  expect(JSON.parse(localStorage.getItem('mokidown-config')).state.startupAnimation).toBe(false);
});

it('searches across sections and switches back to the selected category', async () => {
  const previous = useEditorStore.getState();
  const doc = { id: 'settings-test-doc', name: 'note.md' };
  useEditorStore.setState({ tabs: [doc], tabRenderList: [doc], activeTabId: doc.id });
  try {
    const { container } = await act(async () => render(<SettingsModal />));
    expect(screen.queryByRole('textbox', { name: '搜索设置' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '搜索设置' }));
    const search = screen.getByRole('textbox', { name: '搜索设置' });
    expect(search).toHaveFocus();
    expect(screen.queryByRole('button', { name: '渲染器' })).toBeNull();
    fireEvent.change(search, { target: { value: '预览字号' } });
    expect(
      container.querySelector('.setting-row__label[data-settings-highlight]'),
    ).toHaveTextContent('预览字号');
    expect(search).toHaveFocus();
    expect(container.querySelector('.settings-nav__results, .settings-page__results')).toBeNull();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(container.querySelector('.settings-modal__header h2')).toBeNull();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: '搜索设置' })).toBeNull();
    expect(screen.getByRole('button', { name: '渲染器' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: '在侧边打开设置' })).toBeNull();
  } finally {
    useEditorStore.setState(previous);
  }
});

it('navigates matches in place using the previous and next buttons and keyboard', async () => {
  const { container } = await act(async () => render(<SettingsModal />));
  fireEvent.click(screen.getByRole('button', { name: '搜索设置' }));
  const search = screen.getByRole('textbox', { name: '搜索设置' });
  /** 查找当前由设置导航高亮的目标项。 */
  const highlight = () => container.querySelector('[data-settings-highlight]');
  fireEvent.change(search, { target: { value: '预览' } });
  const first = highlight()?.textContent;
  expect(first).toBeTruthy();
  expect(screen.getByRole('status')).toHaveTextContent(/^1\/\d+$/);
  const next = screen.getByRole('button', { name: '下一个匹配项' });
  const previous = screen.getByRole('button', { name: '上一个匹配项' });
  fireEvent.click(next);
  expect(highlight()?.textContent).not.toBe(first);
  expect(screen.getByRole('status')).toHaveTextContent(/^2\//);
  fireEvent.click(previous);
  expect(highlight()?.textContent).toBe(first);
  fireEvent.keyDown(search, { key: 'Enter', shiftKey: true });
  expect(screen.getByRole('status')).not.toHaveTextContent(/^1\//);
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(highlight()?.textContent).toBe(first);
  fireEvent.change(search, { target: { value: 'nothing-matches-this' } });
  expect(highlight()).toBeNull();
  expect(next).toBeDisabled();
});

it('switches the selected category with round icon buttons', async () => {
  const { container } = await act(async () => render(<SettingsModal />));
  const renderer = screen.getByRole('button', { name: '渲染器' });
  const appearance = screen.getByRole('button', { name: '外观' });
  fireEvent.click(renderer);
  expect(renderer).toHaveAttribute('aria-pressed', 'true');
  expect(appearance).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(appearance);
  expect(appearance).toHaveAttribute('aria-pressed', 'true');
  expect(renderer).toHaveAttribute('aria-pressed', 'false');
  expect(container.querySelector('.settings-nav')).toBeTruthy();
  expect(container.querySelector('.settings-capsule')).toBeNull();
});

it('keeps the saved settings search and scroll position while previewing other sections', async () => {
  const saved = JSON.stringify({ nav: 'about', searching: true, query: '版本', scrollTop: 256 });
  localStorage.setItem('mokidown-settings-view', saved);
  useAppearancePreview.setState({ settingsPage: 'general' });
  try {
    const { container } = await act(async () => render(<SettingsModal />));
    expect(container.querySelector('.settings-nav')).toHaveAttribute('data-searching', 'false');
    act(() => useAppearancePreview.setState({ settingsPage: 'editor' }));
    fireEvent.scroll(container.querySelector('.settings-modal__content'));
    expect(container.querySelector('[data-settings-section="editor"]')).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('mokidown-settings-view')).toBe(saved);
    fireEvent.click(container.querySelector('[data-settings-section="renderer"]'));
    expect(useAppearancePreview.getState().settingsPage).toBeNull();
    expect(container.querySelector('[data-settings-section="renderer"]')).toHaveAttribute('aria-pressed', 'true');
  } finally {
    cleanup();
    useAppearancePreview.setState({ settingsPage: null });
  }
});

it('opens the search panel to the right of the search button', async () => {
  const { container } = await act(async () => render(<SettingsModal />));
  const searchButton = screen.getByRole('button', { name: '搜索设置' });
  fireEvent.click(searchButton);
  expect(screen.getByRole('textbox', { name: '搜索设置' })).toHaveFocus();
  expect(searchButton).toBeInTheDocument();
  expect(container.querySelector('.settings-nav__search')).toBeTruthy();
  expect(container.querySelector('.settings-nav')).toHaveAttribute('data-searching', 'true');
});

it('adjusts both font sizes with compact number inputs', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  await act(async () =>
    render(
      <React.StrictMode>
        <SettingsModal open onClose={vi.fn()} />
      </React.StrictMode>,
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: '渲染器' }));
  const preview = screen.getByRole('spinbutton', { name: '预览字号' });
  const sync = screen.getByRole('switch', { name: '预览跟随编辑器缩放' });
  expect(sync.closest('.settings-hero')).toBeNull();
  expect(sync.closest('.settings-group')).toBe(preview.closest('.settings-group'));
  expect(preview).toHaveValue('14');
  fireEvent.change(preview, { target: { value: '15' } });
  expect(useConfigStore.getState().previewFontSize).toBe(15);
  fireEvent.click(sync);
  expect(screen.getByRole('spinbutton', { name: '预览字号' })).toBeDisabled();
  fireEvent.click(sync);
  expect(preview).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: '编辑器' }));
  const editor = screen.getByRole('spinbutton', { name: '编辑区字号' });
  fireEvent.change(editor, { target: { value: '13' } });
  expect(useConfigStore.getState().fontSize).toBe(13);
  fireEvent.change(editor, { target: { value: '24' } });
  expect(useConfigStore.getState().fontSize).toBe(24);
  expect(errors.mock.calls.flat().join(' ')).not.toMatch(
    /addonAfter|addonBefore|findDOMNode|Maximum update depth/,
  );
});

it('shows named Markdown syntax options and changes each smart pair independently', async () => {
  const { markdownSmartPairs, markdownSmartPairsEnabled } = useConfigStore.getState();
  const pairs = normalizeMarkdownPairs();
  useConfigStore.setState({ markdownSmartPairs: pairs, markdownSmartPairsEnabled: true });
  try {
    await act(async () => render(<SettingsModal open onClose={vi.fn()} />));
    fireEvent.click(screen.getByRole('button', { name: '渲染器' }));
    expect(screen.getByRole('list', { name: 'Markdown 智能配对' })).toBeInTheDocument();
    const backtick = screen.getByRole('checkbox', { name: '行内代码与代码块' });
    const parentheses = screen.getByRole('checkbox', { name: '圆括号' });
    const math = screen.getByRole('checkbox', { name: '公式' });
    const master = screen.getByRole('switch', { name: 'Markdown 智能配对' });
    expect(backtick).toBeChecked();
    // 「公式」这一项管三件事：两下把光标放进中间、行首第三下开块级、删一枚带走另一枚。
    expect(math).toBeChecked();
    expect(math).toHaveAccessibleDescription(/行首连打第三个即创建块级公式/);
    expect(math).toHaveAccessibleDescription(/成对移除公式两边的定界符/);
    expect(backtick).toHaveAccessibleDescription(/按 Enter 或确认语言/);
    fireEvent.click(backtick);
    expect(backtick).not.toBeChecked();
    expect(parentheses).toBeChecked();
    expect(useConfigStore.getState().markdownSmartPairs).toEqual(
      pairs.filter((pair) => pair !== '`'),
    );
    fireEvent.click(master);
    expect(master).not.toBeChecked();
    expect(parentheses).toBeDisabled();
    expect(parentheses).toBeChecked();
    fireEvent.click(master);
    expect(parentheses).toBeEnabled();
    expect(backtick).not.toBeChecked();
  } finally {
    act(() => useConfigStore.setState({ markdownSmartPairs, markdownSmartPairsEnabled }));
  }
});

it('enables task cascade by default and persists the editor switch', async () => {
  expect(useConfigStore.getInitialState().markdownTaskCascade).toBe(true);
  await act(async () => render(<SettingsModal open onClose={vi.fn()} />));
  fireEvent.click(screen.getByRole('button', { name: '渲染器' }));
  const toggle = screen.getByRole('switch', { name: '任务列表级联' });
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  expect(toggle).not.toBeChecked();
  expect(useConfigStore.getState().markdownTaskCascade).toBe(false);
  fireEvent.click(toggle);
  expect(toggle).toBeChecked();
});

it('enables Markdown folding by default and updates the editor setting', async () => {
  expect(useConfigStore.getInitialState().markdownFolding).toBe(true);
  await act(async () => render(<SettingsModal open onClose={vi.fn()} />));
  fireEvent.click(screen.getByRole('button', { name: '渲染器' }));
  const toggle = screen.getByRole('switch', { name: 'Markdown 展开与折叠' });
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  expect(toggle).not.toBeChecked();
  expect(useConfigStore.getState().markdownFolding).toBe(false);
  fireEvent.click(toggle);
  expect(toggle).toBeChecked();
});

it('imports a native image, persists its reference, previews theme-specific opacity, and removes the stored asset', async () => {
  window.__TAURI_INTERNALS__ = {};
  open.mockResolvedValue('C:\\pictures\\background.png');
  readFile.mockResolvedValue(new Uint8Array([1, 2, 3]));
  await act(async () => render(<SettingsModal open onClose={vi.fn()} />));
  fireEvent.click(screen.getByRole('button', { name: '外观' }));
  fireEvent.click(screen.getByRole('button', { name: '选择图片' }));
  await waitFor(() => expect(useConfigStore.getState().backgroundImage).toBe('new-image'));
  expect(readFile).toHaveBeenCalledWith('C:\\pictures\\background.png');
  expect(saveBackgroundImage).toHaveBeenCalledWith(expect.any(Blob));
  expect(useConfigStore.getState().backgroundEnabled).toBe(true);
  expect(useConfigStore.getState().backgroundImageName).toBe('background.png');
  expect(await screen.findByRole('img', { name: '背景预览' })).toHaveStyle({ opacity: '0.2' });
  const light = screen.getByRole('slider', { name: '浅色主题背景透明度' });
  fireEvent.keyDown(light, { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39, which: 39 });
  expect(useConfigStore.getState().backgroundTransparency).toEqual({ light: 81, dark: 80 });
  act(() => useConfigStore.getState().setConfig('backgroundTransparency', { light: 100, dark: 0 }));
  // 主题切换入口已统一到 Moki 卡片区；这里只验证背景预览随主题变化的透明度，
  // 所以直接操作 store，避免把用例绑死在某个具体的切换控件上。
  act(() => useThemeStore.getState().setTheme('light'));
  expect(screen.getByRole('img', { name: '背景预览' })).toHaveStyle({ opacity: '0' });
  act(() => useThemeStore.getState().setTheme('dark'));
  expect(screen.getByRole('img', { name: '背景预览' })).toHaveStyle({ opacity: '1' });
  fireEvent.click(screen.getByRole('switch', { name: '启用背景图片' }));
  expect(useConfigStore.getState().backgroundImage).toBe('new-image');
  // 关闭壁纸后预览整体收起，而不是把透明度降到 0。
  expect(screen.queryByRole('img', { name: '背景预览' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '移除' }));
  await waitFor(() => expect(deleteBackgroundImage).toHaveBeenCalledWith('new-image'));
  expect(useConfigStore.getState().backgroundImage).toBe('');
  expect(screen.queryByRole('img', { name: '背景预览' })).toBeNull();
  expect(readBackgroundImage).toHaveBeenCalledWith('new-image');
  act(() => useThemeStore.getState().setTheme('light'));
});

it('keeps the previous background if an image cannot be decoded', async () => {
  useConfigStore.setState({
    backgroundImage: 'previous',
    backgroundImageName: 'previous.png',
    backgroundEnabled: true,
  });
  window.__TAURI_INTERNALS__ = {};
  open.mockResolvedValue('C:\\bad.png');
  readFile.mockResolvedValue(new Uint8Array([0]));
  validateBackgroundImage.mockRejectedValueOnce(new Error('Invalid image'));
  await act(async () => render(<SettingsModal open onClose={vi.fn()} />));
  fireEvent.click(screen.getByRole('button', { name: '外观' }));
  fireEvent.click(screen.getByRole('button', { name: '选择图片' }));
  await waitFor(() => expect(validateBackgroundImage).toHaveBeenCalled());
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '选择图片' })).not.toHaveClass('moki-ui-btn-loading'),
  );
  expect(useConfigStore.getState().backgroundImage).toBe('previous');
  expect(saveBackgroundImage).not.toHaveBeenCalled();
  expect(deleteBackgroundImage).not.toHaveBeenCalled();
});

it('uses one background source at a time and preserves the selection when hidden', async () => {
  window.__TAURI_INTERNALS__ = {};
  open.mockResolvedValue('C:\\replacement.png');
  readFile.mockResolvedValue(new Uint8Array([1]));
  useConfigStore.setState({ backgroundImage: 'saved-image', backgroundImageName: 'saved.png' });
  await act(async () => render(<SettingsModal open onClose={vi.fn()} />));
  fireEvent.click(screen.getByRole('button', { name: '外观' }));
  const preset = screen.getByRole('switch', { name: '使用默认背景' });
  const master = screen.getByRole('switch', { name: '启用背景图片' });
  /** 取得用于核对壁纸的预览图片。 */
  const image = () => screen.getByRole('img', { name: '背景预览' });

  fireEvent.click(preset);
  expect(preset).toBeChecked();
  expect(master).toBeChecked();
  expect(image()).toHaveAttribute('src', expect.stringContaining('mokidown-light.webp'));
  expect(image()).toHaveStyle({ opacity: '0.6' });
  expect(screen.queryByRole('slider', { name: '浅色主题背景透明度' })).toBeNull();
  expect(useConfigStore.getState().backgroundImage).toBe('saved-image');
  act(() => useThemeStore.getState().setTheme('dark'));
  expect(image()).toHaveAttribute('src', expect.stringContaining('mokidown-dark.webp'));
  expect(image()).toHaveStyle({ opacity: '0.6' });

  fireEvent.click(master);
  expect(preset).toBeChecked();
  // 关闭壁纸后预览收起；重新启用时按当前主题恢复默认背景预览。
  expect(screen.queryByRole('img', { name: '背景预览' })).toBeNull();
  fireEvent.click(master);
  expect(await screen.findByRole('img', { name: '背景预览' })).toHaveStyle({ opacity: '0.6' });
  fireEvent.click(preset);
  await waitFor(() => expect(image()).toHaveAttribute('src', 'blob:preview'));
  expect(image()).toHaveStyle({ opacity: '0.2' });
  expect(screen.getByRole('slider', { name: '深色主题背景透明度' })).toBeVisible();

  fireEvent.click(preset);
  fireEvent.click(screen.getByRole('button', { name: '选择图片' }));
  await waitFor(() => expect(preset).not.toBeChecked());
  expect(useConfigStore.getState().backgroundImage).toBe('new-image');
  await waitFor(() => expect(image()).toHaveAttribute('src', 'blob:preview'));
});

it('uses one switch to control whether the character shows', async () => {
  useConfigStore.setState({ mokiDisplay: 'welcome' });
  await act(async () => render(<SettingsModal open onClose={vi.fn()} />));
  fireEvent.click(screen.getByRole('button', { name: '外观' }));
  const toggle = screen.getByRole('switch', { name: '人物显示' });
  expect(screen.queryByRole('slider', { name: '人物大小' })).not.toBeInTheDocument();
  expect(screen.queryByText('欢迎页与写作伙伴')).not.toBeInTheDocument();
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  expect(useConfigStore.getState().mokiDisplay).toBe('hidden');
  // 「周边轻动效」开关已移除：动画改为遵从系统偏好，不再由应用内开关控制。
  expect(screen.queryByRole('switch', { name: '周边轻动效' })).not.toBeInTheDocument();
});

it('renders compact theme cards without the character and keeps the character toggle working', async () => {
  useConfigStore.setState({ mokiDisplay: 'welcome' });
  await act(async () => render(<SettingsModal open onClose={vi.fn()} />));
  fireEvent.click(screen.getByRole('button', { name: '外观' }));
  // 主题卡始终是紧凑形态，不再承载角色插画。
  expect(document.querySelectorAll('.moki-theme-card--compact')).toHaveLength(2);
  expect(document.querySelector('.moki-theme-card__art')).not.toBeInTheDocument();
  expect(document.querySelector('.moki-theme-cards--compact')).toBeInTheDocument();
  fireEvent.click(screen.getByText('夜读 · 深色'));
  expect(useThemeStore.getState().theme).toBe('dark');
  fireEvent.click(screen.getByText('晴笺 · 浅色'));
  expect(useThemeStore.getState().theme).toBe('light');
  // 人物显示开关仍只影响主界面形象，不影响主题卡。
  fireEvent.click(screen.getByRole('switch', { name: '人物显示' }));
  expect(useConfigStore.getState().mokiDisplay).toBe('hidden');
  expect(document.querySelectorAll('.moki-theme-card--compact')).toHaveLength(2);
});

it('switches tab behavior between spaces and tabs', async () => {
  await act(async () => render(<SettingsModal open onClose={vi.fn()} />));
  fireEvent.click(screen.getByRole('button', { name: '编辑器' }));
  fireEvent.click(screen.getByText('制表符'));
  expect(useConfigStore.getState().insertSpaces).toBe(false);
  fireEvent.click(screen.getByText('空格'));
  expect(useConfigStore.getState().insertSpaces).toBe(true);
});

it('shows quick snapshot settings before About with a camera icon and updates quick snapshot presets', async () => {
  await act(async () => render(<SettingsModal open onClose={vi.fn()} />));
  const navButtons = [...document.querySelectorAll('.settings-nav__button')].map((el) =>
    el.getAttribute('aria-label'),
  );
  const quickIdx = navButtons.indexOf('快速截图');
  const aboutIdx = navButtons.indexOf('关于');
  expect(quickIdx).toBeGreaterThan(-1);
  expect(aboutIdx).toBe(quickIdx + 1);

  fireEvent.click(screen.getByRole('button', { name: '快速截图' }));
  expect(document.querySelector('.snapshot-quick-settings')).toBeInTheDocument();

  const fileNameToggle = screen.getByRole('switch', { name: '显示文件名称' });
  const fileTypeToggle = screen.getByRole('switch', { name: '显示文件类型' });
  const rainbowToggle = screen.getByRole('switch', { name: '彩虹缩进' });
  const appBgToggle = screen.getByRole('switch', { name: '附带项目背景' });

  fireEvent.click(fileNameToggle);
  fireEvent.click(fileTypeToggle);
  fireEvent.click(rainbowToggle);
  fireEvent.click(appBgToggle);
  fireEvent.click(screen.getByText('保存 PNG'));

  const { default: useSnapshotStore } = await import('@store/useSnapshotStore');
  expect(useSnapshotStore.getState().quick).toMatchObject({
    showFileName: false,
    showFileType: false,
    showIndentRainbow: false,
    useAppBackground: true,
    quickAction: 'save',
  });
});
