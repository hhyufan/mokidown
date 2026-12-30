import { tint } from './mermaidColors';
import { attrs, diagramTheme, paint, rectBounds, roundBand, sharedFrame, svgMark } from './mermaidSvgTheme';
import { treemap } from './mermaidTreemap';
import { eventModel, gantt, pie, versionInfo, xyBar } from './mermaidChartDetails';
import { paintPresetDetails } from './mermaidPresetDetails';

/** 支持 SVG 二次着色的图表声明。首个捕获组用于选择绘制函数，兼容带 -beta 后缀的名称。 */
export const CUSTOM_DIAGRAM = /^(railroad(?:-ebnf|-abnf|-peg)?|swimlane|treeView|usecase|wardley|treemap|xychart|block|architecture|erDiagram|flowchart-elk|venn|info|classDiagram|stateDiagram|sequenceDiagram|zenuml|journey|gantt|timeline|packet|kanban|quadrantChart|requirementDiagram|eventmodeling|ishikawa|sankey|pie|radar|mindmap|cynefin)(?:-beta)?\b/i;

/** 调整铁路图线条和节点的主题色。 */
function railroad(root, t) {
  paint(root, 'text', { fill: t.ink });
  paint(root, '.railroad-rule-name', { fill: t.key, 'font-weight': 700 });
  paint(root, '.railroad-line', { stroke: t.line, 'stroke-width': t.stroke, 'stroke-linecap': 'round' });
  paint(root, '.railroad-terminal rect', { fill: t.paper, stroke: t.border, rx: 18, ry: 18 });
  paint(root, '.railroad-nonterminal rect', {
    fill: tint(t.bg, t.highlight, .13), stroke: t.highlight, rx: t.radius / 2, ry: t.radius / 2,
  });
  paint(root, '.railroad-start circle', { fill: t.bg, stroke: t.key });
  paint(root, '.railroad-end circle', { fill: t.key });
}

/** 处理泳道和用例分组的背景及连线。 */
function lanesAndUseCases(root, t) {
  paint(root, 'text, .nodes', { fill: t.ink });
  paint(root, '.edgePaths', { stroke: t.line, 'stroke-width': t.stroke });
  paint(root, '.marker', { fill: t.line });
  paint(root, '.edgeLabel rect', { fill: t.bg, stroke: t.border, rx: 7 });
  paint(root, '.nodes .node > rect, .usecase-element ellipse', {
    fill: t.paper, stroke: t.border, 'stroke-width': t.stroke,
  });
  paint(root, '.nodes .node > rect', { rx: t.radius * .65, ry: t.radius * .65 });
  for (const card of root.querySelectorAll('.nodes .node > rect')) card.removeAttribute('filter');
  paint(root, '.usecase-actor-stick', { fill: tint(t.bg, t.color(3), .22), stroke: t.color(3),
    'stroke-width': 2, 'stroke-linecap': 'round' });
  paint(root, '.usecase-actor-label', { fill: t.color(3), 'font-weight': 600 });
  paint(root, '.usecase-element ellipse', { stroke: t.highlight, fill: tint(t.bg, t.highlight, .14) });
  paint(root, '.cluster:not(.swimlane) > rect', { fill: t.bg, stroke: t.border, rx: t.radius, ry: t.radius });
  root.querySelectorAll('.swimlane').forEach((lane, index) => {
    const color = t.color(index);
    const panel = { stroke: t.rule, rx: 0, ry: 0 };
    paint(lane, '.swimlane-body', { ...panel, fill: tint(t.bg, color, .06) });
    paint(lane, '.swimlane-title', { ...panel, fill: tint(t.bg, color, .16) });
    paint(lane, '.swimlane-label', { fill: color, 'font-weight': 650 });
  });
  const lanes = [...root.querySelectorAll('.clusters > .swimlane')];
  const cells = lanes.flatMap(lane => [...lane.querySelectorAll('.swimlane-title, .swimlane-body')]);
  sharedFrame(root, lanes, cells.map(rectBounds), t);
}

/** 为树状结构分配分层配色。 */
function tree(root, t) {
  paint(root, '.treeView-node-line', { stroke: t.border, 'stroke-linecap': 'round', 'stroke-width': t.stroke });
  const labels = [...root.querySelectorAll('.treeView-node-label')];
  const builtInIcons = root.querySelector('.tree-view :is(path, use, image, svg)');
  if (!builtInIcons) {
    const [x, y, w, h] = root.getAttribute('viewBox').split(/\s+/).map(Number);
    attrs(root, { viewBox: `${x - 4} ${y} ${w + 32} ${h}` });
    root.style.maxWidth = `${w + 32}px`;
  }
  labels.forEach((label, i) => {
    const x = Number(label.getAttribute('x')), y = Number(label.getAttribute('y'));
    const folder = label.classList.contains('treeView-node-dir') || Number(labels[i + 1]?.getAttribute('x')) > x;
    const color = folder ? t.key : t.secondary;
    attrs(label, { fill: folder ? t.key : t.ink, 'font-weight': folder ? 650 : 450 });
    if (builtInIcons) return;
    attrs(label, { x: x + 21 });
    label.before(svgMark(root, 'path', {
      transform: `translate(${x} ${y - 8})`,
      d: folder ? 'M1 4Q1 2 3 2H6L8 4H13Q15 4 15 6V12Q15 14 13 14H3Q1 14 1 12Z M1 6H15'
        : 'M3 3Q3 1 5 1H10L14 5V13Q14 15 12 15H5Q3 15 3 13Z M10 1V5H14 M6 9H11 M6 12H9',
      fill: tint(t.bg, color, folder ? .26 : .08), stroke: color, 'stroke-width': 1.25,
      'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    }));
  });
}

/** 调整沃德利地图节点、轴线与标注。 */
function wardley(root, t) {
  paint(root, '.wardley-background', { fill: 'none' });
  paint(root, '.wardley-axes line, .wardley-link', { stroke: t.line, 'stroke-width': t.stroke });
  paint(root, '.wardley-stages line', { stroke: t.border, 'stroke-dasharray': '3 5' });
  paint(root, 'text', { fill: t.ink });
  const axis = root.querySelector('.wardley-axes line');
  const vertical = axis?.nextElementSibling;
  const stages = root.querySelectorAll('.wardley-stage-label');
  if (axis && vertical && stages.length) {
    const width = (Number(axis.getAttribute('x2')) - Number(axis.getAttribute('x1'))) / stages.length;
    const y = Number(vertical.getAttribute('y1'));
    const height = Number(vertical.getAttribute('y2')) - y;
    const bands = [];
    stages.forEach((stage, index) => {
      const fill = t.color(index);
      attrs(stage, { fill, 'font-size': 12, 'font-weight': 600 });
      if (width > 0 && height > 0) bands.push(svgMark(root, 'rect', {
        x: Number(stage.getAttribute('x')) - width / 2, y, width, height,
        fill, 'fill-opacity': .08,
      }));
    });
    if (bands.length) {
      axis.before(...bands);
      sharedFrame(root, bands, bands.map(rectBounds), t);
      // 外边框同时充当横纵坐标轴。
      axis.remove();
      vertical.remove();
    }
  }
  paint(root, '.wardley-node circle', { fill: t.paper, stroke: t.key, 'stroke-width': 2 });
  paint(root, '.wardley-node-label', { 'font-size': 13, 'font-weight': 550,
    'paint-order': 'stroke', stroke: t.bg, 'stroke-width': 2, 'stroke-linejoin': 'round' });
  paint(root, '.wardley-node--anchor text', { fill: t.highlight, 'font-weight': 700, 'font-size': 14 });
  for (const label of root.querySelectorAll('.wardley-node--anchor text')) {
    const x = Number(label.getAttribute('x')), y = Number(label.getAttribute('y'));
    const width = 22 + Array.from(label.textContent).reduce((sum, c) => sum + (c.codePointAt(0) < 128 ? 8 : 14), 0);
    label.before(svgMark(root, 'rect', { x: x - width / 2, y: y - 13, width, height: 26,
      rx: t.radius, fill: t.bg, stroke: t.highlight, 'stroke-width': t.stroke }));
  }
}

/** 设置卡片的背景、边框和文字颜色。 */
function cards(root, t) {
  const rounded = { rx: t.radius, ry: t.radius };
  const outline = { stroke: t.border, 'stroke-width': t.stroke };
  paint(root, '.block-composite > rect, .architecture-group-frame', { ...rounded, fill: t.bg, 'fill-opacity': .6 });
  paint(root, '.architecture-group-outline, .block-composite > rect', { ...rounded, ...outline, 'stroke-dasharray': '5 4' });
  paint(root, '.block-node > rect, .architecture-service-outline', { ...rounded, ...outline });
  root.querySelectorAll('.block-node > rect').forEach((box, index) => {
    const color = t.color(index);
    attrs(box, { fill: tint(t.paper, color, .1), stroke: tint(t.bg, color, .64) });
  });
  paint(root, '.architecture-service-card', { ...rounded, fill: t.paper });
  paint(root, '.block-node text, .architecture-service-label, .architecture-group-label', { fill: t.ink, 'font-weight': 600 });
  paint(root, 'polyline[data-role="edge"], .er-relationship', { stroke: t.line, 'stroke-width': t.stroke, 'stroke-linejoin': 'round' });
  for (const group of root.querySelectorAll('.architecture-group')) {
    roundBand(group.querySelector('rect.architecture-group-frame'), group.querySelector('.architecture-group-band'),
      t.radius, { fill: t.paper });
  }
  for (const service of root.querySelectorAll('.architecture-service')) {
    const glyph = service.querySelector('.architecture-icon');
    const icon = glyph?.getAttribute('data-icon');
    const color = t.color(({ database: 1, disk: 2, cloud: 3, internet: 4 })[icon] ?? 0);
    paint(service, '.architecture-icon-mark[stroke]:not([stroke="none"])', { stroke: color });
    paint(service, 'rect.architecture-service-card', { fill: tint(t.paper, color, .08) });
    paint(service, 'rect.architecture-service-outline', { stroke: tint(t.bg, color, .6) });
    if (t.moki && glyph && glyph.querySelector('.architecture-icon-mark')) {
      const label = service.querySelector('text.architecture-service-label');
      if (!label) continue;
      const x = Number(label.getAttribute('x')) - 23;
      const y = Number(label.getAttribute('y'));
      glyph.before(svgMark(root, 'circle', { cx: x, cy: y, r: 14, fill: tint(t.paper, color, .23) }));
      attrs(glyph, { transform: `translate(${x} ${y}) scale(1.35) translate(${-x} ${-y})` });
    }
  }
  for (const entity of root.querySelectorAll('.entity')) {
    const frame = entity.querySelector('rect[data-role="entity"]');
    if (!frame) continue;
    attrs(frame, { ...rounded, ...outline, fill: tint(t.bg, t.paper, .46) });
    roundBand(frame, frame.nextElementSibling, t.radius, { fill: t.paper, ...outline });
    paint(entity, 'line', { stroke: t.border });
    paint(entity, 'text', { fill: t.ink });
    paint(entity, '[data-id$=":type"]', { fill: t.secondary });
    paint(entity, 'rect:not([data-role])', { rx: 6, ry: 6, fill: tint(t.bg, t.highlight, .18) });
    paint(entity, '[data-id$=":key-text"]', { fill: t.highlight, 'font-weight': 700 });
  }
  if (root.querySelector('.entity')) {
    paint(root, ':scope > rect:not([data-role])', { rx: 5, ry: 5, fill: t.bg, stroke: t.rule });
    paint(root, ':scope > text', { fill: t.ink, 'font-weight': 550 });
  }
}

/** 同步平面坐标图的轴线与数据系列颜色。 */
function xyChart(root, t) {
  paint(root, '.xychart-grid', { stroke: t.rule, 'stroke-dasharray': '3 5' });
  paint(root, '.xychart-axis-line, .xychart-tick', { stroke: t.border });
  paint(root, 'text', { fill: t.ink });
  paint(root, '.xychart-label', { fill: t.secondary });
  if (!t.moki) return;
  paint(root, '.xychart-title', { 'font-weight': 600 });
  for (const label of root.querySelectorAll('.xychart-legend-label, .xychart-y-label')) {
    label.removeAttribute('textLength');
    label.removeAttribute('lengthAdjust');
  }
  const axis = root.querySelector('.xychart-x-axis-line');
  const horizontal = axis && axis.getAttribute('x1') === axis.getAttribute('x2');
  // 以渲染器原有的填色或描边色标识系列，确保多系列图中的图例和柱、线同步换色。
  const palette = new Map();
  for (const mark of root.querySelectorAll('.xychart-bar, .xychart-line, .xychart-legend-swatch, .xychart-legend-dot')) {
    const attribute = mark.localName === 'line' || mark.classList.contains('xychart-line') ? 'stroke' : 'fill';
    const old = mark.getAttribute(attribute);
    if (!old || old === 'none' || old.startsWith('url(')) continue;
    if (!palette.has(old)) palette.set(old, t.color(palette.size));
    const color = palette.get(old);
    attrs(mark, { [attribute]: color });
    if (mark.localName === 'rect' && mark.classList.contains('xychart-bar')) {
      xyBar(root, mark, color, t, horizontal);
    } else if (mark.localName === 'rect') {
      attrs(mark, { fill: tint(t.bg, color, .58) });
    }
    if (!mark.classList.contains('xychart-line')) continue;
    // 只标真实数据顶点。曲线还包含用于控制弧度的坐标。
    const path = mark.getAttribute('d') || '';
    if (!/^[ML\s\d.,-]+$/.test(path)) continue;
    const points = [...path.matchAll(/[ML]([\d.-]+),([\d.-]+)/g)];
    if (points.length > 48) continue;
    for (const [, cx, cy] of points) {
      mark.after(svgMark(root, 'circle', { cx, cy, r: 4, stroke: color, fill: t.bg, 'stroke-width': 2.5 }));
    }
  }
}

/** 为维恩图交集保留透明的分组填充。 */
function venn(root, t) {
  root.querySelectorAll('.venn-circle').forEach((set, i) => {
    const color = t.color(i);
    paint(set, 'path', { fill: color, 'fill-opacity': .14, stroke: color });
    paint(set, 'text', { fill: t.ink, 'font-weight': 550 });
  });
  paint(root, '.venn-intersection text', { fill: t.ink });
}

/** 从主题生成可区分的数据系列色板。 */
function seriesColors(root, t, kind) {
  const palette = new Map();
  const selector = {
    radar: '.radar-area, .radar-dot, .radar-legend-swatch',
    sankey: '.sankey-node',
    pie: '.pie-slice, .pie-legend-swatch',
  }[kind];
  const marks = [...root.querySelectorAll(selector)];
  for (const mark of marks) {
    const old = mark.getAttribute('fill');
    if (!old?.startsWith('#')) continue;
    if (!palette.has(old)) palette.set(old, t.color(palette.size));
  }
  // 保留渲染器扩展的配色及对应图例。
  if (palette.size > 5) return;
  for (const mark of marks) {
    const color = palette.get(mark.getAttribute('fill'));
    if (!color) continue;
    attrs(mark, { fill: kind === 'pie' ? tint(t.bg, color, t.dark ? .7 : .43) : color });
    if (mark.classList.contains('radar-area')) attrs(mark, { stroke: color, 'fill-opacity': .2 });
  }
  if (kind === 'sankey') {
    const nodes = new Map(marks.map(m => [m.getAttribute('data-label'), m.getAttribute('fill')]));
    for (const link of root.querySelectorAll('.sankey-link')) {
      const id = link.getAttribute('stroke')?.match(/^url\(#(.+)\)$/)?.[1];
      const gradient = id && root.ownerDocument.getElementById(id);
      if (!gradient) continue;
      const from = nodes.get(link.getAttribute('data-source')), to = nodes.get(link.getAttribute('data-target'));
      if (from && to) {
        attrs(gradient.firstElementChild, { 'stop-color': from });
        attrs(gradient.lastElementChild, { 'stop-color': to });
      }
    }
  }
  paint(root, '.pie-slice-label', { fill: t.dark ? t.bg : t.ink, 'font-weight': 600 });
  paint(root, '.sankey-node-label', { stroke: t.bg, 'stroke-width': 3, 'stroke-linejoin': 'round' });
  paint(root, '.sankey-link', { 'stroke-opacity': .36 });
}

/** 补充各类图表的 MokiDown 主题细节。 */
function mokiDetails(root, t, kind, id) {
  paint(root, 'text:not(.pie-slice-label)', { fill: t.ink });
  paint(root, 'text[class$="-title"]', { fill: t.ink, 'font-weight': 650 });
  paint(root, '.edge-label rect, .edgeLabel rect', { rx: 5, ry: 5, fill: t.bg, stroke: t.rule });
  const card = { rx: 8, ry: 8, stroke: t.border };
  if (['pie', 'sankey', 'radar'].includes(kind)) seriesColors(root, t, kind);
  if (kind === 'pie') pie(root, t);
  if (kind === 'eventmodeling') eventModel(root, t);
  if (kind === 'classdiagram') {
    for (const box of root.querySelectorAll('rect[data-role="class-box"]')) {
      attrs(box, { ...card, fill: tint(t.bg, t.paper, .45) });
      roundBand(box, box.nextElementSibling, 8, { fill: t.paper, stroke: t.border });
    }
    paint(root, '.class-node line', { stroke: t.rule });
    paint(root, '.class-node .mono', { fill: t.secondary });
  }
  if (kind === 'kanban') {
    root.querySelectorAll('g[data-role="group"]').forEach((column, index) => {
      const color = t.color(index);
      const [frame, heading] = column.querySelectorAll(':scope > rect');
      if (!frame || !heading) return;
      attrs(frame, { ...card, fill: tint(t.bg, color, .06) });
      const { x, y, width, height } = rectBounds(heading);
      heading.replaceWith(svgMark(root, 'path', {
        d: 'M' + x + ',' + (y + 9) + 'q0,-9 9,-9h' + (width - 18) + 'q9,0 9,9v' + (height - 9) + 'h-' + width + 'Z',
        fill: tint(t.bg, color, .16),
      }));
      paint(column, ':scope > text', { fill: color, 'font-weight': 600 });
      paint(column, '[data-role="node"] rect', { fill: t.bg, stroke: t.rule });
    });
  }
  if (kind === 'quadrantchart') {
    const regions = [...root.querySelectorAll('rect.quadrant-region')];
    regions.forEach((region, i) => attrs(region, { fill: tint(t.bg, t.color(i), .09) }));
    sharedFrame(root, regions, regions.map(rectBounds), t, id);
    paint(root, '.quadrant-border', { fill: 'none', stroke: 'none' });
    paint(root, '.quadrant-divider', { stroke: t.border, 'stroke-dasharray': '4 4' });
    paint(root, '.quadrant-point-label', { stroke: t.bg, 'stroke-width': 2 });
  }
  if (kind === 'timeline') {
    paint(root, '.timeline-period-pill', { ...card, fill: t.bg });
    paint(root, '.timeline-event-card', { ...card, fill: t.paper });
    paint(root, '.timeline-period-text', { fill: t.key, 'font-weight': 600 });
  }
  if (kind === 'journey') {
    paint(root, '.journey-section-label-band', { fill: 'none' });
    root.querySelectorAll('.journey-section-bg').forEach((band, i) => {
      attrs(band, { fill: tint(t.bg, t.color(i), .13), stroke: t.rule });
    });
  }
  if (kind === 'gantt') gantt(root, t);
  if (kind === 'packet') {
    root.querySelectorAll('[data-field-id] rect').forEach((field, i) => {
      attrs(field, { fill: tint(t.bg, t.color(i), .15), stroke: t.rule });
    });
  }
  paint(root, 'rect[data-id^="actor:"], .requirement-node > rect, .element-node > rect', card);
  paint(root, '.lifeline', { stroke: t.border });
  paint(root, '.message > text, .requirement-node [data-role="attribute"]', { fill: t.secondary });
  if (kind === 'ishikawa') paint(root, '[data-role="node"] > rect', card);
}

const painters = {
  railroad, swimlane: lanesAndUseCases, usecase: lanesAndUseCases, flowchart: lanesAndUseCases,
  treeview: tree, wardley, venn, info: versionInfo,
  architecture: cards, block: cards, erdiagram: cards, treemap, xychart: xyChart,
};

/**
 * 根据声明选择图表专用的 SVG 修饰逻辑，原地调整配色与细节。检测到作者的样式指令时跳过。
 * @param {SVGSVGElement} root 当前图表。
 * @param {string} header 从图表声明开始的源码，需包含后续可能出现的样式指令。
 * @param {object} colors 编辑器主题色。
 * @param {string} style 图表风格标识。
 * @param {boolean} dark 是否使用深色主题。
 * @param {string} id 当前图表的标识，供裁切路径等引用使用。
 */
export function paintDiagram(root, header, colors, style, dark, id) {
  const kind = header.match(CUSTOM_DIAGRAM)?.[1]?.toLowerCase().split('-')[0];
  if (!kind || /^\s*(?:style|classDef|linkStyle)\s/im.test(header)) return;
  const theme = diagramTheme(colors, style, dark);
  if (painters[kind]) painters[kind](root, theme, id);
  else if (theme.moki) mokiDetails(root, theme, kind, id);
  if (!theme.moki) paintPresetDetails(root, theme, kind);
}
