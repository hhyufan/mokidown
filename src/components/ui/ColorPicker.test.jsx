import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import ColorPicker, { ColorPickerPanel } from './ColorPicker';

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
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
      /** 补齐调色区模拟矩形的序列化接口。 */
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
      /** 补齐色相条模拟矩形的序列化接口。 */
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
  ])(
    'sends the native picker the theme with surface %s when wallpaper is off',
    async (surface, accent, opacity, palette) => {
      const style = document.documentElement.style;
      style.setProperty('--surface', surface);
      style.setProperty('--accent', accent);
      style.setProperty('--moki-control-border-opacity', opacity);
      vi.stubGlobal('__TAURI_INTERNALS__', {});
      vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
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
        expect(invoke).toHaveBeenCalledWith('start_color_pick', {
          sessionId: expect.any(String),
          palette,
          wallpaper: undefined,
        });
      });
      expect(button).toHaveAttribute('aria-pressed', 'true');
      expect(button).toBeDisabled();

      const { sessionId } = vi.mocked(invoke).mock.calls[0][1];
      await act(async () => cancel({ payload: { sessionId } }));
      await waitFor(() => expect(invoke).toHaveBeenCalledWith('stop_color_pick', { sessionId }));
      expect(button).toHaveAttribute('aria-pressed', 'false');
      expect(button).toBeEnabled();
    },
  );

  it('cancels an active native picker on window blur and ignores stale results', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    const listeners = new Map();
    vi.mocked(listen).mockImplementation(async (name, listener) => {
      listeners.set(name, listener);
      return () => listeners.delete(name);
    });
    vi.mocked(invoke).mockResolvedValue(undefined);
    const onChange = vi.fn();
    render(<ColorPickerPanel onChange={onChange} />);
    const button = screen.getByLabelText('colorPicker.pick');

    fireEvent.click(button);
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    const oldId = vi.mocked(invoke).mock.calls[0][1].sessionId;
    fireEvent.blur(window);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('stop_color_pick', { sessionId: oldId }),
    );
    await waitFor(() => expect(button).toBeEnabled());

    fireEvent.click(button);
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(3));
    const currentId = vi.mocked(invoke).mock.calls[2][1].sessionId;
    await act(async () =>
      listeners.get('color-picker:picked')({ payload: { sessionId: oldId, color: '#ff0000' } }),
    );
    expect(onChange).not.toHaveBeenCalled();
    expect(button).toBeDisabled();
    await act(async () =>
      listeners.get('color-picker:picked')({ payload: { sessionId: currentId, color: '#00ff00' } }),
    );
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('#00ff00'));
  });
});
