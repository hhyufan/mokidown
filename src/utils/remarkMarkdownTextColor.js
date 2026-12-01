import { formatTextColorHtml, normalizeTextColor } from './color';

const OPEN_SPAN_RE = /^<span(\s+[^>]*)?>$/i;
const CLOSE_SPAN_RE = /^<\/span\s*>$/i;
const ATTR_RE = /([a-zA-Z_:][\w:.-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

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
 * Recognises our brush-dyed `<span class="moki-text-color" ...>` tag as well as
 * simple colour-only `<span style="color: ...">` tags, returning a canonical hex
 * colour or `null`.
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

  // Allow simple colour-only spans (`<span style="color: red">`) to upgrade
  // cleanly into editable colour marks, without swallowing complex custom HTML.
  const allowedAttrs = [...attrs.keys()].every((key) => key === 'style');
  if (allowedAttrs && styleInfo.colorOnly && styleInfo.color) {
    return { color: styleInfo.color, noteMarkIndex: null };
  }
  return null;
}

export function parseTextColorOpenTag(html) {
  return parseTextColorMark(html)?.color ?? null;
}

export function isSpanOpenTag(html) {
  return typeof html === 'string' && OPEN_SPAN_RE.test(html.trim());
}

export function isSpanCloseTag(html) {
  return typeof html === 'string' && CLOSE_SPAN_RE.test(html.trim());
}

/**
 * Finds the innermost colour span enclosing `[startOffset, endOffset]` within a
 * single Markdown source line, so Monaco can update or clear it without double-wrapping.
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

export default function remarkMarkdownTextColor() {
  const data = this.data();
  const toMarkdownExtensions = data.toMarkdownExtensions || (data.toMarkdownExtensions = []);
  toMarkdownExtensions.push({
    handlers: {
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
