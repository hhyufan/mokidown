import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { webcrypto } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { useRuntimeLogStore } from '@/services/runtimeLogs';
import useExtensionStore, { OFFICIAL_EXTENSIONS } from './useExtensionStore';
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
afterEach(() => { useExtensionStore.setState({ installed: [], pendingUpdates: [], updateState: null }); vi.unstubAllGlobals(); vi.mocked(invoke).mockReset(); });
it('installs an official package from the shipped asset without GitHub or native network requests', async () => {
  const descriptor = OFFICIAL_EXTENSIONS[0];
  const text = readFileSync(resolve(import.meta.dirname, '../../public', descriptor.bundledUrl), 'utf8');
  const fetchAsset = vi.fn(async () => ({
    ok: true,
    /** 返回远程资源清单的测试文本。 */
    text: async () => text,
  }));
  vi.stubGlobal('fetch', fetchAsset); vi.stubGlobal('crypto', webcrypto);
  await useExtensionStore.getState().ensureInstalled(descriptor.id);
  expect(fetchAsset).toHaveBeenCalledTimes(1);
  expect(fetchAsset.mock.calls[0][0].pathname).toBe(`/${descriptor.bundledUrl}`);
  expect(invoke).not.toHaveBeenCalled();
  expect(useExtensionStore.getState().installed[0]).toMatchObject({ enabled: false, package: { id: descriptor.id, version: descriptor.version } });
  await useExtensionStore.getState().ensureInstalled(descriptor.id);
  expect(fetchAsset).toHaveBeenCalledTimes(1);
});
it('retains a running installed version when an update fails verification', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const descriptor = OFFICIAL_EXTENSIONS[0];
  useExtensionStore.getState().install({ format:'mokidown-extension-v1',id:descriptor.id,name:'Existing',version:'1.0.0',permissions:[],fileExtensions:[],script:'old' });
  useExtensionStore.getState().toggle(descriptor.id,true);
  const previous = useExtensionStore.getState().installed[0];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      /** 返回结构不合法的清单以验证更新失败处理。 */
      text: async () => '{"bad":true}',
    })),
  );
  await expect(useExtensionStore.getState().updatePlugin(descriptor)).rejects.toThrow();
  expect(useExtensionStore.getState().installed[0]).toBe(previous);
  expect(previous.enabled).toBe(true);
});
it('rejects invalid configuration before stopping a running plugin', async () => {
  useExtensionStore.getState().install({format:'mokidown-extension-v1',id:'test.config',name:'Test',version:'1',permissions:[],fileExtensions:[],script:''});
  useExtensionStore.getState().toggle('test.config',true);
  await expect(useExtensionStore.getState().configure('test.config',{endpoint:'javascript:alert(1)'},'')).rejects.toThrow();
  expect(useExtensionStore.getState().installed[0].enabled).toBe(true);
});

it('旧包的连接字段即使声明成文本也只能由宿主管理，正常业务字段仍可读写', () => {
  const id = 'test.legacy-settings';
  const fields = ['endpoint', 'workspace', 'credential', 'workspaceLabel', 'endpointColor'].map(
    (key) => ({ key, type: 'text', label: key }),
  );
  const settings = {
    endpoint: 'https://service.example',
    workspace: '/notes',
    credential: 'private',
    workspaceLabel: 'Old',
    endpointColor: 'blue',
  };
  const entry = { package: { id, configuration: { fields } }, settings, enabled: true };
  useExtensionStore.setState({ installed: [entry] });
  const result = useExtensionStore.getState().updatePublicSettings(id, {
    endpoint: 'https://other.example',
    workspace: '/other',
    credential: 'modified',
    workspaceLabel: 'Inbox',
  });
  expect(result).toEqual({
    endpoint: settings.endpoint,
    workspaceLabel: 'Inbox',
    endpointColor: 'blue',
  });
  expect(useExtensionStore.getState().installed[0].settings).toEqual({
    ...settings,
    workspaceLabel: 'Inbox',
  });
});
it('未安装官方插件时不查询远程目录，启动断网时仍使用内置目录，手动检查留下失败原因', async () => {
  const store = useExtensionStore.getState();
  expect(await store.checkUpdates({ backgroundRead: true })).toEqual([]);
  expect(invoke).not.toHaveBeenCalled();
  const descriptor = OFFICIAL_EXTENSIONS[0];
  store.install({ format: 'mokidown-extension-v1', id: descriptor.id, name: 'Existing', version: '0.1.0',
    permissions: [], fileExtensions: [], script: '' });
  const failure = 'SERVICE_DNS [example.com:443]: offline';
  vi.mocked(invoke).mockRejectedValue(failure);
  try {
    const updates = await store.checkUpdates({ backgroundRead: true });
    expect(updates[0].entry.version).toBe(descriptor.version);
    expect(useRuntimeLogStore.getState().entries).toEqual([]);
    await store.checkUpdates();
    expect(useRuntimeLogStore.getState().entries).toMatchObject([{ message: failure }]);
  } finally {
    useRuntimeLogStore.getState().clear();
  }
});

it('offers a newer GitHub release without requiring the bundled URL', async () => {
  const descriptor = OFFICIAL_EXTENSIONS[0];
  useExtensionStore.getState().install({format:'mokidown-extension-v1',id:descriptor.id,name:'Existing',version:descriptor.version,permissions:[],fileExtensions:[],script:''});
  vi.mocked(invoke).mockResolvedValue({status:200,body:JSON.stringify([{id:descriptor.id,name:descriptor.name,version:'99.0.0',url:'https://github.com/example/package.json',sha256:'a'.repeat(64)}])});
  const updates = await useExtensionStore.getState().checkUpdates();
  expect(updates[0].entry.version).toBe('99.0.0');
  expect(updates[0].entry.bundledUrl).toBeUndefined();
});

for (const source of ['old package', 'missing asset', 'fetch failure']) {
  it(`updates from the verified release when the bundled source contains ${source}`, async () => {
    vi.stubGlobal('crypto', webcrypto);
    const descriptor = OFFICIAL_EXTENSIONS[0];
    const currentText = readFileSync(resolve(import.meta.dirname, '../../public', descriptor.bundledUrl), 'utf8');
    const oldText = JSON.stringify({ format: 'mokidown-extension-v1', id: descriptor.id, name: 'Previous', version: '1.0.0', permissions: [], fileExtensions: [], script: 'old' });
    useExtensionStore.getState().install(JSON.parse(oldText));
    useExtensionStore.setState((state) => ({ installed: state.installed.map((item) => ({ ...item, enabled: true, settings: { endpoint: 'https://service.example', workspace: '/notes' } })) }));
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (source === 'fetch failure') throw new Error('Unavailable');
      return {
        ok: source !== 'missing asset',
        status: 404,
        /** 模拟读取仍可使用的旧版资源文本。 */
        text: async () => oldText,
      };
    }));
    vi.mocked(invoke).mockResolvedValue({ status: 200, body: currentText });
    await useExtensionStore.getState().updatePlugin(descriptor);
    expect(invoke).toHaveBeenCalledExactlyOnceWith('extension_http_request', { url: descriptor.url, method: 'GET', body: null, credentialId: null });
    expect(useExtensionStore.getState().installed[0]).toMatchObject({ enabled: true, packageDigest: descriptor.sha256, package: { version: descriptor.version }, settings: { endpoint: 'https://service.example', workspace: '/notes' } });
  });
}

it('retains the enabled package and settings when neither source matches the catalog', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const descriptor = OFFICIAL_EXTENSIONS[0];
  const oldText = JSON.stringify({ format: 'mokidown-extension-v1', id: descriptor.id, name: 'Previous', version: '1.0.0', permissions: [], fileExtensions: [], script: 'old' });
  useExtensionStore.getState().install(JSON.parse(oldText));
  useExtensionStore.getState().toggle(descriptor.id, true);
  const previous = useExtensionStore.getState().installed[0];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      /** 在回退路径中返回旧版插件清单。 */
      text: async () => oldText,
    })),
  );
  vi.mocked(invoke).mockResolvedValue({ status: 200, body: oldText });
  await expect(useExtensionStore.getState().updatePlugin(descriptor)).rejects.toThrow('PLUGIN_CHECKSUM_MISMATCH');
  expect(useExtensionStore.getState().installed[0]).toBe(previous);
  expect(previous.enabled).toBe(true);
  expect(useExtensionStore.getState().updateState.stage).toBe('error');
});
