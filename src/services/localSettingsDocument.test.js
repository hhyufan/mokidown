import { afterEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';
import useEditorStore from '@store/useEditorStore';
import { readFileContent, writeFileContent } from '@utils/tauriApi';
import { getLocalSettingsSnapshot } from '@utils/settingsSnapshot';
import { loadSettingsDocument, prepareSettingsDocumentSave } from './settingsDocuments';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@utils/tauriApi', () => ({
  readFileContent: vi.fn(),
  writeFileContent: vi.fn(),
  registerWebFile: vi.fn(),
}));

const path = 'C:\\settings\\editor-settings\\local-settings.jsonc';
const original = [useConfigStore, useEditorStore, useThemeStore].map((store) => [
  store,
  store.getState(),
]);
/** 生成用于比对设置变化的配置快照。 */
const snapshot = () => getLocalSettingsSnapshot({ includeDeviceLocal: true });
/** 初始化本地设置文档并返回待测操作。 */
const load = () => loadSettingsDocument('localSettings');

afterEach(() => {
  for (const [store, state] of original) store.setState(state, true);
  document.documentElement.dataset.theme = useThemeStore.getState().theme;
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('界面修改优先于已读过且未再变更的本地设置，重复载入无额外发布', async () => {
  const file = await load();
  const before = snapshot();
  useConfigStore.getState().setConfig('fontSize', before.fontSize + 3);
  useConfigStore.getState().setConfig('htmlPreviewPort', 3271);
  useEditorStore.setState({ sidebarWidth: 401 });
  useThemeStore.getState().setTheme(before.theme === 'dark' ? 'light' : 'dark');
  const expected = snapshot();
  const listener = vi.fn();
  const unsubscribe = useConfigStore.subscribe(listener);
  try {
    expect((await load()).content).toBe(file.content);
    expect(snapshot()).toEqual(expected);
    expect(listener).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
  }
});

it('外部调整字号与部分布局时只采用文件真正改动的项，之后的手动保存沿用同一规则', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  const doc = snapshot();
  invoke.mockImplementation(async () => ({ path, content: JSON.stringify(doc) }));
  await load();
  useConfigStore.getState().setConfig('fontFamily', 'Editor UI');
  useEditorStore.setState({ sidebarWidth: 401 });
  doc.fontSize += 2;
  doc.editorState.toolbarVisible = !doc.editorState.toolbarVisible;
  await load();
  expect(snapshot()).toMatchObject({
    fontSize: doc.fontSize,
    fontFamily: 'Editor UI',
    editorState: { sidebarWidth: 401, toolbarVisible: doc.editorState.toolbarVisible },
  });
  doc.fontSize += 1;
  prepareSettingsDocumentSave(path, JSON.stringify(doc))();
  expect(snapshot()).toMatchObject({ fontSize: doc.fontSize, fontFamily: 'Editor UI' });
  useConfigStore.getState().setConfig('fontSize', 19);
  await load();
  expect(snapshot().fontSize).toBe(19);
});

it('目录切换后不沿用另一份设置文件的历史值', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  const content = JSON.stringify({ ...snapshot(), fontSize: 17 });
  invoke.mockResolvedValueOnce({ path, content }).mockResolvedValueOnce({
    path: 'D:\\other\\editor-settings\\local-settings.jsonc',
    content,
  });
  await load();
  useConfigStore.getState().setConfig('fontSize', 21);
  await loadSettingsDocument('localSettings', 'D:\\other');
  expect(snapshot().fontSize).toBe(17);
});

it.each([
  [path, 'c:/SETTINGS/editor-settings/local-settings.jsonc'],
  [
    '\\\\Server\\Share\\editor-settings\\local-settings.jsonc',
    '//server/share/editor-settings/local-settings.jsonc',
  ],
])('旧基准记录原始路径 %s，换用同一文件的 Windows 别名仍保留界面偏好', (originalPath, alias) => {
  localStorage.setItem(
    'mokidown-local-settings-baseline',
    JSON.stringify({
      path: originalPath,
      values: { fontSize: 14, restoreLastSession: true },
    }),
  );
  useConfigStore.getState().setConfig('fontSize', 20);
  prepareSettingsDocumentSave(alias, '{"fontSize":14,"restoreLastSession":false}')();
  expect(snapshot()).toMatchObject({ fontSize: 20, restoreLastSession: false });
  useConfigStore.getState().setConfig('restoreLastSession', true);
  prepareSettingsDocumentSave(originalPath, '{"fontSize":14,"restoreLastSession":false}')();
  expect(snapshot()).toMatchObject({ fontSize: 20, restoreLastSession: true });
});

it('区分大小写的本地目录使用独立基准', () => {
  const content = '{"fontSize":14}';
  prepareSettingsDocumentSave('/Work/editor-settings/local-settings.jsonc', content)();
  useConfigStore.getState().setConfig('fontSize', 20);
  prepareSettingsDocumentSave('/work/editor-settings/local-settings.jsonc', content)();
  expect(snapshot().fontSize).toBe(14);
});

it('切换配置目录后，旧目录迟到的读取不能覆盖最新状态或写回旧文件', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  const pending = Promise.withResolvers();
  invoke.mockReturnValueOnce(pending.promise);
  const old = load();
  useConfigStore.getState().setConfig('settingsDocumentDirectory', 'D:\\other');
  const before = snapshot();
  pending.resolve({ path, content: '{"fontSize":24}' });
  await old;
  expect(snapshot()).toEqual(before);
  expect(writeFileContent).not.toHaveBeenCalled();
});

it('只缺 editorState 子字段时也补齐旧文件，无需覆盖用户指定的宽度', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  const expected = snapshot().editorState;
  const doc = { ...snapshot(), editorState: { sidebarWidth: 380 } };
  invoke.mockResolvedValueOnce({ path, content: JSON.stringify(doc) });
  readFileContent.mockResolvedValueOnce({ success: true, content: JSON.stringify(doc) });
  const file = await load();
  expect(JSON.parse(file.content).editorState).toEqual({ ...expected, sidebarWidth: 380 });
  expect(writeFileContent).toHaveBeenCalledExactlyOnceWith(path, file.content);
});

it('带注释的手写局部设置可直接应用，不因自动补齐丢掉注释或重置无关字段', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  useConfigStore.getState().setConfig('fontFamily', 'My Font');
  const content = '{\n  // 保留我的备注\n  "fontSize": 18\n}';
  invoke.mockResolvedValueOnce({ path, content });
  expect((await load()).content).toBe(content);
  expect(snapshot()).toMatchObject({ fontSize: 18, fontFamily: 'My Font' });
  expect(writeFileContent).not.toHaveBeenCalled();
});
