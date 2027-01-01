import { afterEach, expect, it, vi } from 'vitest';
import { invoke as nativeInvoke } from '@tauri-apps/api/core';
import { invoke } from '@utils/tauriInvoke';
import { installRuntimeLogging, reportRuntimeLog, startNativeLogPolling, useRuntimeLogStore } from './runtimeLogs';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

it('defers console capture so render-time warnings do not update subscribers synchronously', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const stop = installRuntimeLogging();
  try {
    const subscriber = vi.fn();
    const unsubscribe = useRuntimeLogStore.subscribe(subscriber);
    console.warn('Warning: render-time warning');
    expect(subscriber).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(subscriber).toHaveBeenCalledTimes(1);
    expect(useRuntimeLogStore.getState().entries[0].message).toBe('Warning: render-time warning');
    unsubscribe();
  } finally {
    stop();
  }
});

afterEach(() => {
  delete window.__TAURI_INTERNALS__;
  vi.unstubAllGlobals();
  useRuntimeLogStore.setState({ entries: [], open: false });
  vi.restoreAllMocks();
});

it('仅对可用的 Tauri IPC 回退保留控制台告警，不吞掉其他请求或最终失败', async () => {
  window.__TAURI_INTERNALS__ = {};
  vi.stubGlobal('ipc', { postMessage: vi.fn() });
  const original = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const stop = installRuntimeLogging();
  try {
    const fallback = 'IPC custom protocol failed, Tauri will now use the postMessage interface instead';
    const failed = new TypeError('Failed to fetch');
    console.warn(fallback, failed);
    await Promise.resolve();
    expect(original).toHaveBeenCalledWith(fallback, failed);
    expect(useRuntimeLogStore.getState().entries).toHaveLength(0);
    console.warn('Preview image', failed);
    vi.stubGlobal('ipc', {});
    console.warn(fallback, failed);
    nativeInvoke.mockRejectedValueOnce(failed);
    await expect(invoke('read_binary_file')).rejects.toBe(failed);
    expect(useRuntimeLogStore.getState().entries).toMatchObject([
      { source: 'Tauri', level: 'error', detail: 'read_binary_file' },
      { source: 'WebView', level: 'warning', detail: fallback },
      { source: 'WebView', level: 'warning', detail: 'Preview image' },
    ]);
  } finally {
    stop();
  }
});

it('同源网络重试在两分钟内归并，跨操作、跨来源及普通错误仍独立记录', () => {
  const warning = { source: 'WebView', level: 'warning', message: 'Failed to fetch', detail: 'catalog' };
  reportRuntimeLog({ ...warning, timestamp: 0 });
  reportRuntimeLog({ ...warning, timestamp: 65000 });
  const error = { ...warning, level: 'error', announce: false };
  reportRuntimeLog({ ...warning, detail: 'image', timestamp: 65000 });
  reportRuntimeLog({ ...warning, source: 'Tauri', timestamp: 65000 });
  reportRuntimeLog({ ...error, timestamp: 65000 });
  reportRuntimeLog({ ...error, timestamp: 85000 });
  reportRuntimeLog({ ...warning, timestamp: 185001 });
  expect(useRuntimeLogStore.getState().entries.map((entry) => entry.count)).toEqual([1, 1, 1, 1, 1, 2]);
});

it('后台重载保留证书、鉴权与写入失败，临时断网仍将拒绝原因交给调用方', async () => {
  const offline = 'SERVICE_TIMEOUT [localhost:3141]: timeout';
  const certificate = 'SERVICE_CERTIFICATE [localhost:3141]: certificate';
  for (const [args, failure] of [
    [{ method: 'GET' }, offline],
    [{ method: 'GET' }, certificate],
    [{ method: 'GET', credentialId: 'private' }, offline],
    [{ method: 'POST' }, offline],
  ]) {
    nativeInvoke.mockRejectedValueOnce(failure);
    await expect(invoke('extension_http_request', args, { backgroundRead: true })).rejects.toBe(failure);
  }
  expect(useRuntimeLogStore.getState().entries).toMatchObject([
    { message: offline, count: 2 }, { message: certificate, count: 1 },
  ]);
});

it('records a Tauri rejection and rethrows it without recording invocation arguments', async () => {
  const failure = { message: 'Permission denied', kind: 'unreadable' };
  nativeInvoke.mockRejectedValueOnce(failure);
  await expect(invoke('open_file', { contents: 'private document' })).rejects.toBe(failure);
  expect(useRuntimeLogStore.getState().entries).toEqual([expect.objectContaining({
    source: 'Tauri', level: 'error', detail: 'open_file', message: 'Permission denied',
  })]);
  expect(JSON.stringify(useRuntimeLogStore.getState().entries)).not.toContain('private document');
});

it('puts native warnings in the same log with the original source context', async () => {
  window.__TAURI_INTERNALS__ = {};
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  nativeInvoke.mockResolvedValueOnce([{
    id: 1, timestamp: Date.now(), level: 'warning', target: 'mokidown_lib::startup', message: 'Window handover',
  }]);
  const stop = startNativeLogPolling();
  try {
    await vi.waitFor(() => expect(useRuntimeLogStore.getState().entries).toEqual([
      expect.objectContaining({ source: 'Tauri', level: 'warning', detail: 'mokidown_lib::startup', message: 'Window handover' }),
    ]));
  } finally {
    stop();
  }
});
