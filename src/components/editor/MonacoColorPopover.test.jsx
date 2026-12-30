import * as React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MonacoColorPopover from './MonacoColorPopover';

globalThis.React = React;

vi.mock('react-i18next', () => ({
  /** 为测试组件提供不依赖语言包的翻译入口。 */
  useTranslation: () => ({
    /** 以稳定的翻译键或测试文案标识界面元素。 */
    t: (key) => key,
  }),
  initReactI18next: {
    type: '3rdParty',
    /** 为测试中的国际化初始化保留兼容入口。 */
    init: () => {},
  },
}));
vi.mock('@components/ui/ColorPicker', () => ({
  /** 用可控颜色面板替身触发选色回调。 */
  ColorPickerPanel: () => <div data-testid="picker-panel" />,
}));

afterEach(cleanup);

describe('MonacoColorPopover', () => {
  it('follows the selected line when the editor scrolls', () => {
    let scroll = null;
    let top = 20;
    const editor = {
      /** 返回用于定位浮层的编辑器容器。 */
      getDomNode: () => ({
        /** 为布局计算提供不依赖浏览器排版的元素边界。 */
        getBoundingClientRect: () => ({ left: 100, top: 50, width: 500, height: 300 }),
      }),
      /** 给出光标相对可见编辑区域的模拟坐标。 */
      getScrolledVisiblePosition: () => ({ left: 12, top, height: 18 }),
      /** 提供测试编辑器的滚动事件订阅入口。 */
      onDidScrollChange: (callback) => {
        scroll = callback;
        return { dispose: vi.fn() };
      },
      /** 允许测试驱动编辑器布局变化的订阅。 */
      onDidLayoutChange: () => ({ dispose: vi.fn() }),
    };
    const element = document.createElement('span');
    document.body.append(element);
    const range = { startLineNumber: 3, startColumn: 8 };

    render(
      <MonacoColorPopover
        info={{ raw: '#8ec200', editor, element, range, x: 0, y: 0 }}
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const panel = document.querySelector('.monaco-color-popover');
    expect(panel.style.top).toBe('96px');

    top = 60;
    act(() => scroll());
    expect(panel.style.top).toBe('136px');
    element.remove();
  });

  it('closes instead of jumping to the corner when the line leaves the viewport', () => {
    let scroll = null;
    const onClose = vi.fn();
    const editor = {
      /** 返回用于定位浮层的编辑器容器。 */
      getDomNode: () => ({
        /** 为布局计算提供不依赖浏览器排版的元素边界。 */
        getBoundingClientRect: () => ({ left: 100, top: 50, width: 500, height: 300 }),
      }),
      /** 给出光标相对可见编辑区域的模拟坐标。 */
      getScrolledVisiblePosition: () => ({ left: 12, top: 20, height: 18 }),
      /** 提供编辑器视口覆盖的文档区间。 */
      getVisibleRanges: () => [{ startLineNumber: 1, endLineNumber: 2 }],
      /** 提供测试编辑器的滚动事件订阅入口。 */
      onDidScrollChange: (callback) => {
        scroll = callback;
        return { dispose: vi.fn() };
      },
      /** 允许测试驱动编辑器布局变化的订阅。 */
      onDidLayoutChange: () => ({ dispose: vi.fn() }),
    };
    const element = document.createElement('span');
    document.body.append(element);

    render(
      <MonacoColorPopover
        info={{
          raw: '#8ec200',
          editor,
          element,
          range: { startLineNumber: 3, startColumn: 8 },
          x: 0,
          y: 0,
        }}
        onApply={vi.fn()}
        onClose={onClose}
      />,
    );

    act(() => scroll());
    expect(onClose).toHaveBeenCalled();
    element.remove();
  });
});
