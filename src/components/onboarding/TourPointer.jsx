import { useLayoutEffect, useRef } from 'react';
import './tour-pointer.scss';

const travel = 420;

/** 沿与宣传片相同的正弦弧线靠近目标，初次入场时从屏幕内侧出发。 */
function pointerPath(start, { x, y, drag }) {
  const dx = start ? start.x - x : x + 150 < innerWidth ? 118 : -118;
  const dy = start ? start.y - y : y + 100 < innerHeight ? 74 : -74;
  const bend = drag ? 0 : Math.min(60, Math.hypot(dx, dy) * 0.24) * (dy < 0 ? -1 : 1);
  return Array.from({ length: 25 }, (_, i) => {
    const t = (1 + Math.cos((i * Math.PI) / 24)) / 2;
    const arc = Math.sin(t * Math.PI) * bend;
    const vertical = Math.abs(dy) > Math.abs(dx);
    const left = x + dx * t + (vertical ? arc : 0);
    const top = y + dy * t + (vertical ? 0 : arc);
    return { transform: `translate(${left}px, ${top}px)` };
  });
}

/** 以箭头尖端为原点按下并弹起，内外两圈分别向外扩散。 */
function pulse(pointer, twice) {
  pointer.querySelector('path').animate(
    {
      transform: ['scale(1)', 'scale(0.8)', 'scale(1.04)', 'scale(1)'],
      offset: [0, 0.48, 0.86, 1],
    },
    { delay: travel - 80, duration: 180, iterations: twice ? 2 : 1 },
  );
  pointer.querySelectorAll('circle').forEach((ring, index) => {
    ring.animate(
      { transform: [index ? 'scale(0.1)' : 'scale(0.18)', 'scale(1)'] },
      {
        delay: travel + (twice && index ? 180 : 0),
        duration: index ? 600 : 580,
        easing: 'cubic-bezier(.17,.84,.44,1)',
      },
    );
    ring.animate(
      { opacity: [1, 0] },
      { delay: travel + (twice && index ? 180 : 0), duration: 580 },
    );
  });
}

/** 仅做演示，不派发鼠标事件。传入新的目标对象即可在同一位置再次演示。 */
export default function TourPointer({ target }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const pointer = ref.current;
    if (!pointer?.animate) return;
    // 连续指示时从途中的实际位置接续，不让上一轮未播出的点击落在新目标上。
    const opacity = Number(getComputedStyle(pointer).opacity);
    const start = opacity > 0 ? pointer.getBoundingClientRect() : null;
    for (const animation of pointer.getAnimations({ subtree: true })) animation.cancel();
    pointer.animate(pointerPath(start, target), { duration: travel, fill: 'forwards' });
    const hold = travel + 700;
    const duration = hold + 140;
    pointer.animate(
      { opacity: [opacity, 1, 1, 0], offset: [0, 125 / duration, hold / duration, 1] },
      { duration },
    );
    if (target.click) pulse(pointer, target.click === 'double');
  }, [target]);

  if (!target) return null;
  return (
    <svg
      ref={ref}
      className="moki-tour__pointer"
      width="23.5"
      height="29.14"
      viewBox="0 0 50 62"
      aria-hidden="true"
    >
      <circle r="71.4" strokeWidth="5" />
      <circle r="79" strokeWidth="1.6" />
      <path d="M0 0 9 54 21 41 32 62 42 56 31 36 50 34Z" />
    </svg>
  );
}
