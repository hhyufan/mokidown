import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAppearancePreview } from '@store/useAppearancePreview';
import useThemeStore from '@store/useThemeStore';
import { playAppearance } from './appearancePlayback';

let cleanup;
beforeEach(() => {
  vi.useFakeTimers();
  useThemeStore.getState().setTheme('light');
});
afterEach(() => {
  cleanup?.();
  vi.useRealTimers();
});

it('previews both themes without writing preferences or announcing a system theme change', () => {
  const saved = localStorage.getItem('mokidown-theme');
  const listener = vi.fn();
  const stop = useThemeStore.subscribe(listener);
  const controls = { done: vi.fn(), point: vi.fn() };
  try {
    cleanup = playAppearance('theme', controls, {});
    vi.advanceTimersByTime(600);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(useAppearancePreview.getState().theme).toBe('dark');
    expect(localStorage.getItem('mokidown-theme')).toBe(saved);
    vi.runAllTimers();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(useAppearancePreview.getState().theme).toBeNull();
    expect(listener).not.toHaveBeenCalled();
    expect(controls.point).toHaveBeenCalledTimes(2);
    expect(controls.done).toHaveBeenCalledOnce();
  } finally {
    stop();
  }
});

it('stops the theme animation immediately when the user chooses a theme', () => {
  const controls = { done: vi.fn(), point: vi.fn() };
  cleanup = playAppearance('theme', controls, {});
  vi.advanceTimersByTime(600);
  useThemeStore.getState().setTheme('dark');
  vi.runAllTimers();
  expect(useAppearancePreview.getState().theme).toBeNull();
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(controls.point).toHaveBeenCalledOnce();
  expect(controls.done).toHaveBeenCalledOnce();
});

it('opens the real settings page before demonstrating three navigation buttons', () => {
  const controls = { done: vi.fn(), point: vi.fn(() => true) };
  const openSettings = vi.fn();
  cleanup = playAppearance('settings', controls, { openSettings });
  expect(openSettings).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(openSettings).toHaveBeenCalledOnce();
  expect(useAppearancePreview.getState().settingsPage).toBe('general');
  cleanup();
  cleanup = playAppearance('preferences', controls, { openSettings });
  vi.runAllTimers();
  expect(useAppearancePreview.getState().settingsPage).toBe('shortcuts');
  expect(controls.point).toHaveBeenCalledTimes(4);
  expect(controls.done).toHaveBeenCalledTimes(2);
  cleanup();
  expect(useAppearancePreview.getState().settingsPage).toBeNull();
});
