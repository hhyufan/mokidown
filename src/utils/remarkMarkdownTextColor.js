import { formatTextColorHtml, normalizeTextColor } from './color';

const OPEN_SPAN_RE = /^<span(\s+[^>]*)?>$/i;
const CLOSE_SPAN_RE = /^<\/span\s*>$/i;
const ATTR_RE = /([a-zA-Z_:][\w:.-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** 解析文字颜色标记中的 HTML 属性。 */
function parseAttributes(raw = '') {
  const attrs = new Map();
  ATTR_RE.lastIndex = 0;
  let match;
  while ((match = ATTR_RE.exec(raw))) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    attrs.set(name, value);
  }
  return attrs;
}

/** 从样式声明中取得前景色值。 */
function extractColorFromStyle(styleText = '') {
  const declarations = styleText
    .split(';')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (!declarations.length) return { color: null, colorOnly: false };

  let dye = null;
  let fallback = null;
  let colorOnly = true;
  for (const decl of declarations) {
    const colon = decl.indexOf(':');
    if (colon <= 0) {
      colorOnly = false;
      continue;
    }
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const value = decl.slice(colon + 1).trim();
    if (prop === '--moki-color') {
      dye = normalizeTextColor(value, true);
    } else if (prop === 'color') {
      fallback = normalizeTextColor(value, true);
    } else {
      colorOnly = false;
    }
  }
  return { color: dye || fallback, colorOnly };
}

/**
 * 识别应用的染色起始标签和仅声明颜色的普通 span，返回规范化颜色及可选的笔记标记序号。
 * 颜色无效或普通标签还包含其他样式、属性时返回 null，保留原始 HTML。
 */
export function parseTextColorMark(html) {
  if (typeof html !== 'string') return null;
  const trimmed = html.trim();
  const match = OPEN_SPAN_RE.exec(trimmed);
  if (!match) return null;
  const attrs = parseAttributes(match[1] || '');
  const dataColor = attrs.get('data-moki-color');
  const classNames = (attrs.get('class') || '').split(/\s+/).filter(Boolean);
  const styleInfo = extractColorFromStyle(attrs.get('style') || '');
  const noteMarkIndex = attrs.get('data-moki-mark-index') || null;

  if (dataColor || classNames.includes('moki-text-color')) {
    const color = normalizeTextColor(dataColor || '', true) || styleInfo.color;
    return color ? { color, noteMarkIndex } : null;
  }

  // 只转换单纯指定文字颜色的 span，避免丢失自定义 HTML 的其他属性和样式。
  const allowedAttrs = [...attrs.keys()].every((key) => key === 'style');
  if (allowedAttrs && styleInfo.colorOnly && styleInfo.color) {
    return { color: styleInfo.color, noteMarkIndex: null };
  }
  return null;
}

/** 从支持的 span 起始标签中提取文字颜色，未识别时返回 null。 */
export function parseTextColorOpenTag(html) {
  return parseTextColorMark(html)?.color ?? null;
}

/** 判断输入是否是单个 span 起始标签，不要求包含染色属性。 */
export function isSpanOpenTag(html) {
  return typeof html === 'string' && OPEN_SPAN_RE.test(html.trim());
}

/** 判断去掉首尾空白后是否为 span 闭合标签。 */
export function isSpanCloseTag(html) {
  return typeof html === 'string' && CLOSE_SPAN_RE.test(html.trim());
}

/**
 * 在单行 Markdown 中查找包住光标或选区的染色标签，返回颜色和两端标签的行内偏移。
 * 嵌套时保留最后闭合的匹配项，供源码编辑器直接更新或清除已有标记。
 */
export function findEnclosingColorSpan(lineText, startOffset, endOffset = startOffset) {
  if (typeof lineText !== 'string') return null;
  const tagRe = /<\/?span(?:\s+[^>]*)?>/gi;
  const stack = [];
  let best = null;
  let match;
  while ((match = tagRe.exec(lineText))) {
    const raw = match[0];
    const openStart = match.index;
    const openEnd = openStart + raw.length;
    if (isSpanCloseTag(raw)) {
      const opening = stack.pop();
      if (!opening) continue;
      if (opening.color && opening.openStart <= startOffset && endOffset <= openEnd) {
        best = {
          color: opening.color,
          openStart: opening.openStart,
          openEnd: opening.openEnd,
          closeStart: openStart,
          closeEnd: openEnd,
        };
      }
    } else if (isSpanOpenTag(raw)) {
      stack.push({
        color: parseTextColorOpenTag(raw),
        openStart,
        openEnd,
      });
    }
  }
  return best;
}

/** 把成对的颜色标记及其间文字转为着色节点。 */
function transformChildren(children) {
  if (!Array.isArray(children) || !children.length) return children;
  const result = [];
  for (let i = 0; i < children.length; i += 1) {
    const node = children[i];
    if (node.type === 'html') {
      const mark = parseTextColorMark(node.value);
      if (mark) {
        let depth = 1;
        let closeIndex = -1;
        for (let j = i + 1; j < children.length; j += 1) {
          const candidate = children[j];
          if (candidate.type === 'html') {
            if (isSpanOpenTag(candidate.value)) depth += 1;
            else if (isSpanCloseTag(candidate.value)) {
              depth -= 1;
              if (depth === 0) {
                closeIndex = j;
                break;
              }
            }
          }
        }
        if (closeIndex > i) {
          const inner = transformChildren(children.slice(i + 1, closeIndex));
          result.push({
            type: 'mokiTextColor',
            color: mark.color,
            noteMarkIndex: mark.noteMarkIndex,
            children: inner,
          });
          i = closeIndex;
          continue;
        }
      }
    }
    if (Array.isArray(node.children)) {
      node.children = transformChildren(node.children);
    }
    result.push(node);
  }
  return result;
}

/**
 * 把成对的染色标签转为可编辑的 mokiTextColor 节点，并注册反向序列化规则，
 * 保留标记内的行内格式和笔记标记序号。
 */
export default function remarkMarkdownTextColor() {
  const data = this.data();
  const toMarkdownExtensions = data.toMarkdownExtensions || (data.toMarkdownExtensions = []);
  toMarkdownExtensions.push({
    handlers: {
      /** 序列化着色节点时保留内部 Markdown 表达。 */
      mokiTextColor(node, _parent, state, info) {
        const value = state.containerPhrasing(node, {
          ...info,
          before: '>',
          after: '<',
        });
        if (!value) return '';
        return formatTextColorHtml(node.color, value, {
          noteMarkIndex: node.noteMarkIndex,
        });
      },
    },
  });

  return (tree) => {
    if (Array.isArray(tree.children)) {
      tree.children = transformChildren(tree.children);
    }
  };
}
