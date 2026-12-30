import { afterEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import i18n from '@/i18n';
import useConfigStore from '@store/useConfigStore';
import useEditorStore from '@store/useEditorStore';
import useExtensionStore from '@store/useExtensionStore';
import useLspStore from '@store/useLspStore';
import useThemeStore from '@store/useThemeStore';
import { clearBuffer, setBuffer } from '@utils/editorBuffer';
import { getLocalSettingsSnapshot } from '@utils/settingsSnapshot';
import { readFileContent, saveFile } from '@utils/tauriApi';
import { forgetDiskBaseline } from './localFileGuard';
import { saveExistingFile } from './localFileOperations';
import {
  getImageHostRule,
  loadSettingsDocument,
  loadSettingsDocuments,
  prepareSettingsDocumentSave,
} from './settingsDocuments';
import { settingsDocumentKind } from './settingsDocumentPaths';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@utils/tauriApi', () => ({
  registerWebFile: vi.fn(),
  readFileContent: vi.fn(),
  saveFile: vi.fn(),
}));

const originalLsp = useLspStore.getState();
const originalExtensions = useExtensionStore.getState();
const languagePath = 'C:\\work\\editor-settings\\language-plugins.jsonc';
const servicePath = 'C:\\work\\editor-settings\\service-plugin-sources.jsonc';
const source = 'https://example.com/plugins.json';
const manifest = {
  id: 'sample.server',
  name: 'Sample',
  languages: ['sample'],
  install: { kind: 'npm' },
};

afterEach(() => {
  useLspStore.setState(originalLsp, true);
  useExtensionStore.setState(originalExtensions, true);
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each([
  { configured: 'C:\\用户资料\\MokiDown', directory: 'C:\\用户资料\\MokiDown' },
  { configured: '', directory: null },
])(
  'loads every settings document with the configured IPC directory $directory',
  async ({ configured, directory }) => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    const previous = useConfigStore.getState().settingsDocumentDirectory;
    useConfigStore.setState({ settingsDocumentDirectory: configured });
    const names = {
      imageHost: 'image-host.jsonc',
      languagePlugins: 'language-plugins.jsonc',
      servicePlugins: 'service-plugin-sources.jsonc',
      localSettings: 'local-settings.jsonc',
    };
    invoke.mockImplementation(async (_command, { kind, seed, directory: root }) => {
      if (root !== null && typeof root !== 'string') throw new TypeError('Expected a path or null');
      return { path: `${root ?? 'C:\\default'}\\editor-settings\\${names[kind]}`, content: seed };
    });
    try {
      const results = await loadSettingsDocuments();
      expect(invoke).toHaveBeenCalledTimes(Object.keys(names).length);
      for (const kind of Object.keys(names)) {
        expect(invoke).toHaveBeenCalledWith('open_settings_document', {
          kind,
          seed: expect.any(String),
          directory,
        });
      }
      expect(results).toMatchObject(
        Object.values(names).map((name) => ({ status: 'fulfilled', value: { name } })),
      );
    } finally {
      useConfigStore.setState({ settingsDocumentDirectory: previous });
    }
  },
);

it('migrates the upload rule once and validates edits before publishing them', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  invoke.mockImplementation(async (_command, { seed }) => ({
    path: 'C:\\settings\\image-host.jsonc',
    content: seed,
  }));
  useConfigStore.setState({
    imageDefaultDir: 'https://example.com/upload',
    imageUploadRule: '{\n  // Preserve this comment\n  "url": "https://example.com/upload"\n}',
  });
  const file = await loadSettingsDocument('imageHost');
  expect(file.content).toContain('// Preserve this comment');
  expect(getImageHostRule().url).toBe('https://example.com/upload');
  expect(useConfigStore.getState().imageUploadRule).toBe('');
  expect(() => prepareSettingsDocumentSave(file.path, '{"url":null')).toThrow();
  const publish = prepareSettingsDocumentSave(file.path, '{"url":"https://example.com/new"}');
  expect(getImageHostRule().url).toBe('https://example.com/upload');
  publish();
  expect(getImageHostRule().url).toBe('https://example.com/new');
});

it('moves language sources and custom manifests into a distinct file', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  invoke.mockImplementation(async (_command, { seed }) => ({
    path: 'C:\\settings\\language-plugins.jsonc',
    content: seed,
  }));
  useLspStore.setState({ sources: [source], catalog: [manifest] });
  const { content, path } = await loadSettingsDocument('languagePlugins');
  expect(JSON.parse(content)).toEqual({ sources: [source], manifests: [manifest] });
  expect(useLspStore.getState().externalConfigLoaded).toBe(true);
  expect(prepareSettingsDocumentSave(path, '{"sources":[],"manifests":[]}')).toBeTypeOf('function');
});

it('拒绝裸清单、错拼的根键和无效条目，保留已有目录和清单', () => {
  const previous = {
    sources: [source],
    catalog: [manifest],
    remoteCatalog: [{ source, manifest }],
  };
  useLspStore.setState(previous);
  for (const invalid of [
    manifest,
    {},
    { source, manifests: [] },
    { sources: [], manifest },
    { sources: [source], manifests: [null] },
    { sources: ['not a URL'], manifests: [] },
    { sources: [], manifests: manifest },
    { catalogUrl: source },
  ]) {
    expect(() => prepareSettingsDocumentSave(languagePath, JSON.stringify(invalid))).toThrow(
      'settings.documents.invalidPluginSources',
    );
  }
  expect(useLspStore.getState()).toMatchObject(previous);
  expect(
    prepareSettingsDocumentSave('C:\\work\\language-plugins.jsonc', JSON.stringify(manifest)),
  ).toBeNull();
});

it('加载的语言插件配置误改为单个清单时，保存返回本地化提示且不写盘', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  const editor = useEditorStore.getState();
  const content = JSON.stringify({ sources: [source], manifests: [manifest] });
  invoke.mockResolvedValue({ path: languagePath, content });
  const file = await loadSettingsDocument('languagePlugins');
  const previous = useLspStore.getState();
  try {
    editor.openFile(file);
    setBuffer(file.path, JSON.stringify(manifest));
    useEditorStore.getState().markTabDirty(file.path);
    readFileContent.mockResolvedValue({ success: true, content });
    const result = await saveExistingFile(file.path, content, undefined, file.path);
    expect(result).toEqual({
      success: false,
      message: i18n.t('settings.documents.invalidPluginSources'),
    });
    expect(result.message).toContain('manifests');
    expect(saveFile).not.toHaveBeenCalled();
    expect(useLspStore.getState()).toBe(previous);
    expect(useEditorStore.getState().getActiveTab().modified).toBe(true);
  } finally {
    clearBuffer(file.path);
    forgetDiskBaseline(file.path);
    useEditorStore.setState(editor, true);
  }
});

it('已加载的配置只改清单时保留目录和远端结果，重启后从实际保存的配置恢复', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', undefined);
  const key = 'mokidown-document:languagePlugins';
  localStorage.setItem(key, JSON.stringify({ sources: [source], manifests: [] }));
  try {
    const { path } = await loadSettingsDocument('languagePlugins');
    const remoteCatalog = [{ source, manifest }];
    useLspStore.setState({ remoteCatalog });
    const next = JSON.stringify({ sources: [source], manifests: [manifest] });
    prepareSettingsDocumentSave(path, next)();
    expect(useLspStore.getState()).toMatchObject({
      sources: [source],
      catalog: [manifest],
      remoteCatalog,
    });
    expect(() => prepareSettingsDocumentSave(path, '{"manifests":[]}')).toThrow(
      'settings.documents.invalidPluginSources',
    );
    expect(localStorage.getItem(key)).toBe(next);
    useLspStore.setState(originalLsp, true);
    await loadSettingsDocument('languagePlugins');
    expect(useLspStore.getState()).toMatchObject({ sources: [source], catalog: [manifest] });
  } finally {
    localStorage.removeItem(key);
  }
});

it('保存时不能省略已有内容的列表，显式空数组只在保存成功后生效', () => {
  const previous = {
    sources: [source],
    catalog: [manifest],
    remoteCatalog: [{ source, manifest }],
  };
  useLspStore.setState(previous);
  for (const partial of [{ manifests: [] }, { sources: [] }]) {
    expect(() => prepareSettingsDocumentSave(languagePath, JSON.stringify(partial))).toThrow(
      'settings.documents.invalidPluginSources',
    );
  }
  const publish = prepareSettingsDocumentSave(languagePath, '{"sources":[],"manifests":[]}');
  expect(useLspStore.getState()).toMatchObject(previous);
  publish();
  expect(useLspStore.getState()).toMatchObject({ sources: [], catalog: [], remoteCatalog: [] });
});

it.each([
  [{ sources: [source] }, { sources: [source], catalog: [] }],
  [{ manifests: [manifest] }, { sources: [], catalog: [manifest] }],
])('兼容仅含一个列表的旧配置，保存后重新加载结果一致 %j', async (config, expected) => {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  const content = '// 旧配置\n' + JSON.stringify(config);
  invoke.mockResolvedValue({ path: languagePath, content });
  await loadSettingsDocument('languagePlugins');
  expect(useLspStore.getState()).toMatchObject(expected);
  prepareSettingsDocumentSave(languagePath, content)();
  useLspStore.setState(originalLsp, true);
  await loadSettingsDocument('languagePlugins');
  expect(useLspStore.getState()).toMatchObject(expected);
});

it('服务插件来源要求 catalogUrl，显式空字符串才清空目录', () => {
  const previous = { catalogUrl: source, catalog: [manifest] };
  useExtensionStore.setState(previous);
  for (const invalid of [
    {},
    { sources: [] },
    { catalogURL: source },
    { catalogUrl: '', ...manifest },
  ]) {
    expect(() => prepareSettingsDocumentSave(servicePath, JSON.stringify(invalid))).toThrow(
      'settings.documents.invalidPluginSources',
    );
  }
  const publish = prepareSettingsDocumentSave(servicePath, '{"catalogUrl":""}');
  expect(useExtensionStore.getState()).toMatchObject(previous);
  publish();
  expect(useExtensionStore.getState()).toMatchObject({ catalogUrl: '', catalog: [] });
});

it('recognizes settings documents by path after restore or folder open', () => {
  expect(settingsDocumentKind('C:\\work\\editor-settings\\image-host.jsonc')).toBe('imageHost');
  expect(settingsDocumentKind('C:\\work\\editor-settings\\local-settings.jsonc')).toBe(
    'localSettings',
  );
  expect(settingsDocumentKind('C:\\work\\notes\\image-host.jsonc')).toBeUndefined();
});

it('本地设置写入失败不改变主题、字号或布局，重试成功后才发布一次', async () => {
  const path = 'C:\\work\\editor-settings\\local-settings.jsonc';
  const config = useConfigStore.getState();
  const theme = useThemeStore.getState();
  const editor = useEditorStore.getState();
  const original = getLocalSettingsSnapshot({ includeDeviceLocal: true });
  const previous = JSON.stringify(original);
  const next = {
    ...original,
    theme: original.theme === 'dark' ? 'light' : 'dark',
    fontSize: original.fontSize + 1,
    editorState: { ...original.editorState, sidebarVisible: !original.editorState.sidebarVisible },
  };
  const content = JSON.stringify(next);
  const changed = vi.fn();
  const unsubscribe = useThemeStore.subscribe(changed);
  try {
    editor.openFile({ path, name: 'local-settings.jsonc', content: previous });
    setBuffer(path, content);
    useEditorStore.getState().markTabDirty(path);
    readFileContent.mockResolvedValue({ success: true, content: previous });
    saveFile.mockResolvedValueOnce({ success: false }).mockResolvedValueOnce({ success: true });
    /** 提交设置文档以验证持久化和配置回写。 */
    const save = () => saveExistingFile(path, content, undefined, path);
    expect(await save()).toMatchObject({ success: false });
    expect(saveFile).toHaveBeenCalledOnce();
    expect(changed).not.toHaveBeenCalled();
    expect(useConfigStore.getState().fontSize).toBe(original.fontSize);
    expect(useEditorStore.getState().sidebarVisible).toBe(original.editorState.sidebarVisible);
    expect(await save()).toMatchObject({ success: true });
    expect(changed).toHaveBeenCalledOnce();
    expect(useThemeStore.getState().theme).toBe(next.theme);
    expect(useConfigStore.getState().fontSize).toBe(next.fontSize);
    expect(useEditorStore.getState().sidebarVisible).toBe(next.editorState.sidebarVisible);
    expect(saveFile).toHaveBeenCalledTimes(2);
  } finally {
    unsubscribe();
    clearBuffer(path);
    forgetDiskBaseline(path);
    useConfigStore.setState(config, true);
    useEditorStore.setState(editor, true);
    useThemeStore.setState(theme, true);
    document.documentElement.dataset.theme = theme.theme;
  }
});

it('applies default wallpaper transparency from the local settings document', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  const path = 'C:\\settings\\local-settings.jsonc';
  invoke.mockImplementation(async (_command, { seed }) => ({ path, content: seed }));
  const file = await loadSettingsDocument('localSettings');
  expect(JSON.parse(file.content).defaultBackgroundTransparency).toEqual({ light: 40, dark: 40 });

  const publish = prepareSettingsDocumentSave(
    path,
    `{
    "defaultBackgroundEnabled": true,
    "defaultBackgroundTransparency": { "light": 0, "dark": 85 },
    "backgroundTransparency": { "light": 22, "dark": 70 }
  }`,
  );
  publish();
  expect(getLocalSettingsSnapshot({ includeDeviceLocal: true })).toMatchObject({
    defaultBackgroundEnabled: true,
    defaultBackgroundTransparency: { light: 0, dark: 85 },
    backgroundTransparency: { light: 22, dark: 70 },
  });
  expect(getLocalSettingsSnapshot()).not.toHaveProperty('defaultBackgroundTransparency');
  expect(getLocalSettingsSnapshot()).not.toHaveProperty('defaultBackgroundEnabled');
});
