import { tint } from './mermaidColors';
import { attrs, diagramTheme, paint, rectBounds, roundBand } from './mermaidSvgTheme';
import { paintPresetDetails } from './mermaidPresetDetails';

// A field with several siblings needs its own port. A single outgoing field
// can instead use the midpoint of the card, including a list of children.
function alignStructure(root) {
  const cards = [];
  for (const box of root.querySelectorAll('.json-box')) {
    const offset = box.getAttribute('transform')?.match(/^translate\(([\d.]+),([\d.]+)\)$/);
    const rect = box.querySelector('.json-box-outline');
    if (!offset || !rect) return;
    cards.push({ box, ...rectBounds(rect), x: +offset[1], y: +offset[2], ports: [...box.querySelectorAll('.json-port')] });
  }
  if (cards.length < 2) return;
  const edges = [];
  const near = (a, b) => Math.abs(a - b) < .05;
  for (const edge of root.querySelectorAll('.json-edge')) {
    const d = edge.getAttribute('d');
    if (!/^M[\d.,]+(?:L[\d.,]+)+$/.test(d)) return;
    const points = d.slice(1).split('L').map(pair => pair.split(',').map(Number));
    const [x, y] = points[0], [endX, endY] = points.at(-1);
    const from = cards.find(c => near(c.x + c.width, x) && c.ports.some(p => near(c.y + Number(p.getAttribute('cy')), y)));
    const to = cards.find(c => near(c.x, endX) && c.y <= endY && c.y + c.height >= endY);
    if (!from || !to) return;
    edges.push({ edge, from, to, x, y, endX, turn: points[1][0] });
  }
  const chain = edges.length === cards.length - 1 && new Set(edges.map(e => e.from)).size === edges.length;
  if (chain) {
    const [left, top, width, height] = root.getAttribute('viewBox').split(/\s+/).map(Number);
    const first = Math.min(...cards.map(c => c.y));
    const last = Math.max(...cards.map(c => c.y + c.height));
    const tallest = Math.max(...cards.map(c => c.height));
    attrs(root, { viewBox: [left, top, width, height - (last - first) + tallest].join(' ') });
    for (const c of cards) {
      c.y = first + (tallest - c.height) / 2;
      attrs(c.box, { transform: `translate(${c.x},${c.y})` });
    }
  }
  for (const { edge, from, to, x, y, endX, turn } of edges) {
    const single = from.ports.length === 1;
    if (single) attrs(from.ports[0], { cy: from.height / 2 });
    const start = single ? from.y + from.height / 2 : y;
    const end = to.y + to.height / 2;
    const via = turn === endX ? (x + endX) / 2 : turn;
    const bend = near(start, end) ? '' : `H${via}V${end}`;
    attrs(edge, { d: `M${x},${start}${bend}H${endX}` });
  }
}

export function paintStructure(root, colors, style, dark) {
  alignStructure(root);
  const theme = diagramTheme(colors, style, dark);
  const { bg, ink, key, paper, radius, border, stroke, contrast } = theme;
  const fill = contrast ? bg : tint(bg, paper, .62);
  const header = contrast ? bg : tint(paper, key, .1);
  for (const box of root.querySelectorAll('.json-box')) {
    const outline = box.querySelector('.json-box-outline');
    if (!outline) continue;
    const width = Number(outline.getAttribute('width'));
    const r = Math.min(radius, width / 2, Number(outline.getAttribute('height')) / 2);
    outline.removeAttribute('filter');
    attrs(outline, { fill, stroke: border, 'stroke-width': stroke, rx: r, ry: r });
    // The header background is a separate path with the fallback theme's
    // corners baked in. Reuse its measured baseline, matching the new frame.
    const band = box.querySelector('.json-header-bkg');
    const height = Number(band?.getAttribute('d')?.match(/^M[\d.]+,([\d.]+)/)?.[1]);
    if (height) {
      const inset = stroke / 2;
      attrs(band, { fill: header,
        d: `M${inset},${height} V${r} Q${inset},${inset} ${r},${inset} H${width - r} Q${width - inset},${inset} ${width - inset},${r} V${height} Z` });
    } else attrs(band, { fill: header });
  }
  paint(root, '.json-edge', { stroke: theme.line, 'stroke-width': stroke });
  paint(root, '.json-header-rule', { stroke: border });
  paint(root, '.json-row-separator', { stroke: theme.rule });
  paint(root, '.json-port', { fill: bg, stroke: key });
  paint(root, '.json-header, .json-value', { fill: ink });
  paint(root, '.json-key', { fill: key, 'font-weight': 550 });
  paint(root, '.json-summary, .json-null', { fill: theme.secondary });
  paint(root, '.json-boolean, .json-number', { fill: theme.highlight, 'font-weight': 600 });
  paintPresetDetails(root, theme, 'structure');
}

function alignRelations(root) {
  const labels = new Map([...root.querySelectorAll('.edge-label')].map(l => [l.getAttribute('data-edge-id'), l]));
  const links = [...root.querySelectorAll('polyline.edge, path.edge')].map(edge => {
    const route = edge.getAttribute('points') || edge.getAttribute('d') || '';
    const points = [...route.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(([, x, y]) => [+x, +y]);
    return { edge, points, label: labels.get(edge.getAttribute('data-id')) };
  });
  // C4 lays out a row by its top edge. Align the centers for unequal card
  // heights only when every endpoint belongs to that same unobstructed row.
  const centers = new Map();
  let row = !root.querySelector('.c4-boundary');
  for (const { edge, points } of links) {
    if (points.length < 2 || edge.getAttribute('stroke-opacity') === '0') row = false;
    for (const [attr, point] of [['data-from', points[0]], ['data-to', points.at(-1)]]) {
      if (!point) continue;
      const node = edge.getAttribute(attr);
      if (centers.has(node) && centers.get(node) !== point[1]) row = false;
      centers.set(node, point[1]);
    }
  }
  if (!links.length) return;
  const mid = Math.max(...centers.values());
  const span = mid - Math.min(...centers.values());
  const nodes = [...root.querySelectorAll('.node[data-c4-kind]')];
  row = row && span > 0 && span <= 20 && nodes.length === centers.size
    && nodes.every(n => centers.has(n.getAttribute('data-id')) && !n.hasAttribute('transform'))
    && links.every(({ points }) => {
      const start = points[0][0], end = points.at(-1)[0];
      return Math.abs(start - end) > 24 && points.every(([x, y]) =>
        Math.abs(y - mid) <= 20 && x >= Math.min(start, end) && x <= Math.max(start, end));
    });
  if (row) {
    for (const node of nodes) {
      const dy = mid - centers.get(node.getAttribute('data-id'));
      if (dy) attrs(node, { transform: `translate(0,${dy})` });
    }
  }
  for (const { edge, points, label } of links) {
    if (points.length < 2) continue;
    const [x1, y1] = points[0], [x2, y2] = points.at(-1);
    if (row) {
      attrs(edge, edge.localName === 'polyline' ? { points: `${x1},${mid} ${x2},${mid}` }
        : { d: `M${x1},${mid}H${x2}` });
    }
    const rect = label?.querySelector('rect');
    if (!rect || label.hasAttribute('transform')) continue;
    const { x, y, width, height } = rectBounds(rect);
    const cx = (x1 + x2) / 2, cy = row ? mid : (y1 + y2) / 2;
    const horizontal = Math.abs(x2 - x1) >= width + 16 && points.every(([, py]) => Math.abs(py - cy) < height / 2);
    const vertical = Math.abs(y2 - y1) >= height + 16 && points.every(([px]) => Math.abs(px - cx) < width / 2);
    if (horizontal || vertical) {
      const dx = cx - x - width / 2, dy = cy - y - height / 2;
      if (Math.abs(dx) > .01 || Math.abs(dy) > .01) attrs(label, { transform: `translate(${dx},${dy})` });
    }
  }
}

function nodeColor(kind, theme, dark) {
  if (!theme.moki) {
    if (/person/i.test(kind)) return theme.color(1);
    if (/database|db/i.test(kind)) return theme.color(2);
    if (/queue/i.test(kind)) return theme.color(3);
    return theme.key;
  }
  if (/person/i.test(kind)) return tint(theme.key, dark ? '#cfacff' : '#7652bc', .8);
  if (/database|db/i.test(kind)) return theme.highlight;
  if (/queue/i.test(kind)) return tint(theme.key, dark ? '#ffcc85' : '#9d5300', .9);
  return theme.key;
}

function cylinder(root, node, theme, surface, outline, color) {
  const body = node.querySelector('path[data-id$=":surface"]');
  const rim = node.querySelector('ellipse[data-id$=":database-rim"]');
  const bottom = body?.getAttribute('d')?.match(/L [\d.]+ ([\d.]+) A/);
  if (!bottom || !rim) return;
  const cx = Number(rim.getAttribute('cx')), rx = Number(rim.getAttribute('rx'));
  const oldDepth = Number(rim.getAttribute('ry'));
  const top = Number(rim.getAttribute('cy')) - oldDepth, base = Number(bottom[1]) + oldDepth;
  // Keep the original bounds and attachment points. A wider cylinder needs a
  // deeper ellipse, but the front face must still fit a multiline description.
  const depth = Math.min(12, rx * .12, (base - top) * .125);
  const left = cx - rx, right = cx + rx, y = top + depth, end = base - depth;
  const arc = `A${rx},${depth} 0 0 1`;
  attrs(body, {
    d: `M${left},${y} ${arc} ${right},${y} V${end} ${arc} ${left},${end}Z`,
    fill: surface, stroke: outline,
  });
  attrs(rim, { cy: y, ry: depth, stroke: outline, 'stroke-width': 1.25, fill: tint(surface, color, .14) });
  const type = node.querySelector('text > tspan:nth-child(2)');
  if (type && theme.moki) {
    attrs(type, { 'font-size': 12.5, 'font-weight': 500, fill: tint(theme.ink, color, .55) });
    type.removeAttribute('textLength');
    type.removeAttribute('lengthAdjust');
  }
}

export function paintC4(root, source, colors, style, dark) {
  const theme = diagramTheme(colors, style, dark);
  const { bg, ink, key, border, paper, radius, stroke, contrast } = theme;
  // Keep author-defined node and relation styles. Hand-drawn paths, hatch
  // patterns and trace geometry belong to the drawing engine.
  const custom = new Set(Array.from(source.matchAll(/\bUpdateElementStyle\(\s*["']?([^"',\s)]+)/gi), (m) => m[1]));
  const tagged = /\bAddElementTag\s*\(/i.test(source);
  for (const node of root.querySelectorAll('.node[data-c4-kind], .c4-shape')) {
    if (tagged || custom.has(node.getAttribute('data-id'))) continue;
    const external = node.getAttribute('data-external') === 'true' || node.classList.contains('c4-external');
    const kind = node.getAttribute('data-c4-macro') || node.getAttribute('class');
    const color = external ? theme.secondary : nodeColor(kind, theme, dark);
    const surface = contrast ? bg : tint(external ? bg : paper, color, external ? .06 : .09);
    const outline = contrast ? ink : tint(bg, color, .66);
    for (const shape of node.querySelectorAll('[data-id$=":surface"], .label-container')) {
      if (shape.getAttribute('fill') === 'none' || shape.getAttribute('fill')?.startsWith('url(')) {
        if (dark) attrs(shape, { stroke: outline });
        continue;
      }
      attrs(shape, { fill: surface, stroke: outline, 'stroke-width': stroke });
      if (external) attrs(shape, { 'stroke-dasharray': '5 3' });
      if (shape.localName !== 'rect') continue;
      const r = /queue/i.test(kind) ? Math.min(6, radius) : radius;
      attrs(shape, { rx: r, ry: r });
      if (theme.moki && node.getAttribute('data-c4-shape') === 'rectangle') {
        const x = Number(shape.getAttribute('x')) + Number(shape.getAttribute('width')) / 2;
        const y = Number(shape.getAttribute('y')) + 6;
        const accent = root.ownerDocument.createElementNS(root.namespaceURI, 'path');
        attrs(accent, { d: `M${x - 13},${y}h26`, stroke: color, 'stroke-width': 3, 'stroke-linecap': 'round' });
        shape.after(accent);
      }
    }
    paint(node, 'text', { fill: ink });
    paint(node, 'text > tspan:first-child, .c4-name', { 'font-weight': 700 });
    paint(node, 'text > tspan:nth-child(2), .c4-type', { fill: color, 'font-weight': 550 });
    paint(node, 'text > tspan:nth-child(n+3)', { fill: theme.secondary });
    if (theme.moki || !theme.preset?.sketch) {
      paint(node, '[data-id$=":person-head"], [data-id$=":person-shoulders"]', { fill: color, stroke: color });
      paint(node, '[data-id$=":database-rim"]', { fill: tint(surface, color, .25), stroke: outline });
      paint(node, '[data-id*=":queue-end:"]', { stroke: outline });
    }
    if (node.getAttribute('data-c4-shape') === 'database' && ['moki', 'crisp', 'status-dashboard'].includes(style)) {
      cylinder(root, node, theme, surface, outline, color);
    }
  }
  for (const group of root.querySelectorAll('.c4-boundary')) {
    const frame = group.querySelector('rect[data-id$=":boundary-frame"]');
    if (frame && !custom.has(group.getAttribute('data-id'))) {
      attrs(frame, { fill: bg, 'fill-opacity': .66, stroke: border, rx: radius, ry: radius });
      roundBand(frame, frame.nextElementSibling, radius, { fill: contrast ? bg : paper, stroke: border });
    }
    paint(group, ':scope > text', { fill: ink });
    paint(group, ':scope > text > tspan + tspan', { fill: key, 'font-weight': 500 });
  }
  if (!/\b(?:UpdateRelStyle|AddRelTag)\s*\(/i.test(source)) {
    alignRelations(root);
    const corner = Math.min(6, radius);
    paint(root, '.edge-label > rect, .edgeLabel > rect', { fill: contrast ? bg : tint(bg, paper, .48),
      stroke: theme.rule, rx: corner, ry: corner });
    paint(root, '.edge-label text, .edgeLabel text', { fill: ink, 'font-weight': 550 });
    paint(root, 'polyline.edge, .c4-rel', { stroke: theme.line, 'stroke-width': stroke });
    paint(root, 'marker polygon, .c4-relation > .marker', { fill: theme.line, stroke: theme.line });
  }
  paint(root, '.c4-legend text', { fill: ink });
  if (!tagged && !custom.size) paintPresetDetails(root, theme, 'c4');
  if (theme.moki || !theme.preset?.sketch) {
    for (const symbol of root.querySelectorAll('.c4-legend > :not(text)')) {
      let label = symbol.nextElementSibling;
      while (label && label.localName !== 'text') label = label.nextElementSibling;
      const color = nodeColor(label?.textContent || '', theme, dark);
      attrs(symbol, { stroke: color, fill: tint(paper, color, .25) });
    }
  }
}
