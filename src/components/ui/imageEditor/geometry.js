/** 画布坐标全部使用矫正方向后的原图像素。裁剪仅改变可见窗口，不平移历史笔迹。 */
export const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
export const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** 将任意方向的两个对角点归一化为以左上角为原点的矩形。 */
export function rectangle(a, b) {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

/** 把视口指针位置换算为原图像素坐标，限制在当前裁剪区域内。 */
export function imagePoint(event, element, frame) {
  const bounds = element.getBoundingClientRect();
  return {
    x: frame.x + clamp((event.clientX - bounds.left) / bounds.width, 0, 1) * frame.width,
    y: frame.y + clamp((event.clientY - bounds.top) / bounds.height, 0, 1) * frame.height,
  };
}

/** 将终点约束为等边图形或吸附到最接近的 45 度方向，并裁到画布边界。 */
export function snappedPoint(start, end, frame, square) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (square) {
    const side = Math.min(
      Math.max(Math.abs(dx), Math.abs(dy)),
      dx < 0 ? start.x - frame.x : frame.x + frame.width - start.x,
      dy < 0 ? start.y - frame.y : frame.y + frame.height - start.y,
    );
    return { x: start.x + (dx < 0 ? -side : side), y: start.y + (dy < 0 ? -side : side) };
  }
  const angle = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI) / 4;
  const length = Math.hypot(dx, dy);
  return {
    x: clamp(start.x + length * Math.cos(angle), frame.x, frame.x + frame.width),
    y: clamp(start.y + length * Math.sin(angle), frame.y, frame.y + frame.height),
  };
}

/** 拖动选区本身或任意一条边。保持对边固定，限制在当前裁剪范围内。 */
export function dragBox(box, handle, dx, dy, frame) {
  const right = frame.x + frame.width;
  const bottom = frame.y + frame.height;
  if (handle === 'move')
    return {
      ...box,
      x: clamp(box.x + dx, frame.x, right - box.width),
      y: clamp(box.y + dy, frame.y, bottom - box.height),
    };
  let { x, y } = box;
  let x2 = x + box.width;
  let y2 = y + box.height;
  if (handle.includes('w')) x = clamp(x + dx, frame.x, x2 - 1);
  if (handle.includes('e')) x2 = clamp(x2 + dx, x + 1, right);
  if (handle.includes('n')) y = clamp(y + dy, frame.y, y2 - 1);
  if (handle.includes('s')) y2 = clamp(y2 + dy, y + 1, bottom);
  return rectangle({ x, y }, { x: x2, y: y2 });
}

/** 分别对齐四条边到整数像素，再计算实际导出宽高。 */
export function pixelBox(box) {
  const x = Math.round(box.x);
  const y = Math.round(box.y);
  return {
    x,
    y,
    width: Math.round(box.x + box.width) - x,
    height: Math.round(box.y + box.height) - y,
  };
}

/** 应用撤销、重做或提交操作。新提交保留最近一百步并清空重做记录。 */
export function historyStep(history, action) {
  const { past, present, future } = history;
  switch (action.type) {
    case 'undo':
      if (!past.length) return history;
      return { past: past.slice(0, -1), present: past.at(-1), future: [present, ...future] };
    case 'redo':
      if (!future.length) return history;
      return { past: [...past, present], present: future[0], future: future.slice(1) };
    case 'commit':
      if (action.value === present) return history;
      return { past: [...past.slice(-99), present], present: action.value, future: [] };
    default:
      return history;
  }
}

/** 根据旋转方向确定画布宽高，并创建没有标注的初始文档。 */
export function newDocument(width, height, rotate) {
  const sideways = rotate % 180 !== 0;
  return {
    frame: { x: 0, y: 0, width: sideways ? height : width, height: sideways ? width : height },
    marks: [],
  };
}
