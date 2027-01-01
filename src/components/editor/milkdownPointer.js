// 按编辑器隔离交互，分栏中一个编辑器的按压不应延迟另一栏的键盘操作。
const presses = new WeakMap();

/**
 * 等原生点击或拖选结束后再撤下影响排版的内容。返回 false 表示当前没有按压，
 * 调用方可以立即更新。只推迟清理，不阻止默认行为，也不合成第二次点击。
 */
export function deferMilkdownLayout(dom, cleanup) {
  const press = presses.get(dom) ?? presses.get(dom.closest?.('.milkdown-editor'));
  if (!press) return false;
  press.pending.add(cleanup);
  return true;
}

/** 在冒泡到文档的关闭监听之前记录指针，确保按下和抬起命中同一份布局。 */
export function watchMilkdownPointer(view) {
  const root = view.dom;
  const win = root.ownerDocument.defaultView;
  let timer;

  /** 在可滚动区域内抵消上方组件收起的位移，尊重拖选和用户主动滚动。 */
  function finish() {
    win.clearTimeout(timer);
    const press = presses.get(root);
    if (!press) return;
    presses.delete(root);
    if (!press.pending.size || view.isDestroyed) return;
    const { anchor, pane } = press;
    const stable = anchor?.isConnected && pane && !press.cancelled &&
      Math.abs(pane.scrollTop - press.scrollTop) <= 1;
    const top = stable && anchor.getBoundingClientRect().top;
    for (const cleanup of press.pending) {
      if (!view.isDestroyed) cleanup();
    }
    if (stable && anchor.isConnected && !view.isDestroyed) {
      const delta = anchor.getBoundingClientRect().top - top;
      if (Math.abs(delta) >= 1) pane.scrollTop += delta;
    }
  }

  /** 只延迟同一编辑器里的操作，切换标签、点击侧栏等仍及时提交正在编辑的内容。 */
  function begin(event) {
    if (event.isPrimary === false || event.button !== 0) return;
    if (!root.contains(event.target)) {
      finish();
      return;
    }
    win.clearTimeout(timer);
    const pane = root.closest('.md-preview--milkdown-stable-scroll');
    const anchor = event.target.closest?.('.milkdown-editor > *');
    presses.set(root, {
      id: event.pointerId,
      pending: presses.get(root)?.pending ?? new Set(),
      anchor, pane, scrollTop: pane?.scrollTop, x: event.clientX, y: event.clientY,
    });
  }

  /** pointerup 后浏览器还会派发 mouseup 和 click。取消或移出窗口也必须释放等待中的清理。 */
  function release(event) {
    const press = presses.get(root);
    if (!press || (event.pointerId != null && event.pointerId !== press.id)) return;
    press.cancelled = event.type !== 'pointerup' ||
      Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5;
    win.clearTimeout(timer);
    timer = win.setTimeout(finish, 0);
  }

  /** 单击公式先选中，第二击才进入源码。两击之间保留原有落点，不吞掉原生 dblclick。 */
  function click(event) {
    const press = presses.get(root);
    if (!press || press.cancelled || event.detail !== 1 || !press.pending.size ||
        !event.target.closest?.('[data-type="math_block"]') || !root.contains(event.target)) return;
    win.clearTimeout(timer);
    timer = win.setTimeout(finish, 350);
  }

  win.addEventListener('pointerdown', begin, true);
  win.addEventListener('keydown', finish, true);
  win.addEventListener('pointerup', release, true);
  win.addEventListener('pointercancel', release, true);
  win.addEventListener('click', click, true);
  win.addEventListener('dragend', release, true);
  win.addEventListener('blur', release);
  /** 视图被替换时丢弃旧节点的回调，避免重新聚焦已关闭的标签页。 */
  return () => {
    win.clearTimeout(timer);
    presses.delete(root);
    win.removeEventListener('pointerdown', begin, true);
    win.removeEventListener('keydown', finish, true);
    win.removeEventListener('pointerup', release, true);
    win.removeEventListener('pointercancel', release, true);
    win.removeEventListener('click', click, true);
    win.removeEventListener('dragend', release, true);
    win.removeEventListener('blur', release);
  };
}
