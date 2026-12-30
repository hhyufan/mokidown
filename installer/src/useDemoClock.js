import { useEffect, useState } from 'react';

/**
 * 提供演示的播放时间，组件卸载时停止计时。
 * @param {number} [cycle=0] 循环周期，单位为毫秒。非正数表示持续累计。
 * @returns {number} 已播放的毫秒数。启用减少动态效果时返回 Infinity，供场景选择静态画面。
 */
export default function useDemoClock(cycle = 0) {
  const [elapsed, setElapsed] = useState(() =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ? Infinity : 0,
  );
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    const start = performance.now();
    const timer = setInterval(() => {
      const value = performance.now() - start;
      setElapsed(cycle > 0 ? value % cycle : value);
    }, 40);
    return () => clearInterval(timer);
  }, [cycle]);
  return elapsed;
}
