import i18n from '@/i18n';
import { isImeComposing } from '@utils/keyboard';
import './inline-completion-toolbar.scss';

/** 让三个编辑器共享候选操作。工具栏挂到正文之外，点击时保留选区、焦点和原生撤销历史。 */
export function showCompletionToolbar(root, { accept, retry, dismiss }) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const bar = doc.createElement('div');
  bar.className = 'moki-completion-toolbar';
  bar.setAttribute('data-moki-surface', '');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', i18n.t('ai.toolbar'));
  bar.addEventListener('pointerdown', (event) => event.preventDefault());
  bar.addEventListener('mousedown', (event) => event.preventDefault());
  const thumb = doc.createElement('span');
  thumb.className = 'moki-completion-toolbar__thumb';
  thumb.setAttribute('aria-hidden', 'true');
  bar.append(thumb);
  const controls = [];
  let selected = 0;
  let navigating = false;

  /** 每个操作复用编辑器的快捷键处理逻辑，Tab 仍由编辑器接收。 */
  function button(action, label, shortcut, run) {
    const control = doc.createElement('button');
    control.type = 'button';
    control.tabIndex = -1;
    control.dataset.action = action;
    control.setAttribute('aria-label', label);
    control.setAttribute('aria-keyshortcuts', shortcut);
    const caption = doc.createElement('span');
    caption.textContent = label;
    const key = doc.createElement('kbd');
    key.textContent = shortcut === 'Escape' ? 'Esc' : shortcut;
    control.append(caption, key);
    control.addEventListener('click', run);
    bar.append(control);
    controls.push(control);
  }
  button('accept', i18n.t('ai.accept'), 'Tab', accept);
  button('retry', i18n.t('ai.retry'), 'Alt+\\', retry);
  button('dismiss', i18n.t('ai.dismiss'), 'Escape', dismiss);
  controls[selected].setAttribute('aria-current', 'true');
  bar.style.visibility = 'hidden';
  doc.body.append(bar);
  let frame;
  let anchor;

  /** 使用按钮实际宽度和起点，同步不同语言、键帽与字号引起的尺寸变化。 */
  function alignThumb() {
    const { offsetLeft, offsetWidth } = controls[selected];
    thumb.style.transform = 'translateX(' + offsetLeft + 'px)';
    thumb.style.width = offsetWidth + 'px';
  }

  /** 仅在候选可见时截获导航。方向键没有操作过工具栏时，回车仍由编辑器换行。 */
  function onKey(event) {
    if (
      event.defaultPrevented || isImeComposing(event) || event.ctrlKey || event.metaKey ||
      event.shiftKey || bar.style.visibility !== 'visible' || !anchor?.isConnected ||
      !root.contains(event.target) || !root.contains(doc.activeElement)
    ) return;
    if (event.altKey) {
      if (event.code !== 'Backslash') return;
      retry();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      navigating = true;
      const rtl = win.getComputedStyle(bar).direction === 'rtl';
      const step = event.key === (rtl ? 'ArrowLeft' : 'ArrowRight') ? 1 : -1;
      controls[selected].removeAttribute('aria-current');
      selected = (selected + step + controls.length) % controls.length;
      controls[selected].setAttribute('aria-current', 'true');
      alignThumb();
    } else if (event.key === 'Enter' && navigating) {
      controls[selected].click();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  /** 首行可能是行内片段、独立的表格或图表，Monaco 也可能只渲染下一行的视图区。 */
  function position() {
    frame = null;
    const ghost = root.querySelector('.ghost-text-decoration') ||
      root.querySelector('.moki-ai-ghost, .ghost-text');
    if (ghost !== anchor) {
      if (anchor) resize.unobserve(anchor);
      anchor = ghost;
      if (anchor) resize.observe(anchor);
    }
    const rect = ghost?.getClientRects()[0];
    const bounds = (root.closest('.history-diff__surface, .editor-content__workspace') || root).getBoundingClientRect();
    if (!rect || rect.bottom <= Math.max(bounds.top, 0) || rect.top >= Math.min(bounds.bottom, win.innerHeight)
      || rect.right < bounds.left || rect.left > bounds.right) {
      bar.style.visibility = 'hidden';
      return;
    }
    const gap = 6;
    const left = Math.max(gap, Math.min(rect.left, win.innerWidth - bar.offsetWidth - gap));
    const above = rect.top - gap - bar.offsetHeight;
    const below = rect.bottom + gap;
    const fitsBelow = below + bar.offsetHeight <= Math.min(bounds.bottom, win.innerHeight);
    const top = above >= Math.max(bounds.top, gap) || !fitsBelow ? Math.max(gap, above) : below;
    alignThumb();
    bar.style.left = Math.round(left) + 'px';
    bar.style.top = Math.round(top) + 'px';
    bar.style.visibility = 'visible';
  }
  /** 挂载、滚动、折行和异步渲染图表共用一次布局读取。 */
  function schedule() {
    frame ??= win.requestAnimationFrame(position);
  }
  const resize = new ResizeObserver(schedule);
  resize.observe(root);
  resize.observe(bar);
  controls.forEach((control) => resize.observe(control));
  const observer = new MutationObserver(schedule);
  observer.observe(root, { childList: true, subtree: true });
  doc.addEventListener('keydown', onKey, true);
  win.addEventListener('scroll', schedule, true);
  win.addEventListener('resize', schedule);
  schedule();
  return () => {
    doc.removeEventListener('keydown', onKey, true);
    win.removeEventListener('scroll', schedule, true);
    win.removeEventListener('resize', schedule);
    observer.disconnect();
    resize.disconnect();
    win.cancelAnimationFrame(frame);
    bar.remove();
  };
}
