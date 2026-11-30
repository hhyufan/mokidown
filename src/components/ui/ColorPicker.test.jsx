import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import ColorPicker, { ColorPickerPanel } from './ColorPicker';

globalThis.React = React;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key) => key }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  const style = document.documentElement.style;
  for (const name of ['--surface', '--accent', '--moki-control-border-opacity']) {
    style.removeProperty(name);
  }
});

describe('ColorPicker', () => {
  it('parses valid colour input immediately while preserving invalid drafts until blur', () => {
    const onChange = vi.fn();
    render(<ColorPicker value="#4091ff" onChange={onChange} />);

    const input = screen.getByLabelText('colorPicker.inputLabel');
    expect(input).toHaveValue('#4091ff');

    fireEvent.change(input, { target: { value: 'not-a-color' } });
    expect(input).toHaveValue('not-a-color');
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: 'rgb(239, 68, 68)' } });
    expect(onChange).toHaveBeenCalledWith('#ef4444');

    fireEvent.blur(input);
    expect(input).toHaveValue('#4091ff');
  });

  it('opens the HSV popover panel and updates hue and saturation/value on pointer drag', () => {
    const onChange = vi.fn();
    render(<ColorPicker defaultValue="#4091ff" onChange={onChange} />);

    fireEvent.click(screen.getByLabelText('colorPicker.openPalette'));
    const panel = screen.getByLabelText('colorPicker.saturationValue');
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 100,
      right: 200,
      bottom: 100,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    fireEvent(
      panel,
      Object.assign(new Event('pointerdown', { bubbles: true }), {
        clientX: 200,
        clientY: 0,
        pointerId: 1,
      }),
    );
    expect(onChange).toHaveBeenCalled();
    const lastColor = onChange.mock.calls.at(-1)[0];
    expect(lastColor).toMatch(/^#[0-9a-f]{6}$/);

    const hueBar = screen.getByLabelText('colorPicker.hue');
    vi.spyOn(hueBar, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 180,
      height: 10,
      right: 180,
      bottom: 10,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
    fireEvent(
      hueBar,
      Object.assign(new Event('pointerdown', { bubbles: true }), {
        clientX: 0,
        clientY: 5,
        pointerId: 1,
      }),
    );
    expect(onChange.mock.calls.at(-1)[0]).toBe('#ff0000');
  });

  it('drops alpha channel when allowAlpha is false', () => {
    const onChange = vi.fn();
    render(<ColorPickerPanel defaultValue="#4091ff80" allowAlpha={false} onChange={onChange} />);
    expect(screen.queryByLabelText('colorPicker.alpha')).toBeNull();

    const input = screen.getByLabelText('colorPicker.inputLabel');
    expect(input).toHaveValue('#4091ff');
    fireEvent.change(input, { target: { value: 'rgba(255, 0, 0, 0.5)' } });
    expect(onChange).toHaveBeenCalledWith('#ff0000');
  });

  it.each([
    ['#fff', '#4091ff', '24%', { surface: [255, 255, 255], border: [209, 229, 255] }],
    ['rgba(30, 30, 30, 1)', '#5a9fff', '32%', { surface: [30, 30, 30], border: [49, 71, 102] }],
  ])('sends the native picker the theme with surface %s when wallpaper is off', async (surface, accent, opacity, palette) => {
    const style = document.documentElement.style;
    style.setProperty('--surface', surface);
    style.setProperty('--accent', accent);
    style.setProperty('--moki-control-border-opacity', opacity);
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    let cancel;
    vi.mocked(listen).mockImplementation(async (event, callback) => {
      if (event === 'color-picker:cancelled') cancel = callback;
      return () => {};
    });
    vi.mocked(invoke).mockResolvedValue(undefined);

    render(<ColorPickerPanel />);
    const button = screen.getByLabelText('colorPicker.pick');
    fireEvent.click(button);
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith('start_color_pick', { palette, wallpaper: undefined });
    });
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button).toBeDisabled();

    await act(async () => cancel());
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('stop_color_pick'));
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(button).toBeEnabled();
  });
});
