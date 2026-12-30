import { afterEach, expect, it, vi } from 'vitest';
import { subscribeHostEvents } from './subscribeHostEvents';

const events = vi.hoisted(() => ({
  documents: vi.fn(),
  buffers: vi.fn(),
  theme: vi.fn(),
  stop: vi.fn(),
  state: { tabs: [{ id: 'a', name: 'A' }], activeTabId: 'a' },
}));
vi.mock('@store/useEditorStore', () => ({
  default: {
    /** 提供被测模块需要的当前状态快照。 */
    getState: () => events.state,
    subscribe: events.documents,
  },
}));
vi.mock('@store/useThemeStore', () => ({
  default: {
    /** 提供被测模块需要的当前状态快照。 */
    getState: () => ({ theme: 'light' }),
    subscribe: events.theme,
  },
}));
vi.mock('@utils/editorBuffer', () => ({ subscribe: events.buffers }));
afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

/** 模拟宿主事件订阅并保留回调供用例触发。 */
function listen(permissions) {
  for (const subscribe of [events.documents, events.theme, events.buffers]) {
    subscribe.mockReturnValue(events.stop);
  }
  const send = vi.fn();
  const stop = subscribeHostEvents({ pkg: { permissions }, settings: {}, send });
  return { send, stop };
}

it('未声明读取权限的插件不订阅文档或缓冲区，主题只通知实际变化', () => {
  const { send, stop } = listen([]);
  expect(events.documents).not.toHaveBeenCalled();
  expect(events.buffers).not.toHaveBeenCalled();
  const changed = events.theme.mock.calls[0][0];
  changed({ theme: 'light' });
  changed({ theme: 'dark' });
  changed({ theme: 'dark' });
  expect(send).toHaveBeenCalledExactlyOnceWith({
    type: 'event',
    name: 'themeChanged',
    payload: 'dark',
  });
  stop();
  expect(events.stop).toHaveBeenCalledOnce();
});

it('光标变更跳过文档扫描，输入事件去重并丢弃已关闭文档，卸载后没有延迟推送', () => {
  vi.useFakeTimers();
  const { send, stop } = listen(['editor.read']);
  const publish = events.documents.mock.calls[0][0];
  const changed = events.buffers.mock.calls[0][0];
  const tabs = events.state.tabs;
  const map = vi.spyOn(tabs, 'map');
  publish({ ...events.state, cursor: 1 }, events.state);
  expect(map).not.toHaveBeenCalled();
  map.mockRestore();
  changed(['a', 'b']);
  changed(['a']);
  vi.advanceTimersByTime(120);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith({
    type: 'event',
    name: 'documentContentChanged',
    payload: { documentIds: ['a'] },
  });
  changed(['a']);
  publish({ tabs: [{ id: 'b' }], activeTabId: 'b' }, events.state);
  vi.advanceTimersByTime(120);
  expect(send).toHaveBeenCalledTimes(3);
  changed(['b']);
  stop();
  vi.runAllTimers();
  expect(send).toHaveBeenCalledTimes(3);
  expect(events.stop).toHaveBeenCalledTimes(3);
});
