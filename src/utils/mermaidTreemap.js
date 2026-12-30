import { tint } from './mermaidColors';
import { attrs, markBounds, sharedFrame, svgMark } from './mermaidSvgTheme';

/** 定位矩形树图标签并配置字号、颜色与对齐方式。 */
function place(text, x, y, size, color, anchor, weight, moki) {
  // 预排版的文字片段使用绝对基线，移动父元素时也要同步更新。
  text.replaceChildren(text.textContent);
  for (const attr of ['dy', 'textLength', 'lengthAdjust', 'data-font-metrics', 'stroke']) text.removeAttribute(attr);
  attrs(text, { x, y, 'dominant-baseline': 'central', 'text-anchor': anchor, fill: color,
    'font-weight': weight, 'font-size': size, 'font-style': 'normal' });
  if (moki) text.style.fontFamily = 'var(--font-app, system-ui, sans-serif)';
  text.style.fontVariantNumeric = 'tabular-nums';
}

/** 按可用矩形空间排布分组和叶子文本。 */
function layoutLabels(group, box, leaf, color, t, official) {
  const [name, value] = group.querySelectorAll(':scope > text');
  if (!name || !value || group.querySelector('text a, text br')) return;
  const { x, y, width, height } = box;
  // 狭小或拥挤的单元格沿用渲染器已测量和换行的文本。
  if (name.querySelectorAll('tspan').length > 1 || height < 52) return;
  const titleChars = [...name.textContent].length, digits = [...value.textContent].length;
  if (leaf) {
    const titleSize = Math.min(t.moki ? 18 : 16, (width - 16) / titleChars, height / 4);
    const numberSize = Math.min(t.moki ? 27 : 22, (width - 16) / digits, height / 3);
    if (titleSize < 12 || numberSize < 14) return;
    const mid = y + height / 2;
    const gap = Math.min(6, height * .07);
    place(name, x + width / 2, mid - numberSize / 2 - gap, titleSize, t.ink, 'middle', 500, t.moki);
    place(value, x + width / 2, mid + titleSize / 2 + gap, numberSize, color, 'middle', 600, t.moki);
  } else {
    const header = group.querySelector('.treemapSectionHeader');
    const h = official ? Number(header?.getAttribute('height')) : Number(value.getAttribute('y')) - y + 14;
    if (!h || h < 20 || width < titleChars * 16 + digits * 14 + 54) return;
    const mid = y + h / 2;
    name.before(svgMark(group, 'rect', { x: x + 13, y: mid - 7, width: 3, height: 14, rx: 1.5, fill: color }));
    place(name, x + 24, mid, official ? 13 : 16, t.ink, 'start', 600, t.moki);
    place(value, x + width - 14, mid, official ? 12 : 15, t.secondary, 'end', 500, t.moki);
  }
}

/**
 * 兼容两种渲染器的矩形树图结构，按分组继承色相、按叶节点顺序区分色调。
 * 从 SVG 属性读取布局，离屏导出也能计算整图裁切边界。
 * @param {SVGSVGElement} root 待修饰的图表。
 * @param {object} t 当前图表主题。
 * @param {string} id 当前图表的标识，用于隔离裁切路径。
 */
export function treemap(root, t, id) {
  const official = root.classList.contains('mermaid-treemap');
  const marks = root.querySelectorAll(official ? 'rect.treemapSection, rect.treemapLeaf' : '[data-id^="cell:"]');
  const panels = [], bounds = [];
  const families = new Map();
  const roots = [...marks].filter(mark => official ? !mark.getAttribute('data-id')?.includes('/')
    : !mark.parentElement.hasAttribute('data-parent'));
  let next = 0;
  for (const mark of marks) {
    const group = mark.parentElement;
    const box = markBounds(mark);
    if (!box) continue;
    const path = group.getAttribute('data-id');
    const leaf = official ? mark.classList.contains('treemapLeaf') : group.getAttribute('data-role') === 'node';
    const parent = official ? path.slice(0, Math.max(0, path.lastIndexOf('/'))) : group.getAttribute('data-parent');
    const outer = !parent;
    const singleRoot = outer && roots.length === 1;
    const family = families.get(parent) ?? { color: singleRoot ? t.key : t.color(next++), count: 0 };
    // 唯一的根节点表示整图，下一层的每个分区应有独立色相。
    if (!leaf && !singleRoot) families.set(path, family);
    const shade = leaf ? family.count++ % 3 : 0;
    const color = t.moki && shade ? tint(family.color, t.color(3 + shade - 1), .34) : family.color;
    if (outer || official) {
      panels.push(group);
      bounds.push(box);
    }
    const amount = leaf ? .13 + shade * .065 : .055;
    const fill = t.contrast ? t.bg : tint(t.bg, color, amount);
    if (mark.localName === 'rect') {
      // 手绘风格附带保留旧圆角的填充轮廓。移除它，让相邻单元格只留一条直线。
      const outline = mark.nextElementSibling;
      if (t.style === 'freehand' && outline?.localName === 'path' && outline.getAttribute('stroke') === 'none') {
        outline.remove();
        mark.style.removeProperty('stroke');
      }
      // 让编辑器底色透过各层，避免嵌套时反复叠加灰色纸张背景。
      const wash = t.moki && t.dark ? tint(color, family.color === t.key ? '#527bfa' : '#109f9b', .55) : color;
      attrs(mark, { rx: 0, ry: 0, stroke: t.contrast ? t.ink : leaf ? t.bg : t.border,
        'stroke-opacity': t.contrast ? 1 : leaf ? .62 : .46, 'stroke-width': leaf ? 1.5 : 1,
        fill: t.contrast ? fill : outer && !leaf ? 'none' : wash,
        'fill-opacity': t.contrast ? 1 : leaf ? (t.dark ? .35 : .15) + shade * .065 : .045 });
    } else if (mark.getAttribute('fill') === 'none') {
      // 嵌套排线反复叠加后接近实色，需降低不透明度。
      attrs(mark, { stroke: color, 'stroke-opacity': leaf ? .32 : .08 });
    } else if (mark.getAttribute('fill')?.startsWith('#')) {
      // 水彩风格用不透明的不规则多边形模拟晕染。
      attrs(mark, { fill });
    }
    layoutLabels(group, box, leaf, color, t, official);
  }
  sharedFrame(root, panels, bounds, t, id);
}
