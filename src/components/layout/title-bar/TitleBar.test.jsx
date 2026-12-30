import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import TitleBar from './TitleBar';
import React from 'react';

const mock = vi.hoisted(() => ({
  window: { isMaximized: vi.fn(), isAlwaysOnTop: vi.fn(), onResized: vi.fn(), startDragging: vi.fn(),
    maximize: vi.fn(), unmaximize: vi.fn(), minimize: vi.fn(), setAlwaysOnTop: vi.fn() },
  desktop: true,
}));
vi.mock('@utils/tauriApi', () => ({ appWindow: mock.window }));
vi.mock('@hooks/useResponsiveLayout', () => ({
  /** 固定用例使用的布局条件，避免受测试窗口尺寸影响。 */
  useResponsiveLayout: () => ({ isMobileLayout: !mock.desktop, isAndroid: false }),
}));
vi.mock('./SearchDropdown', () => ({
  /** 在用例中省略 SearchDropdown 的渲染，隔离其加载与挂载副作用。 */
  default: () => null,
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
vi.mock('@components/ui', () => ({
  /** 在标题栏测试中保留提示目标并隔离浮层实现。 */
  Tooltip: ({ children, title }) => <span data-tooltip={title}>{children}</span>,
}));

beforeEach(() => {
  vi.stubGlobal('React', React);
  mock.desktop = true;
  for (const fn of Object.values(mock.window)) fn.mockReset().mockResolvedValue(undefined);
  mock.window.isMaximized.mockResolvedValue(false);
  mock.window.onResized.mockResolvedValue(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('starts left-button drags but leaves right-clicks out of the native window layer', async () => {
  const { container } = render(<TitleBar />);
  await waitFor(() => expect(mock.window.onResized).toHaveBeenCalled());
  const drag = container.querySelector('.titlebar__drag');
  fireEvent.mouseDown(drag, { button: 2, detail: 1 });
  expect(fireEvent.contextMenu(drag)).toBe(false);
  expect(mock.window.startDragging).not.toHaveBeenCalled();
  fireEvent.mouseDown(drag, { button: 0, detail: 1 });
  expect(mock.window.startDragging).toHaveBeenCalledOnce();
});

it('preserves double-click maximize without starting another drag', async () => {
  const { container } = render(<TitleBar />);
  await waitFor(() => expect(mock.window.onResized).toHaveBeenCalled());
  fireEvent.mouseDown(container.querySelector('.titlebar__drag'), { button: 0, detail: 2 });
  expect(mock.window.maximize).toHaveBeenCalledOnce();
  expect(mock.window.startDragging).not.toHaveBeenCalled();
});

it('preserves double-click restore when the window is maximized', async () => {
  mock.window.isMaximized.mockResolvedValue(true);
  const { container } = render(<TitleBar />);
  await waitFor(() => expect(container.querySelector('[data-tooltip="topbar.unmaximize"]')).not.toBeNull());
  fireEvent.mouseDown(container.querySelector('.titlebar__drag'), { button: 0, detail: 2 });
  expect(mock.window.unmaximize).toHaveBeenCalledOnce();
});

it('checks the maximize state once after a burst of native resize events', async () => {
  const { getByRole } = render(<TitleBar />);
  await waitFor(() => expect(getByRole('button', { name: 'topbar.maximize' })).toBeTruthy());
  const [onResize] = mock.window.onResized.mock.calls[0];
  mock.window.isMaximized.mockResolvedValue(true);

  for (let resize = 0; resize < 10; resize += 1) onResize();

  expect(mock.window.isMaximized).toHaveBeenCalledOnce();
  await waitFor(() => expect(getByRole('button', { name: 'topbar.unmaximize' })).toBeTruthy());
  expect(mock.window.isMaximized).toHaveBeenCalledTimes(2);
});

it('does not start desktop window operations in the mobile layout', () => {
  mock.desktop = false;
  const { container } = render(<TitleBar />);
  fireEvent.mouseDown(container.querySelector('.titlebar__drag'), { button: 0, detail: 1 });
  expect(mock.window.startDragging).not.toHaveBeenCalled();
});

it('uses the shared pin rotation states when toggling always-on-top', async () => {
  mock.window.isAlwaysOnTop.mockResolvedValue(false);
  const { container, getByRole } = render(<TitleBar />);
  expect(container.querySelector('.window-pin-icon--unpinned')).not.toBeNull();
  fireEvent.click(getByRole('button', { name: 'topbar.pin' }));
  await waitFor(() => expect(container.querySelector('.window-pin-icon--unpinned')).toBeNull());
  expect(mock.window.setAlwaysOnTop).toHaveBeenCalledWith(true);
  fireEvent.click(getByRole('button', { name: 'topbar.unpin' }));
  await waitFor(() => expect(container.querySelector('.window-pin-icon--unpinned')).not.toBeNull());
  expect(mock.window.setAlwaysOnTop).toHaveBeenLastCalledWith(false);
});
