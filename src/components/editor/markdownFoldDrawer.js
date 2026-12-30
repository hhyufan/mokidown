const hiddenSelector = [
  '.md-preview__source-block[hidden]', '.moki-folded-under-heading', '.moki-folded-block',
  '.md-preview__foldable-item[data-md-collapsed="true"] > :is(ol, ul)',
  '.md-preview__foldable-code[data-md-collapsed="true"] > :not(.md-preview__fold, .md-preview__folded-code-summary)',
].join(',');

const taskItem = 'li.task-list-item, li[data-item-type="task"]';

/**
 * 监听块的折叠变化并播放展开或收起动画。保留原节点，让选区、嵌套折叠和代码编辑器状态延续。
 * 返回的清理函数会断开监听并停止动画。
 */
export function observeFoldDrawers(root) {
  const snapshots = new Map();
  const running = new Map();
  const window = root.ownerDocument.defaultView;
  /** 测量展开内容实际高度。 */
  const measure = (element) => {
    const style = window.getComputedStyle(element);
    return {
      height: `${element.getBoundingClientRect().height}px`,
      marginTop: style.marginTop, marginBottom: style.marginBottom,
      paddingTop: style.paddingTop, paddingBottom: style.paddingBottom,
      opacity: style.opacity,
      display: style.display,
    };
  };
  /** 终止尚未完成的折叠动画。 */
  const stop = (element) => {
    const motion = running.get(element);
    if (!motion) return;
    running.delete(element);
    motion.animation.cancel();
  };
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const snapshot = snapshots.get(target);
      if (snapshot && !snapshot.hidden && !running.has(target) && target.getClientRects().length) {
        snapshot.size = measure(target);
      }
    }
  });
  /** 同步抽屉与内容高度。 */
  const sync = () => {
    for (const element of root.querySelectorAll(':scope > *, li > ul, li > ol, .md-preview__foldable-code > *')) {
      const hidden = element.matches(hiddenSelector);
      const previous = snapshots.get(element);
      if (!previous) {
        snapshots.set(element, { hidden, size: hidden ? null : measure(element) });
        resize?.observe(element);
        continue;
      }
      if (hidden === previous.hidden) continue;
      const hasTaskBranch = element.matches('ul, ol') && element.parentElement?.matches(taskItem)
        && element.querySelector(taskItem);
      const current = running.has(element) ? measure(element) : null;
      const currentClip = current && hasTaskBranch ? window.getComputedStyle(element).clipPath : null;
      stop(element);
      const size = hidden ? previous.size : measure(element);
      previous.hidden = hidden;
      if (!hidden) previous.size = size;
      if (!size || size.display === 'none' || !element.animate
        || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) continue;
      const { display: _display, ...expanded } = size;
      const closed = { height: '0px', marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px',
        // 任务连接线属于列表，动画期间也应保持实线。
        opacity: hasTaskBranch ? size.opacity : '0' };
      const { display: _currentDisplay, ...interrupted } = current || {};
      const from = current ? interrupted : hidden ? expanded : closed;
      // 通过动画设置样式，避免内联样式变更触发 ProseMirror 重建列表并中断动画。
      /** 在下一帧更新折叠位置。 */
      const frame = (geometry, atClosed, clipPath) => ({
        ...geometry,
        display: size.display,
        minHeight: '0px',
        boxSizing: 'border-box',
        ...(hasTaskBranch ? {
          // 连接线向上延伸至父任务的复选框，裁剪范围需包含这部分，并从底部收起。
          overflow: 'visible',
          clipPath: clipPath || `inset(calc(-.5lh - ${geometry.marginTop}) -4em ${atClosed ? '.5lh' : '0px'} -4em)`,
        } : { overflow: 'clip' }),
      });
      const animation = element.animate([
        frame(from, !current && !hidden, currentClip),
        frame(hidden ? closed : expanded, hidden),
      ], {
        duration: hasTaskBranch ? 210 : hidden ? 145 : 180,
        easing: hidden ? 'cubic-bezier(.4,0,.6,1)' : 'cubic-bezier(.2,.7,.3,1)',
        fill: 'both',
      });
      running.set(element, { animation });
      /** 动画完成后清理临时尺寸。 */
      animation.onfinish = () => {
        if (running.get(element)?.animation !== animation) return;
        stop(element);
        if (!hidden) previous.size = measure(element);
      };
    }
    for (const element of snapshots.keys()) {
      if (root.contains(element)) continue;
      stop(element);
      resize?.unobserve(element);
      snapshots.delete(element);
    }
  };
  sync();
  const mutations = new MutationObserver(sync);
  mutations.observe(root, { subtree: true, childList: true, attributes: true,
    attributeFilter: ['hidden', 'class', 'data-md-collapsed'] });
  return () => {
    mutations.disconnect();
    resize?.disconnect();
    for (const element of running.keys()) stop(element);
    snapshots.clear();
  };
}
