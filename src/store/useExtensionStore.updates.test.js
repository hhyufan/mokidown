import { createHash, webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@utils/tauriInvoke';
import useExtensionStore from './useExtensionStore';

vi.mock('@utils/tauriInvoke', () => ({ invoke: vi.fn() }));

const get = useExtensionStore.getState;
const id = 'example.update';
const existing = {
  format: 'mokidown-extension-v1',
  id,
  name: 'Example',
  version: '1.0.0',
  permissions: [],
  fileExtensions: [],
  script: 'old',
};

/** 生成带版本信息的市场插件包。 */
function catalogPackage(version, pluginId = id) {
  const body = JSON.stringify({ ...existing, id: pluginId, version, script: 'updated' });
  const entry = {
    id: pluginId,
    name: existing.name,
    version,
    url: 'https://example.org/plugin.json',
    sha256: createHash('sha256').update(body).digest('hex'),
  };
  return { pending: { entry, currentVersion: existing.version }, body };
}

// 只模拟传输时机，仍由实际目录校验流程核对插件标识、版本和摘要。
/** 模拟插件下载并保留请求记录。 */
function download(version, pluginId) {
  const { pending, body } = catalogPackage(version, pluginId);
  const request = Promise.withResolvers();
  invoke.mockReturnValueOnce(request.promise);
  return {
    pending,
    /** 完成延迟的更新请求以验证版本竞争。 */
    finish: (status = 200) => request.resolve({ status, body }),
  };
}

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  get().install(existing);
  get().toggle(id, true);
});

afterEach(() => {
  useExtensionStore.setState({
    installed: [],
    pendingUpdates: [],
    updateState: null,
    runtimeErrors: {},
  });
  invoke.mockReset();
  vi.unstubAllGlobals();
});

it('下载期间用户停用插件并修改设置，更新保留最新状态', async () => {
  const release = download('2.0.0');
  useExtensionStore.setState({ pendingUpdates: [release.pending] });
  const updating = get().updatePlugin(release.pending.entry);
  get().toggle(id, false);
  await get().configure(id, { workspace: '/new' });
  release.finish();
  await updating;
  expect(get().installed[0]).toMatchObject({
    package: { version: '2.0.0' },
    settings: { workspace: '/new' },
    enabled: false,
  });
  expect(get().pendingUpdates).toEqual([]);
  expect(get().updateState.stage).toBe('done');
});

it.each(['删除凭据中', '卸载完成'])(
  '插件%s收到旧下载，不替换安装记录或复活已卸载插件',
  async (phase) => {
    const release = download('2.0.0');
    useExtensionStore.setState({ pendingUpdates: [release.pending] });
    const deleting = Promise.withResolvers();
    invoke.mockReturnValueOnce(deleting.promise);
    const updating = get().updatePlugin(release.pending.entry);
    const removing = get().uninstall(id);
    const stopped = get().installed[0];
    if (phase === '卸载完成') {
      deleting.resolve();
      await removing;
    }
    release.finish();
    await updating;
    const beforeDelete = get().installed[0];
    deleting.resolve();
    await removing;
    if (phase === '删除凭据中') expect(beforeDelete).toBe(stopped);
    expect(get().installed).toEqual([]);
    expect(get().pendingUpdates).toEqual([]);
    expect(get().updateState).toBeNull();
  },
);

it('卸载期间拒绝更新，删除失败后保留停用的原包和新目录项，允许重试', async () => {
  const release = download('2.0.0');
  const updating = get().updatePlugin(release.pending.entry);
  const deleting = Promise.withResolvers();
  invoke.mockReturnValueOnce(deleting.promise);
  const removing = get().uninstall(id);
  const stopped = get().installed[0];
  const newer = catalogPackage('3.0.0');
  useExtensionStore.setState({ pendingUpdates: [newer.pending] });
  await get().updatePlugin(newer.pending.entry);
  expect(invoke).toHaveBeenCalledTimes(2);
  deleting.reject(new Error('删除失败'));
  await expect(removing).rejects.toThrow('删除失败');
  release.finish();
  await updating;
  expect(get().installed[0]).toBe(stopped);
  expect(get().pendingUpdates).toEqual([newer.pending]);
  invoke.mockResolvedValueOnce({ status: 200, body: newer.body });
  await get().updatePlugin(newer.pending.entry);
  expect(get().installed[0]).toMatchObject({ enabled: false, package: { version: '3.0.0' } });
  expect(get().pendingUpdates).toEqual([]);
});

it('同版本重装后收到旧下载，保留新安装记录、诊断和新目录项', async () => {
  const release = download('2.0.0');
  useExtensionStore.setState({ pendingUpdates: [release.pending] });
  const updating = get().updatePlugin(release.pending.entry);
  get().install(existing);
  const replacement = get().installed[0];
  get().setRuntimeError(id, '新安装的诊断');
  const newer = catalogPackage('3.0.0');
  useExtensionStore.setState({ pendingUpdates: [newer.pending] });
  release.finish();
  await updating;
  expect(get().installed[0]).toBe(replacement);
  expect(get().runtimeErrors[id]).toBe('新安装的诊断');
  expect(get().pendingUpdates).toEqual([newer.pending]);
  expect(get().updateState).toBeNull();
});

it('同一插件的新下载失败后，旧下载不能覆盖原安装、失败提示和新的待更新项', async () => {
  const original = get().installed[0];
  const older = download('2.0.0');
  const oldUpdate = get().updatePlugin(older.pending.entry);
  const newer = download('3.0.0');
  useExtensionStore.setState({ pendingUpdates: [newer.pending] });
  const newUpdate = get().updatePlugin(newer.pending.entry);
  newer.finish(503);
  await expect(newUpdate).rejects.toThrow('503');
  older.finish();
  await oldUpdate;
  expect(get().installed[0]).toBe(original);
  expect(get().pendingUpdates).toEqual([newer.pending]);
  expect(get().updateState).toMatchObject({ stage: 'error', error: 'Package HTTP 503' });
});

it('批量更新分别提交各插件，下载期间重新检查出的新版本仍留在列表', async () => {
  const other = 'example.other';
  get().install({ ...existing, id: other });
  const first = download('2.0.0');
  const second = download('2.0.0', other);
  useExtensionStore.setState({ pendingUpdates: [first.pending, second.pending] });
  const updates = get().pendingUpdates.map(({ entry }) => get().updatePlugin(entry));
  const newer = catalogPackage('3.0.0');
  useExtensionStore.setState({ pendingUpdates: [newer.pending, second.pending] });
  first.finish();
  await updates[0];
  expect(get().updateState).toMatchObject({ id: other, stage: 'updating' });
  second.finish();
  await updates[1];
  expect(get().installed.find((item) => item.package.id === id)).toMatchObject({
    package: { version: '2.0.0' },
    enabled: true,
  });
  expect(get().installed.find((item) => item.package.id === other)).toMatchObject({
    package: { version: '2.0.0' },
    enabled: false,
  });
  expect(get().pendingUpdates).toEqual([newer.pending]);
});
