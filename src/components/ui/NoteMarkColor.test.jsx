import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import NoteMarkColor from './NoteMarkColor';

globalThis.React = React;
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

afterEach(cleanup);

it('previews colour changes while the picker is dragged', async () => {
  const onPreview = vi.fn();
  render(
    <NoteMarkColor value="#ff0000" label="colour" onPreview={onPreview} onChange={vi.fn()} />,
  );

  fireEvent.click(document.querySelector('.note-mark-color-dot'));
  const panel = await waitFor(() => document.querySelector('.moki-color-picker__panel'));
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
