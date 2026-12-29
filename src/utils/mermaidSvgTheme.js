import { tint } from './mermaidColors';
import { drawingPreset } from './mermaidPresets';

// Use the drawing preset's own ink and paper, including partial palettes such
// as Crisp. Muted labels still have to read against the editor's backdrop.
export function diagramTheme(colors, style, dark) {
  const { bg, fg, accent = fg, line = fg } = colors;
  const moki = style === 'moki';
  const contrast = style === 'accessible-high-contrast';
  const ink = moki ? tint(fg, dark ? '#ffffff' : '#102044', .72) : fg;
  const preset = drawingPreset(style, dark);
  const standard = preset && bg === preset.bg && accent === preset.series[0];
  const key = contrast ? fg : standard ? accent : tint(ink, accent, moki ? .74 : .45);
  const paper = colors.surface || tint(bg, ink, .06);
  const border = contrast ? fg : tint(bg, key, preset?.open ? .29 : .54);
  const radius = moki ? 12 : preset?.radius ?? 2;
  const series = dark ? ['#a3beff', '#68e2cf', '#ffbd88', '#cfa7ff', '#f498ba']
    : ['#3964cc', '#007e75', '#ac5408', '#7943c0', '#b13265'];
  return {
    bg, ink, key, paper, border, radius, moki, contrast, dark, preset, style,
    series: index => standard ? preset.series[index % preset.series.length] : (index === 0 ? key : tint(key, series[index % series.length], .84)),
    color: (index) => index === 0 || contrast ? key : standard ? preset.series[index % preset.series.length]
      : tint(key, series[index % series.length], moki ? .92 : .55),
    stroke: preset?.stroke ?? 1.4,
    line: contrast ? fg : tint(line, ink, .35),
    rule: contrast ? fg : tint(paper, ink, .22),
    secondary: contrast ? fg : tint(ink, bg, .17),
    highlight: moki ? tint(key, dark ? '#59edcf' : '#00795f', .85) : standard ? preset.series[1] : key,
  };
}

export function attrs(element, properties) {
  if (!element) return;
  for (const [key, value] of Object.entries(properties)) element.setAttribute(key, value);
}

export function paint(root, selector, properties) {
  for (const element of root.querySelectorAll(selector)) attrs(element, properties);
}

export function svgMark(root, tag, properties) {
  const mark = root.ownerDocument.createElementNS(root.namespaceURI, tag);
  attrs(mark, properties);
  return mark;
}

export function rectBounds(rect) {
  return Object.fromEntries(['x', 'y', 'width', 'height'].map(k => [k, Number(rect.getAttribute(k))]));
}

// Sketch and print presets emit absolute hatch strokes instead of rectangles.
// Use their envelope for placement while the SVG is still detached.
export function markBounds(mark) {
  if (mark.localName === 'rect') return rectBounds(mark);
  const path = mark.getAttribute('d');
  if (!path || /[^MLCQZ\d.,\s-]/.test(path)) return null;
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [, a, b] of path.matchAll(/(-?[\d.]+)[,\s]+(-?[\d.]+)/g)) {
    x = Math.min(x, +a);
    y = Math.min(y, +b);
    right = Math.max(right, +a);
    bottom = Math.max(bottom, +b);
  }
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

// Adjacent cells share one silhouette. Clip only the panels, leaving axes,
// arrows and labels outside the group free to extend beyond the frame.
export function sharedFrame(root, panels, bounds, t, id = root.id) {
  if (!panels.length || !bounds.length || !id) return;
  const x = Math.min(...bounds.map(b => b.x)), y = Math.min(...bounds.map(b => b.y));
  const width = Math.max(...bounds.map(b => b.x + b.width)) - x;
  const height = Math.max(...bounds.map(b => b.y + b.height)) - y;
  if (!(width > 0 && height > 0)) return;
  const frame = { x, y, width, height, rx: Math.min(t.radius || 2, width / 2, height / 2) };
  const clip = svgMark(root, 'clipPath', { id: id + '-panels' });
  clip.append(svgMark(root, 'rect', frame));
  const group = svgMark(root, 'g', { 'clip-path': 'url(#' + clip.id + ')' });
  const outline = svgMark(root, 'rect', { ...frame, class: 'panel-outline', fill: 'none',
    stroke: t.border, 'stroke-width': t.stroke, 'pointer-events': 'none' });
  panels[0].before(clip, group, outline);
  group.append(...panels);
}

// C4, ER and architecture all paint the heading as a path over the frame.
// Match the frame's upper corners without moving the measured label or ports.
export function roundBand(frame, band, radius, attributes) {
  const bottom = band?.getAttribute('d')?.match(/V([\d.]+)/)?.[1];
  if (!frame || !bottom) return;
  const x = Number(frame.getAttribute('x')), y = Number(frame.getAttribute('y'));
  const right = x + Number(frame.getAttribute('width'));
  const r = Math.min(radius, (right - x) / 2, Number(bottom) - y);
  attrs(band, { ...attributes,
    d: `M${x},${bottom}V${y + r}Q${x},${y} ${x + r},${y}H${right - r}Q${right},${y} ${right},${y + r}V${bottom}Z` });
}
