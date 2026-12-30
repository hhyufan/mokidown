import { afterEach, expect, it, vi } from 'vitest';
import { observeNativePreview } from './nativePreviewObservers';

const tabs = [];
/** 挂载原生预览观察器并记录其更新行为。 */
function mount(active) {
  const host = document.createElement('div');
  document.body.append(host);
  const schedule = vi.fn();
  const dispose = vi.fn(() => handle.disconnect());
  const handle = observeNativePreview(host, schedule, dispose);
  handle.setActive(active);
  const tab = { host, schedule, dispose, handle };
  tabs.push(tab);
  return tab;
}

afterEach(() => {
  for (const { host, handle } of tabs.splice(0)) {
    handle.disconnect();
    host.remove();
  }
  vi.restoreAllMocks();
});

it('多个原生网页共用一次全局订阅，滚动和主题变化只通知活动页', async () => {
  const register = vi.spyOn(document, 'addEventListener');
  const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
  const first = mount(true);
  const second = mount(false);
  const third = mount(false);
  await Promise.resolve();
  expect(register.mock.calls.filter(([event]) => event === 'scroll')).toHaveLength(1);
  first.schedule.mockClear();
  document.dispatchEvent(new Event('scroll'));
  expect(first.schedule).toHaveBeenCalledTimes(1);
  expect(second.schedule).not.toHaveBeenCalled();
  first.handle.setActive(false);
  second.handle.setActive(true);
  document.documentElement.style.setProperty('--test-preview', '1');
  await Promise.resolve();
  expect(first.schedule).toHaveBeenCalledTimes(1);
  expect(second.schedule).toHaveBeenCalledTimes(1);
  expect(third.schedule).not.toHaveBeenCalled();
  document.documentElement.style.removeProperty('--test-preview');
  first.handle.disconnect();
  third.handle.disconnect();
  expect(disconnect).not.toHaveBeenCalled();
  second.handle.disconnect();
  expect(disconnect).toHaveBeenCalledTimes(1);
  document.dispatchEvent(new Event('scroll'));
  expect(second.schedule).toHaveBeenCalledTimes(1);
});

it('隐藏标签的宿主直接移除时释放原生会话，重复注销不影响其他标签', async () => {
  const hidden = mount(false);
  const current = mount(true);
  hidden.host.remove();
  await Promise.resolve();
  expect(hidden.dispose).toHaveBeenCalledTimes(1);
  expect(current.dispose).not.toHaveBeenCalled();
  hidden.handle.disconnect();
  hidden.handle.setActive(true);
  current.schedule.mockClear();
  window.dispatchEvent(new Event('resize'));
  expect(hidden.schedule).not.toHaveBeenCalled();
  expect(current.schedule).toHaveBeenCalledTimes(1);
  current.host.remove();
  await Promise.resolve();
  expect(current.dispose).toHaveBeenCalledTimes(1);
  expect(hidden.dispose).toHaveBeenCalledTimes(1);
});
