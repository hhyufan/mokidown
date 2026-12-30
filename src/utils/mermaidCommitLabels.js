import { deleteIconPath } from './deleteIconPath';

const SVG_NS = 'http://www.w3.org/2000/svg';

const commitTypes = {
  delete: [deleteIconPath, '#b33745', '#f4909c', 24],
  feat: ['M6 2v8M2 6h8', '#167447', '#77daa3'],
  fix: ['M8.5 2a2.6 2.6 0 0 0-3.3 3.3L2 8.5 3.5 10l3.2-3.2A2.6 2.6 0 0 0 10 3.5L8 5 7 4z', '#b33745', '#f4909c'],
  docs: ['M3 1.5h4l2 2v7H3zM5 6h2M5 8h2', '#2c64a9', '#90bdff'],
  style: ['M2 9.5 8.5 3 10 4.5 3.5 11 2 11zM7 4.5 8.5 6', '#963a86', '#ef9bda'],
  refactor: ['M2 4h8M8 2l2 2-2 2M10 8H2m2-2L2 8l2 2', '#7645a8', '#cba6f4'],
  perf: ['M6.5 1.5 2.5 7H6l-.5 3.5L9.5 5H6z', '#94610c', '#f0c36c'],
  test: ['M3 6.5l2 2 4-4M2 2h8v8H2z', '#236981', '#85c9e1'],
  build: ['M6 1.5 10 3.7v4.6L6 10.5 2 8.3V3.7zM2 3.7 6 6l4-2.3M6 6v4.5', '#9b4c20', '#f7ad7b'],
  ci: ['M3.4 4a3.5 3.5 0 0 1 6 1M9.4 2.3V5H6.8m1.8 3a3.5 3.5 0 0 1-6-1M2.6 9.7V7h2.6', '#3b59ac', '#9daeff'],
  chore: ['M6 2v2m0 4v2M2 6h2m4 0h2M3.2 3.2l1.4 1.4m2.8 2.8 1.4 1.4m0-5.6L7.4 4.6M4.6 7.4 3.2 8.8M8 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0z', '#586278', '#bbc6dc'],
  revert: ['M4.5 2 2 4.5 4.5 7M2 4.5h5a2.5 2.5 0 0 1 0 5H5', '#a24655', '#f1a0ad'],
  security: ['M6 1.5 10 3v3c0 2-2 3.5-4 4.5C4 9.5 2 8 2 6V3zM4.5 6l1 1L8 4.5', '#9f3952', '#f89eb3'],
  release: ['M2 2h4.5L10 5.5 5.5 10 2 6.5zM4 4h.1', '#326e35', '#a4db8a'],
  wip: ['M4 2.5v7M8 2.5v7', '#766219', '#e1ca70'],
};
const aliases = { bugfix: 'fix', hotfix: 'fix', doc: 'docs', tests: 'test', deps: 'build' };
/** 补全与渲染共同识别的提交类型，包含可直接输入的别名。 */
export const commitPrefixes = [...Object.keys(commitTypes), ...Object.keys(aliases)];
const conventionalCommit = /^([a-z][a-z0-9-]*)(?:(\()([^()\r\n]+)(\)))?(!)?(:)([ \t]*)(\S[\s\S]*)$/i;

/**
 * 忽略大小写并展开别名，按明暗主题选择图标描边色。
 * @returns {{alias: string, path: string, viewSize: number, ink: string}|null} 未识别的类型返回 null。
 */
export function commitDecoration(type, dark) {
  if (!type) return null;
  const name = type.toLowerCase();
  const alias = Object.hasOwn(aliases, name) ? aliases[name] : name;
  if (!Object.hasOwn(commitTypes, alias)) return null;
  const [path, lightInk, darkInk, viewSize = 12] = commitTypes[alias];
  return { alias, path, viewSize, ink: dark ? darkInk : lightInk };
}

/**
 * 在目标 SVG 所属的文档中创建装饰图标，调用方负责插入。
 * @param {Document} doc 目标文档。
 * @param {object} decoration 由 commitDecoration 解析出的图标描述。
 * @param {number} x 左上角横坐标。
 * @param {number} y 左上角纵坐标。
 * @param {number} size 边长，坐标和边长均使用 SVG 用户单位。
 */
export function commitIcon(doc, decoration, x, y, size) {
  const { alias, path, viewSize, ink } = decoration;
  const group = doc.createElementNS(SVG_NS, 'g');
  group.setAttribute('aria-hidden', 'true');
  group.setAttribute('data-commit-icon', alias);
  const icon = doc.createElementNS(SVG_NS, 'path');
  icon.setAttribute('d', path);
  icon.setAttribute('transform', `translate(${x} ${y}) scale(${size / viewSize})`);
  icon.setAttribute('fill', 'none');
  icon.setAttribute('stroke', ink);
  icon.setAttribute('stroke-width', viewSize === 12 ? '1.35' : '2');
  icon.setAttribute('stroke-linecap', 'round');
  icon.setAttribute('stroke-linejoin', 'round');
  group.append(icon);
  return group;
}

/** 按整个标签中的字符区间拆分各文本节点，保留渲染器预先设置的换行和基线。 */
function colorText(label, runs) {
  const doc = label.ownerDocument;
  const walker = doc.createTreeWalker(label, 4); // NodeFilter.SHOW_TEXT
  const nodes = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node);

  let offset = 0;
  for (const node of nodes) {
    const end = offset + node.data.length;
    const fragment = doc.createDocumentFragment();
    for (const { from, to, kind, fill } of runs) {
      if (to <= offset || from >= end) continue;
      const span = doc.createElementNS(SVG_NS, 'tspan');
      span.setAttribute('data-commit-part', kind);
      if (fill) span.setAttribute('fill', fill);
      if (kind === 'type') span.setAttribute('font-weight', '650');
      span.textContent = node.data.slice(Math.max(0, from - offset), Math.min(end, to) - offset);
      fragment.append(span);
    }
    node.replaceWith(fragment);
    offset = end;
  }
}

const labelFontSize = 14;
const labelLineHeight = 18;
const labelPadX = 7;
const labelPadY = 4;
const iconSize = 12;

/** 优先用画布按图表字体测宽。没有画布时按码点估算，避免将代理对计算两次。 */
function textMeasurement(root) {
  const context = globalThis.document?.createElement('canvas').getContext('2d');
  const font = root.style.getPropertyValue('--font').trim() || 'sans-serif';
  if (context) {
    context.font = '500 ' + labelFontSize + 'px ' + font;
    return (text) => context.measureText(text).width;
  }
  return (text) => [...text].reduce((width, char) => width + (
    /\s/u.test(char) ? 0.29 : char.codePointAt(0) < 128 ? 0.58 : 1
  ) * labelFontSize, 0);
}

/** 把徽标四角分别绕 SVG 指定的旋转中心变换后，再扩展全图边界。 */
function includeBadge(bounds, x, y, w, h, transform) {
  const rotation = transform?.match(/^rotate\((-?[\d.]+)[ ,]+(-?[\d.]+)[ ,]+(-?[\d.]+)\)$/);
  const [, degrees = 0, pivotX = 0, pivotY = 0] = rotation?.map(Number) ?? [];
  const cos = Math.cos(degrees * Math.PI / 180);
  const sin = Math.sin(degrees * Math.PI / 180);
  for (const [cx, cy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) {
    const dx = cx - pivotX, dy = cy - pivotY;
    const screenX = pivotX + dx * cos - dy * sin;
    const screenY = pivotY + dx * sin + dy * cos;
    bounds[0] = Math.min(bounds[0], screenX - 4);
    bounds[1] = Math.min(bounds[1], screenY - 4);
    bounds[2] = Math.max(bounds[2], screenX + 4);
    bounds[3] = Math.max(bounds[3], screenY + 4);
  }
}

/**
 * 重新测量 Git 图提交标签和背景框，已知类型另加图标并分段着色。
 * 按原有分行和旋转方式扩展 viewBox，避免较长的提交说明在导出时被裁切。
 * @param {SVGSVGElement} root 渲染器生成的 Git 图，原地修改。
 * @param {boolean} dark 是否使用深色背景上的配色。
 */
export function decorateGitCommitLabels(root, dark) {
  const doc = root.ownerDocument;
  const scopeColor = dark ? '#c3aff9' : '#6544a1';
  const punctuationColor = dark ? '#b0b8cc' : '#606b80';
  const breakingColor = dark ? '#f8a28d' : '#a53e30';
  const measure = textMeasurement(root);
  const space = measure(' ');
  const firstGuide = root.querySelector('.git-branch-line');
  const vertical = firstGuide && firstGuide.getAttribute('y1') !== firstGuide.getAttribute('y2');
  const viewBox = root.getAttribute('viewBox')?.split(/\s+/).map(Number);
  const bounds = viewBox?.length === 4 && viewBox.every(Number.isFinite)
    ? [viewBox[0], viewBox[1], viewBox[0] + viewBox[2], viewBox[1] + viewBox[3]] : null;

  for (const label of root.querySelectorAll('.git-commit-label')) {
    const badge = label.previousElementSibling;
    if (!badge?.classList.contains('git-commit-label-background')) continue;
    const oldX = Number(badge.getAttribute('x'));
    let y = Number(badge.getAttribute('y'));
    const oldWidth = Number(badge.getAttribute('width'));
    if (![oldX, y, oldWidth].every(Number.isFinite) || oldWidth <= 0) continue;

    const match = conventionalCommit.exec(label.textContent);
    const type = match?.[1].toLowerCase();
    const decoration = commitDecoration(type, dark);
    const rows = [...label.querySelectorAll(':scope > tspan[data-text-fragment]')];
    if (!rows.length) rows.push(label);
    const iconSpace = decoration ? iconSize + space : 0;
    const width = Math.max(...rows.map((row) => measure(row.textContent) + 1))
      + 2 * labelPadX + iconSpace;
    const height = labelLineHeight * rows.length + 2 * labelPadY;
    let transform = label.getAttribute('transform');
    let x = transform || label.getAttribute('text-anchor') === 'middle'
      ? oldX + (oldWidth - width) / 2 : oldX;
    // 短编号保持水平。长标签绕提交点下方旋转，绕标签中心旋转会使左端侵入分支线。
    const rotation = transform?.match(/^rotate\(45[ ,]+([\d.]+)[ ,]+([\d.]+)\)$/);
    if (rotation) {
      const cx = Number(rotation[1]);
      x = cx - width / 2;
      y = Number(rotation[2]) - 9;
      if (decoration || width > 82) {
        x = cx - 8;
        transform = `rotate(26 ${cx} ${y})`;
      } else transform = null;
      for (const element of [label, badge]) {
        if (transform) element.setAttribute('transform', transform);
        else element.removeAttribute('transform');
      }
    } else if (!transform) {
      const mark = label.parentElement.querySelector(':scope > circle');
      if (vertical && mark && Math.abs(Number(mark.getAttribute('cy')) - y) < 12) {
        const cx = Number(mark.getAttribute('cx')), gap = Number(mark.getAttribute('r')) + 5;
        y = Number(mark.getAttribute('cy')) - height / 2;
        x = cx === Number(firstGuide.getAttribute('x1')) ? cx - gap - width : cx + gap;
      }
    }
    badge.setAttribute('y', String(y));
    const textX = x + labelPadX + iconSpace;
    badge.setAttribute('x', String(x));
    badge.setAttribute('width', String(width));
    badge.setAttribute('height', String(height));
    label.setAttribute('font-size', String(labelFontSize));
    label.setAttribute('text-anchor', 'start');
    label.removeAttribute('textLength');
    label.removeAttribute('dy');
    rows.forEach((row, index) => {
      row.setAttribute('x', String(textX));
      row.setAttribute('y', String(y + labelPadY + labelFontSize + index * labelLineHeight));
      row.setAttribute('text-anchor', 'start');
      row.removeAttribute('textLength');
    });
    if (bounds) includeBadge(bounds, x, y, width, height, transform);
    if (!decoration) continue;

    const { ink, viewSize } = decoration;
    const segments = [
      ['type', ink], ['punctuation', punctuationColor], ['scope', scopeColor],
      ['punctuation', punctuationColor], ['breaking', breakingColor], ['punctuation', punctuationColor],
      ['spacing'], ['message'],
    ];
    let length = 0;
    const runs = segments.flatMap(([kind, fill], index) => {
      const text = match[index + 1];
      if (!text) return [];
      const from = length;
      length += text.length;
      return [{ from, to: length, kind, fill }];
    });
    colorText(label, runs);
    label.setAttribute('data-commit-prefix', type);

    const iconRight = viewSize === iconSize ? 10.7 : 11;
    const group = commitIcon(doc, decoration, textX - space - iconRight,
      y + labelPadY + (labelLineHeight - iconSize) / 2, iconSize);
    if (transform) group.setAttribute('transform', transform);
    label.before(group);
  }
  if (bounds) {
    const [x, y, right, bottom] = bounds;
    root.setAttribute('viewBox', [x, y, right - x, bottom - y].map((v) => Number(v.toFixed(3))).join(' '));
    root.setAttribute('width', String(right - x));
    root.setAttribute('height', String(bottom - y));
  }
}
