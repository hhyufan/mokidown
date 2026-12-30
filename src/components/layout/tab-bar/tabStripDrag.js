// 使用指针事件，避免 Windows WebView 的原生文件拖放接管 HTML drag/drop。
/** 为标签带安装拖出和重排逻辑。 */
export function installTabStripDrag(container, { onDragChange, onDropTarget, onReorder, onDetach, onDragCancel,
  selector = '[data-tab-id]', getId = (element) => element.dataset.tabId, canDrag, onGhost, onMove, onRelease,
  nativeTracking = false, preventTextSelection = false }) {
  let gesture = null;
  let frame = null;
  let ghost = null;
  let suppressClick = false;
  /** 取得事件对应的元素。 */
  const eventElement = (event) => typeof event.target?.closest === 'function'
    ? event.target : event.target?.parentElement;

  /** 更新标签拖影的位置。 */
  const placeGhost = () => {
    if (!ghost || !gesture) return;
    ghost.style.transform = `translate3d(${gesture.x - gesture.offsetX}px, ${gesture.y - gesture.offsetY}px, 0)`;
  };
  // 拖拽跟手浮层：克隆原标签节点，让文件类型图标、名称与配色保持完全一致。
  /** 创建拖动中的标签副本。 */
  const startGhost = () => {
    const source = gesture.source;
    if (!source) return;
    const node = source.cloneNode(true);
    node.removeAttribute('data-tab-id');
    node.removeAttribute('data-reader-path');
    node.removeAttribute('id');
    node.classList.remove('tabbar__tab--dragging', 'tabbar__tab--drop-before', 'tabbar__tab--drop-after', 'tabbar__tab--renaming');
    node.classList.add('tabbar__tab-ghost', 'moki-drag-ghost');
    for (const extra of node.querySelectorAll('input, button, .tabbar__tab-close, .sidebar__recent-del, .sidebar__recent-bookmark')) extra.remove();
    const sourceStyle = getComputedStyle(source);
    Object.assign(node.style, {
      width: 'max-content', minWidth: `${source.offsetWidth}px`, maxWidth: 'none',
      height: `${source.offsetHeight}px`, boxSizing: 'border-box',
      fontFamily: sourceStyle.fontFamily, fontSize: sourceStyle.fontSize, lineHeight: sourceStyle.lineHeight,
    });
    ghost = node;
    document.body.appendChild(node);
    for (const label of node.querySelectorAll('.tabbar__tab-name')) {
      Object.assign(label.style, {
        width: 'max-content', minWidth: 'max-content', maxWidth: 'none',
        overflow: 'visible', textOverflow: 'clip', whiteSpace: 'nowrap', flexShrink: '0',
      });
    }
    placeGhost();
    node.dataset.previewToken = crypto.randomUUID();
    onGhost?.(gesture.id, node, source, {
      token: node.dataset.previewToken, offsetX: gesture.offsetX, offsetY: gesture.offsetY,
    });
  };
  /** 移除标签拖影。 */
  const clearGhost = () => {
    ghost?.remove();
    ghost = null;
  };

  /** 查找指针对应的插入位置。 */
  const locate = () => {
    if (!onReorder) return null;
    const strip = container.getBoundingClientRect();
    if (onDetach && (
      gesture.x < strip.left - 24 || gesture.x > strip.right + 24
      || gesture.y < strip.top - 24 || gesture.y > strip.bottom + 24
    )) return null;
    const tabs = [...container.querySelectorAll('[data-tab-id]')];
    const target = tabs.find((tab) => gesture.x < tab.getBoundingClientRect().right) || tabs.at(-1);
    if (!target) return null;
    const box = target.getBoundingClientRect();
    return { id: target.dataset.tabId, after: gesture.x > box.left + box.width / 2 };
  };
  /** 逐帧更新拖动位置。 */
  const tick = () => {
    if (!gesture?.dragging) return;
    const box = container.getBoundingClientRect();
    const speed = gesture.x < box.left + 32 ? -10 : gesture.x > box.right - 32 ? 10 : 0;
    if (speed && onReorder) container.scrollBy({ left: speed, behavior: 'instant' });
    gesture.target = locate();
    // 拖出标签栏时浮层提示「释放即新建阅读窗口」，与窗口内换位区分开。
    if (!nativeTracking) ghost?.classList.toggle('tabbar__tab-ghost--out', Boolean(onDetach) && !gesture.target);
    onDropTarget(gesture.target);
    onMove?.(gesture);
    if (gesture?.dragging) frame = requestAnimationFrame(tick);
  };
  /** 提交或取消本次重排。 */
  const finish = (commit, forceDetach = false, skipNativeCancel = false) => {
    if (!gesture) return;
    const current = gesture;
    gesture = null;
    cancelAnimationFrame(frame);
    clearGhost();
    if (container.hasPointerCapture?.(current.pointerId)) container.releasePointerCapture(current.pointerId);
    if (!current.dragging) return;
    suppressClick = true;
    if (!commit && !skipNativeCancel) onDragCancel?.(current.id);
    if (commit && onRelease?.(current)) { /* 由接收文件的放置目标处理 */ }
    else if (commit && !forceDetach && current.target) onReorder(current.id, current.target.id, current.target.after);
    else if (commit && onDetach) onDetach(current.id, { screenX: current.screenX, screenY: current.screenY });
    onDragChange(null);
    onDropTarget(null);
  };
  /** 记录按下位置和目标标签。 */
  const down = (event) => {
    suppressClick = false;
    if (gesture || event.button !== 0 || event.isPrimary === false) return;
    const target = eventElement(event);
    if (!target) return;
    if (target.closest('input, button, .tabbar__tab-close, .tabbar__tab--renaming, .sidebar__recent-del')) return;
    const tab = target.closest(selector);
    if (!tab || !container.contains(tab) || canDrag?.(tab) === false) return;
    if (preventTextSelection && event.pointerType !== 'touch') {
      event.preventDefault();
      if (tab.tabIndex >= 0) tab.focus({ preventScroll: true });
    }
    const box = tab.getBoundingClientRect();
    gesture = { id: getId(tab), source: tab, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      x: event.clientX, y: event.clientY, screenX: event.screenX, screenY: event.screenY, dragging: false,
      offsetX: event.clientX - (Number.isFinite(box.left) ? box.left : event.clientX),
      offsetY: event.clientY - (Number.isFinite(box.top) ? box.top : event.clientY) };
  };
  /** 超过移动阈值后开始拖动。 */
  const move = (event) => {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    gesture.x = event.clientX;
    gesture.y = event.clientY;
    gesture.screenX = event.screenX;
    gesture.screenY = event.screenY;
    gesture.ctrlKey = event.ctrlKey;
    if (!gesture.dragging && Math.hypot(gesture.x - gesture.startX, gesture.y - gesture.startY) >= 6) {
      gesture.dragging = true;
      container.setPointerCapture?.(event.pointerId);
      startGhost();
      onDragChange(gesture.id);
      tick();
    }
    if (gesture?.dragging) {
      event.preventDefault();
      placeGhost();
      gesture.target = locate();
      onDropTarget(gesture.target);
    }
  };
  /** 松开时提交当前放置。 */
  const up = (event) => {
    if (event.pointerId !== gesture?.pointerId) return;
    if (gesture.dragging) {
      gesture.x = event.clientX;
      gesture.y = event.clientY;
      gesture.screenX = event.screenX;
      gesture.screenY = event.screenY;
      gesture.ctrlKey = event.ctrlKey;
      event.preventDefault();
      if (nativeTracking && (
        gesture.x < 0 || gesture.y < 0 || gesture.x >= innerWidth || gesture.y >= innerHeight
      )) {
        finish(false, false, true);
        return;
      }
      gesture.target = locate();
    }
    finish(true);
  };
  /** 放弃当前拖动。 */
  const cancel = () => finish(false);
  /** 系统取消指针时撤销。 */
  const pointerCancel = (event) => {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    // 指针离开窗口时，Windows 可能停止向 WebView 派发指针事件。
    // 此时只结束窗口内的手势，保留系统正在处理的拖拽。
    finish(false, false, nativeTracking && gesture.dragging);
  };
  /** 失去指针捕获时收尾。 */
  const lostCapture = () => {
    if (gesture?.dragging && nativeTracking) return;
    if (gesture?.dragging && onDetach) finish(true, true);
    else cancel();
  };
  /** 窗口失焦时终止拖放。 */
  const blur = () => {
    if (gesture?.dragging && nativeTracking) return;
    if (gesture?.dragging && onDetach) finish(true, true);
    else cancel();
  };
  /** 用键盘中止拖动。 */
  const key = (event) => {
    if (event.key !== 'Escape') return;
    cancel();
  };
  /** 抑制拖动后多余的点击。 */
  const click = (event) => {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  /** 结束系统级标签拖放。 */
  const nativeEnd = (event) => {
    if (ghost?.dataset.previewToken === event.detail) finish(false, false, true);
  };
  /** 显示应用内的拖影。 */
  const showLocalGhost = (event) => {
    if (ghost?.dataset.previewToken === event.detail) ghost.style.visibility = 'visible';
  };
  /** 系统拖影就绪时切换显示。 */
  const nativeShown = (event) => {
    if (ghost?.dataset.previewToken === event.detail) ghost.style.visibility = 'hidden';
  };
  /** 转入原生窗口拖动。 */
  const nativeDrag = (event) => {
    if (eventElement(event)?.closest(selector)) event.preventDefault();
  };
  const listeners = { pointerdown: down, pointercancel: pointerCancel, lostpointercapture: lostCapture, dragstart: nativeDrag };
  for (const [type, handler] of Object.entries(listeners)) container.addEventListener(type, handler);
  container.addEventListener('click', click, true);
  window.addEventListener('keydown', key);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('blur', blur);
  window.addEventListener('reader:native-drag-end', nativeEnd);
  window.addEventListener('reader:native-preview-failed', showLocalGhost);
  window.addEventListener('reader:native-preview-hidden', showLocalGhost);
  window.addEventListener('reader:native-preview-shown', nativeShown);
  return () => {
    cancel();
    for (const [type, handler] of Object.entries(listeners)) container.removeEventListener(type, handler);
    container.removeEventListener('click', click, true);
    window.removeEventListener('keydown', key);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('blur', blur);
    window.removeEventListener('reader:native-drag-end', nativeEnd);
    window.removeEventListener('reader:native-preview-failed', showLocalGhost);
    window.removeEventListener('reader:native-preview-hidden', showLocalGhost);
    window.removeEventListener('reader:native-preview-shown', nativeShown);
  };
}
