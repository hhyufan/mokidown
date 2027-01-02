import { useLayoutEffect, useRef, useState } from 'react';

const duration = 5;

/** 讲解框首次落位即开始计时。薄涂过程中气泡会临时让位给色板，切换布局不中断这一轮。 */
export function useTourCountdown({ round, enabled, playing, advance }) {
  const [seconds, setSeconds] = useState(duration);
  const latest = useRef();
  useLayoutEffect(() => {
    latest.current = { playing, advance };
  }, [playing, advance]);

  useLayoutEffect(() => {
    if (!enabled) return;
    let timer;
    /** 切回应用和手动恢复一样，留出完整的阅读时间。 */
    function restart() {
      clearInterval(timer);
      setSeconds(duration);
      if (document.hidden) return;
      let left = duration;
      timer = setInterval(() => {
        left -= 1;
        if (!left) {
          clearInterval(timer);
          if (!latest.current.playing) {
            latest.current.advance();
            return;
          }
        }
        setSeconds(left);
      }, 1000);
    }
    restart();
    document.addEventListener('visibilitychange', restart);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', restart);
    };
  }, [round, enabled]);

  // 较长的演示等到最后一个动作结束，稍留一拍再切走。暂停、重播和换步都取消等待。
  useLayoutEffect(() => {
    if (!enabled || seconds !== 0 || playing) return;
    const timer = setTimeout(() => latest.current.advance(), 500);
    return () => clearTimeout(timer);
  }, [round, enabled, seconds, playing]);

  return seconds;
}
