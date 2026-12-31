/** @file 使用原生消息通道验证插件 SDK、宿主桥接、命令总线和贡献注册表的协作。 */

import { webcrypto } from 'node:crypto';
import { MessageChannel } from 'node:worker_threads';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { definePlugin, PluginError, SDK_VERSION } from '../../../plugins/sdk/index.mjs';
import useExtensionStore from '@store/useExtensionStore';
import usePluginContributions from '@store/usePluginContributions';
import useThemeStore from '@store/useThemeStore';
import useEditorStore from '@store/useEditorStore';
import useHistoryStore from '@store/useHistoryStore';
import useVersionListStore from '@store/useVersionListStore';
import { clearBuffer, getBuffer, setBuffer } from '@utils/editorBuffer';
import {
  completionQueue,
  useInlineAi,
  applyCompletionPreferences,
} from '@/services/inlineCompletion';
import { executePluginCommand } from '@utils/pluginBus';
import i18n from '@/i18n';
import HistoryDiffView from '../history/HistoryDiffView';
import ExtensionHost from './ExtensionHost';
import VersionList from './VersionList';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
// 对比测试只替换重型渲染器和磁盘写入。版本弹窗、对比操作、宿主会话和 SDK 事件使用真实实现。
const saveTab = vi.hoisted(() => vi.fn());
vi.mock('@hooks/useFileManager', () => ({
  /** 提供用例所需的文件操作替身，隔离真实文件管理器。 */
  useFileManager: () => ({ saveTab }),
}));
vi.mock('@utils/editorRendererBoot', async (original) => ({
  ...(await original()),
  prepareComparisonRenderer: vi.fn(),
}));
vi.mock('../history/useMarkdownHistoryComparison', () => ({
  /** 为测试提供 Markdown 历史比较状态和操作。 */
  useMarkdownHistoryComparison: (original, modified) => ({ original, modified, layout: {} }),
}));
vi.mock('../history/MarkdownHistoryDiff', () => ({
  /** 通过测试按钮触发给定差异的回退请求。 */
  default: ({ onRevert }) => (
    <button
      type="button"
      onClick={() =>
        onRevert({
          originalStartLineNumber: 1,
          originalEndLineNumber: 1,
          modifiedStartLineNumber: 1,
          modifiedEndLineNumber: 1,
        })
      }
    >
      回退第一行
    </button>
  ),
}));

const manifest = {
  format: 'mokidown-extension-v2',
  apiVersion: 1,
  id: 'test.sdk.channel',
  name: 'SDK integration',
  version: '1.0.0',
  fileExtensions: ['md'],
  assets: { script: '' },
  configuration: {
    fields: [
      { key: 'label', label: 'Label', type: 'text' },
      { key: 'credential', label: 'Credential', type: 'secret' },
      { key: 'workspace', label: 'Workspace', type: 'directory' },
    ],
  },
};
const pluginId = manifest.id;
const initialTheme = useThemeStore.getState();
const initialExtensions = useExtensionStore.getState();
const initialEditor = useEditorStore.getState();
const initialHistory = useHistoryStore.getState();

beforeEach(() => {
  vi.stubGlobal('MessageChannel', MessageChannel);
  vi.stubGlobal('crypto', webcrypto);
  render(<ExtensionHost />);
});

afterEach(() => {
  cleanup();
  window.dispatchEvent(new Event('pagehide'));
  useExtensionStore.setState(initialExtensions, true);
  useThemeStore.setState(initialTheme, true);
  useEditorStore.setState(initialEditor, true);
  useHistoryStore.setState(initialHistory, true);
  useVersionListStore.getState().close();
  saveTab.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  invoke.mockReset();
});

/**
 * jsdom 不执行沙箱 iframe 的 srcdoc。只转接窗口间的握手消息，
 * SDK 拿到的端口来自 ExtensionHost，后续事件和请求全部走真实 MessageChannel。
 */
async function activate(permissions = [], { workspace = '/private/notes', start } = {}) {
  await act(async () => {
    const store = useExtensionStore.getState();
    store.install({ ...manifest, permissions });
    await store.configure(pluginId, {
      label: 'Notes',
      workspace,
      endpoint: 'https://service.test/api',
    });
    store.toggle(pluginId, true);
  });
  const frame = screen.getByTitle(manifest.name).contentWindow;
  const ready = vi.spyOn(window.parent, 'postMessage').mockImplementation((data) => {
    window.dispatchEvent(new MessageEvent('message', { data, source: frame }));
  });
  const attach = vi.spyOn(frame, 'postMessage').mockImplementation((data, _origin, ports) => {
    window.dispatchEvent(new MessageEvent('message', { data, source: window.parent, ports }));
  });
  let client;
  definePlugin((sdk) => {
    client = sdk;
    return start?.(sdk);
  });
  expect(ready).toHaveBeenCalledWith({ type: 'mokidown:extension-ready' }, '*');
  expect(attach).toHaveBeenCalledTimes(1);
  ready.mockRestore();
  attach.mockRestore();
  return client;
}

it('握手后只暴露清单允许的能力和公开设置，拒绝请求不会阻塞后续消息', async () => {
  const sdk = await activate(['commands']);
  const context = await sdk.context();
  expect(context).toMatchObject({
    apiVersion: sdk.apiVersion,
    sdkVersion: SDK_VERSION,
    permissions: ['commands'],
    workspace: true,
    workspaceId: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect(context.capabilities).toContain('commands.register');
  expect(await sdk.capabilities.has('workspace.files')).toBe(false);

  const denied = sdk.workspace.read('note.md');
  const next = sdk.configuration.get();
  await expect(denied).rejects.toBeInstanceOf(PluginError);
  await expect(denied).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  await expect(next).resolves.toEqual({ label: 'Notes' });
  expect(invoke).not.toHaveBeenCalled();
});

it('主题事件按订阅状态送达，公开设置变更由宿主过滤后再回传', async () => {
  const sdk = await activate();
  const original = await sdk.theme.get();
  const next = original === 'light' ? 'dark' : 'light';
  const themeChanged = vi.fn();
  const stop = sdk.theme.onDidChange(themeChanged);
  useThemeStore.setState({ theme: next });
  // 同一端口按顺序传递消息，读取响应到达时前面的主题事件也应已处理。
  await expect(sdk.theme.get()).resolves.toBe(next);
  expect(themeChanged).toHaveBeenCalledExactlyOnceWith(next);
  stop();
  useThemeStore.setState({ theme: original });
  await expect(sdk.theme.get()).resolves.toBe(original);
  expect(themeChanged).toHaveBeenCalledTimes(1);

  const updated = vi.fn();
  sdk.configuration.onDidChange(updated);
  await act(async () => {
    await expect(
      sdk.configuration.update({ label: 'Reader', workspace: '/other' }),
    ).resolves.toEqual({ label: 'Reader' });
  });
  expect(updated).toHaveBeenCalledExactlyOnceWith({ label: 'Reader' });
  expect(useExtensionStore.getState().installed[0].settings.workspace).toBe('/private/notes');
});

it('命令可在执行期间反向请求宿主，异步异常和旧清理函数不会影响替换后的命令', async () => {
  const sdk = await activate(['commands']);
  const previous = await sdk.commands.register('notes.read', 'Read', async () => {
    throw new Error('No selection');
  });
  await expect(executePluginCommand(pluginId, 'notes.read')).rejects.toThrow('No selection');
  const release = await sdk.commands.register('notes.read', 'Read again', async ({ index }) => ({
    index,
    label: (await sdk.configuration.get()).label,
  }));
  previous();
  /** 运行插件并收集对宿主的调用。 */
  const run = (index) => executePluginCommand(pluginId, 'notes.read', { index });
  await expect(Promise.all([run(1), run(2)])).resolves.toEqual([
    { index: 1, label: 'Notes' },
    { index: 2, label: 'Notes' },
  ]);
  expect(usePluginContributions.getState().commands[pluginId + ':notes.read'].title).toBe(
    'Read again',
  );
  release();
  await sdk.theme.get();
  expect(usePluginContributions.getState().commands).toEqual({});
  await expect(run(3)).rejects.toThrow('Unknown plugin command');
});

it('替换文件展示提供者失败时，宿主和 SDK 均保留上一个有效版本', async () => {
  const sdk = await activate(['ui.filePresentation']);
  await sdk.filePresentation.register({ id: 'notes', extensions: ['md'] }, ([file]) => [
    { hidden: file.header === 'draft' },
  ]);
  await expect(
    sdk.filePresentation.register({ id: 'notes', extensions: ['txt'] }, () => []),
  ).rejects.toThrow('declared file extensions');
  expect(usePluginContributions.getState().filePresentations).toMatchObject([
    { pluginId, id: 'notes', extensions: ['md'] },
  ]);
  await expect(
    executePluginCommand(pluginId, 'filePresentation:notes', [{ header: 'draft' }]),
  ).resolves.toEqual([{ hidden: true }]);
});

it('停用中止双向挂起请求，重装同名插件后仅新会话可以响应命令', async () => {
  const sdk = await activate(['commands', 'network']);
  const entered = Promise.withResolvers();
  const response = Promise.withResolvers();
  invoke.mockImplementation(async (command, args) => {
    if (command === 'extension_http_request') {
      entered.resolve(args.requestId);
      return response.promise;
    }
  });
  const disposed = vi.fn();
  sdk.onDispose(disposed);
  let request;
  const old = await sdk.commands.register('notes.sync', 'Sync', () => {
    request = sdk.net.request('/sync');
    return request;
  });
  const running = executePluginCommand(pluginId, 'notes.sync');
  const requestId = await entered.promise;
  const commandStopped = expect(running).rejects.toThrow('Plugin stopped');
  const requestStopped = expect(request).rejects.toMatchObject({ code: 'PLUGIN_STOPPED' });
  act(() => useExtensionStore.getState().toggle(pluginId, false));
  await Promise.all([commandStopped, requestStopped]);
  expect(disposed).toHaveBeenCalledOnce();
  expect(sdk.signal.aborted).toBe(true);
  expect(invoke).toHaveBeenCalledWith('extension_cancel_request', { requestId });
  expect(usePluginContributions.getState().commands).toEqual({});
  await expect(sdk.context()).rejects.toMatchObject({ code: 'PLUGIN_STOPPED' });
  await expect(executePluginCommand(pluginId, 'notes.sync')).rejects.toThrow('not running');

  const fresh = await activate(['commands']);
  await fresh.commands.register('notes.sync', 'New sync', () => 'fresh');
  old();
  response.resolve({ status: 200, body: '{}' });
  await expect(fresh.capabilities.has('network.request')).resolves.toBe(false);
  await expect(executePluginCommand(pluginId, 'notes.sync')).resolves.toBe('fresh');
  expect(disposed).toHaveBeenCalledTimes(1);
});

it('插件主动关闭端口时，宿主释放命令、版本列表和样式', async () => {
  const sdk = await activate(['commands', 'editor.read', 'styles.markdown']);
  const tab = { id: 'notes', path: '/private/notes/open.md', name: 'open.md', content: '' };
  useEditorStore.setState({ tabs: [tab], activeTabId: tab.id });
  await sdk.commands.register('notes.open', 'Open', () => true);
  await sdk.editor.showVersions({ items: [{ id: 'version', label: 'Revision 1' }] });
  await sdk.styles.setMarkdown('notes', 'h2 { color: blue }');
  expect(useVersionListStore.getState()).toMatchObject({ open: true, pluginId });
  const style = document.querySelector('style[data-plugin-style]');
  expect(style).not.toBeNull();
  sdk.dispose();
  await waitFor(() => expect(useVersionListStore.getState().open).toBe(false));
  expect(style.isConnected).toBe(false);
  expect(usePluginContributions.getState().commands).toEqual({});
  await expect(executePluginCommand(pluginId, 'notes.open')).rejects.toThrow('not running');
});

/** 模拟从插件打开版本比较。 */
async function openVersionComparison() {
  const sdk = await activate(['editor.read']);
  const tab = {
    id: 'notes',
    path: '/private/notes/open.md',
    name: 'open.md',
    content: 'new\nkeep',
  };
  useEditorStore.setState({ tabs: [tab], tabRenderList: [tab], activeTabId: tab.id });
  const selected = vi.fn();
  const closed = vi.fn();
  sdk.versions.onDidSelect(selected);
  sdk.on('diffClosed', closed);
  await sdk.editor.showVersions({
    items: [
      { id: 'revision', label: '旧版', rev: 7, content: 'old\nkeep', actionLabel: '恢复此版本' },
    ],
  });
  render(<VersionList />);
  fireEvent.click(screen.getByRole('button', { name: '旧版' }));
  await sdk.theme.get();
  expect(selected).toHaveBeenCalledExactlyOnceWith({ id: 'revision', rev: 7, timestamp: null });
  expect(useVersionListStore.getState().open).toBe(false);
  expect(useHistoryStore.getState().diff).toMatchObject({ tabId: tab.id, content: 'old\nkeep' });
  return { sdk, tab, closed };
}

it('从版本弹窗进入对比，手动关闭后仅向原插件发送一次关闭事件', async () => {
  const { sdk, tab, closed } = await openVersionComparison();
  render(<HistoryDiffView />);
  expect(screen.getByRole('button', { name: '恢复此版本' })).toBeVisible();
  await act(async () =>
    fireEvent.click(screen.getByRole('button', { name: i18n.t('history.closeDiff') })),
  );
  await sdk.theme.get();
  expect(closed).toHaveBeenCalledExactlyOnceWith({ path: tab.path });
  expect(useHistoryStore.getState().diff).toBeNull();
  expect(useEditorStore.getState().tabs).toEqual([tab]);
  expect(saveTab).not.toHaveBeenCalled();
});

it('版本来源插件停用后清理其对比，保留源文档和未保存的正文', async ({ onTestFinished }) => {
  const { sdk, tab, closed } = await openVersionComparison();
  const draft = { ...tab, modified: true };
  onTestFinished(() => clearBuffer(tab.id));
  setBuffer(tab.id, '本地草稿');
  useEditorStore.setState({ tabs: [draft], tabRenderList: [draft] });
  sdk.dispose();
  await waitFor(() => expect(useHistoryStore.getState().diff).toBeNull());
  expect(useEditorStore.getState().tabs).toEqual([draft]);
  expect(getBuffer(tab.id)).toBe('本地草稿');
  expect(saveTab).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
});

it('版本列表中的单处回退仍直接保存，插件自定义对比的回退则保留编辑稿', async () => {
  const { sdk, tab } = await openVersionComparison();
  saveTab.mockResolvedValue({ ok: true, previousContent: tab.content, savedContent: 'old\nkeep' });
  render(<HistoryDiffView />);
  /** 提交单次回退并等待宿主更新。 */
  const revert = () => fireEvent.click(screen.getByRole('button', { name: '回退第一行' }));
  await act(async () => revert());
  expect(saveTab).toHaveBeenCalledExactlyOnceWith(tab.id, { replacement: 'old\nkeep' });
  await act(async () => sdk.editor.showDiff({ content: 'reference\nkeep' }));
  await act(async () => revert());
  expect(screen.getByRole('button', { name: i18n.t('history.applyChanges') })).toBeEnabled();
  expect(saveTab).toHaveBeenCalledTimes(1);
});

it('同一插件注册共同长前缀的路径后，可以按完整路径独立替换和移除版本源', async () => {
  const sdk = await activate(['editor.read']);
  const prefix = '/private/notes/' + 'folder/'.repeat(150);
  const a = prefix + 'a.md';
  const b = prefix + 'b.md';
  /** 读取插件贡献的版本来源。 */
  const sources = () => usePluginContributions.getState().versionSources;
  /** 按排序后的路径核对多个版本来源。 */
  const paths = () =>
    sources()
      .map((source) => source.path)
      .sort();
  for (const path of [a, b]) await sdk.versions.set({ path, items: [] });
  expect(paths()).toEqual([a, b]);
  await sdk.versions.set({ path: a, title: '新版本', items: [] });
  expect(paths()).toEqual([a, b]);
  expect(sources().find((source) => source.path === a)?.title).toBe('新版本');
  await sdk.versions.remove(a);
  expect(paths()).toEqual([b]);
  await sdk.versions.remove(b);
  expect(paths()).toEqual([]);
});

it('挂起的网络请求不阻塞激活失败上报，关闭时取消原生请求', async () => {
  const entered = Promise.withResolvers();
  const response = Promise.withResolvers();
  invoke.mockImplementation(async (command, args) => {
    if (command === 'extension_http_request') {
      entered.resolve(args.requestId);
      return response.promise;
    }
  });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const sdk = await activate(['network'], {
    /** 在插件启动时发起后台请求以测试停用清理。 */
    start: async (client) => {
      void client.net.request('/background').catch(() => {});
      await entered.promise;
      throw new Error('Activation aborted');
    },
  });
  await act(async () => {
    await vi.waitFor(() =>
      expect(useExtensionStore.getState().runtimeErrors[pluginId]).toBe('Activation aborted'),
    );
  });
  expect(log).toHaveBeenCalledWith('[MokiDown plugin activation]', expect.any(Error));
  expect(sdk.signal.aborted).toBe(true);
  expect(invoke).toHaveBeenCalledWith('extension_cancel_request', {
    requestId: await entered.promise,
  });
  expect(screen.queryByTitle(manifest.name)).toBeNull();
  response.resolve({ status: 200, body: '{}' });
});

it('Windows 路径大小写与分隔符不同也能阻止插件覆盖未保存文档', async () => {
  const sdk = await activate(['workspace.write'], { workspace: 'C:/Notes' });
  const tab = { id: 'note', path: 'c:\\notes\\Draft.md', modified: true, content: 'draft' };
  useEditorStore.setState({ tabs: [tab], activeTabId: tab.id });
  await expect(sdk.workspace.write('draft.md', 'changed')).rejects.toThrow('unsaved');
  await expect(sdk.workspace.delete('DRAFT.md', 'checksum')).rejects.toThrow('unsaved');
  expect(invoke).not.toHaveBeenCalled();
});

it('重载等待期间发生另存为，旧路径的删除结果不会关闭当前标签', async () => {
  const sdk = await activate(['editor.write', 'workspace.read']);
  const tab = { id: 'rename', path: '/private/notes/before.md', content: 'same' };
  useEditorStore.setState({ tabs: [tab], activeTabId: tab.id });
  const entered = Promise.withResolvers();
  const read = Promise.withResolvers();
  invoke.mockImplementationOnce(() => {
    entered.resolve();
    return read.promise;
  });
  const result = sdk.editor.reloadDocument(tab.id);
  await entered.promise;
  const renamed = { ...tab, path: '/private/notes/after.md' };
  useEditorStore.setState({ tabs: [renamed] });
  read.resolve({ content: null, checksum: null });
  await expect(result).rejects.toThrow('changed while reloading');
  expect(useEditorStore.getState().tabs).toEqual([renamed]);
});

it('内联来源需授权并经设置选中，热更新和停用都撤销旧订阅', async () => {
  const original = useInlineAi.getState();
  const sdk = await activate(['editor.read']);
  const listener = vi.fn();
  const stop = sdk.settings.onDidChangeInlineCompletion(listener);
  const provide = vi.fn(async (req) => (req.editor === 'milkdown' ? '**内容**' : 'example()'));
  const dispose = await sdk.inlineCompletion.register({ id: 'test', title: 'Local test' }, provide);
  try {
    const provider = pluginId + ':test';
    applyCompletionPreferences({ provider, enabled: true, context: 300 });
    const settings = await sdk.settings.getInlineCompletion();
    expect(settings).toMatchObject({ provider, enabled: true, context: 300 });
    expect(listener).toHaveBeenCalledWith(settings);
    const all = await sdk.settings.get();
    expect(all).not.toHaveProperty('workspacePath');
    expect(all.inlineCompletion).toEqual(settings);
    const queue = completionQueue();
    for (const editor of ['milkdown', 'monaco']) {
      const suggestion = await queue.suggest(
        useInlineAi.getState().config,
        () => ({
          editor,
          language: 'markdown',
          prefix: 'ab '.repeat(500),
          suffix: ' d'.repeat(500),
          path: 'private',
        }),
        true,
      );
      expect(suggestion).toBe(editor === 'milkdown' ? '**内容**' : 'example()');
      const request = provide.mock.lastCall[0];
      expect(request.prefix.length + request.suffix.length).toBe(300);
      expect(request.trigger).toBe('manual');
      expect(request).not.toHaveProperty('path');
    }
    const entered = Promise.withResolvers();
    provide.mockImplementationOnce(({ signal }) => {
      entered.resolve(signal);
      return new Promise((resolve) => {
        signal.addEventListener('abort', () => resolve('old'));
      });
    });
    const old = queue.suggest(
      useInlineAi.getState().config,
      () => ({ editor: 'milkdown', language: 'markdown', prefix: 'a', suffix: '' }),
      true,
    );
    const signal = await entered.promise;
    queue.cancel();
    expect(await old).toBe('');
    await waitFor(() => expect(signal.aborted).toBe(true));
    stop();
    dispose();
    await waitFor(() => expect(useInlineAi.getState().providers).toHaveLength(0));
    await sdk.inlineCompletion.register({ id: 'test', title: 'Reloaded' }, provide);
    await act(async () => useExtensionStore.getState().toggle(pluginId, false));
    expect(useInlineAi.getState().providers).toHaveLength(0);
  } finally {
    useInlineAi.setState(original, true);
    localStorage.removeItem('mokidown-inline-completion');
  }
});

it('未授权插件不能订阅正文补全或读取 AI 配置', async () => {
  const sdk = await activate([]);
  await expect(
    sdk.inlineCompletion.register({ id: 'test', title: 'Test' }, () => null),
  ).rejects.toThrow('editor.read');
  await expect(sdk.settings.getInlineCompletion()).rejects.toThrow('editor.read');
});

it('终止模型生成不阻塞同一会话的其他操作', async () => {
  const sdk = await activate(['network']);
  const entered = Promise.withResolvers();
  const response = Promise.withResolvers();
  invoke.mockImplementation(async (name, args) => {
    if (name === 'extension_http_request') {
      entered.resolve(args.requestId);
      return response.promise;
    }
  });
  const controller = new AbortController();
  const request = sdk.net.request('/chat/completions', { signal: controller.signal });
  const id = await entered.promise;
  controller.abort();
  await expect(request).rejects.toThrow('REQUEST_CANCELLED');
  expect(invoke).toHaveBeenCalledWith('extension_cancel_request', { requestId: id });
  expect(await sdk.configuration.get()).toMatchObject({ label: 'Notes' });
  response.resolve({ status: 200, body: '{}' });
});
