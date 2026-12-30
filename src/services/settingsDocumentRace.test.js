import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { readFileContent, writeFileContent } from '@utils/tauriApi';
import { getLocalSettingsSnapshot } from '@utils/settingsSnapshot';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';
import useEditorStore from '@store/useEditorStore';
import { loadSettingsDocument, prepareSettingsDocumentSave } from './settingsDocuments';
import { withFileOperation } from './localFileGuard';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@utils/tauriApi', () => ({
  readFileContent: vi.fn(),
  writeFileContent: vi.fn(),
  registerWebFile: vi.fn(),
}));

const path = 'C:\\Work\\editor-settings\\local-settings.jsonc';
const initial = [useConfigStore, useThemeStore, useEditorStore].map((store) => [
  store,
  store.getState(),
]);

beforeEach(() => {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
});

afterEach(() => {
  for (const [store, state] of initial) store.setState(state, true);
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each([true, false])(
  '保存后才返回的旧读取不能覆盖配置或回退界面，旧文件需补齐 %s',
  async (missing) => {
    const pending = Promise.withResolvers();
    invoke.mockReturnValueOnce(pending.promise);
    const stale = missing ? {} : getLocalSettingsSnapshot({ includeDeviceLocal: true });
    const loading = loadSettingsDocument('localSettings');
    const saved = '{"fontSize":21}';
    prepareSettingsDocumentSave('c:/work/editor-settings/local-settings.jsonc', saved)();
    pending.resolve({ path, content: JSON.stringify({ ...stale, fontSize: 14 }) });
    expect((await loading).content).toBe(saved);
    expect(useConfigStore.getState().fontSize).toBe(21);
    expect(writeFileContent).not.toHaveBeenCalled();
  },
);

it('外部程序已经替换旧文件时采用最新内容，不能用旧值补齐再写回', async () => {
  invoke.mockResolvedValueOnce({ path, content: '{"fontSize":14}' });
  const content = '{"fontSize":18}';
  readFileContent.mockResolvedValueOnce({ success: true, content });
  const file = await loadSettingsDocument('localSettings');
  expect(readFileContent).toHaveBeenCalledWith(path);
  expect(writeFileContent).not.toHaveBeenCalled();
  expect(file.content).toBe(content);
  expect(useConfigStore.getState().fontSize).toBe(18);
});

it('旧版配置补齐与普通保存共用路径队列，无法确认磁盘版本时放弃补齐', async () => {
  const busy = Promise.withResolvers();
  const prior = withFileOperation(path, () => busy.promise);
  invoke.mockResolvedValueOnce({ path, content: '{"fontSize":21}' });
  readFileContent.mockResolvedValueOnce({ success: false, blockedReason: 'unreadable' });
  const task = loadSettingsDocument('localSettings');
  try {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(readFileContent).not.toHaveBeenCalled();
  } finally {
    busy.resolve();
    await prior;
    await task;
  }
  expect(readFileContent).toHaveBeenCalledOnce();
  expect(writeFileContent).not.toHaveBeenCalled();
  expect(useConfigStore.getState().fontSize).toBe(initial[0][1].fontSize);
});
