import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import useConfigStore from '@store/useConfigStore';
import useEditorStore from '@store/useEditorStore';
import { DEFAULT_NOTE_MARKS } from '@utils/noteMarks';
import { writeNoteMarkOverride } from '@utils/noteMarkOverrides';
import NoteLegendBar from './NoteLegendBar';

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

beforeEach(() => {
  localStorage.clear();
  useConfigStore.setState({ noteMarks: DEFAULT_NOTE_MARKS.map((mark) => ({ ...mark })) });
  useEditorStore.setState({ tabs: [], activeTabId: null });
});
afterEach(cleanup);

it('renders a compact editable legend without a heading or wash sample', () => {
  const { container } = render(<NoteLegendBar open />);

  expect(screen.getAllByRole('textbox')).toHaveLength(3);
  expect(container.querySelector('.note-legend__heading')).toBeNull();
  expect(container.querySelector('.note-legend__wash')).toBeNull();
  expect(container.querySelector('.note-legend__close')).toBeNull();
});

it('keeps temporary labels while hidden, and a new mount restores defaults', () => {
  const { rerender, unmount } = render(<NoteLegendBar open />);
  const input = screen.getAllByRole('textbox')[0];
  fireEvent.change(input, { target: { value: '复习' } });

  rerender(<NoteLegendBar open={false} />);
  rerender(<NoteLegendBar open />);
  expect(screen.getAllByRole('textbox')[0]).toHaveValue('复习');

  unmount();
  render(<NoteLegendBar open />);
  expect(screen.getAllByRole('textbox')[0]).toHaveValue(DEFAULT_NOTE_MARKS[0].label);
});

it('loads per-file overrides with priority over global defaults', () => {
  useEditorStore.setState({
    tabs: [{ id: 'tab-1', path: 'C:\\notes\\a.md', name: 'a.md', content: 'x' }],
    activeTabId: 'tab-1',
  });
  writeNoteMarkOverride('path:C:\\notes\\a.md', [
    { color: '#22c55e', label: '复习' },
    DEFAULT_NOTE_MARKS[1],
    DEFAULT_NOTE_MARKS[2],
  ]);

  const { container, unmount } = render(<NoteLegendBar open />);
  expect(screen.getAllByRole('textbox')[0]).toHaveValue('复习');
  expect(container.querySelector('.note-mark-color-dot')).toHaveStyle({
    background: '#22c55e',
  });

  fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: '二刷' } });
  unmount();
  render(<NoteLegendBar open />);
  expect(screen.getAllByRole('textbox')[0]).toHaveValue('二刷');

  // Global defaults never replace this file's temporary colours.
  act(() => {
    useConfigStore.setState({
      noteMarks: [
        { ...DEFAULT_NOTE_MARKS[0], color: '#000000' },
        { ...DEFAULT_NOTE_MARKS[1], color: '#ffffff' },
        DEFAULT_NOTE_MARKS[2],
      ],
    });
  });
  const dots = document.querySelectorAll('.note-mark-color-dot');
  expect(dots[0]).toHaveStyle({ background: '#22c55e' });
  expect(dots[1]).toHaveStyle({ background: '#f59e0b' });
});

it('synchronizes the legend shadow color with the covered background, theme and background opacity', async () => {
  const originalElementsFromPoint = document.elementsFromPoint;
  const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 600,
    top: 500,
    right: 780,
    bottom: 522,
    width: 180,
    height: 22,
    x: 600,
    y: 500,
  });

  try {
    document.documentElement.dataset.theme = 'light';
    document.documentElement.style.setProperty('--surface', '#ffffff');
    const { container, unmount } = render(
      <div className="editor-content">
        <pre
          data-testid="covered-block"
          style={{ display: 'block', backgroundColor: 'rgba(64, 145, 255, 0.2)' }}
        />
        <NoteLegendBar open />
      </div>,
    );
    const host = container.querySelector('.editor-content');
    const block = container.querySelector('[data-testid="covered-block"]');
    const legend = container.querySelector('.note-legend');
    /** 模拟指针位置下的图例和可交互节点。 */
    document.elementsFromPoint = () => [block, host, document.body, document.documentElement];

    // Trigger sync via theme attribute update: light surface (#ffffff) + 20% blue block (#4091ff).
    await act(async () => {
      document.documentElement.setAttribute('data-theme', 'light');
    });
    expect(legend.style.getPropertyValue('--note-legend-shadow')).toBe('rgb(217, 233, 255)');
    expect(legend.style.getPropertyValue('--note-legend-overlay')).toBe('rgba(64, 145, 255, 0.2)');

    // Switching to dark theme updates the shadow color from the dark surface + covered block.
    await act(async () => {
      document.documentElement.style.setProperty('--surface', 'rgb(30, 30, 30)');
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    expect(legend.style.getPropertyValue('--note-legend-shadow')).toBe('rgb(37, 53, 75)');

    // Enabling wallpaper mode updates popup coordinates and blends with the wallpaper base.
    await act(async () => {
      document.documentElement.style.setProperty('--moki-background-base', '#181818');
      document.documentElement.style.setProperty('--moki-background-opacity', '0.35');
      document.body.classList.add('moki-has-background');
    });
    expect(legend.style.getPropertyValue('--moki-popup-x')).toBe('600px');
    expect(legend.style.getPropertyValue('--moki-popup-y')).toBe('500px');
    expect(legend.style.getPropertyValue('--note-legend-shadow')).toBe('rgb(32, 48, 70)');

    unmount();
  } finally {
    rectSpy.mockRestore();
    document.elementsFromPoint = originalElementsFromPoint;
    document.body.classList.remove('moki-has-background');
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.style.removeProperty('--surface');
    document.documentElement.style.removeProperty('--moki-background-base');
    document.documentElement.style.removeProperty('--moki-background-opacity');
  }
});
