import { afterEach, expect, test, vi } from 'vitest';
import { isFirstEditorLaunch, rememberOnboarding, rememberSetup } from './onboarding';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

test('only a clean main desktop window gets an automatic invitation', () => {
  expect(isFirstEditorLaunch()).toBe(false);
  const currentWindow = { label: 'reader' };
  vi.stubGlobal('__TAURI_INTERNALS__', { metadata: { currentWindow } });
  expect(isFirstEditorLaunch()).toBe(false);
  currentWindow.label = 'main';
  expect(isFirstEditorLaunch()).toBe(true);
  for (const key of [
    'mokidown-config',
    'mokidown-session',
    'mokidown-theme',
    'mokidown-editor',
    'mokidown-files',
  ]) {
    localStorage.setItem(key, '{}');
    expect(isFirstEditorLaunch()).toBe(false);
    localStorage.removeItem(key);
  }
});

test('an interrupted setup survives default settings written during startup', () => {
  vi.stubGlobal('__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } } });
  rememberSetup(false);
  localStorage.setItem('mokidown-theme', '{}');
  expect(isFirstEditorLaunch()).toBe(true);
  rememberSetup(true);
  expect(isFirstEditorLaunch()).toBe(false);
  expect(localStorage.getItem('mokidown:onboarding')).toBeNull();
});

test('skipping a replay preserves completion without storing any note text', () => {
  vi.stubGlobal('__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } } });
  rememberOnboarding(false);
  expect(isFirstEditorLaunch()).toBe(false);
  rememberOnboarding(true);
  rememberOnboarding(false);
  expect(localStorage.getItem('mokidown:onboarding')).toBe('completed');
  expect(localStorage.length).toBe(1);
});

test('storage errors never block startup or dismissal', () => {
  vi.stubGlobal('__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } } });
  vi.stubGlobal('localStorage', null);
  expect(isFirstEditorLaunch()).toBe(false);
  expect(() => rememberSetup(true)).not.toThrow();
  expect(() => rememberOnboarding(true)).not.toThrow();
});
