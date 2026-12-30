/**
 * 同一编辑器窗口内的原生网页预览共享一组全局监听。
 *
 * 后台标签保留 WebView2 会话，不参与滚动、浮层和尺寸更新。单独记录所有
 * 已挂载的宿主节点，确保 DOM 被直接移除时也能关闭隐藏的原生窗口。
 * 最后一个宿主退出后释放全部观察器，后续打开时按需重建。
 */
const sessions = new Map();
const visible = new Set();
let observer;

/** 同一帧多次触发时，由每个可见会话的 requestAnimationFrame 合并。 */
function scheduleVisible() {
  for (const schedule of visible) schedule();
}

/** 开启原生预览布局监听。 */
function start() {
  observer = new MutationObserver((records) => {
    if (records.some((record) => record.removedNodes.length > 0)) {
      for (const [element, dispose] of sessions) {
        if (!element.isConnected) dispose();
      }
    }
    scheduleVisible();
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'hidden', 'aria-hidden'],
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  window.addEventListener('resize', scheduleVisible);
  document.addEventListener('scroll', scheduleVisible, true);
  document.addEventListener('visibilitychange', scheduleVisible);
}

/** 暂停不可见预览的监听。 */
function stop() {
  observer.disconnect();
  observer = null;
  window.removeEventListener('resize', scheduleVisible);
  document.removeEventListener('scroll', scheduleVisible, true);
  document.removeEventListener('visibilitychange', scheduleVisible);
}

/**
 * @param {HTMLElement} element 原生窗口对应的占位节点。
 * @param {() => void} schedule 请求重新计算位置与遮挡范围。
 * @param {() => void} dispose 关闭原生窗口并注销当前观察。
 * @returns {{setActive: (active: boolean) => void, disconnect: () => void}}
 */
/** 将预览区域绑定到观察器。 */
export function observeNativePreview(element, schedule, dispose) {
  if (!sessions.size) start();
  sessions.set(element, dispose);
  return {
    /** 按标签可见性启停观察。 */
    setActive(active) {
      if (sessions.get(element) !== dispose) return;
      if (active) visible.add(schedule);
      else visible.delete(schedule);
    },
    /** 彻底释放监听资源。 */
    disconnect() {
      if (sessions.get(element) !== dispose) return;
      visible.delete(schedule);
      sessions.delete(element);
      if (!sessions.size) stop();
    },
  };
}
