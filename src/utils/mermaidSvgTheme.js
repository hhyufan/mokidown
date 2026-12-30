import { tint } from './mermaidColors';
import { drawingPreset } from './mermaidPresets';

/**
 * 把最终调色板转换为 SVG 各图元共享的样式。Crisp 等不完整配色也能推导边框、辅助文字和分隔线颜色。
 * @param {Object} colors 至少包含纸色 bg 和前景色 fg。
 * @param {string} style 当前绘图风格，决定线宽、圆角和高对比度处理。
 * @param {boolean} dark 是否采用深色系列色。
 * @returns {Object} 包含颜色、几何参数及按序号取色的函数。高对比模式下 color 使用统一强调色，series 仍区分数据系列。
 */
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
    /** 按数据序列调整图形的填充与描边。 */
    series: index => standard ? preset.series[index % preset.series.length] : (index === 0 ? key : tint(key, series[index % series.length], .84)),
    /** 根据序列位置选择图表颜色。 */
    color: (index) => index === 0 || contrast ? key : standard ? preset.series[index % preset.series.length]
      : tint(key, series[index % series.length], moki ? .92 : .55),
    stroke: preset?.stroke ?? 1.4,
    line: contrast ? fg : tint(line, ink, .35),
    rule: contrast ? fg : tint(paper, ink, .22),
    secondary: contrast ? fg : tint(ink, bg, .17),
    highlight: moki ? tint(key, dark ? '#59edcf' : '#00795f', .85) : standard ? preset.series[1] : key,
  };
}

/** 原地设置 SVG 属性。渲染器省略可选图元时，允许 element 为空。 */
export function attrs(element, properties) {
  if (!element) return;
  for (const [key, value] of Object.entries(properties)) element.setAttribute(key, value);
}

/** 对当前 SVG 根节点内匹配选择器的所有后代批量设置属性。 */
export function paint(root, selector, properties) {
  for (const element of root.querySelectorAll(selector)) attrs(element, properties);
}

/** 在根节点所属的文档和 SVG 命名空间创建图元，返回未挂载的节点，插入位置由调用方决定。 */
export function svgMark(root, tag, properties) {
  const mark = root.ownerDocument.createElementNS(root.namespaceURI, tag);
  attrs(mark, properties);
  return mark;
}

/** 直接读取矩形的数字属性，返回局部坐标中的 x、y、width、height，不应用祖先变换或浏览器缩放。 */
export function rectBounds(rect) {
  return Object.fromEntries(['x', 'y', 'width', 'height'].map(k => [k, Number(rect.getAttribute(k))]));
}

/**
 * 在 SVG 尚未挂载时估算图元范围。手绘与印刷风格常用绝对坐标排线代替矩形。
 * @param {SVGElement} mark 矩形或由绝对 M、L、C、Q、Z 指令组成的路径。
 * @returns {Object|null} 矩形属性或包含控制点的坐标包围框。路径指令不支持或范围退化时返回 null。
 */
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

/**
 * 合并相邻色块的外轮廓。仅将面板节点移入裁剪组，允许坐标轴、箭头与文字超出边框。
 * @param {SVGSVGElement} root 当前图表根节点。
 * @param {SVGElement[]} panels 需要共用轮廓的实际图元，首项决定裁剪组的插入位置。
 * @param {Object[]} bounds 同一坐标系下的矩形范围。
 * @param {Object} t 图表主题，提供圆角和描边。
 * @param {string} [id] 裁剪路径的唯一前缀，默认使用根节点 ID。缺少 ID 或范围无效时跳过。
 */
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

/**
 * 重建 C4、ER 和架构图卡片的标题底色路径，使上方两角与外框一致，保留原有文字基线及连线端口。
 * @param {SVGRectElement} frame 卡片外框。
 * @param {SVGPathElement} band 标题色带，从首个绝对纵向指令读取下边界，缺失时不改写。
 * @param {number} radius 期望圆角，受半宽和标题高度限制。
 * @param {Object} attributes 需要同时应用到色带的 SVG 属性。
 */
export function roundBand(frame, band, radius, attributes) {
  const bottom = band?.getAttribute('d')?.match(/V([\d.]+)/)?.[1];
  if (!frame || !bottom) return;
  const x = Number(frame.getAttribute('x')), y = Number(frame.getAttribute('y'));
  const right = x + Number(frame.getAttribute('width'));
  const r = Math.min(radius, (right - x) / 2, Number(bottom) - y);
  attrs(band, { ...attributes,
    d: `M${x},${bottom}V${y + r}Q${x},${y} ${x + r},${y}H${right - r}Q${right},${y} ${right},${y + r}V${bottom}Z` });
}
