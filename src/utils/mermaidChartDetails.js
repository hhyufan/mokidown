import { tint } from './mermaidColors';
import { ganttPrefixes } from './mermaidGantt';
import { attrs, paint, rectBounds, svgMark } from './mermaidSvgTheme';

// 字形按 7 × 9 网格绘制并嵌入 SVG，让预览与导出都能呈现像素字，无需安装字体。
const versionGlyphs = {
  v: 'M0 3H2V6H3V7H4V6H5V3H7V7H6V8H5V9H2V8H1V7H0Z',
  '.': 'M0 7H2V9H0Z',
  0: 'M1 0H6V1H7V8H6V9H1V8H0V1H1ZM2 2V7H5V2Z',
  1: 'M3 0H5V7H7V9H0V7H3V3H1V2H2V1H3Z',
  2: 'M0 0H6V1H7V5H6V6H2V7H7V9H0V5H1V4H5V2H0Z',
  3: 'M0 0H6V1H7V4H6V5H7V8H6V9H0V7H5V5H2V3H5V2H0Z',
  4: 'M0 0H2V4H4V1H6V4H7V6H6V9H4V6H0Z',
  5: 'M0 0H7V2H2V3H6V4H7V8H6V9H0V7H5V5H0Z',
  6: 'M1 0H6V2H2V3H6V4H7V8H6V9H1V8H0V1H1ZM2 5V7H5V5Z',
  7: 'M0 0H7V4H6V5H5V6H4V9H2V5H3V4H4V3H5V2H0Z',
  8: 'M1 0H6V1H7V4H6V5H7V8H6V9H1V8H0V5H1V4H0V1H1ZM2 2V4H5V2ZM2 5V7H5V5Z',
  9: 'M1 0H6V1H7V8H6V9H1V7H5V6H1V5H0V1H1ZM2 2V4H5V2Z',
};

/**
 * 将 info 图中的数字版本号替换为像素字，按字宽调整视口。
 * 路径不参与文本朗读，原版本号保留在 title 和根元素的无障碍标签中。
 */
export function versionInfo(root, t) {
  const label = root.querySelector('text.version');
  if (!label) return;
  const version = label.textContent.trim();
  // 带预发布后缀等无法用字形表完整表示的版本，保留原文。
  if (!/^v?\d+(?:\.\d+)*$/i.test(version)) {
    attrs(label, { x: '50%', y: '50%', 'dominant-baseline': 'central', fill: t.key });
    return;
  }
  const group = svgMark(root, 'g', { class: 'version', 'shape-rendering': 'crispEdges',
    'fill-rule': 'evenodd', 'aria-hidden': 'true' });
  let x = 0;
  for (const char of version.toLowerCase()) {
    group.append(svgMark(root, 'path', {
      d: versionGlyphs[char], transform: `translate(${x} 0)`,
      fill: char === 'v' || char === '.' ? t.highlight : t.key,
    }));
    x += (char === '.' ? 2 : 7) + 2;
  }
  const width = x - 2;
  const frame = Math.max(64, width + 8);
  attrs(root, { viewBox: `${(width - frame) / 2} -4 ${frame} 17`, 'aria-label': version });
  root.style.maxWidth = `${frame * 6}px`;
  const title = svgMark(root, 'title', {});
  title.textContent = version;
  label.replaceWith(title, group);
}

const laneIcons = {
  ui: 'M2 4H20V17H2Z M2 8H20 M6 6H7 M10 6H11',
  command: 'M3 5L9 11L3 17 M11 17H19',
  event: 'M12 1L4 12H10L9 20L18 8H12Z',
};

/** 让扇区文字按实际字宽居中，去掉渲染器为适配预估宽度设置的拉伸。 */
export function pie(root, t) {
  paint(root, 'path.pie-slice', { stroke: t.bg, 'stroke-width': 2.5, 'stroke-linejoin': 'round' });
  paint(root, '.pie-legend-swatch', { rx: 3, ry: 3, stroke: 'none' });
  for (const label of root.querySelectorAll('.pie-slice-label')) {
    label.removeAttribute('textLength');
    label.removeAttribute('lengthAdjust');
    attrs(label, { dy: 0, 'dominant-baseline': 'central', 'font-weight': 650 });
  }
}

/**
 * 把矩形柱替换为仅末端带圆角的路径。按坐标轴方向和 data-value 正负确定零点端，
 * 只沿分类轴收窄，避免短柱或负值在数值轴上的长度发生变化。
 */
export function xyBar(root, mark, color, t, horizontal) {
  const { x, y, width, height } = rectBounds(mark);
  const length = horizontal ? width : height;
  const span = horizontal ? height : width;
  const inset = Math.min(18, span * .12);
  const r = Math.min(9, length / 2, (span - inset * 2) / 3);
  if (r <= 0) return;
  const negative = Number(mark.getAttribute('data-value')) < 0;
  const base = horizontal ? x + (negative ? width : 0) : y + (negative ? 0 : height);
  const tip = horizontal ? x + (negative ? 0 : width) : y + (negative ? height : 0);
  const a = (horizontal ? y : x) + inset, b = a + span - 2 * inset;
  /** 按图表横纵方向交换绘制坐标。 */
  const point = (u, v) => horizontal ? `${v},${u}` : `${u},${v}`;
  const corner = tip + Math.sign(base - tip) * r;
  const bar = svgMark(root, 'path', {});
  for (const attr of mark.attributes) {
    if (!['x', 'y', 'width', 'height', 'rx', 'ry'].includes(attr.name)) bar.setAttribute(attr.name, attr.value);
  }
  attrs(bar, { d: `M${point(a, base)}L${point(a, corner)}Q${point(a, tip)} ${point(a + r, tip)}L${point(b - r, tip)}Q${point(b, tip)} ${point(b, corner)}L${point(b, base)}Z`,
    fill: tint(t.bg, color, .58), stroke: 'none' });
  mark.replaceWith(bar);
}

/** 按事件建模图的泳道角色添加图标与背景色，沿 data-parent 匹配卡片归属。 */
export function eventModel(root, t) {
  const lanes = new Map();
  for (const lane of root.querySelectorAll('g[data-id^="lane:"]')) {
    const frame = lane.querySelector('rect'), label = lane.querySelector('text');
    if (!frame || !label) continue;
    const role = /command|read model/i.test(label.textContent) ? 'command'
      : /event/i.test(label.textContent) ? 'event' : 'ui';
    const color = { ui: t.key, command: t.color(3), event: t.highlight }[role];
    lanes.set(lane.getAttribute('data-id'), color);
    const { x, y, height } = rectBounds(frame);
    const mid = y + height / 2;
    attrs(frame, { rx: 9, stroke: t.rule, fill: tint(t.bg, color, .055) });
    lane.append(svgMark(root, 'path', { d: laneIcons[role], transform: `translate(${x + 14},${mid - 21})`,
      fill: 'none', stroke: color, 'stroke-width': 1.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    attrs(label, { x: x + 14, y: mid + 19, fill: color, 'font-weight': 600 });
  }
  for (const node of root.querySelectorAll('g[data-parent^="lane:"]')) {
    const color = lanes.get(node.getAttribute('data-parent'));
    const frame = node.querySelector('rect');
    if (!color || !frame) continue;
    attrs(frame, { rx: 8, ry: 8, stroke: tint(t.bg, color, .5), 'stroke-width': 1.15,
      fill: tint(t.bg, color, .14) });
    const [type, title] = node.querySelectorAll('text > tspan');
    attrs(type, { 'font-size': 11, fill: color, 'font-weight': 600 });
    attrs(title, { 'font-weight': 600, fill: t.ink });
  }
  paint(root, 'marker polygon', { fill: t.line });
  for (const wire of root.querySelectorAll('polyline[data-role="edge"]')) {
    const points = wire.getAttribute('points').split(/\s+/).map(p => p.split(',').map(Number));
    const [start, first, second, end] = points;
    attrs(wire, { stroke: t.line, 'stroke-width': 1.5, 'stroke-linejoin': 'round' });
    if (points.length !== 4 || start[1] !== first[1] || first[0] !== second[0] || second[1] !== end[1]) continue;
    const r = Math.min(9, Math.abs(first[0] - start[0]) / 2, Math.abs(end[0] - second[0]) / 2, Math.abs(first[1] - second[1]) / 2);
    const a = r * Math.sign(first[0] - start[0]), b = r * Math.sign(second[1] - first[1]), c = r * Math.sign(end[0] - second[0]);
    const path = svgMark(root, 'path', {});
    for (const attr of wire.attributes) if (attr.name !== 'points') path.setAttribute(attr.name, attr.value);
    attrs(path, { d: `M${start}H${first[0] - a}Q${first} ${first[0]},${first[1] + b}V${second[1] - b}Q${second} ${second[0] + c},${second[1]}H${end[0]}` });
    wire.replaceWith(path);
  }
}

/** 为甘特图的任务条和标签着色。已识别的提交前缀优先于任务状态。 */
export function gantt(root, t) {
  paint(root, '.gantt-grid-line', { stroke: t.border, 'stroke-dasharray': '2 5' });
  paint(root, '.gantt-axis-label', { fill: t.secondary });
  for (const label of root.querySelectorAll('.gantt-axis-label')) {
    if (label.textContent.length > 6) continue;
    label.removeAttribute('textLength');
    label.removeAttribute('lengthAdjust');
  }
  paint(root, '.gantt-section-label', { fill: t.key, 'font-weight': 650 });
  paint(root, '[data-id^="section-band:"]', { fill: 'none', stroke: 'none' });
  for (const line of root.querySelectorAll('line.gantt-grid-line')) {
    const x = Number(line.getAttribute('x1')), y = Number(line.getAttribute('y2'));
    line.after(svgMark(root, 'circle', { cx: x, cy: y - 4, r: 1.8, fill: t.border }));
  }
  paint(root, '.gantt-milestone', { stroke: t.color(3), fill: tint(t.bg, t.color(3), .44), 'stroke-width': 2 });
  const prefixes = ganttPrefixes(root, t);
  const states = {
    done: [t.highlight, 'M-4 0l3 3 5-6'],
    crit: [t.color(4), 'M0 -4V1 M0 4v.1'],
    active: [t.key, 'M-2 -4L4 0L-2 4Z'],
    planned: [t.key, ''],
  };
  let next = 0;
  const labels = [...root.querySelectorAll('.gantt-task-label')];
  for (const bar of root.querySelectorAll('rect.gantt-bar')) {
    const { x, y, width, height } = rectBounds(bar);
    const state = Object.keys(states).find(k => bar.classList.contains('gantt-bar-' + k)) || 'planned';
    const [statusColor, glyph] = states[state];
    const r = Math.min(t.radius, height * .23, width / 2);
    const planned = state === 'planned';
    const color = prefixes.get(bar) ?? (planned ? t.series(next++) : statusColor);
    const label = labels.find(text => Math.abs(Number(text.getAttribute('y')) - y - height / 2) < 1);
    const left = Number(label?.getAttribute('x'));
    if (left >= 12 && !label.hasAttribute('data-commit-prefix')) {
      label.before(svgMark(root, 'circle', { cx: left - 7, cy: y + height / 2, r: 3, fill: color }));
    }
    attrs(bar, { rx: r, ry: r, opacity: 1, fill: color, 'fill-opacity': t.dark ? .28 : .18,
      stroke: color, 'stroke-opacity': .64, 'stroke-width': 1.15 });
    const typed = prefixes.has(bar);
    if (!typed && planned && width > 14 && height > 10) {
      bar.after(svgMark(root, 'rect', { class: 'gantt-bar-hint', x: x + 4, y: y + 4, width: 3, height: height - 8, rx: 1.5, fill: color }));
    }
    if (!glyph || width < (typed ? 40 : 34) || height < 17) continue;
    const statusX = typed ? x + width - 12 : x + 12;
    bar.after(svgMark(root, 'path', { class: 'gantt-bar-status', d: glyph, transform: `translate(${statusX},${y + height / 2})`,
      fill: state === 'active' ? color : 'none', stroke: color, 'pointer-events': 'none',
      'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'stroke-width': 1.6 }));
  }
}
