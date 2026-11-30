import * as React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MonacoColorPopover from './MonacoColorPopover';

globalThis.React = React;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));
vi.mock('@components/ui/ColorPicker', () => ({
  ColorPickerPanel: () => <div data-testid="picker-panel" />,
}));

afterEach(cleanup);

describe('MonacoColorPopover', () => {
  it('follows the selected line when the editor scrolls', () => {
    let scroll = null;
    let top = 20;
    const editor = {
      getDomNode: () => ({
        getBoundingClientRect: () => ({ left: 100, top: 50, width: 500, height: 300 }),
      }),
      getScrolledVisiblePosition: () => ({ left: 12, top, height: 18 }),
      onDidScrollChange: (callback) => {
        scroll = callback;
        return { dispose: vi.fn() };
      },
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
      getDomNode: () => ({
        getBoundingClientRect: () => ({ left: 100, top: 50, width: 500, height: 300 }),
      }),
      getScrolledVisiblePosition: () => ({ left: 12, top: 20, height: 18 }),
      getVisibleRanges: () => [{ startLineNumber: 1, endLineNumber: 2 }],
      onDidScrollChange: (callback) => {
        scroll = callback;
        return { dispose: vi.fn() };
      },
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
