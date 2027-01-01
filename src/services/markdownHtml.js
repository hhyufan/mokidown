import { parseMarkdownBlocks } from '../components/editor/markdownSections';
import { compactModelValue } from '../components/editor/monacoBase64Projection';

const projections = new WeakMap();
const opener = /<(?:!--|!\[CDATA\[|[!?]|\/?(?:[a-z][\w.:-]*(?=[\s/>]|$)|(?=[>\r\n]|$)))/iy;
const rawText = /^<(script|style|textarea|title)(?=[\s>])/i;

/** 跳过普通正文中的鼠标悬停和补全请求，跨行属性及引号里的大于号仍交给完整扫描。 */
export function mayContainMarkdownHtml(model, position) {
  if (!model.getOffsetAt) return true;
  const cached = projections.get(model);
  if (cached && cached.version === model.getVersionId?.())
    return cached.projection.contains(position);
  const source = compactModelValue(model);
  const offset = model.getOffsetAt(position);
  const start = source.lastIndexOf('<', offset);
  if (start < 0) return false;
  const end = source.indexOf('>', start);
  if (end < 0 || end >= offset) return true;
  // 常见的闭合标签和带引号的属性之后直接跳过正文，避免长篇笔记每次悬停都重新解析。
  opener.lastIndex = start;
  const marker = opener.exec(source)?.[0];
  // 扫描到文末仍未闭合时，末尾的插入点也属于标签。
  return !marker || tagEnd(source, start, source.length + 1, marker, false) > offset;
}

/** 从起始符扫描到当前标签的结束符，带引号的属性值允许出现尖括号。 */
function tagEnd(source, from, limit, marker, incomplete) {
  const delimiter =
    marker === '<!--' ? '-->' : marker === '<![CDATA[' ? ']]>' : marker === '<?' ? '?>' : null;
  if (delimiter) {
    const at = source.indexOf(delimiter, from + marker.length);
    return at < 0 || at + delimiter.length > limit ? limit : at + delimiter.length;
  }
  let quote;
  for (let i = from + marker.length; i < limit; i++) {
    const ch = source[i];
    // 未完成标签暂归 Markdown 文本，只有缩进的续行可以继续提供属性补全。
    if (incomplete && (ch === '\n' || ch === '\r')) {
      const next = i + (ch === '\r' && source[i + 1] === '\n' ? 2 : 1);
      if (!/[ \t]/.test(source[next])) return i;
    }
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') return i + 1;
    else if (ch === '<') return i;
  }
  return limit;
}

/** 在 Markdown 解析器认定的 HTML 和未完成的文本节点里提取标签，排除代码、公式及链接目标。 */
function htmlSpans(source) {
  const spans = [];
  let rawUntil = 0;
  /** 原始 HTML 块可能同时包含多个标签和普通正文，逐个记录可编辑范围。 */
  function visit(node) {
    if (node.children?.length) {
      node.children.forEach(visit);
      return;
    }
    if (!['html', 'text', 'break', 'paragraph'].includes(node.type) || !node.position) return;
    const { start, end } = node.position;
    let limit = end.offset;
    // Markdown 会裁掉段尾空格，而在刚输入属性分隔空格时最需要属性补全。
    while (source[limit] === ' ' || source[limit] === '\t') limit++;
    let cursor = Math.max(rawUntil, start.offset);
    while (cursor < limit) {
      while (cursor < limit && source[cursor] !== '<') cursor++;
      if (cursor === limit) break;
      const from = cursor;
      cursor = from + 1;
      let before = from;
      while (source[before - 1] === '\\') before--;
      if ((from - before) % 2) continue;
      opener.lastIndex = from;
      const match = opener.exec(source);
      if (!match || opener.lastIndex > limit) continue;
      const marker = match[0];
      if (/^<[a-z][\w+.-]*:\/\//i.test(source.slice(from, opener.lastIndex + 2))) continue;
      cursor = tagEnd(source, from, limit, marker, node.type === 'text');
      const closed = source[cursor - 1] === '>';
      spans.push({ from, to: cursor, closed });
      const raw = closed && rawText.exec(source.slice(from, cursor));
      if (raw && source[cursor - 2] !== '/') {
        const close = new RegExp('</' + raw[1] + '\\s*>', 'ig');
        close.lastIndex = cursor;
        rawUntil = close.exec(source)?.index ?? source.length;
        cursor = rawUntil;
      }
    }
  }
  if (source.includes('<')) parseMarkdownBlocks(source).forEach(visit);
  return spans;
}

/** 按模型版本复用虚拟文档。每个被遮蔽的 UTF-16 码元占一个空格，保持原有换行与列号。 */
export function markdownHtml(model) {
  const version = model.getVersionId?.();
  const cached = projections.get(model);
  if (version != null && cached?.version === version) return cached.projection;
  const source = compactModelValue(model);
  const spans = htmlSpans(source);
  const lines = [0];
  for (const match of source.matchAll(/\r\n?|\n/g)) lines.push(match.index + match[0].length);
  /** 拒绝越界行列，避免插件返回的替换区间落入其他行。 */
  function offset(line, column) {
    const start = lines[line - 1];
    const at = start + column - 1;
    if (
      !Number.isInteger(at) ||
      at < start ||
      at > source.length ||
      at >= lines[line] ||
      (source[at] === '\n' && source[at - 1] === '\r')
    )
      return -1;
    return at;
  }
  /** 按起点二分定位，避免每个补全候选都从头遍历所有标签。 */
  function spanAt(at) {
    let left = 0;
    let right = spans.length;
    while (left < right) {
      const middle = (left + right) >>> 1;
      if (spans[middle].from > at) right = middle;
      else left = middle + 1;
    }
    return spans[left - 1];
  }
  let text;
  const projection = {
    hasHtml: spans.length > 0,
    /** 只有启动服务或同步新版本时才生成掩码，悬停命中判断无需复制整篇文档。 */
    get text() {
      if (text == null) {
        const parts = [];
        let previous = 0;
        for (const { from, to } of spans) {
          parts.push(source.slice(previous, from).replace(/[^\r\n]/g, ' '), source.slice(from, to));
          previous = to;
        }
        parts.push(source.slice(previous).replace(/[^\r\n]/g, ' '));
        text = parts.join('');
      }
      return text;
    },
    /** 完整标签结束后的插入点归正文，未完成标签的末尾仍可请求候选。 */
    contains({ lineNumber, column }) {
      const at = offset(lineNumber, column);
      const span = spanAt(at);
      return Boolean(span && (at < span.to || (!span.closed && at === span.to)));
    },
    /** 限制主编辑和附加编辑在同一标签内，禁止跨越被掩去的正文。 */
    containsRange({ startLineNumber, startColumn, endLineNumber, endColumn }) {
      const a = offset(startLineNumber, startColumn);
      const b = offset(endLineNumber, endColumn);
      return a <= b && b <= spanAt(a)?.to;
    },
  };
  if (version != null) projections.set(model, { version, projection });
  return projection;
}
