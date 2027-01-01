import { useEffect, useState } from 'react';

/**
 * 提供演示的播放时间，组件卸载时停止计时。
 * @param {number} [cycle=0] 循环周期，单位为毫秒。非正数表示持续累计。
 * @param {number} [interval=40] 动画更新间隔，按演示需要的最小时间粒度设置。
 * @returns {number} 已播放的毫秒数。启用减少动态效果时返回 Infinity，供场景选择静态画面。
 */
export default function useDemoClock(cycle = 0, interval = 40) {
  const [elapsed, setElapsed] = useState(() =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ? Infinity : 0,
  );
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    const start = performance.now();
    const timer = setInterval(() => {
      const value = performance.now() - start;
      setElapsed(cycle > 0 ? value % cycle : value);
    }, interval);
    return () => clearInterval(timer);
  }, [cycle, interval]);
  return elapsed;
}
