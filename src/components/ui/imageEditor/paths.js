import { rectangle } from './geometry';

/** SVG 预览和位图编码共用路径。保留浮点坐标，缩放时不舍入顶点。 */
function trail(points) {
  const first = points[0];
  let d = 'M' + first.x + ' ' + first.y;
  if (points.length === 1) return d + 'h0.01';
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i],
      q = points[i + 1];
    d += 'Q' + [p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2].join(' ');
  }
  return d + 'L' + points.at(-1).x + ' ' + points.at(-1).y;
}

/** 构造箭身和箭头的矢量路径。 */
function arrow({ a, b, double, width }) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (!length) return '';
  const head = Math.min(width * 4.8, length * (double ? 0.44 : 0.7));
  const wing = head * 0.44;
  const stem = Math.min(width / 2, wing * 0.55);
  const side = double
    ? [
        [head, -wing],
        [head * 0.8, -stem],
      ]
    : [[0, -stem]];
  const points = [
    ...side,
    [length - head * 0.8, -stem],
    [length - head, -wing],
    [length, 0],
    [length - head, wing],
    [length - head * 0.8, stem],
    ...side.reverse().map(([x, y]) => [x, -y]),
  ];
  if (double) points.push([0, 0]);
  const cos = (b.x - a.x) / length,
    sin = (b.y - a.y) / length;
  return (
    'M' +
    points.map(([x, y]) => [a.x + cos * x - sin * y, a.y + sin * x + cos * y].join(' ')).join('L') +
    'Z'
  );
}

/** 把标注的控制点转换为预览和导出共用的矢量路径。 */
export function pathOf(mark) {
  const { a, b, shape, tool } = mark;
  if (tool === 'brush' || (tool === 'mosaic' && !mark.area)) return trail(mark.points);
  if (tool === 'arrow') return arrow(mark);
  if (shape === 'line') return 'M' + a.x + ' ' + a.y + 'L' + b.x + ' ' + b.y;
  const { x, y, width: w, height: h } = rectangle(a, b);
  if (shape === 'ellipse') {
    const arc = 'a' + [w / 2, h / 2, 0, 1, 0].join(' ') + ' ';
    return 'M' + x + ' ' + (y + h / 2) + arc + w + ' 0' + arc + -w + ' 0Z';
  }
  const r = tool === 'mosaic' ? 0 : Math.min(mark.width * 1.25, w / 2, h / 2);
  const right = x + w,
    bottom = y + h;
  return [
    'M',
    x + r,
    y,
    'H',
    right - r,
    'Q',
    right,
    y,
    right,
    y + r,
    'V',
    bottom - r,
    'Q',
    right,
    bottom,
    right - r,
    bottom,
    'H',
    x + r,
    'Q',
    x,
    bottom,
    x,
    bottom - r,
    'V',
    y + r,
    'Q',
    x,
    y,
    x + r,
    y,
    'Z',
  ].join(' ');
}

/** 判断箭头、区域标注及非线段形状是否需要填充。 */
export function filled(mark) {
  return mark.tool === 'arrow' || mark.area || (mark.fill && mark.shape !== 'line');
}
