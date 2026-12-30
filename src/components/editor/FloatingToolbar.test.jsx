import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import useEditorStore from '@store/useEditorStore';
import { TEXT_COLOR_PRESETS } from '@utils/color';
import FloatingToolbar from './FloatingToolbar';

globalThis.React = React;
vi.mock('react-i18next', () => ({
  /** 为测试组件提供不依赖语言包的翻译入口。 */
  useTranslation: () => ({
    /** 以稳定的翻译键或测试文案标识界面元素。 */
    t: (key) => key,
  }),
  // @/i18n 初始化要用它，缺了会把依赖链一起拉报错。
  initReactI18next: {
    type: '3rdParty',
    /** 为测试中的国际化初始化保留兼容入口。 */
    init: () => {},
  },
}));

const POSITION_KEY = 'mokidown:floating-toolbar-position';

beforeEach(() => {
  localStorage.clear();
  useEditorStore.setState({ toolbarVisible: true });
});
afterEach(cleanup);

/**
 * 工具栏位置是持久化的，而窗口尺寸会变（最大化→还原、换显示器）。
 * 历史坐标如果落在当前视口之外，工具栏会被渲染在屏幕外面，用户看到的就是
 * "唤不出来"。所以每次唤出都必须夹回可视区。
 */
it('把越界的历史位置夹回可视区，而不是停在视口外', async () => {
  // 真实案例：这条坐标是从 app 的 LevelDB 里挖出来的，对应窗口最大化时的右下角。
  localStorage.setItem(POSITION_KEY, JSON.stringify({ x: 1451, y: 1095 }));

  render(<FloatingToolbar />);

  await waitFor(() => {
    const saved = JSON.parse(localStorage.getItem(POSITION_KEY));
    expect(saved.x).toBeLessThan(window.innerWidth);
    expect(saved.y).toBeLessThan(window.innerHeight);
  });
});

it('位置本来就在可视区内时保持不动', async () => {
  localStorage.setItem(POSITION_KEY, JSON.stringify({ x: 100, y: 100 }));

  render(<FloatingToolbar />);

  // 给它几帧时间：这个用例要证明的是「没有被多此一举地改写」
  await waitFor(() => expect(document.querySelector('.ft')).toBeTruthy());
  await new Promise((resolve) => { setTimeout(resolve, 60); });
  expect(JSON.parse(localStorage.getItem(POSITION_KEY))).toEqual({ x: 100, y: 100 });
});

it('默认显示第一个预设涂鸦色，选中彩色文本时切换颜色并在右侧显示橡皮擦', () => {
  const onInsert = vi.fn();
  const { rerender } = render(<FloatingToolbar onInsert={onInsert} activeColor={null} />);

  const brushA = document.querySelector('.ft__color-btn-a');
  expect(brushA).toBeTruthy();
  expect(brushA.style.getPropertyValue('--moki-dye')).toBe(TEXT_COLOR_PRESETS[0].color);

  const eraserSlot = document.querySelector('.ft__eraser-slot');
  expect(eraserSlot).not.toHaveClass('ft__eraser-slot--visible');
  const eraserBtn = screen.getByLabelText('toolbar.clearTextColor');
  expect(eraserBtn).toBeDisabled();

  rerender(<FloatingToolbar onInsert={onInsert} activeColor="#22c55e" />);
  expect(brushA.style.getPropertyValue('--moki-dye')).toBe('#22c55e');
  expect(eraserSlot).toHaveClass('ft__eraser-slot--visible');
  expect(eraserBtn).not.toBeDisabled();

  fireEvent.click(eraserBtn);
  expect(onInsert).toHaveBeenCalledWith({
    type: 'insert',
    command: 'textColor',
    clear: true,
    text: '',
  });
});

it('单击直接染色，双击才打开调色盘', async () => {
  const onInsert = vi.fn();
  render(<FloatingToolbar onInsert={onInsert} activeColor="#22c55e" />);
  const button = screen.getByLabelText('toolbar.textColor');

  fireEvent.click(button);
  await waitFor(() =>
    expect(onInsert).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'textColor', color: '#22c55e' }),
    ),
  );

  onInsert.mockClear();
  fireEvent.doubleClick(button);
  await waitFor(() => expect(document.querySelector('.ft__color-panel')).toBeTruthy());
  await new Promise((resolve) => { setTimeout(resolve, 260); });
  expect(onInsert).not.toHaveBeenCalled();
});
