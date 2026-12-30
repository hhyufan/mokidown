import './task-ring.scss';

const RADIUS = 9;
/** 进度轨道的完整周长，用于将百分比换算为 SVG 描边偏移。 */
export const RING_CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * 供状态栏和语言服务列表共用的进度圆环，颜色继承自文字。
 * @param {Object} props 进度和显示选项。
 * @param {number} [props.progress] 百分比，有限值限制在 0 到 100，缺失或非有限值表示未知进度。
 * @param {string} [props.className] 圆环附加类名。
 * @returns {JSX.Element} 有确定进度时提供 progressbar 语义，未知进度时返回装饰性旋转圆弧。
 */
export default function TaskRing({ progress, className = '' }) {
  const determinate = Number.isFinite(progress);
  const value = determinate ? Math.max(0, Math.min(100, progress)) : 0;
  return (
    <svg
      className={`task-ring${determinate ? '' : ' is-indeterminate'}${className ? ` ${className}` : ''}`}
      viewBox="0 0 24 24"
      role={determinate ? 'progressbar' : undefined}
      aria-valuemin={determinate ? 0 : undefined}
      aria-valuemax={determinate ? 100 : undefined}
      aria-valuenow={determinate ? Math.round(value) : undefined}
      aria-hidden={determinate ? undefined : 'true'}
    >
      <circle className="task-ring__track" cx="12" cy="12" r={RADIUS} />
      <circle
        className="task-ring__value"
        cx="12"
        cy="12"
        r={RADIUS}
        transform="rotate(-90 12 12)"
        strokeDasharray={RING_CIRCUMFERENCE}
        // 未知进度时显示周长 28% 的旋转圆弧，确定进度按百分比绘制。
        strokeDashoffset={
          determinate ? RING_CIRCUMFERENCE * (1 - value / 100) : RING_CIRCUMFERENCE * 0.72
        }
      />
    </svg>
  );
}
