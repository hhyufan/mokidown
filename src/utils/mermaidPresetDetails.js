import { tint } from './mermaidColors';
import { ganttPrefixes } from './mermaidGantt';
import { attrs, paint, rectBounds, svgMark } from './mermaidSvgTheme';

// 部分风格用开放的排线路径模拟填充，直接填色会将子路径闭合为实心三角形。
/** 按标记原有纹理和透明度应用预设色。 */
function pigment(mark, color, opacity = .78) {
  const hatch = mark.getAttribute('fill') === 'none';
  if (hatch) attrs(mark, { stroke: color, 'stroke-opacity': opacity });
  else if (mark.getAttribute('fill')?.startsWith('#')) attrs(mark, { fill: color });
}

/** 调整绘图区底色与数据标记的对比度。 */
function plot(root, t) {
  const { preset, contrast, style } = t;
  const paper = preset.serif || preset.technical;
  const grid = preset.open ? 'none' : preset.grid;
  paint(root, '.xychart-grid, .gantt-grid-line, .radar-ring', {
    stroke: t.rule, 'stroke-dasharray': grid, opacity: preset.open ? .45 : contrast ? .85 : .7,
  });
  paint(root, '.xychart-axis-line, .xychart-tick', { stroke: t.line, 'stroke-width': t.stroke });
  if (preset.open) paint(root, '.xychart-tick, .xychart-y-axis-line', { stroke: 'none' });

  const slices = root.querySelectorAll('path[data-role="pie-slice"][data-id^="slice:"]');
  const swatches = root.querySelectorAll('.pie-legend-swatch');
  const labels = root.querySelectorAll('.pie-slice-label');
  if (slices.length <= 5) slices.forEach((slice, index) => {
    const hue = t.series(index);
    const hatch = slice.getAttribute('fill') === 'none';
    const color = hatch || contrast ? hue : tint(t.bg, hue, t.dark ? .68 : .46);
    pigment(slice, color, style === 'risograph' ? .92 : .74);
    if (!hatch) attrs(slice, { stroke: t.bg, 'stroke-width': t.stroke + .6 });
    attrs(swatches[index], { fill: color, stroke: contrast ? t.ink : 'none', rx: Math.min(t.radius, 4) });
    attrs(labels[index], { fill: hatch ? t.ink : contrast || t.dark ? t.bg : t.ink,
      stroke: hatch ? t.bg : 'none', 'font-weight': preset.weight });
  });

  const series = new Map();
  for (const mark of root.querySelectorAll('[data-role="bar"][data-id^="bar:"], .xychart-line, .xychart-legend-swatch, .xychart-legend-dot')) {
    const line = mark.classList.contains('xychart-line') || mark.localName === 'line';
    const old = mark.getAttribute(line || mark.getAttribute('fill') === 'none' ? 'stroke' : 'fill');
    if (!old?.startsWith('#')) continue;
    if (!series.has(old)) series.set(old, series.size < 5 ? t.series(series.size) : old);
    const color = series.get(old);
    if (line) {
      attrs(mark, { stroke: color });
      const pen = mark.nextElementSibling;
      if (mark.getAttribute('stroke-opacity') === '0' && pen?.localName === 'path' && !pen.hasAttribute('data-role'))
        attrs(pen, { stroke: color });
    } else if (mark.localName === 'circle') attrs(mark, { fill: color });
    else {
      const fill = contrast ? color : tint(t.bg, color, preset.open ? .64 : .78);
      pigment(mark, fill);
      if (mark.localName === 'rect' && mark.classList.contains('xychart-bar')) {
        const { width, height } = rectBounds(mark);
        const r = Math.min(t.radius / 2, width / 5, height / 5);
        attrs(mark, { rx: r, ry: r });
      }
    }
  }

  paint(root, '[data-id^="section-band:"]', { fill: 'none', stroke: 'none' });
  paint(root, '.gantt-milestone', { fill: t.series(2), stroke: t.ink });
  const prefixes = ganttPrefixes(root, t);
  let taskIndex = 0;
  for (const bar of root.querySelectorAll('[data-role="task"]')) {
    const critical = bar.classList.contains('gantt-bar-crit');
    const done = bar.classList.contains('gantt-bar-done') || bar.getAttribute('stroke-opacity') === '0.55';
    const active = bar.classList.contains('gantt-bar-active');
    const hue = prefixes.get(bar) ?? t.series(critical ? 3 : done ? 1 : active ? 0 : taskIndex++);
    if (bar.localName === 'path') {
      pigment(bar, hue, done ? .58 : .86);
      if (bar.getAttribute('fill') !== 'none') attrs(bar, { 'fill-opacity': .5 });
      continue;
    }
    if (bar.localName !== 'rect') continue;
    const { width, height } = rectBounds(bar);
    const r = Math.min(t.radius, height / 3, width / 3);
    attrs(bar, { rx: r, ry: r, opacity: 1, stroke: hue,
      fill: contrast ? hue : tint(t.bg, hue, active ? .5 : paper ? .16 : .32),
      'stroke-width': critical ? 2 : t.stroke, 'stroke-dasharray': done && paper ? '3 2' : 'none' });
  }
  paint(root, '.gantt-section-label', { fill: t.key, 'font-weight': 650 });
}

/** 按分组为泳道分配稳定的预设颜色。 */
function lanes(root, t) {
  const colors = new Map();
  root.querySelectorAll('g[data-id^="lane:"]').forEach((lane, index) => {
    const color = t.series(index);
    colors.set(lane.getAttribute('data-id'), color);
    const box = lane.querySelector('rect');
    if (box) {
      attrs(box, { fill: tint(t.bg, color, t.preset.fill / 2), stroke: t.preset.open ? 'none' : t.rule,
        rx: t.radius, ry: t.radius });
      if (t.preset.technical || t.style === 'status-dashboard') {
        const { x, y, height } = rectBounds(box);
        lane.append(svgMark(root, 'rect', { x: x + 4, y: y + 10, width: 3, height: height - 20, fill: color }));
      }
    }
    paint(lane, 'text', { fill: color, 'font-weight': 600 });
  });
  for (const node of root.querySelectorAll('g[data-parent^="lane:"]')) {
    const color = colors.get(node.getAttribute('data-parent'));
    if (!color) continue;
    paint(node, 'rect', { fill: tint(t.bg, color, t.preset.fill), stroke: color, rx: t.radius, ry: t.radius });
    const paths = node.querySelectorAll(':scope > path');
    if (paths.length) {
      if (paths.length > 1) pigment(paths[0], color, .24);
      attrs(paths[paths.length - 1], { stroke: color });
    }
    paint(node, 'text', { fill: t.ink });
    paint(node, 'text > tspan:first-child', { fill: color, 'font-weight': 600 });
  }
}

/**
 * 在图表通用处理之后应用预设专属的字重、字体、网格和笔触。无预设时保持原样。
 * @param {SVGSVGElement} root 已绘制的图表。
 * @param {object} t 含当前预设的图表主题。
 * @param {string} kind 归一化后的图表名，用于区分统计图、泳道等局部样式。
 */
export function paintPresetDetails(root, t, kind) {
  const { preset } = t;
  if (!preset) return;
  if (['xychart', 'pie', 'radar', 'gantt'].includes(kind)) plot(root, t);
  if (kind === 'eventmodeling') lanes(root, t);
  const titles = 'text[data-role="title"], .wardley-title, .gantt-title, .xychart-title, .pie-title';
  paint(root, titles, { fill: t.ink, 'font-weight': preset.weight });
  if (preset.serif) paint(root, titles, { 'font-family': 'Georgia, Cambria, serif' });
  if (preset.technical) paint(root, '.json-key, .json-header, .git-tag, .treeView-node-label, .xychart-label',
    { 'font-family': 'Consolas, monospace' });
  if (preset.open) {
    paint(root, '.json-box-outline, .panel-outline, .edge-label rect', { stroke: t.rule });
    paint(root, '.json-row-separator', { stroke: 'none' });
  }
  if (preset.sketch) {
    // 排线上方的文字只留一圈窄描边，避免默认的粗光晕遮住图形。
    paint(root, 'text[paint-order="stroke"]', { 'stroke-width': 1.8 });
  }
  if (t.style === 'architectural-plan' || t.style === 'patent-drawing') {
    paint(root, '.architecture-group-outline, .c4-boundary rect, .wardley-stages line',
      { 'stroke-dasharray': preset.grid });
  }
  if (t.style === 'status-dashboard') {
    paint(root, '.json-header, .gantt-section-label, .timeline-period-text', { fill: t.key, 'font-weight': 650 });
  }
}
