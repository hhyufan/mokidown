import { afterEach, expect, it, vi } from 'vitest';
import { observeActiveTab } from './tabStripVisibility';

afterEach(() => vi.unstubAllGlobals());

/** 初始化可控制宽度与可见标签的滚动条。 */
function fixture() {
  const container = { clientWidth: 1152, scrollLeft: 1474 };
  const previous = {};
  const tab = {
    previousElementSibling: previous,
    offsetLeft: 2403,
    offsetWidth: 223,
    isConnected: true,
  };
  const observed = new Set();
  let notify;
  const isDragging = vi.fn().mockReturnValue(false);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      /** 仅在已观察的标签发生变化时通知可见性监听。 */
      constructor(callback) {
        /** 模拟容器变化触发可见性重算。 */
        notify = (element) => {
          if (observed.has(element)) callback();
        };
      }
      /** 模拟观察器开始监听目标节点，便于用例控制通知时机。 */
      observe(element) {
        observed.add(element);
      }
      /** 模拟组件卸载时解除观察器订阅。 */
      disconnect() {
        observed.clear();
      }
    },
  );
  const stop = observeActiveTab(container, tab, isDragging);
  return { container, tab, previous, notify, stop, isDragging };
}

it('realigns the active tab when a late font changes earlier labels but not the viewport', () => {
  const { container, tab, previous, notify } = fixture();
  tab.offsetLeft += 12;
  notify(previous);
  expect(container.scrollLeft).toBe(1486);
  tab.offsetWidth += 8;
  notify(tab);
  expect(container.scrollLeft).toBe(1494);
});

it('does not interrupt scrolling on the initial resize notification or while dragging', () => {
  const { container, tab, notify, isDragging } = fixture();
  container.scrollLeft = 100;
  notify(container);
  notify(tab);
  expect(container.scrollLeft).toBe(100);
  isDragging.mockReturnValue(true);
  tab.offsetLeft += 12;
  notify(tab);
  expect(container.scrollLeft).toBe(100);
});

it('keeps the leading edge of oversized tabs visible and stops tracking on cleanup', () => {
  const { container, tab, notify, stop } = fixture();
  container.clientWidth = 200;
  notify(container);
  expect(container.scrollLeft).toBe(tab.offsetLeft);
  stop();
  tab.offsetLeft -= 120;
  notify(tab);
  expect(container.scrollLeft).toBe(2403);
});
