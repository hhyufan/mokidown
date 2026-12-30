import { SDK_VERSION } from '../../shared/plugin-api.mjs';
import { afterEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { createExtensionBridge } from './extensionBridge';
import useEditorStore from '@store/useEditorStore';
import useThemeStore from '@store/useThemeStore';
import usePluginContributions from '@store/usePluginContributions';
const mocks = vi.hoisted(() => ({ values: new Map(), save: vi.fn(), notify: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/plugin-store', () => ({
  /** 准备插件权限测试需要的隔离模块。 */
  load: async () => ({
    /** 从插件的模拟存储中读取指定键。 */
    get: (key) => mocks.values.get(key),
    /** 在模拟存储中更新插件数据。 */
    set: (key, value) => mocks.values.set(key, value),
    /** 列出当前插件可见的存储键。 */
    keys: async () => [...mocks.values.keys()],
    /** 移除测试插件指定的存储记录。 */
    delete: async (key) => mocks.values.delete(key),
    save: mocks.save,
  }),
}));
vi.mock('@store/useNotificationStore', () => ({
  default: {
    /** 提供被测模块需要的当前状态快照。 */
    getState: () => ({ notify: mocks.notify }),
  },
}));
const cleanups = [];
afterEach(() => {
  cleanups.splice(0).forEach((stop) => stop());
  useEditorStore.setState({ tabs: [], activeTabId: null });
  usePluginContributions.getState().clearPlugin('test.capabilities');
  mocks.values.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
/** 为给定权限创建宿主通信桥。 */
function bridge(permissions = []) {
  vi.stubGlobal('crypto', webcrypto);
  const port = { start: vi.fn(), close: vi.fn(), postMessage: vi.fn() };
  let id = 0;
  const instance = createExtensionBridge(
    {
      package: {
        id: 'test.capabilities',
        name: 'Capabilities',
        format: 'mokidown-extension-v2',
        permissions,
        configuration: {
          fields: [
            { key: 'label', type: 'text', default: 'Reader' },
            { key: 'credential', type: 'secret' },
            { key: 'workspace', type: 'directory' },
          ],
        },
      },
      settings: { label: 'Custom', credential: 'hidden', workspace: '/private/notes' },
    },
    port,
  );
  cleanups.push(instance.dispose);
  return {
    port,
    stop: instance.dispose,
    /** 发送带权限条件的能力请求。 */
    request: async (method, args = {}) => {
      const requestId = ++id;
      port.onmessage({ data: { id: requestId, method, args } });
      await vi.waitFor(() =>
        expect(port.postMessage.mock.calls.some(([message]) => message.id === requestId)).toBe(
          true,
        ),
      );
      return port.postMessage.mock.calls.find(([message]) => message.id === requestId)[0];
    },
  };
}
it('discovers only granted capabilities and never returns secrets in public configuration', async () => {
  const f = bridge(['editor.read']);
  const context = (await f.request('context')).value;
  expect(context.sdkVersion).toBe(SDK_VERSION);
  expect(context.capabilities).toContain('editor.selection');
  expect(context.capabilities).not.toContain('editor.edit');
  expect(context).not.toHaveProperty('credential');
  expect((await f.request('configuration.get')).value).toEqual({ label: 'Custom' });
  expect(await f.request('editor.focusDocument', { documentId: 'x' })).toMatchObject({
    code: 'PERMISSION_DENIED',
  });
});
it('persists storage deletion and lists only valid plugin keys', async () => {
  mocks.values.set('bad:key', 'invalid');
  const f = bridge(['storage']);
  await f.request('storage.set', { key: 'good.key', value: 42 });
  expect((await f.request('storage.keys')).value).toEqual(['good.key']);
  expect((await f.request('storage.delete', { key: 'good.key' })).value).toBe(true);
  expect((await f.request('storage.get', { key: 'good.key' })).value).toBeUndefined();
  expect(mocks.save).toHaveBeenCalledTimes(2);
});
it('delivers theme changes only until disposal and enforces UI permissions', async () => {
  const f = bridge();
  const previous = useThemeStore.getState().theme;
  useThemeStore.getState().setTheme(previous === 'dark' ? 'light' : 'dark');
  expect(f.port.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'event', name: 'themeChanged' }),
  );
  expect(await f.request('fileBadge.add', { id: 'test.badge', svg: '<svg></svg>' })).toMatchObject({
    code: 'PERMISSION_DENIED',
  });
  expect(await f.request('versions.set', { path: 'a.md' })).toMatchObject({
    code: 'PERMISSION_DENIED',
  });
  f.stop();
  f.port.postMessage.mockClear();
  useThemeStore.getState().setTheme(previous);
  expect(f.port.postMessage).not.toHaveBeenCalled();
});
it('gates and limits host notifications without exposing global settings', async () => {
  const denied = bridge();
  expect(await denied.request('notifications.show', { message: 'Hello' })).toMatchObject({
    code: 'PERMISSION_DENIED',
  });
  const f = bridge(['ui.notifications']);
  for (let i = 0; i < 8; i++)
    expect(
      (await f.request('notifications.show', { message: 'Hello', duration: 0, tone: 'success' }))
        .value,
    ).toBe(true);
  expect(await f.request('notifications.show', { message: 'Again' })).toMatchObject({
    code: 'RATE_LIMITED',
  });
  expect(mocks.notify).toHaveBeenLastCalledWith('success', 'Capabilities', 'Hello', 4000);
});

it('registers and clears custom languages, custom editors, and clipboard permissions', async () => {
  const denied = bridge();
  expect(
    await denied.request('language.register', { id: 'demo', extensions: ['demo'] }),
  ).toMatchObject({ code: 'PERMISSION_DENIED' });
  expect(
    await denied.request('customEditor.register', {
      id: 'demo.view',
      extensions: ['demo'],
      html: '<p>ok</p>',
    }),
  ).toMatchObject({ code: 'PERMISSION_DENIED' });
  expect(await denied.request('clipboard.writeText', { text: 'hi' })).toMatchObject({
    code: 'PERMISSION_DENIED',
  });

  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const f = bridge(['languages', 'ui.customEditors', 'clipboard.write', 'editor.read']);
  expect(
    (
      await f.request('language.register', {
        id: 'demo',
        extensions: ['.demo'],
        monarch: { tokenizer: { root: [[{ __regex: '^#.*$', flags: '' }, 'comment']] } },
        tokenRules: [{ token: 'comment', lightForeground: '#112233', darkForeground: '#aabbcc' }],
      })
    ).value,
  ).toBe(true);
  expect(usePluginContributions.getState().languages).toHaveLength(1);
  expect(usePluginContributions.getState().languages[0].extensions).toEqual(['demo']);

  expect(
    (
      await f.request('customEditor.register', {
        id: 'demo.view',
        extensions: ['demo'],
        kind: 'ui',
        newFileMode: 'edit',
        defaultMode: 'preview',
      })
    ).value,
  ).toBe(true);
  expect(usePluginContributions.getState().customEditors).toMatchObject([
    { id: 'demo.view', newFileMode: 'edit', defaultMode: 'preview' },
  ]);
  useEditorStore.setState({ tabs: [{ id: 'doc-1', name: 'example.demo' }] });
  expect(
    (
      await f.request('customEditor.setViewModel', {
        viewId: 'demo.view',
        documentId: 'doc-1',
        viewModel: { blocks: [{ type: 'header', title: 'Demo' }] },
      })
    ).value,
  ).toBe(true);
  expect(
    usePluginContributions.getState().customEditorModels['test.capabilities:demo.view:doc-1'],
  ).toEqual({ blocks: [{ type: 'header', title: 'Demo' }] });

  expect((await f.request('clipboard.writeText', { text: 'sample command' })).value).toBe(true);
  expect(writeText).toHaveBeenCalledWith('sample command');

  const asset = await f.request('editor.readImageAsset', {
    documentId: 'x',
    src: 'https://example.com/a.png',
  });
  expect(asset.value).toEqual({
    dataUrl: 'https://example.com/a.png',
    resolvedPath: 'https://example.com/a.png',
  });

  expect((await f.request('language.unregister', { id: 'demo' })).value).toBe(true);
  expect(usePluginContributions.getState().languages).toEqual([]);
  expect((await f.request('customEditor.unregister', { id: 'demo.view' })).value).toBe(true);
  expect(usePluginContributions.getState().customEditors).toEqual([]);
});

it('自定义视图随文档关闭而释放，切换标签保留模型，迟到的响应不能重新创建模型', async () => {
  const { request } = bridge(['ui.customEditors']);
  const viewId = 'demo.view';
  const first = { id: 'demo', name: 'first.demo' };
  const second = { id: 'page:demo', name: 'second.demo' };
  useEditorStore.setState({ tabs: [first, second], activeTabId: first.id });
  const model = { blocks: [{ type: 'header', title: 'Demo' }] };
  /** 向订阅者投递模拟宿主事件。 */
  const publish = async (documentId) =>
    (await request('customEditor.setViewModel', { viewId, documentId, viewModel: model })).value;
  /** 取得待核验的编辑器模型集合。 */
  const models = () => usePluginContributions.getState().customEditorModels;
  expect(await publish(first.id)).toBe(false);
  await request('customEditor.register', { id: viewId, extensions: ['demo'], kind: 'ui' });
  expect(await publish(first.id)).toBe(true);
  expect(await publish(second.id)).toBe(true);
  const cached = models();
  useEditorStore.setState({ tabs: [second, first], activeTabId: second.id });
  expect(models()).toBe(cached);
  useEditorStore.getState().closeTab(first.id);
  expect(models()).toEqual({ 'test.capabilities:demo.view:page:demo': model });
  expect(await publish(first.id)).toBe(false);
  expect(models()).toEqual({ 'test.capabilities:demo.view:page:demo': model });
  await request('customEditor.unregister', { id: viewId });
  expect(await publish(second.id)).toBe(false);
  expect(models()).toEqual({});
});

it('标签标识被替换时回收旧视图，即便标签总数未变', async () => {
  const { request } = bridge(['ui.customEditors']);
  const viewId = 'demo.view';
  useEditorStore.setState({ tabs: [{ id: 'first', name: 'first.demo' }] });
  await request('customEditor.register', { id: viewId, extensions: ['demo'], kind: 'ui' });
  const result = await request('customEditor.setViewModel', {
    viewId,
    documentId: 'first',
    viewModel: { blocks: [] },
  });
  expect(result.value).toBe(true);
  useEditorStore.setState({ tabs: [{ id: 'second', name: 'second.demo' }] });
  expect(usePluginContributions.getState().customEditorModels).toEqual({});
});

it('opens only declared slots, rejects unsafe controls atomically and releases closed tabs', async () => {
  const button = {
    type: 'component',
    component: 'Button',
    id: 'test.click',
    props: { label: '执行', style: { position: 'fixed' } },
  };
  const entry = { id: 'test.strip', position: 'editor.top', items: [button] };
  expect((await bridge().request('slots.set', entry)).code).toBe('PERMISSION_DENIED');
  expect((await bridge(['ui.slots']).request('slots.set', entry)).code).toBe('PERMISSION_DENIED');
  const f = bridge(['ui.slots', 'commands']);
  useEditorStore.setState({ tabs: [{ id: 'doc' }], activeTabId: 'doc' });
  expect((await f.request('slots.set', entry)).error).toContain('SDK_UI_UNDEFINED');
  expect(usePluginContributions.getState().slots).toEqual([]);
  delete button.props.style;
  expect((await f.request('slots.set', { ...entry, documentId: 'doc' })).value).toBe(true);
  expect((await f.request('slots.set', { ...entry, position: 'arbitrary' })).error).toBeTruthy();
  expect(
    (await f.request('slots.set', { ...entry, items: [{ ...button, component: 'Modal' }] })).error,
  ).toBeTruthy();
  const [strip] = usePluginContributions.getState().slots;
  expect(strip.documentId).toBe('doc');
  expect(strip.items[0].props.style).toBeUndefined();
  useEditorStore.setState({ tabs: [], activeTabId: null });
  expect(usePluginContributions.getState().slots).toEqual([]);
  expect((await f.request('slots.set', { ...entry, documentId: 'doc' })).value).toBe(false);
  await f.request('slots.set', entry);
  f.stop();
  // ExtensionHost 卸载时先断开消息通道，再统一清除该插件的界面贡献。
  usePluginContributions.getState().clearPlugin('test.capabilities');
  expect(usePluginContributions.getState().slots).toEqual([]);
});
it('uses the host parser for supplied text and resolves visual variables at request time', async () => {
  const f = bridge();
  const text = '# Hello\n\n- [x] Read\n\n~~~ts\nlet x\n~~~';
  const { value } = await f.request('markdown.analyze', { text });
  expect(value.blocks.map((block) => block.type)).toEqual(['heading', 'list', 'code']);
  expect(value.outline[0]).toMatchObject({ line: 1, text: 'Hello' });
  expect(value.fences).toEqual([{ language: 'ts', line: 5, source: 'let x' }]);
  expect(value.folds.some((item) => item.kind === 'code_block')).toBe(true);
  expect((await f.request('markdown.languages')).value).toContain('typescript');
  document.documentElement.style.setProperty('--accent', '#113355');
  try {
    expect((await f.request('theme.tokens')).value['--accent']).toBe('#113355');
  } finally {
    document.documentElement.style.removeProperty('--accent');
  }
});
