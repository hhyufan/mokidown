import { afterEach, expect, it, vi } from 'vitest';
import { createExtensionBridge } from './extensionBridge';
import { useRuntimeLogStore } from './runtimeLogs';
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), get: vi.fn(), set: vi.fn(), save: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('@tauri-apps/plugin-store', () => ({
  /** 加载隔离的插件桥接环境。 */
  load: async () => ({ get: mocks.get, set: mocks.set, save: mocks.save }),
}));
vi.mock('@store/useEditorStore', () => ({
  default: {
    /** 提供被测模块需要的当前状态快照。 */
    getState: () => ({ tabs: [] }),
    /** 记录宿主状态变更订阅。 */
    subscribe: () => () => {},
  },
}));
vi.mock('@utils/editorBuffer', () => ({ getBuffer: vi.fn() }));
vi.mock('./localFileGuard', () => ({
  /** 在测试中执行文件队列回调以隔离真实文件操作。 */
  withFileOperation: (_path, action) => action(),
  /** 移动同时锁定源与目标，此处仅检验权限及向原生层传递的参数。 */
  withFileMove: (_paths, action) => action(),
}));
afterEach(() => vi.clearAllMocks());
it('隔离未知命名空间，后续合法请求继续处理，重复释放不会再次关闭端口', async () => {
  const { port, stop } = bridge();
  for (const [index, method] of ['constructor', 'fs.unknown', 'theme.get'].entries()) {
    port.onmessage({ data: { id: index + 1, method } });
  }
  await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledTimes(3));
  expect(port.postMessage.mock.calls.map(([message]) => message)).toMatchObject([
    { id: 1, code: 'PLUGIN_ERROR' },
    { id: 2, code: 'PLUGIN_ERROR' },
    { id: 3, value: expect.any(String) },
  ]);
  expect(mocks.invoke).not.toHaveBeenCalled();
  stop();
  stop();
  expect(port.close).toHaveBeenCalledOnce();
  expect(port.onmessage).toBeNull();
});
const entry = {
  package: {
    id: 'community.service',
    permissions: ['network', 'workspace.read'],
    fileExtensions: ['md'],
  },
  settings: { endpoint: 'https://service.test/api', workspace: '/notes' },
};
/** 构造测试扩展与宿主之间的通信桥。 */
function bridge(source = entry) {
  const port = { start: vi.fn(), close: vi.fn(), postMessage: vi.fn() };
  const { dispose: stop } = createExtensionBridge(source, port);
  return { port, stop };
}
it('rejects API and file paths that escape configured resources', async () => {
  const { port, stop } = bridge();
  port.onmessage({ data: { id: 1, method: 'net.request', args: { path: '/../private' } } });
  await vi.waitFor(() =>
    expect(port.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, error: expect.any(String) }),
    ),
  );
  port.onmessage({ data: { id: 2, method: 'fs.read', args: { path: '../secret.md' } } });
  await vi.waitFor(() =>
    expect(port.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: 2, error: expect.any(String) }),
    ),
  );
  expect(mocks.invoke).not.toHaveBeenCalled();
  stop();
});
it('drops late replies and cancels pending requests after disposal', async () => {
  let finish;
  mocks.invoke.mockImplementation(
    (_command) =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const { port, stop } = bridge();
  port.onmessage({ data: { id: 1, method: 'net.request', args: { path: '/items' } } });
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  const reply = finish;
  stop();
  reply({ status: 200, body: '{}' });
  await Promise.resolve();
  await Promise.resolve();
  expect(port.close).toHaveBeenCalledTimes(1);
  expect(port.postMessage).not.toHaveBeenCalled();
  expect(mocks.invoke).toHaveBeenCalledWith('extension_cancel_request', expect.any(Object));
});

it.each([
  ['4319', 'http://127.0.0.1:4319'],
  ['localhost:4320/api', 'http://localhost:4320/api'],
])('实际网络调用使用本机自动连接并保留路径前缀 %s', async (endpoint, base) => {
  mocks.invoke.mockResolvedValueOnce({ status: 200, body: '{}' });
  const { port, stop } = bridge({
    ...entry,
    package: { ...entry.package, configuration: { localAccess: 'auto' } },
    settings: { endpoint },
  });
  port.onmessage({ data: { id: 1, method: 'net.request', args: { path: '/sync/changes' } } });
  await vi.waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith(
      'extension_http_request',
      expect.objectContaining({
        url: base + '/sync/changes',
        localAccess: true,
        credentialId: entry.package.id,
      }),
    ),
  );
  stop();
});

it('连续离线时通知插件但不生成宿主错误，下一次轮询即可恢复，注册损坏仍记入日志', async () => {
  const { port, stop } = bridge({
    ...entry,
    package: { ...entry.package, configuration: { localAccess: 'auto' } },
    settings: { endpoint: '4320' },
  });
  const offline = '本机服务 4320 未启动';
  const invalid = 'Invalid local service registration';
  useRuntimeLogStore.setState({ entries: [] });
  try {
    mocks.invoke
      .mockResolvedValueOnce({ offline })
      .mockResolvedValueOnce({ offline })
      .mockResolvedValueOnce({ status: 200, body: '{"service":"ok"}' })
      .mockRejectedValueOnce(invalid);
    for (const id of [1, 2, 3, 4]) {
      port.onmessage({ data: { id, method: 'net.request', args: { path: '/capabilities' } } });
    }
    await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledTimes(4));
    expect(port.postMessage.mock.calls.map(([message]) => message)).toMatchObject([
      { id: 1, error: offline },
      { id: 2, error: offline },
      { id: 3, value: { status: 200, data: { service: 'ok' } } },
      { id: 4, error: invalid },
    ]);
    expect(useRuntimeLogStore.getState().entries).toMatchObject([
      { source: 'Tauri', level: 'error', message: invalid },
    ]);
  } finally {
    stop();
    useRuntimeLogStore.setState({ entries: [] });
  }
});

it('改名记录仅包含两端都属于授权类型的可见文件，读权限不能移动文件', async () => {
  const { port, stop } = bridge();
  const allowed = { id: 'ok', from: 'before.md', to: 'docs/after.md' };
  mocks.invoke.mockResolvedValueOnce([
    allowed,
    { ...allowed, from: 'unknown.txt' },
    { ...allowed, to: 'private.txt' },
    { ...allowed, to: '.private/new.md' },
  ]);
  port.onmessage({ data: { id: 1, method: 'fs.moves', args: {} } });
  await vi.waitFor(() =>
    expect(port.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, value: [allowed] }),
    ),
  );
  port.onmessage({
    data: {
      id: 2,
      method: 'fs.move',
      args: { path: allowed.from, destination: allowed.to, expectedHash: 'hash' },
    },
  });
  await vi.waitFor(() =>
    expect(port.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: 2, error: expect.any(String) }),
    ),
  );
  expect(mocks.invoke).toHaveBeenCalledOnce();
  stop();
});

it('移动需要源文件校验值和授权范围内的目标路径', async () => {
  const { port, stop } = bridge({
    ...entry,
    package: { ...entry.package, permissions: ['workspace.read', 'workspace.write'] },
  });
  const args = { path: 'before.md', destination: 'after.md', expectedHash: 'hash' };
  for (const [id, override] of [
    { destination: '../a.md' },
    { destination: 'a.txt' },
    { expectedHash: null },
  ].entries()) {
    port.onmessage({ data: { id: id + 1, method: 'fs.move', args: { ...args, ...override } } });
  }
  await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledTimes(3));
  expect(mocks.invoke).not.toHaveBeenCalled();
  mocks.invoke.mockResolvedValueOnce(true);
  port.onmessage({ data: { id: 4, method: 'fs.move', args } });
  await vi.waitFor(() =>
    expect(port.postMessage).toHaveBeenCalledWith(expect.objectContaining({ id: 4, value: true })),
  );
  expect(mocks.invoke).toHaveBeenCalledWith(
    'extension_workspace',
    expect.objectContaining({
      ...args,
      root: entry.settings.workspace,
      action: 'move',
    }),
  );
  stop();
});
