import { commitDecoration, commitIcon } from './mermaidCommitLabels';
import { attrs, markBounds, svgMark } from './mermaidSvgTheme';

// Mermaid reserves the first colon for the schedule. Escape only a known
// prefix in the label, keeping date formats, clock times and data untouched.
export function prepareGantt(source, escapedColon = '#58;') {
  return source.replace(/^([ \t]*)([a-z][\w-]*)(\([^()\r\n]+\))?(!?):([^\r\n]*)/gim,
    (line, indent, type, scope = '', breaking, rest) => {
      if (!commitDecoration(type) || !/\S/.test(rest.split(':')[0]) || !/(?<!\d):|:(?!\d)/.test(rest)) return line;
      return indent + type + scope + breaking + escapedColon + rest;
    });
}

function prefix(text, dark) {
  const match = /^(?:\[([a-z][\w-]*)(?:\([^()]+\))?!?\]|([a-z][\w-]*)(?:\([^()]+\))?!?[:：])\s*(?=\S)/i.exec(text);
  return match && commitDecoration(match[1] || match[2], dark);
}

function barIcon(bar, decoration, theme) {
  const box = markBounds(bar);
  if (!box) return;
  const { x, y, width, height } = box;
  const milestone = bar.getAttribute('data-role') === 'milestone';
  const size = Math.min(milestone ? 12 : 15, width - 4, height - 4);
  // Very short tasks retain the label icon and color without widening the date range.
  if (size < 9) return;
  const cx = x + (milestone ? width / 2 : Math.min(12, width / 2));
  const cy = y + height / 2;
  const ink = milestone || theme.contrast ? theme.bg : decoration.ink;
  const icon = commitIcon(bar.ownerDocument, { ...decoration, ink }, cx - size / 2, cy - size / 2, size);
  attrs(icon, { class: 'gantt-bar-icon', 'pointer-events': 'none' });
  // Let the icon interrupt the hatch without hiding the task outline.
  if (bar.localName === 'path' && bar.getAttribute('fill') === 'none') {
    icon.prepend(svgMark(bar, 'circle', { cx, cy, r: size / 2 + 1, fill: milestone ? decoration.ink : theme.bg }));
  }
  bar.after(icon);
}

// The renderer emits one label per row and a parallel series of task marks.
// Hand-drawn styles use paths instead of rectangles, including for milestones.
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
