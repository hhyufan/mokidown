import { useLayoutEffect, useRef } from 'react';

/** 在列表内标记当前文件，使用布局坐标以便在缩放或旋转的容器里也能平移到对应行。 */
export default function ChangeIndicator({
  selectedChange,
  repository,
  collapsedLayers,
  busy,
  markdownOnly,
  query,
}) {
  const indicatorRef = useRef(null);
  const previousIndicator = useRef(null);
  // 与文件树的 CurrentFileIndicator 同一套动画：
  // 出现时 scaleY(0)→1 + 淡入，切换行时平移，取消选中时 scaleY→0 淡出。
  useLayoutEffect(() => {
    const marker = indicatorRef.current;
    const list = marker?.parentElement;
    if (!marker) return;
    const row = list?.querySelector('.workspace-changes__file[data-selected="true"]');
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const easing = 'cubic-bezier(0.2, 0.75, 0.25, 1)';
    const animations = marker.getAnimations?.() ?? [];
    animations.forEach((animation) => animation.cancel());
    if (!marker.animate) {
      marker.style.opacity = '0';
      return;
    }
    const old = previousIndicator.current;
    if (!list || !row) {
      previousIndicator.current = null;
      if (!old || reduced) {
        marker.style.opacity = '0';
        return;
      }
      marker.animate(
        [
          { transform: `translateY(${old.top}px) scaleY(1)`, opacity: 1 },
          { transform: `translateY(${old.top}px) scaleY(0)`, opacity: 0 },
        ],
        { duration: 170, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'both' },
      );
      return;
    }
    let top = (row.offsetHeight - 14) / 2;
    for (let el = row; el && el !== list; el = el.offsetParent) top += el.offsetTop;
    previousIndicator.current = { top };
    if (reduced) {
      marker.style.transform = `translateY(${top}px) scaleY(1)`;
      marker.style.opacity = '1';
      return;
    }
    if (!old) {
      marker.animate(
        [
          { transform: `translateY(${top}px) scaleY(0)`, opacity: 0 },
          { transform: `translateY(${top}px) scaleY(1)`, opacity: 1 },
        ],
        { duration: 190, easing, fill: 'both' },
      );
    } else if (old.top !== top) {
      marker.animate(
        [
          { transform: `translateY(${old.top}px) scaleY(1)`, opacity: 1 },
          { transform: `translateY(${top}px) scaleY(1)`, opacity: 1 },
        ],
        { duration: 210, easing, fill: 'both' },
      );
    } else {
      marker.style.transform = `translateY(${top}px) scaleY(1)`;
      marker.style.opacity = '1';
    }
  }, [selectedChange, repository, collapsedLayers, busy, markdownOnly, query]);

  return <span ref={indicatorRef} className="workspace-changes__indicator" aria-hidden="true" />;
}
