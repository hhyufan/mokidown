import { layout } from './layout';
import { normalizeTextColor } from '@utils/color';
import './plugin-drawing.scss';

/** 使用全局滚动条和可聚焦的局部视口，限制插件能设置的尺寸及方向。 */
export function ScrollArea({ label, maxHeight, axis, children }) {
  const limit = Number.isFinite(maxHeight) ? Math.min(1200, Math.max(48, maxHeight)) : 240;
  const direction = axis === 'x' || axis === 'both' ? axis : 'y';
  return (
    <div
      role={label ? 'region' : undefined}
      aria-label={label}
      tabIndex={0}
      className="moki-scroll-area"
      data-axis={direction}
      {...layout.variable('--scroll-area-limit', limit + 'px')}
    >
      {children}
    </div>
  );
}

/** 用笔记标记相同的半透明笔触绘制行内文字，非法颜色退回普通文本。 */
export function DyeText({ text, color }) {
  const ink = normalizeTextColor(color, true);
  return ink ? (
    <span
      className="moki-text-color"
      data-moki-color={ink}
      {...layout.variable('--moki-color', ink)}
    >
      {text}
    </span>
  ) : (
    <span>{text}</span>
  );
}
