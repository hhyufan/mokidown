import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { webcrypto, createHash } from 'node:crypto';
import { canonicalPackage } from '../../shared/plugin-package.mjs';
import useExtensionStore from './useExtensionStore';
import { developmentPackageUrl } from '@/services/pluginDevelopment';
import { invoke } from '@tauri-apps/api/core';
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
/** 构造开发服务返回的可热更新插件包。 */
const pkg = (script = 'one', permissions = ['editor.read']) => {
  const raw = {
    format: 'mokidown-extension-v2',
    apiVersion: 1,
    id: 'example.development',
    name: 'Development',
    version: '1.0.0',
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
  useExtensionStore.setState({ installed: [], developmentSources: [] });
  vi.mocked(invoke).mockResolvedValue({ status: 200, body: pkg() });
});
afterEach(() => {
  useExtensionStore.setState({ installed: [], developmentSources: [] });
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
  expect(useExtensionStore.getState().installed[0].enabled).toBe(false);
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
  expect(useExtensionStore.getState().installed[0]).toMatchObject({
    enabled: false,
    package: { script: 'one' },
  });
});

const get = useExtensionStore.getState;
const url = 'http://localhost:3141/package';
const id = 'example.development';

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
