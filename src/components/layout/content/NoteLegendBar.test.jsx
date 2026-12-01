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
  useTranslation: () => ({ t: (key) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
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
