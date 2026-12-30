/** 取消尚未结束的折叠按钮动画计时，释放对旧按钮的引用。 */
export function clearFoldAnimations(pending) {
  for (const timer of pending.values()) clearTimeout(timer);
  pending.clear();
}

/** 同步按钮的展开状态和无障碍标签。仅状态切换时旋转，关闭折叠功能后仍保留已折叠块的展开入口。 */
export function updateFoldControl(button, collapsed, enabled, label, pending) {
  const before = button.getAttribute('aria-expanded');
  const changed = before != null && before !== String(!collapsed);
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-expanded', String(!collapsed));
  button.title = label;
  const reduced = button.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  if (changed && !reduced) {
    clearTimeout(pending.get(button));
    button.hidden = false;
    button.classList.add('md-preview__fold--rotating');
    button.dataset.foldMotion = collapsed ? 'collapse' : 'expand';
    pending.set(button, setTimeout(() => {
      pending.delete(button);
      button.classList.remove('md-preview__fold--rotating');
      delete button.dataset.foldMotion;
      button.hidden = !enabled && button.getAttribute('aria-expanded') === 'true';
    }, 160));
  } else if (enabled || collapsed || reduced) {
    clearTimeout(pending.get(button));
    pending.delete(button);
    button.classList.remove('md-preview__fold--rotating');
    delete button.dataset.foldMotion;
    button.hidden = !enabled && !collapsed;
  } else if (!pending.has(button)) {
    button.hidden = true;
  }
}
