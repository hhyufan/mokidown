import { commitDecoration, commitIcon } from './mermaidCommitLabels';
import { attrs, markBounds, svgMark } from './mermaidSvgTheme';

/**
 * 甘特图用首个冒号分隔任务名和排期。仅在已知提交前缀后有任务名、另有非时刻分隔符时转义前缀冒号。
 * @param {string} source 甘特图源码。
 * @param {string} [escapedColon] 绘制时使用 Mermaid 实体，语言服务可传入等长字符以保留源码偏移。
 * @returns {string} 仅替换任务名前缀分隔符的源码。
 */
export function prepareGantt(source, escapedColon = '#58;') {
  return source.replace(/^([ \t]*)([a-z][\w-]*)(\([^()\r\n]+\))?(!?):([^\r\n]*)/gim,
    (line, indent, type, scope = '', breaking, rest) => {
      if (!commitDecoration(type) || !/\S/.test(rest.split(':')[0]) || !/(?<!\d):|:(?!\d)/.test(rest)) return line;
      return indent + type + scope + breaking + escapedColon + rest;
    });
}

/** 识别任务标题前缀并按明暗主题设置标识。 */
function prefix(text, dark) {
  const match = /^(?:\[([a-z][\w-]*)(?:\([^()]+\))?!?\]|([a-z][\w-]*)(?:\([^()]+\))?!?[:：])\s*(?=\S)/i.exec(text);
  return match && commitDecoration(match[1] || match[2], dark);
}

/** 在甘特条对应位置绘制任务标记。 */
function barIcon(bar, decoration, theme) {
  const box = markBounds(bar);
  if (!box) return;
  const { x, y, width, height } = box;
  const milestone = bar.getAttribute('data-role') === 'milestone';
  const size = Math.min(milestone ? 12 : 15, width - 4, height - 4);
  // 短任务保留文字旁的图标和配色，不为容纳图标而拉长排期。
  if (size < 9) return;
  const cx = x + (milestone ? width / 2 : Math.min(12, width / 2));
  const cy = y + height / 2;
  const ink = milestone || theme.contrast ? theme.bg : decoration.ink;
  const icon = commitIcon(bar.ownerDocument, { ...decoration, ink }, cx - size / 2, cy - size / 2, size);
  attrs(icon, { class: 'gantt-bar-icon', 'pointer-events': 'none' });
  // 用小圆遮住图标背后的排线，同时保留任务条的边框。
  if (bar.localName === 'path' && bar.getAttribute('fill') === 'none') {
    icon.prepend(svgMark(bar, 'circle', { cx, cy, r: size / 2 + 1, fill: milestone ? decoration.ink : theme.bg }));
  }
  bar.after(icon);
}

/**
 * 根据任务标签上的提交前缀添加图标，必要时向左扩展视口。
 * 按语义角色同时识别矩形和手绘路径。标签与任务标记数量不一致时只修饰标签，避免跨行错配。
 * @returns {Map<SVGElement, string>} 匹配成功的任务条或里程碑及其前缀颜色。
 */
export function ganttPrefixes(root, theme) {
  const labels = root.querySelectorAll('.gantt-task-label');
  const bars = root.querySelectorAll('[data-role="task"], [data-role="milestone"]');
  const colors = new Map();
  let gutter = 0;
  labels.forEach((label, index) => {
    const fragment = label.querySelector(':scope > tspan:only-child[text-anchor="middle"]');
    if (fragment && label.getAttribute('text-anchor') === 'start') {
      attrs(fragment, { x: label.getAttribute('x'), 'text-anchor': 'start' });
    }
    const decoration = prefix(label.textContent, theme.dark);
    if (!decoration) return;
    const x = Number(label.getAttribute('x')), y = Number(label.getAttribute('y'));
    const size = 14;
    gutter = Math.max(gutter, size + 8 - x);
    label.before(commitIcon(root.ownerDocument, decoration, x - size - 4, y - size / 2, size));
    attrs(label, { 'data-commit-prefix': decoration.alias });
    if (labels.length !== bars.length) return;
    const bar = bars[index];
    colors.set(bar, decoration.ink);
    attrs(bar, { 'data-commit-prefix': decoration.alias });
    barIcon(bar, decoration, theme);
    if (bar.getAttribute('data-role') === 'milestone') {
      const hatch = bar.getAttribute('fill') === 'none';
      attrs(bar, { fill: hatch ? 'none' : decoration.ink, stroke: decoration.ink, 'fill-opacity': 1 });
    }
  });
  if (gutter > 0) {
    const [x, y, width, height] = root.getAttribute('viewBox').split(/\s+/).map(Number);
    attrs(root, { viewBox: [x - gutter, y, width + gutter, height].join(' '), width: width + gutter });
  }
  return colors;
}
