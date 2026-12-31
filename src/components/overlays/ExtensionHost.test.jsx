import { StrictMode } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import useExtensionStore from '@store/useExtensionStore';
import usePluginContributions from '@store/usePluginContributions';
import ExtensionHost from './ExtensionHost';

const mocks = vi.hoisted(() => ({ stop: vi.fn(), bridge: vi.fn() }));
vi.mock('@/services/extensionBridge', () => ({
  /** 模拟插件桥接的建立与释放。 */
  createExtensionBridge: (...args) => {
    mocks.bridge(...args);
    return { dispose: mocks.stop, send: vi.fn() };
  },
}));
const pkg = {
  format: 'mokidown-extension-v1',
  id: 'community.service',
  name: 'Independent service',
  version: '1',
  permissions: [],
  fileExtensions: [],
  script: '/* independent package */',
};
const original = useExtensionStore.getState();
const channels = [];

beforeEach(() => {
  vi.stubGlobal(
    'MessageChannel',
    class {
      port1 = new EventTarget();
      port2 = { close: vi.fn() };
      /** 收集测试期间创建的插件通信通道。 */
      constructor() {
        channels.push(this);
      }
    },
  );
});

afterEach(() => {
  cleanup();
  channels.length = 0;
  useExtensionStore.setState(original, true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('插件未启用时不创建沙箱，停用后清理整次会话', () => {
  useExtensionStore.getState().install(pkg);
  const { container } = render(<ExtensionHost />);
  expect(container.querySelector('iframe')).toBeNull();
  expect(mocks.bridge).not.toHaveBeenCalled();
  act(() => useExtensionStore.getState().toggle(pkg.id, true));
  expect(screen.getByTitle(pkg.name)).toHaveAttribute('sandbox', 'allow-scripts');
  expect(screen.getByTitle(pkg.name)).not.toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
  expect(container.querySelector('.extension-host')).toBeNull();
  expect(mocks.bridge).toHaveBeenCalledTimes(1);
  act(() => useExtensionStore.getState().toggle(pkg.id, false));
  expect(container.querySelector('iframe')).toBeNull();
  expect(mocks.stop).toHaveBeenCalledTimes(1);
  expect(channels[0].port2.close).toHaveBeenCalledOnce();
});

/** 把测试插件挂载到扩展宿主。 */
function mountPlugin(permissions = []) {
  useExtensionStore.setState({
    installed: [{ package: { ...pkg, permissions }, enabled: true, settings: {} }],
  });
  render(<ExtensionHost />);
  return screen.getByTitle(pkg.name).contentWindow;
}

/** 向扩展运行环境发送受控事件。 */
function message(source, type) {
  window.dispatchEvent(new MessageEvent('message', { source, data: { type } }));
}

it('公开设置保留原实例，连接重建后旧窗口消息不能停用或接管新插件', async () => {
  const old = mountPlugin();
  /** 应用测试所需的插件配置。 */
  const configure = (settings) => useExtensionStore.getState().configure(pkg.id, settings);
  await act(() => configure({ label: 'Reader' }));
  expect(screen.getByTitle(pkg.name).contentWindow).toBe(old);
  expect(mocks.bridge).toHaveBeenCalledOnce();
  await act(() => configure({ workspace: '/another' }));
  const frame = screen.getByTitle(pkg.name).contentWindow;
  expect(frame).not.toBe(old);
  expect(mocks.stop).toHaveBeenCalledOnce();
  const send = vi.spyOn(frame, 'postMessage').mockImplementation(() => {});
  message(old, 'mokidown:extension-error');
  message(old, 'mokidown:extension-ready');
  expect(send).not.toHaveBeenCalled();
  for (let i = 0; i < 2; i++) message(frame, 'mokidown:extension-runner-ready');
  for (let i = 0; i < 2; i++) message(frame, 'mokidown:extension-ready');
  expect(send.mock.calls.map(([data]) => data.type)).toEqual([
    'mokidown:extension-bootstrap',
    'mokidown:extension-port',
  ]);
  expect(send.mock.calls[1][2]).toEqual([channels[1].port2]);
  expect(useExtensionStore.getState().installed[0].enabled).toBe(true);
});

it('启动超时会回收尚未移交的端口并停用正式插件', () => {
  vi.useFakeTimers();
  mountPlugin();
  act(() => vi.advanceTimersByTime(12000));
  expect(screen.queryByTitle(pkg.name)).toBeNull();
  expect(mocks.stop).toHaveBeenCalledOnce();
  expect(channels[0].port2.close).toHaveBeenCalledOnce();
  expect(useExtensionStore.getState().runtimeErrors[pkg.id]).toBeTruthy();
});

it('文件展示提供者首次注册后主动注销，不会触发启动超时', () => {
  vi.useFakeTimers();
  const frame = mountPlugin(['ui.filePresentation']);
  vi.spyOn(frame, 'postMessage').mockImplementation(() => {});
  message(frame, 'mokidown:extension-ready');
  const contributions = usePluginContributions.getState();
  contributions.registerFilePresentation(pkg.id, { id: 'files', extensions: ['md'] });
  contributions.removeContribution(pkg.id, 'filePresentations', 'files');
  act(() => vi.advanceTimersByTime(12000));
  expect(mocks.stop).not.toHaveBeenCalled();
  expect(useExtensionStore.getState().installed[0].enabled).toBe(true);
});

it('开发插件故障时保留更新检查，断开后迟到的检查结果不重启轮询', async () => {
  vi.useFakeTimers();
  const update = Promise.withResolvers();
  const refreshDevelopment = vi.fn(() => update.promise);
  useExtensionStore.setState({
    installed: [{ package: pkg, development: true, enabled: true, settings: {} }],
    developmentSources: [{ id: pkg.id, token: 'session' }],
    refreshDevelopment,
  });
  render(<ExtensionHost />);
  const frame = screen.getByTitle(pkg.name).contentWindow;
  act(() => message(frame, 'mokidown:extension-error'));
  expect(screen.queryByTitle(pkg.name)).toBeNull();
  expect(useExtensionStore.getState().installed[0].enabled).toBe(true);
  act(() => vi.advanceTimersByTime(6000));
  expect(refreshDevelopment).toHaveBeenCalledExactlyOnceWith(pkg.id);
  act(() => useExtensionStore.getState().disconnectDevelopment(pkg.id));
  update.resolve();
  await act(() => vi.advanceTimersByTimeAsync(6000));
  expect(refreshDevelopment).toHaveBeenCalledOnce();
  expect(mocks.stop).toHaveBeenCalledOnce();
});

it('开发轮询进行中换成同 ID 正式包，卸载旧沙箱并停止更新检查', async () => {
  vi.useFakeTimers();
  const update = Promise.withResolvers();
  const refreshDevelopment = vi.fn(() => update.promise);
  useExtensionStore.setState({
    installed: [{ package: pkg, development: true, enabled: true, settings: {} }],
    developmentSources: [{ id: pkg.id, token: 'old-session' }],
    refreshDevelopment,
  });
  render(<ExtensionHost />);
  const previous = screen.getByTitle(pkg.name).contentWindow;
  act(() => vi.advanceTimersByTime(1500));
  expect(refreshDevelopment).toHaveBeenCalledOnce();
  act(() => {
    useExtensionStore.getState().install({ ...pkg, script: '/* release */' });
    useExtensionStore.getState().toggle(pkg.id, true);
  });
  expect(screen.getByTitle(pkg.name).contentWindow).not.toBe(previous);
  expect(mocks.stop).toHaveBeenCalledOnce();
  update.resolve();
  await act(() => vi.advanceTimersByTimeAsync(4500));
  expect(refreshDevelopment).toHaveBeenCalledOnce();
});

it('遗留的开发源记录不能为正式包启动轮询', async () => {
  vi.useFakeTimers();
  const refreshDevelopment = vi.fn();
  useExtensionStore.setState({
    installed: [{ package: pkg, enabled: true, settings: {} }],
    developmentSources: [{ id: pkg.id, token: 'stale-session' }],
    refreshDevelopment,
  });
  render(<ExtensionHost />);
  await act(() => vi.advanceTimersByTimeAsync(4500));
  expect(screen.getByTitle(pkg.name)).toBeInTheDocument();
  expect(refreshDevelopment).not.toHaveBeenCalled();
});

it('相同摘要的开发包重新连接也更换沙箱，上一会话的迟到消息不生效', () => {
  /** 建立扩展与模拟宿主的连接。 */
  const connect = (token) =>
    useExtensionStore.setState({
      installed: [
        {
          package: { ...pkg },
          packageDigest: 'same',
          development: true,
          enabled: true,
          settings: {},
        },
      ],
      developmentSources: [{ id: pkg.id, token }],
    });
  connect('before');
  render(<ExtensionHost />);
  const previous = screen.getByTitle(pkg.name).contentWindow;
  act(() => connect('after'));
  const frame = screen.getByTitle(pkg.name).contentWindow;
  expect(frame === previous).toBe(false);
  message(previous, 'mokidown:extension-error');
  expect(screen.getByTitle(pkg.name).contentWindow).toBe(frame);
  expect(mocks.stop).toHaveBeenCalledOnce();
});

it('同 ID 仅挂载一个沙箱，关闭开发开关时停止轮询并立即恢复已启用的安装版', async () => {
  vi.useFakeTimers();
  const release = { package: pkg, enabled: true, settings: {} };
  const refreshDevelopment = vi.fn();
  useExtensionStore.setState({ installed: [release], refreshDevelopment });
  const { container } = render(<ExtensionHost />);
  const dev = { ...release, development: true, package: { ...pkg, name: 'Dev' } };
  act(() => useExtensionStore.setState({
    installed: [dev],
    developmentSources: [{ id: pkg.id, token: 'dev', release }],
  }));
  expect(container.querySelectorAll('iframe')).toHaveLength(1);
  expect(screen.getByTitle('Dev')).toBeInTheDocument();
  expect(mocks.stop).toHaveBeenCalledTimes(1);
  act(() => useExtensionStore.getState().toggleDevelopment(pkg.id, false));
  expect(container.querySelectorAll('iframe')).toHaveLength(1);
  expect(screen.getByTitle(pkg.name)).toBeInTheDocument();
  expect(screen.queryByTitle('Dev')).toBeNull();
  expect(mocks.stop).toHaveBeenCalledTimes(2);
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(refreshDevelopment).not.toHaveBeenCalled();
  act(() => useExtensionStore.getState().toggleDevelopment(pkg.id, true));
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(refreshDevelopment).toHaveBeenCalledExactlyOnceWith(pkg.id);
  expect(screen.getByTitle('Dev')).toBeInTheDocument();
  act(() => useExtensionStore.getState().disconnectDevelopment(pkg.id));
  expect(container.querySelectorAll('iframe')).toHaveLength(1);
  expect(screen.getByTitle(pkg.name)).toBeInTheDocument();
  expect(mocks.stop).toHaveBeenCalledTimes(4);
});

it('严格模式的临时挂载不发起空白导航，最终只加载一次运行器', async () => {
  const write = vi.spyOn(HTMLIFrameElement.prototype, 'srcdoc', 'set');
  useExtensionStore.setState({ installed: [{ package: pkg, enabled: true, settings: {} }] });
  render(<StrictMode><ExtensionHost /></StrictMode>);
  await act(async () => {});
  expect(write).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('extension-runner.js'));
});

it.each([
  [[], /沙箱|sandbox runner/i],
  [['mokidown:extension-runner-ready'], /SDK/],
  [['mokidown:extension-runner-ready', 'mokidown:extension-ready'], /filePresentation.register/],
])('超时提示指明插件和具体握手阶段 %j', (messages, stage) => {
  vi.useFakeTimers();
  const frame = mountPlugin(['ui.filePresentation']);
  vi.spyOn(frame, 'postMessage').mockImplementation(() => {});
  for (const type of messages) message(frame, type);
  act(() => vi.advanceTimersByTime(12000));
  const error = useExtensionStore.getState().runtimeErrors[pkg.id];
  expect(error).toContain(pkg.id);
  expect(error).toMatch(stage);
});
