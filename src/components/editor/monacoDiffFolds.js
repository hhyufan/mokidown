// The summary and margin glyph are different nodes. Match the replacement
// by row in both panes after Monaco has applied the change to its view zones.
export function bindMonacoDiffFolds(container) {
  let frame;
  const onMouseUp = event => {
    const source = event.target.closest('.diff-hidden-lines > .center, .fold-unchanged');
    if (!source || event.button !== 0 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const { top, bottom } = source.getBoundingClientRect();
    const next = source.matches('.fold-unchanged') ? '.diff-hidden-lines .codicon-unfold' : '.fold-unchanged';
    cancelAnimationFrame(frame);
    const animate = () => {
      for (const glyph of container.querySelectorAll(next)) {
        const bounds = glyph.getBoundingClientRect();
        const center = bounds.top + bounds.height / 2;
        if (!bounds.height || center < top || center > bottom) continue;
        glyph.classList.add('moki-diff-rotating');
        glyph.addEventListener('animationend', () => glyph.classList.remove('moki-diff-rotating'), { once: true });
      }
    };
    // Monaco schedules its own render from the subsequent click handler.
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(animate); });
  };
  container.addEventListener('mouseup', onMouseUp, true);
  return () => {
    cancelAnimationFrame(frame);
    container.removeEventListener('mouseup', onMouseUp, true);
  };
}
