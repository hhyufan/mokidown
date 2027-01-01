/** 测量文字实际排版后的各行，跳过标题装饰、任务控件、子列表和未接受的候选。 */
function textRows(element) {
  const doc = element.ownerDocument;
  const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  const rows = [];
  const box = element.getBoundingClientRect();
  const scale = element.offsetWidth ? box.width / element.offsetWidth : 1;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!node.textContent.trim() || parent.closest('button, [aria-hidden="true"], .moki-ai-ghost'))
      continue;
    if (element.matches('li') && parent.closest('li') !== element) continue;
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (!rect.width || !rect.height) continue;
      const left = (rect.left - box.left) / scale - element.clientLeft;
      const right = left + rect.width / scale;
      const bottom = (rect.bottom - box.top) / scale - element.clientTop;
      const row = rows.at(-1);
      if (row && Math.abs(row.bottom - bottom) < rect.height / scale / 2) {
        row.left = Math.min(row.left, left);
        row.right = Math.max(row.right, right);
        row.bottom = Math.max(row.bottom, bottom);
      } else rows.push({ left, right, bottom });
    }
  }
  return rows;
}

/** 仅在背景绘制层逐行画线。HTML 标题保持静态定位，绝不增删排版盒或伪元素。 */
export function showMarkdownJumpLine(element, duration) {
  if (!element?.animate || !element.isConnected) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let animation;
  /** 换行或切换字号时重新计算，保留动画进度。 */
  function draw() {
    const elapsed = animation?.currentTime ?? 0;
    animation?.cancel();
    const rows = textRows(element);
    if (!rows.length) return;
    const style = getComputedStyle(element);
    const color = style.getPropertyValue('--accent') || 'currentColor';
    /** 保留目标自带的底图，定位结束由浏览器还原背景，不改动行内样式。 */
    function layers(values, property) {
      if (style.backgroundImage !== 'none') values.push(style[property]);
      return values.join(',');
    }
    /** 每条底线从自己所在行的中心伸展，线顶与文字下缘相隔一个像素。 */
    function frame(open) {
      return {
        backgroundImage: layers(
          rows.map(() => 'linear-gradient(' + color + ', ' + color + ')'),
          'backgroundImage',
        ),
        backgroundSize: layers(
          rows.map(({ left, right }) => (open ? right - left : 0) + 'px 1px'),
          'backgroundSize',
        ),
        backgroundPosition: layers(
          rows.map(
            ({ left, right, bottom }) =>
              (open ? left : (left + right) / 2) + 'px ' + (bottom + 1) + 'px',
          ),
          'backgroundPosition',
        ),
        backgroundRepeat: layers(
          rows.map(() => 'no-repeat'),
          'backgroundRepeat',
        ),
      };
    }
    const out = frame(false);
    const full = frame(true);
    const easing =
      getComputedStyle(element).getPropertyValue('--md-ease').trim() ||
      'cubic-bezier(.65, .05, .36, 1)';
    const frames = reduced
      ? [full, full]
      : [{ ...out, easing }, { ...full, offset: 0.2 }, { ...full, offset: 0.8, easing }, out];
    animation = element.animate(frames, { duration, fill: 'both' });
    animation.currentTime = elapsed;
  }
  const observer = new ResizeObserver(draw);
  observer.observe(element);
  return () => {
    observer.disconnect();
    animation?.cancel();
  };
}
