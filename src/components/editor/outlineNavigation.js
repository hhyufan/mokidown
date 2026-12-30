/** 提取大纲定位标签。 */
function labelOf(element) {
  if (!element.matches('li')) return element.textContent;
  const label = listLabel(element);
  if (label) return label.textContent;
  return [...element.childNodes]
    .filter((node) => !node.matches?.('ol, ul, .md-preview__fold, input'))
    .map((node) => node.textContent)
    .join('');
}

/** 构造列表项目的定位文本。 */
function listLabel(element) {
  return element.querySelector(':scope > p:first-of-type, :scope > .md-preview__task-label');
}

/** 定位大纲跳转后要高亮的元素。列表项优先突出自身标签，避免连同子列表一起高亮。 */
export function outlineHighlightTarget(element) {
  return element?.matches('li') ? listLabel(element) ?? element : element;
}

/** 统一定位用的文本格式。 */
const normalize = (value) => (value || '').replace(/\s+/g, ' ').trim();
const omittedContainers = '.milkdown-code-block, .knowledge-tree, pre';

/** 按源码行定位标题或列表项，缺少行号映射时再匹配文字。忽略代码块和知识树内部的同名内容。 */
export function findOutlineDomTarget(root, { line, level, text, type }) {
  if (!root) return null;
  const selector = type === 'heading'
    ? (Number.isInteger(level) && level >= 1 && level <= 6 ? `h${level}` : 'h1,h2,h3,h4,h5,h6')
    : type === 'list-ordered' ? 'ol > li' : 'ul > li';
  if (Number.isSafeInteger(line) && line > 0) {
    const exact = root.querySelector(`:is(${selector})[data-outline-line="${line}"]`);
    if (exact && !exact.closest(omittedContainers)) return exact;
  }
  const label = normalize(text);
  if (!label) return null;
  const elements = [...root.querySelectorAll(selector)].filter((element) =>
    !element.closest(omittedContainers),
  );
  return elements.find((element) => normalize(labelOf(element)) === label)
    ?? elements.find((element) => normalize(labelOf(element)).startsWith(label))
    ?? null;
}
