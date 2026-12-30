import * as React from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import NoteMarkColor from './NoteMarkColor';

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

afterEach(cleanup);

it.each([
  [150, undefined, '176px'],
  [560, undefined, '274px'],
  [560, 'below', '586px'],
])('按可视区域分配浮层空间，显式方向优先，锚点 %i，指定 %s', (top, placement, expected) => {
  vi.stubGlobal('visualViewport', {
    offsetTop: 100,
    offsetLeft: 0,
    height: 800,
    width: 900,
    /** 接受被测组件的事件订阅并模拟事件源。 */
    addEventListener() {},
    /** 模拟卸载时解除事件响应函数。 */
    removeEventListener() {},
  });
  try {
    render(<NoteMarkColor value="#112233" placement={placement} label="颜色" onChange={vi.fn()} />);
    const dot = document.querySelector('.note-mark-color-dot');
    /** 提供笔记标记色点的锚定矩形。 */
    dot.getBoundingClientRect = () => ({ left: 120, top, bottom: top + 20 });
    fireEvent.click(dot);
    expect(document.querySelector('.note-mark-color-panel').style.top).toBe(expected);
  } finally {
    cleanup();
    vi.unstubAllGlobals();
  }
});

it('拖动取色器时实时预览选中颜色', async () => {
  const onPreview = vi.fn();
  render(<NoteMarkColor value="#ff0000" label="colour" onPreview={onPreview} onChange={vi.fn()} />);

  fireEvent.click(document.querySelector('.note-mark-color-dot'));
  const panel = await waitFor(() => document.querySelector('.moki-color-picker__panel'));
  /** 指定颜色面板的测试尺寸和位置。 */
  panel.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    right: 100,
    bottom: 100,
    width: 100,
    height: 100,
  });
  panel.dispatchEvent(
    new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 80, clientY: 50 }),
  );

  expect(onPreview).toHaveBeenCalled();
  await waitFor(() =>
    expect(document.querySelector('.note-mark-color-dot')).not.toHaveStyle({
      background: '#ff0000',
    }),
  );
});
