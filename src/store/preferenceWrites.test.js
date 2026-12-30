import { afterEach, expect, it, vi } from 'vitest';
import { createPreferenceStorage } from './preferenceStorage';
import useEditorStore from './useEditorStore';
import useFileStore from './useFileStore';
import useScriptStore from './useScriptStore';
import useSnapshotStore from './useSnapshotStore';
import useExtensionStore from './useExtensionStore';
import useLspStore from './useLspStore';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it('光标、字符数、终端输出、列表和插件运行状态不反复写入相同偏好', () => {
  const setItem = vi.spyOn(Storage.prototype, 'setItem');
  const stores = [
    useEditorStore,
    useScriptStore,
    useSnapshotStore,
    useExtensionStore,
    useLspStore,
    useFileStore,
  ];
  for (const store of stores) {
    store.persist.clearStorage();
    store.setState({});
  }
  expect(setItem).toHaveBeenCalledTimes(stores.length);
  setItem.mockClear();
  for (let i = 0; i < 100; i++) {
    useEditorStore.getState().setCursorPosition({ line: i, column: 2 });
    useEditorStore.getState().setCharacterCount(i);
    useScriptStore.getState().append('stdout', 'hello');
    useSnapshotStore.getState().setPref('padding', i);
    useExtensionStore.getState().setRuntimeError('demo', String(i));
    useLspStore.getState().setStatus('demo', String(i));
    useFileStore.getState().setFiles([{ name: String(i) }]);
  }
  expect(setItem).not.toHaveBeenCalled();
  useEditorStore.getState().setSidebarWidth(390);
  useScriptStore.getState().setHeight(311);
  useSnapshotStore.getState().setQuickPref('padding', 30);
  useExtensionStore.getState().setCatalogUrl('https://example.com');
  useLspStore.getState().setPreferred('xml', 'demo');
  useFileStore.getState().setSortOrder('desc');
  expect(setItem).toHaveBeenCalledTimes(stores.length);
  for (const store of stores) {
    const { name, partialize } = store.persist.getOptions();
    expect(JSON.parse(localStorage.getItem(name))).toEqual({
      state: partialize(store.getState()),
      version: 0,
    });
  }
});

it('写入失败可重试，删除、重读、切换键名或升级版本后重新保存', () => {
  const storage = createPreferenceStorage();
  const preferences = { version: 0, state: { mode: 'split' } };
  const save = vi.spyOn(Storage.prototype, 'setItem');
  save.mockImplementationOnce(() => {
    throw new Error('storage full');
  });
  expect(() => storage.setItem('a', preferences)).toThrow('storage full');
  storage.setItem('a', preferences);
  storage.setItem('a', { version: 0, state: { mode: 'split' } });
  expect(save).toHaveBeenCalledTimes(2);
  storage.removeItem('a');
  storage.setItem('a', preferences);
  expect(storage.getItem('a')).toEqual(preferences);
  storage.setItem('a', preferences);
  storage.setItem('b', preferences);
  storage.setItem('b', { ...preferences, version: 1 });
  expect(save).toHaveBeenCalledTimes(6);
});

it('偏好字段从外部文件接管后即使其他值相同，也要移除本地的旧字段', () => {
  const storage = createPreferenceStorage();
  const shared = [];
  storage.setItem('a', { version: 0, state: { enabled: true, catalog: shared } });
  storage.setItem('a', { version: 0, state: { enabled: true, sources: shared } });
  expect(storage.getItem('a').state).toEqual({ enabled: true, sources: [] });
  storage.setItem('a', { version: 0, state: { enabled: true } });
  expect(storage.getItem('a').state).toEqual({ enabled: true });
});
