/**
 * 为差异视图两侧同步播放折叠动画。摘要和边栏图标会互换节点，需在重绘后
 * 按原点击行的纵向范围定位新图标。返回的清理函数解绑容器并取消待执行的动画。
 */
export function bindMonacoDiffFolds(container) {
  let frame;
  /** 松开鼠标后切换差异折叠。 */
  const onMouseUp = event => {
    const source = event.target.closest('.diff-hidden-lines > .center, .fold-unchanged');
    if (!source || event.button !== 0 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const { top, bottom } = source.getBoundingClientRect();
    const next = source.matches('.fold-unchanged') ? '.diff-hidden-lines .codicon-unfold' : '.fold-unchanged';
    cancelAnimationFrame(frame);
    /** 平滑过渡到目标折叠高度。 */
    const animate = () => {
      for (const glyph of container.querySelectorAll(next)) {
        const bounds = glyph.getBoundingClientRect();
        const center = bounds.top + bounds.height / 2;
        if (!bounds.height || center < top || center > bottom) continue;
        glyph.classList.add('moki-diff-rotating');
        glyph.addEventListener('animationend', () => glyph.classList.remove('moki-diff-rotating'), { once: true });
      }
    };
    // 后续的点击事件才会安排 Monaco 自身的绘制，下一次绘制后再定位新节点。
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(animate); });
  };
  container.addEventListener('mouseup', onMouseUp, true);
  return () => {
    cancelAnimationFrame(frame);
    container.removeEventListener('mouseup', onMouseUp, true);
  };
}
