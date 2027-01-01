import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

/** 在目标内容区开启浏览器视图过渡，不支持过渡时直接执行更新并返回 null。 */
export function startContentTransition(element, update) {
  if (
    !element?.startViewTransition ||
    !element.getClientRects().length ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    update(false);
    return null;
  }
  const transition = element.startViewTransition(() => update(true));
  // 动画开始前，用户可能已切换选项并触发了更新的画面捕获。
  void transition.ready.catch(() => {});
  return transition;
}

/** 在过渡提交时切换实际展示的视图，下一次切换或卸载时结束上一次过渡。 */
export function useTransitionedView(ref, requested, enabled = true) {
  const [displayed, setDisplayed] = useState(requested);
  const committed = useRef(requested);

  useLayoutEffect(() => {
    if (committed.current === requested) return undefined;
    let current = true;
    /** 跟随内容切换状态更新过渡效果。 */
    const update = (animated) => {
      if (!current) return;
      committed.current = requested;
      if (animated) flushSync(() => setDisplayed(requested));
      else setDisplayed(requested);
    };
    const surface = enabled ? ref.current : null;
    // 不支持局部视图过渡的 WebView 只交替改变内容区透明度，导航仍能立即响应。
    if (!surface?.startViewTransition && surface?.animate && surface.getClientRects().length &&
        !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      let animation = surface.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 85, fill: 'forwards' });
      /** 旧内容完全不可见时提交最新选择，并在同一次绘制前开始淡入。 */
      animation.onfinish = () => {
        if (!current) return;
        animation.cancel();
        update(true);
        if (current) animation = surface.animate([{ opacity: 0 }, { opacity: 1 }], 130);
      };
      return () => {
        current = false;
        animation.cancel();
      };
    }
    const transition = startContentTransition(surface, update);
    return () => {
      current = false;
      transition?.skipTransition();
    };
  }, [enabled, ref, requested]);

  return displayed;
}
