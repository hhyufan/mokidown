import { normalizeTextColor } from './color';

/** 判断语法树节点是否包含目标样式类。 */
function hasClass(node, target) {
  const value = node?.properties?.className ?? node?.properties?.class;
  if (Array.isArray(value)) return value.includes(target);
  if (typeof value === 'string') return value.split(/\s+/).includes(target);
  return false;
}

/** 从内联样式提取文字颜色。 */
function colorFromStyle(style) {
  if (typeof style !== 'string' || !style) return null;
  let dye = null;
  let fallback = null;
  for (const part of style.split(';')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (prop === '--moki-color') dye = normalizeTextColor(val, true);
    else if (prop === 'color') fallback = normalizeTextColor(val, true);
  }
  return dye || fallback;
}

/** 读取节点显式声明的前景色。 */
function textColorOf(node) {
  if (node?.type !== 'element' || node.tagName !== 'span') return null;
  const props = node.properties || {};
  const dataColor = props.dataMokiColor ?? props['data-moki-color'];
  if (!dataColor && !hasClass(node, 'moki-text-color')) return null;
  return normalizeTextColor(dataColor || '', true) || colorFromStyle(props.style);
}

/** 区分行内代码与块级代码内容。 */
function isInlineCode(node) {
  return node?.type === 'element' && node.tagName === 'code';
}

/** 识别不影响颜色边界的空白文本。 */
function isEmptyText(node) {
  return node?.type === 'text' && !node.value;
}

/** 复制元素并保留其样式属性。 */
function cloneElement(node, children) {
  const props = node.properties ? { ...node.properties } : {};
  if (Array.isArray(props.className)) props.className = [...props.className];
  return {
    type: 'element',
    tagName: node.tagName,
    properties: props,
    children,
  };
}

/** 递归检查子树是否设置文字颜色。 */
function containsTextColor(node) {
  if (textColorOf(node)) return true;
  if (!Array.isArray(node?.children)) return false;
  return node.children.some(containsTextColor);
}

/** 为跨越代码边界的着色内容建立衔接元素。 */
function makeBridge(edge, color) {
  return {
    type: 'element',
    tagName: 'span',
    properties: {
      className: ['moki-code-dye-bridge', `moki-code-dye-bridge--${edge}`],
      ariaHidden: 'true',
      style: `--moki-color:${color}`,
    },
    children: [],
  };
}

/** 跳过前导空白找到首个有效节点。 */
function firstMeaningful(children) {
  return children.find((child) => !isEmptyText(child)) || null;
}

/** 跳过尾部空白找到最后一个有效节点。 */
function lastMeaningful(children) {
  for (let i = children.length - 1; i >= 0; i -= 1) {
    if (!isEmptyText(children[i])) return children[i];
  }
  return null;
}

/** 按颜色边界重组行内代码的子节点。 */
function transformChildren(rawChildren) {
  if (!Array.isArray(rawChildren) || !rawChildren.length) return rawChildren;

  // 递归调整嵌套次序，让行内 code 包住染色 span，与 Milkdown 的结构保持一致。
  const unwrapped = [];
  for (const child of rawChildren) {
    if (child?.type === 'element' && child.tagName === 'pre') {
      unwrapped.push(child);
      continue;
    }
    if (Array.isArray(child?.children)) {
      child.children = transformChildren(child.children);
    }
    if (textColorOf(child) && Array.isArray(child.children) && child.children.some(isInlineCode)) {
      let buffer = [];
      /** 将累积的非空内容写入结果并重置缓冲。 */
      const flush = () => {
        if (buffer.length && buffer.some((item) => !isEmptyText(item))) {
          unwrapped.push(cloneElement(child, buffer));
        }
        buffer = [];
      };
      for (const grand of child.children) {
        if (isInlineCode(grand)) {
          flush();
          unwrapped.push(cloneElement(grand, [cloneElement(child, grand.children || [])]));
        } else {
          buffer.push(grand);
        }
      }
      flush();
    } else {
      unwrapped.push(child);
    }
  }

  // 相邻代码节点中任一段带有染色时合并，修复局部染色序列化后留下的断点。
  const merged = [];
  for (const node of unwrapped) {
    if (isEmptyText(node)) continue;
    const prev = merged.at(-1);
    if (
      isInlineCode(prev) &&
      isInlineCode(node) &&
      (containsTextColor(prev) || containsTextColor(node))
    ) {
      prev.children = [...(prev.children || []), ...(node.children || [])];
      continue;
    }
    merged.push(node);
  }

  // 代码边界两侧颜色一致时，用装饰元素补齐内外间距处的背景。
  for (let i = 0; i < merged.length; i += 1) {
    const node = merged[i];
    if (!isInlineCode(node) || !Array.isArray(node.children) || !node.children.length) continue;

    const first = firstMeaningful(node.children);
    const startColor = textColorOf(first);
    if (startColor && startColor === textColorOf(merged[i - 1])) {
      node.children = [makeBridge('start', startColor), ...node.children];
    }

    const last = lastMeaningful(node.children);
    const endColor = textColorOf(last);
    if (endColor && endColor === textColorOf(merged[i + 1])) {
      node.children = [...node.children, makeBridge('end', endColor)];
    }
  }

  return merged;
}

/**
 * 统一只读预览、快照与 Milkdown 中的行内代码染色结构，跳过 pre 代码块。
 * 局部染色的代码仍合并为一段，同色背景跨越代码边缘时补齐内外间距。
 */
export default function rehypeInlineCodeTextColor() {
  return (tree) => {
    if (Array.isArray(tree?.children)) {
      tree.children = transformChildren(tree.children);
    }
  };
}
