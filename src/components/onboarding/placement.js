const padding = 5;
const gap = 14;
const margin = 10;

/** 预留色板、高亮边线和箭头所占的空间。短窗口先把讲解排到侧面，两侧都不够宽时再压缩高度。 */
export function paletteLayout(area, width, height) {
  const inset = padding + gap + margin;
  const horizontal = Math.max(area.left, width - area.right) - inset;
  const vertical = Math.max(area.top, height - area.bottom) - inset;
  if (horizontal >= 466 || vertical >= 240) return;
  if (horizontal >= 276) return 'narrow';
  return vertical >= 145 ? 'short' : 'compact';
}

/** 把气泡限制在可见范围内，箭头尽量指向目标中心，并避开气泡圆角。 */
function clamp(value, min, max) {
  return Math.max(min, Math.min(value, max));
}

/** 按目标位置选择有足够空间的一侧，靠近屏幕边缘时把高亮框收进视口。 */
export function placeTour(target, bubble, width, height, preferred) {
  const left = Math.max(2, target.left - padding);
  const top = Math.max(2, target.top - padding);
  const right = Math.min(width - 2, target.right + padding);
  const bottom = Math.min(height - 2, target.bottom + padding);
  const midX = (left + right) / 2;
  const midY = (top + bottom) / 2;
  const space = {
    right: width - right - bubble.width,
    left: left - bubble.width,
    top: top - bubble.height,
    bottom: height - bottom - bubble.height,
  };
  const sides = [preferred, 'bottom', 'top', 'right', 'left'];
  const side =
    sides.find((s) => space[s] >= gap + margin) ??
    sides.reduce((a, b) => (space[a] > space[b] ? a : b));
  const horizontal = side === 'left' || side === 'right';
  const x = clamp(
    side === 'left'
      ? left - gap - bubble.width
      : side === 'right'
        ? right + gap
        : midX - bubble.width / 2,
    margin,
    width - margin - bubble.width,
  );
  const y = clamp(
    side === 'top'
      ? top - gap - bubble.height
      : side === 'bottom'
        ? bottom + gap
        : midY - bubble.height / 2,
    margin,
    height - margin - bubble.height,
  );
  const nearRightEdge = !horizontal && right >= width - margin && right - left < bubble.width;
  const arrow = horizontal
    ? clamp(midY - y, 18, bubble.height - 18)
    : clamp((nearRightEdge ? Math.max(midX, right - 38) : midX) - x, 18, bubble.width - 18);
  // 分栏、终端等按钮贴着窗口右沿，让指示棒从气泡右栏指向它们。
  const guideAtEnd = side === 'left' || (!horizontal && arrow > bubble.width - 72);
  return {
    rect: { left, top, width: right - left, height: bottom - top },
    x,
    y,
    side,
    arrow,
    guideAtEnd,
  };
}
