import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { webcrypto, createHash } from 'node:crypto';
import { canonicalPackage } from '../../shared/plugin-package.mjs';
import useExtensionStore, { pluginManagementEntries } from './useExtensionStore';
import { developmentPackageUrl } from '@/services/pluginDevelopment';
import { useRuntimeLogStore } from '@/services/runtimeLogs';
import { invoke } from '@tauri-apps/api/core';
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
/** 构造开发服务返回的可热更新插件包。 */
const pkg = (script = 'one', permissions = ['editor.read'], pluginId = 'example.development', version = '1.0.0') => {
  const raw = {
    format: 'mokidown-extension-v2',
    apiVersion: 1,
    id: pluginId,
    name: 'Development',
    version,
    permissions,
    fileExtensions: [],
    assets: { script, styles: [] },
  };
  raw.integrity = {
    mode: 'canonical-json-v1',
    sha256: createHash('sha256').update(canonicalPackage(raw)).digest('hex'),
  };
  return JSON.stringify(raw);
};
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  useExtensionStore.setState({ installed: [], developmentSources: [], runtimeErrors: {}, pendingUpdates: [] });
  vi.mocked(invoke).mockResolvedValue({ status: 200, body: pkg() });
});
afterEach(() => {
  useExtensionStore.setState({ installed: [], developmentSources: [], runtimeErrors: {}, pendingUpdates: [] });
  vi.unstubAllGlobals();
  vi.mocked(invoke).mockReset();
});
it('rejects remote and credential-bearing development URLs before invoking native networking', () => {
  for (const url of [
    'https://localhost/package',
    'http://localhost.evil/package',
    'http://user:secret@127.0.0.1/package',
    'file:///package',
    'http://127.0.0.1/package?secret=value',
  ])
    expect(() => developmentPackageUrl(url)).toThrow();
  expect(developmentPackageUrl('http://[::1]:3141/package')).toBe('http://[::1]:3141/package');
  expect(invoke).not.toHaveBeenCalled();
});
it('hot reloads an immutable verified package while preserving enabled state and settings', async () => {
  await useExtensionStore.getState().connectDevelopment('http://127.0.0.1:3141/package');
  useExtensionStore.setState((state) => ({
    installed: state.installed.map((entry) => ({ ...entry, settings: { label: 'keep' } })),
  }));
  vi.mocked(invoke).mockResolvedValue({ status: 200, body: pkg('changed') });
  await useExtensionStore.getState().refreshDevelopment('example.development');
  expect(useExtensionStore.getState().installed[0]).toMatchObject({
    development: true,
    enabled: true,
    settings: { label: 'keep' },
    package: { script: 'changed' },
  });
  useExtensionStore.getState().disconnectDevelopment('example.development');
  expect(useExtensionStore.getState().developmentSources).toHaveLength(0);
  expect(useExtensionStore.getState().installed).toEqual([]);
});
it('retains the running package when a rebuild adds permissions or returns invalid content', async () => {
  await useExtensionStore.getState().connectDevelopment('http://localhost:3141/package');
  const original = useExtensionStore.getState().installed[0];
  vi.mocked(invoke).mockResolvedValue({
    status: 200,
    body: pkg('updated', ['editor.read', 'workspace.write']),
  });
  await useExtensionStore.getState().refreshDevelopment(original.package.id);
  expect(useExtensionStore.getState().installed[0]).toBe(original);
  expect(useExtensionStore.getState().developmentSources[0].error).toContain(
    'DEV_PERMISSION_CHANGED',
  );
  vi.mocked(invoke).mockResolvedValue({ status: 503, body: 'Build failed' });
  await useExtensionStore.getState().refreshDevelopment(original.package.id);
  expect(useExtensionStore.getState().installed[0]).toBe(original);
});
it('never applies a late development reply after the plugin was stopped', async () => {
  await useExtensionStore.getState().connectDevelopment('http://localhost:3141/package');
  let reply;
  vi.mocked(invoke).mockImplementation(
    () =>
      new Promise((resolve) => {
        reply = resolve;
      }),
  );
  const pending = useExtensionStore.getState().refreshDevelopment('example.development');
  useExtensionStore.getState().disconnectDevelopment('example.development');
  reply({ status: 200, body: pkg('tooLate') });
  await pending;
  expect(useExtensionStore.getState().installed).toEqual([]);
});

const get = useExtensionStore.getState;
const url = 'http://localhost:3141/package';
const id = 'example.development';

it('开发服务临时离线只更新一次会话提示，恢复后清除，主动连接失败仍记日志', async () => {
  const offline = 'SERVICE_CONNECT [localhost:3141]: offline';
  try {
    await get().connectDevelopment(url);
    invoke.mockRejectedValueOnce(offline).mockRejectedValueOnce(offline);
    await get().refreshDevelopment(id);
    const state = get().developmentSources;
    expect(state[0].error).toBe(offline);
    await get().refreshDevelopment(id);
    expect(get().developmentSources).toBe(state);
    expect(useRuntimeLogStore.getState().entries).toEqual([]);
    await get().refreshDevelopment(id);
    expect(get().developmentSources[0].error).toBe('');
    invoke.mockRejectedValueOnce(offline);
    await expect(get().connectDevelopment(url)).rejects.toBe(offline);
    expect(useRuntimeLogStore.getState().entries).toMatchObject([{ message: offline }]);
  } finally {
    useRuntimeLogStore.getState().clear();
  }
});

it('正式安装成功会移除同名开发源，重启插件后旧轮询和断开操作都不能影响正式包', async () => {
  await get().connectDevelopment(url);
  await get().configure(id, { label: '保留选项' });
  const pending = Promise.withResolvers();
  invoke.mockReturnValueOnce(pending.promise);
  const poll = get().refreshDevelopment(id);
  await get().installPackage(pkg('release'));
  get().toggle(id, true);
  pending.resolve({ status: 200, body: pkg('lateDev') });
  await poll;
  expect(get().developmentSources).toHaveLength(0);
  await get().refreshDevelopment(id);
  get().disconnectDevelopment(id);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(get().installed[0]).toMatchObject({
    package: { script: 'release' },
    enabled: true,
    settings: { label: '保留选项' },
  });
  expect(get().installed[0].development).toBeFalsy();
});

it('正式包校验失败保留原有开发会话，下一次有效构建仍能更新', async () => {
  await get().connectDevelopment(url);
  const original = get().installed[0];
  const session = get().developmentSources[0].token;
  await expect(get().installPackage(pkg('release').replace('release', 'modified'))).rejects.toThrow(
    'PLUGIN_INTEGRITY_FAILED',
  );
  expect(get().installed[0]).toBe(original);
  invoke.mockResolvedValueOnce({ status: 200, body: pkg('fixed') });
  await get().refreshDevelopment(id);
  expect(get().developmentSources[0].token).toBe(session);
  expect(get().installed[0]).toMatchObject({
    development: true,
    enabled: true,
    package: { script: 'fixed' },
  });
});

it('首次开发连接未完成时导入正式包，迟到的连接不能接管相同 ID', async () => {
  const pending = Promise.withResolvers();
  invoke.mockReturnValueOnce(pending.promise);
  const connecting = get().connectDevelopment(url);
  await get().installPackage(pkg('release'));
  pending.resolve({ status: 200, body: pkg('lateDev') });
  await connecting;
  expect(get().developmentSources).toHaveLength(0);
  expect(get().installed[0]).toMatchObject({ enabled: false, package: { script: 'release' } });
});

it('同一地址重复连接时只接受最新请求，较慢的旧连接不能回退版本', async () => {
  const pending = Promise.withResolvers();
  invoke
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({ status: 200, body: pkg('updated') });
  const old = get().connectDevelopment(url);
  await get().connectDevelopment(url);
  const session = get().developmentSources[0].token;
  pending.resolve({ status: 200, body: pkg('old') });
  await old;
  expect(get().developmentSources.map((source) => source.token)).toEqual([session]);
  expect(get().installed[0].package.script).toBe('updated');
});

it('重复连接期间旧请求先返回也不会提前启用，两次连接只启动最新版本', async () => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  invoke.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const old = get().connectDevelopment(url);
  const latest = get().connectDevelopment(url);
  first.resolve({ status: 200, body: pkg('old') });
  await old;
  expect(get().installed).toHaveLength(0);
  second.resolve({ status: 200, body: pkg('latest') });
  await latest;
  expect(get().installed[0].package.script).toBe('latest');
});

it('开发会话卸载期间同 ID 重新安装，旧卸载回执不会移除正式包', async () => {
  await get().connectDevelopment(url);
  const pending = Promise.withResolvers();
  invoke.mockReturnValueOnce(pending.promise);
  const removing = get().uninstall(id);
  await get().installPackage(pkg('release'));
  const installed = get().installed[0];
  pending.resolve();
  await removing;
  expect(get().installed[0]).toBe(installed);
  expect(get().developmentSources).toHaveLength(0);
});

it.each([url, 'http://localhost:4141/package'])(
  '重复连接 %s 不能绕过已有开发会话的权限，断开后才可增加',
  async (target) => {
    await get().connectDevelopment(url);
    const original = get().installed[0];
    invoke.mockResolvedValue({
      status: 200,
      body: pkg('more', ['editor.read', 'workspace.write']),
    });
    await expect(get().connectDevelopment(target)).rejects.toThrow('DEV_PERMISSION_CHANGED');
    expect(get().installed[0]).toBe(original);
    get().disconnectDevelopment(id);
    await get().connectDevelopment(target);
    expect(get().installed[0].package.permissions).toContain('workspace.write');
  },
);

it('拒绝安装未知界面组件，热更新遇到同类错误保留当前插件', async () => {
  const get = useExtensionStore.getState;
  const text = pkg('const block = {type:"component",component:"ForeignChart"}');
  await expect(get().installPackage(text)).rejects.toThrow(/SDK_UI_UNDEFINED.*ForeignChart/);
  expect(get().installed).toEqual([]);
  await get().connectDevelopment('http://localhost:3141/package');
  const previous = get().installed[0];
  vi.mocked(invoke).mockResolvedValue({ status: 200, body: text });
  await get().refreshDevelopment(previous.package.id);
  expect(get().installed[0]).toBe(previous);
  expect(get().developmentSources[0].error).toContain('ForeignChart');
});

it.each([true, false])('开发时独占同一 ID，断开或重启恢复正式包和原来的启用状态 %s', async (enabled) => {
  await get().installPackage(pkg('release'));
  get().toggle(id, enabled);
  const release = get().installed[0];
  useExtensionStore.setState({ pendingUpdates: [{ entry: { id } }] });
  await get().connectDevelopment(url);
  expect(get().installed).toHaveLength(1);
  expect(get().installed[0]).toMatchObject({ enabled: true, development: true });
  expect(pluginManagementEntries(get())[0]).toMatchObject({
    package: get().installed[0].package,
    enabled: false,
    developmentEntry: get().installed[0],
  });
  expect(get().pendingUpdates).toHaveLength(0);
  get().toggle(id, false);
  await get().updatePlugin({ id });
  await get().uninstall(id);
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(get().installed[0].enabled).toBe(true);

  await get().configure(id, { label: '保留设置' });
  invoke.mockResolvedValue({ status: 200, body: pkg('reloaded', ['editor.read'], id, '1.0.1') });
  await get().refreshDevelopment(id);
  expect(get().installed[0].package.script).toBe('reloaded');
  expect(pluginManagementEntries(get())[0].package.version).toBe('1.0.1');
  expect(get().developmentSources[0].release).toBe(release);
  get().toggleDevelopment(id, false);
  expect(get().installed).toEqual([{ ...release, settings: { label: '保留设置' } }]);
  expect(pluginManagementEntries(get())[0].developmentEntry).toBeUndefined();
  await get().connectDevelopment('http://localhost:4141/package');
  expect(get().installed[0].development).toBe(true);
  const { partialize, merge } = useExtensionStore.persist.getOptions();
  const saved = partialize(get());
  expect(saved.developmentSources).toBeUndefined();
  const expected = [{ ...release, settings: { label: '保留设置' } }];
  expect(merge(saved, useExtensionStore.getInitialState()).installed).toEqual(expected);
  get().setRuntimeError(id, '开发包失败');
  expect(partialize(get()).installed).toBe(saved.installed);
  get().disconnectDevelopment(id);
  expect(get().installed).toEqual(expected);
  expect(get().runtimeErrors[id]).toBe('');
  expect(get().developmentSources).toHaveLength(0);
  get().toggleDevelopment(id, !enabled);
  expect(get().installed).toEqual(expected);
});

it('暂停保留开发连接，忽略暂停前迟到的构建，恢复后可继续热更新', async () => {
  await get().connectDevelopment(url);
  const source = get().developmentSources[0];
  const pending = Promise.withResolvers();
  invoke.mockReturnValueOnce(pending.promise);
  const poll = get().refreshDevelopment(id);
  get().toggleDevelopment(id, false);
  get().toggle(id, true);
  await get().refreshDevelopment(id);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(get().installed).toEqual([]);
  expect(get().developmentSources[0]).toMatchObject({
    token: source.token, url, pausedEntry: { enabled: false, package: { script: 'one' } },
  });
  get().toggleDevelopment(id, true);
  pending.resolve({ status: 200, body: pkg('late') });
  await poll;
  expect(get().installed[0].package.script).toBe('one');
  invoke.mockResolvedValueOnce({ status: 200, body: pkg('fresh') });
  await get().refreshDevelopment(id);
  expect(get().installed[0]).toMatchObject({ enabled: true, package: { script: 'fresh' } });
  get().disconnectDevelopment(id);
  expect(pluginManagementEntries(get())).toEqual([]);
});

it('多个开发服务同时连接时热更新保持行顺序，各插件独立启停和恢复', async () => {
  const otherId = 'example.other';
  await get().installPackage(pkg('release'));
  get().toggle(id, true);
  await get().connectDevelopment(url);
  invoke.mockResolvedValueOnce({ status: 200, body: pkg('other', [], otherId) });
  await get().connectDevelopment('http://localhost:3142/package');
  get().toggleDevelopment(otherId, false);
  invoke.mockResolvedValueOnce({ status: 200, body: pkg('fresh') });
  await get().refreshDevelopment(id);
  expect(get().developmentSources.map((source) => source.id)).toEqual([id, otherId]);
  expect(get().installed.map((entry) => entry.package.id)).toEqual([id]);
  get().disconnectDevelopment(id);
  expect(get().installed[0].package.script).toBe('release');
  expect(get().developmentSources.map((source) => source.id)).toEqual([otherId]);
  get().toggleDevelopment(otherId, true);
  expect(get().installed.map((entry) => entry.enabled)).toEqual([true, true]);
});

it('未安装的开发版只在启用期间临时出现，关闭、断开和重启均不保留卡片', async () => {
  const { partialize, merge } = useExtensionStore.persist.getOptions();
  await get().connectDevelopment(url);
  await get().configure(id, { label: '临时选项' });
  const temporary = get().installed[0];
  expect(partialize(get()).installed).toEqual([]);
  expect(merge({ installed: [temporary] }, useExtensionStore.getInitialState()).installed).toEqual([]);
  get().toggleDevelopment(id, false);
  expect(pluginManagementEntries(get())).toEqual([]);
  expect(partialize(get()).installed).toEqual([]);
  get().toggleDevelopment(id, true);
  expect(get().installed[0]).toMatchObject({ settings: { label: '临时选项' }, enabled: true });
  get().toggleDevelopment(id, false);
  get().disconnectDevelopment(id);
  expect(get().installed).toEqual([]);
  expect(get().developmentSources).toEqual([]);
});

it('关闭开发后本地版可正常启停，下一轮开发结束恢复最新设置和启用状态', async () => {
  await get().installPackage(pkg('release'));
  await get().connectDevelopment(url);
  get().toggleDevelopment(id, false);
  expect(get().installed[0].enabled).toBe(false);
  get().toggle(id, true);
  await get().configure(id, { label: '本地调整' });
  get().toggleDevelopment(id, true);
  expect(get().installed[0]).toMatchObject({ development: true, settings: { label: '本地调整' } });
  get().toggleDevelopment(id, false);
  expect(get().installed[0]).toMatchObject({ enabled: true, package: { script: 'release' } });
  const local = get().installed[0];
  get().setRuntimeError(id, '本地错误');
  get().disconnectDevelopment(id);
  expect(get().installed[0]).toBe(local);
  expect(get().runtimeErrors[id]).toBe('本地错误');
});

it('关闭开发开关后换端口仍按原开发包校验权限', async () => {
  await get().connectDevelopment(url);
  get().toggleDevelopment(id, false);
  invoke.mockResolvedValueOnce({ status: 200, body: pkg('extra', ['workspace.write']) });
  await expect(get().connectDevelopment('http://localhost:4141/package')).rejects.toThrow('DEV_PERMISSION_CHANGED');
  expect(get().installed).toEqual([]);
});
