import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@utils/tauriInvoke';
import useExtensionStore from './useExtensionStore';

vi.mock('@utils/tauriInvoke', () => ({ invoke: vi.fn() }));

const get = useExtensionStore.getState;
const id = 'example.credentials';
const pkg = {
  format: 'mokidown-extension-v1',
  id,
  name: 'Example',
  version: '1.0.0',
  permissions: [],
  fileExtensions: [],
  script: '',
};

beforeEach(() => {
  invoke.mockResolvedValue(undefined);
  get().install(pkg);
  get().toggle(id, true);
});

afterEach(() => {
  useExtensionStore.setState({ installed: [], runtimeErrors: {} });
  invoke.mockReset();
});

it.each(['禁用', '同 ID 重装', '修改普通设置'])(
  '凭据写入期间%s，旧回执不能重启插件或覆盖新状态',
  async (action) => {
    const writing = Promise.withResolvers();
    invoke.mockReturnValueOnce(writing.promise);
    const save = get().configure(id, { workspace: '/old' }, 'old');
    await Promise.resolve();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('extension_set_credential', {
      id,
      value: 'old',
    });
    if (action === '禁用') get().toggle(id, false);
    if (action === '同 ID 重装') get().install(pkg);
    if (action === '修改普通设置') await get().configure(id, { label: '保留' });
    get().setRuntimeError(id, '保留诊断');
    const entry = get().installed[0];
    writing.resolve();
    await save;
    expect(get().installed[0]).toBe(entry);
    expect(get().runtimeErrors[id]).toBe('保留诊断');
  },
);

it('同一轮调用配置、卸载、重装和配置，原生操作严格按写、删、写执行', async () => {
  const writing = Promise.withResolvers();
  const deleting = Promise.withResolvers();
  invoke.mockReturnValueOnce(writing.promise).mockReturnValueOnce(deleting.promise);
  const save = get().configure(id, { workspace: '/old' }, 'old');
  const remove = get().uninstall(id);
  get().install(pkg);
  const fresh = get().installed[0];
  const next = get().configure(id, { workspace: '/new' }, 'new');
  await Promise.resolve();
  expect(invoke).toHaveBeenCalledExactlyOnceWith('extension_set_credential', { id, value: 'old' });
  writing.resolve();
  await save;
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenLastCalledWith('extension_delete_credential', { id });
  expect(get().installed[0]).toBe(fresh);
  deleting.resolve();
  await Promise.all([remove, next]);
  expect(invoke).toHaveBeenCalledTimes(3);
  expect(invoke).toHaveBeenLastCalledWith('extension_set_credential', { id, value: 'new' });
  expect(get().installed).toEqual([
    { ...fresh, settings: { workspace: '/new' }, credentialRevision: 1 },
  ]);
});

it('卸载开始后旧表单的配置不能在删除凭据后重新写入', async () => {
  const deleting = Promise.withResolvers();
  invoke.mockReturnValueOnce(deleting.promise);
  const remove = get().uninstall(id);
  const save = get().configure(id, { workspace: '/old' }, 'old');
  deleting.resolve();
  await Promise.all([remove, save]);
  expect(get().installed).toEqual([]);
  expect(invoke).toHaveBeenCalledExactlyOnceWith('extension_delete_credential', { id });
});

it('同 ID 的连续保存仅发布最新配置，不阻塞其他插件', async () => {
  const writing = Promise.withResolvers();
  invoke.mockReturnValueOnce(writing.promise);
  const original = get().installed[0];
  const first = get().configure(id, { workspace: '/old' }, 'old');
  const second = get().configure(id, { workspace: '/new' }, 'new');
  get().install({ ...pkg, id: 'example.other' });
  await get().configure('example.other', {}, 'other');
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenLastCalledWith('extension_set_credential', {
    id: 'example.other',
    value: 'other',
  });
  const latest = Promise.withResolvers();
  invoke.mockReturnValueOnce(latest.promise);
  writing.resolve();
  await first;
  expect(get().installed[0]).toBe(original);
  latest.resolve();
  await second;
  expect(get().installed[0]).toEqual({
    ...original,
    settings: { workspace: '/new' },
    credentialRevision: 1,
  });
});

it('凭据操作失败向调用方报错，后续删除仍能执行并释放插件', async () => {
  const writing = Promise.withResolvers();
  invoke.mockReturnValueOnce(writing.promise);
  const save = get().configure(id, {}, 'old');
  await Promise.resolve();
  const remove = get().uninstall(id);
  expect(invoke).toHaveBeenCalledTimes(1);
  writing.reject(new Error('写入失败'));
  await expect(save).rejects.toThrow('写入失败');
  await remove;
  expect(invoke).toHaveBeenLastCalledWith('extension_delete_credential', { id });
  expect(get().installed).toEqual([]);
});

it('未通过地址校验的保存不能挤掉正在写入的有效配置', async () => {
  const writing = Promise.withResolvers();
  invoke.mockReturnValueOnce(writing.promise);
  const save = get().configure(id, { endpoint: 'https://example.org/' }, 'valid');
  const invalid = get().configure(id, { endpoint: 'file:///tmp' }, 'invalid');
  writing.resolve();
  await expect(invalid).rejects.toThrow('Invalid service URL');
  await save;
  expect(invoke).toHaveBeenCalledExactlyOnceWith('extension_set_credential', {
    id,
    value: 'valid',
  });
  expect(get().installed[0]).toMatchObject({
    enabled: true,
    settings: { endpoint: 'https://example.org' },
    credentialRevision: 1,
  });
});
