import { afterEach, expect, it, vi } from 'vitest';
import { createExtensionBridge } from './extensionBridge';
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
function bridge() {
  const port = { start: vi.fn(), close: vi.fn(), postMessage: vi.fn() };
  const { dispose: stop } = createExtensionBridge(entry, port);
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
