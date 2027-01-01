import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { announceMainWindowReady } from './startupHandover';

let invoke;
beforeEach(() => {
  vi.useFakeTimers();
  invoke = vi.fn().mockResolvedValue(undefined);
  window.__TAURI_INTERNALS__ = { invoke };
  document.documentElement.dataset.theme = 'dark';
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete window.__TAURI_INTERNALS__;
  delete document.documentElement.dataset.theme;
});

it('syncs both theme directions on Windows after handover and unsubscribes on cleanup', async () => {
  vi.stubGlobal('navigator', { platform: 'Win32' });
  const store = createStore(() => ({ theme: 'dark' }));
  const stop = announceMainWindowReady(Promise.resolve(), store.subscribe);
  await vi.advanceTimersByTimeAsync(0);
  store.setState({ theme: 'light' });
  store.setState({ theme: 'light', themeUpdatedAt: 10 });
  window.dispatchEvent(new Event('resize'));
  store.setState({ theme: 'dark' });
  stop();
  store.setState({ theme: 'light' });
  expect(invoke.mock.calls).toEqual([
    ['main_window_ready', { dark: true }],
    ['sync_editor_background', { dark: false }],
    ['sync_editor_background', { dark: true }],
  ]);
});

it('does not subscribe on other platforms or for a cancelled Windows startup', async () => {
  const subscribe = vi.fn();
  vi.stubGlobal('navigator', { platform: 'Linux' });
  announceMainWindowReady(Promise.resolve(), subscribe);
  await vi.advanceTimersByTimeAsync(0);
  vi.stubGlobal('navigator', { platform: 'Win32' });
  const cancel = announceMainWindowReady(Promise.resolve(), subscribe);
  cancel();
  await vi.advanceTimersByTimeAsync(0);
  expect(subscribe).not.toHaveBeenCalled();
  expect(invoke).toHaveBeenCalledOnce();
});

it('hands over as soon as the editor is ready and passes the theme', async () => {
  announceMainWindowReady(Promise.resolve());
  await vi.advanceTimersByTimeAsync(0);
  expect(invoke).toHaveBeenCalledExactlyOnceWith('main_window_ready', { dark: true });
  await vi.advanceTimersByTimeAsync(2000);
  expect(invoke).toHaveBeenCalledOnce();
});

it('waits for the complete frame even if startup takes longer than the old timeout', async () => {
  let complete;
  announceMainWindowReady(new Promise((resolve) => { complete = resolve; }));
  await vi.advanceTimersByTimeAsync(2000);
  expect(invoke).not.toHaveBeenCalled();
  complete();
  await vi.advanceTimersByTimeAsync(0);
  expect(invoke).toHaveBeenCalledOnce();
});

it('cancels the obsolete effect during StrictMode remounting', async () => {
  let complete;
  const pending = new Promise((resolve) => { complete = resolve; });
  const cancel = announceMainWindowReady(pending);
  cancel();
  announceMainWindowReady(pending);
  complete();
  await vi.advanceTimersByTimeAsync(2000);
  expect(invoke).toHaveBeenCalledOnce();
});

it('does nothing outside a native window', async () => {
  delete window.__TAURI_INTERNALS__;
  const cancel = announceMainWindowReady(Promise.resolve());
  cancel();
  await vi.advanceTimersByTimeAsync(2000);
  expect(invoke).not.toHaveBeenCalled();
});
