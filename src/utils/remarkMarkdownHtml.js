// 独占一行的完整 HTML 不应吞掉后续 Markdown。未闭合容器及其内容仍作为原始 HTML。
const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const token = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<![A-Za-z][^>]*>|<\/?([A-Za-z][\w:-]*)(?:\s+(?:[^<>"']|"[^"]*"|'[^']*')*)?\s*\/?>/g;
const lineBreak = /^\s*<br\s*\/?\s*>\s*$/i;
// CommonMark 第 6 类 HTML 块至多缩进三个空格。其余标签交给解析器判断，
// 例如 <span>正文</span> 通常是段落，单独的 <img> 则可能是 HTML 块。
const blockTags = new Set(`
  address article aside base basefont blockquote body caption center col colgroup dd details
  dialog dir div dl dt fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6
  head header hr html iframe legend li link main menu menuitem nav noframes ol optgroup option
  p param search section summary table tbody td tfoot th thead title tr track ul
`.trim().split(/\s+/));
// 注释、声明和原始文本块在结束标签所在行终止，原解析器保留该行末尾的空格。
const endsAtClosingLine = /^ {0,3}<(?:[!?]|(?:pre|script|style|textarea)(?=[ \t\r\n>]))/i;

const detailsStart = /^\s*<details(?:\s+(?:[^<>"']|"[^"]*"|'[^']*')*)?>\s*/i;
const summaryBlock = /^<summary(?:\s+(?:[^<>"']|"[^"]*"|'[^']*')*)?>[\s\S]*?<\/summary\s*>$/i;

/** 将被空行分开的 details 标签和中间的 Markdown 配成一组，不跨列表项、引用或代码围栏。 */
function groupDetails(children) {
  const result = [];
  const stack = [];
  for (const child of children) {
    if (child.type === 'mokiHtmlBlock') {
      const start = detailsStart.exec(child.value);
      if (start) {
        const tail = child.value.slice(start[0].length).trim();
        if (!tail || summaryBlock.test(tail)) stack.push({ index: result.length, hasSummary: !!tail });
      } else if (stack.length && /^\s*<\/details\s*>\s*$/i.test(child.value)) {
        const { index, hasSummary } = stack.pop();
        const header = result[index];
        const next = result[index + 1];
        const separate = !hasSummary && next?.type === 'mokiHtmlBlock' && summaryBlock.test(next.value.trim());
        const body = index + (separate ? 2 : 1);
        if (result.length > body) {
          const children = result.splice(body);
          result.length = index;
          result.push({
            type: 'mokiDetails',
            value: separate ? header.value + '\n\n' + next.value : header.value,
            closing: child.value,
            children,
            position: { start: header.position.start, end: child.position.end },
          });
          continue;
        }
      }
    }
    result.push(child);
  }
  return result;
}

/** 判断 HTML 片段是否应按块级内容处理。 */
function isHtmlBlock(value, processor) {
  const tag = /^ {0,3}<([a-z][a-z0-9]*)(?=[ \t\r\n>]|\/>)/i.exec(value);
  if (tag && blockTags.has(tag[1].toLowerCase())) return true;
  const { children } = processor.parse(value);
  return children.length === 1 && children[0].type === 'html' && children[0].value === value;
}

/** 从指定行首向后扫描，返回首个完整片段之后的绝对偏移，无法拆分时返回 0。 */
export function htmlFragmentBoundary(value, start = 0) {
  const stack = [];
  token.lastIndex = start;
  let consumed = start;
  let match;
  while ((match = token.exec(value))) {
    if (!stack.length && value.slice(consumed, match.index).trim()) return 0;
    const name = match[1]?.toLowerCase();
    if (name) {
      if (match[0].startsWith('</')) {
        if (stack.pop() !== name) return 0;
      } else if (!voidTags.has(name) && !match[0].endsWith('/>')) stack.push(name);
      // 这些元素里的代码可以含有尖括号，不能按嵌套标签处理。
      if (['script', 'style', 'pre', 'textarea'].includes(name) && stack.at(-1) === name) {
        const closing = new RegExp(`</${name}\\s*>`, 'ig');
        closing.lastIndex = token.lastIndex;
        const end = closing.exec(value);
        if (!end) return 0;
        stack.pop(); token.lastIndex = closing.lastIndex;
      }
    }
    if (!stack.length) {
      consumed = token.lastIndex;
      const rest = value.slice(token.lastIndex);
      const newline = /^[\t ]*(?:\r\n|\n|\r)/.exec(rest);
      if (newline) return token.lastIndex + newline[0].length;
      if (!rest.trim()) return value.length;
    }
  }
  return 0;
}

/**
 * 从混合的原始 HTML 块中分离完整片段，重新解析后续 Markdown 并还原源码坐标。
 * 编辑模式还会将独立 HTML 转为专用节点，把分隔符以外的空行还原为可编辑段落。
 */
export default function remarkMarkdownHtml({ editing = false } = {}) {
  const processor = this;
  let source = '';
  let sourceLines;
  let lineStarts;
  // 只在确实拆分 HTML 时建立行索引。引用和列表中，节点文本已去掉行首标记；
  // Milkdown 的强调标记仍需按原始行首和换行符长度还原 UTF-16 偏移。
  /** 把重新解析的 HTML 子树位置映射回原始 Markdown。 */
  const rebase = (tree, node, valueLines, firstLine, boundary) => {
    if (!node.position) return;
    if (!sourceLines) {
      sourceLines = source.split(/\r\n|\r|\n/);
      lineStarts = [0];
      for (const match of source.matchAll(/\r\n|\r|\n/g)) lineStarts.push(match.index + match[0].length);
    }
    /** 将片段中的行列换算为文档中的源位置。 */
    const mapPoint = (point) => {
      const line = firstLine + point.line;
      const globalLine = node.position.start.line + line - 1;
      const sourceLine = sourceLines[globalLine - 1] || '';
      const indent = sourceLine.indexOf(valueLines[line - 1] || '');
      const globalColumn = point.column + Math.max(0, indent);
      const lineOffset = lineStarts[globalLine - 1] || 0;
      const offset = source
        ? lineOffset + globalColumn - 1
        : node.position.start.offset + boundary + point.offset;
      return { line: globalLine, column: globalColumn, offset };
    };
    /** 递归改写子节点的起止坐标。 */
    const walk = (current) => {
      if (current.position) current.position = { start: mapPoint(current.position.start), end: mapPoint(current.position.end) };
      current.children?.forEach(walk);
    };
    walk(tree);
  };
  /** 按父节点上下文转换混合的 HTML 与 Markdown 内容。 */
  const visit = (parent) => {
    if (!parent.children) return;
    const block = ['root', 'blockquote', 'listItem'].includes(parent.type);
    parent.children = parent.children.flatMap((node) => {
      if (node.type !== 'html') { visit(node); return [node]; }
      if (lineBreak.test(node.value)) {
        return [block ? { type: 'paragraph', children: [], position: node.position } : { type: 'break', position: node.position }];
      }
      if (!block) return [node];
      // 同一个原始 HTML 节点可能包含成千上万个独立片段。沿行首向后扫描，
      // 不要每拆一段就递归解析整段剩余文本，也不要重复分割已处理的行。
      let boundary = htmlFragmentBoundary(node.value);
      if (!boundary || boundary === node.value.length) return [node];
      const valueLines = node.value.split(/\r\n|\r|\n/);
      const fragments = [];
      let offset = 0;
      let firstLine = 0;
      while (boundary && boundary < node.value.length) {
        const raw = node.value.slice(offset, boundary);
        const value = offset && endsAtClosingLine.test(raw)
          ? raw.replace(/(?:\r\n|\r|\n)$/, '')
          : raw.trimEnd();
        if (offset && !isHtmlBlock(value, processor)) break;
        const lines = value.split(/\r\n|\r|\n/);
        const position = {
          start: { line: 1, column: 1, offset: 0 },
          end: { line: lines.length, column: lines.at(-1).length + 1, offset: value.length },
        };
        const html = { ...node, value, position };
        rebase(html, node, valueLines, firstLine, offset);
        fragments.push(lineBreak.test(value)
          ? { type: 'paragraph', children: [], position: html.position }
          : html);
        firstLine += lines.length;
        offset = boundary;
        boundary = htmlFragmentBoundary(node.value, offset);
      }
      // 最后一段连同尾随空格按原文解析，保留 Markdown 引用、代码块和行内标签的语义。
      const following = processor.parse(node.value.slice(offset));
      rebase(following, node, valueLines, firstLine, offset);
      visit(following);
      return fragments.concat(following.children);
    });
  };
  return (tree, file) => {
    source = String(file.value || '');
    sourceLines = undefined;
    lineStarts = undefined;
    visit(tree);
    if (editing) {
      /** 创建没有子节点的占位段落。 */
      const empty = () => ({ type: 'paragraph', children: [] });
      /** 规范化容器中的块级和行内子节点。 */
      const normalize = (parent) => {
        if (!parent.children) return;
        const container = ['root', 'blockquote', 'listItem'].includes(parent.type);
        const children = [];
        let previous;
        for (const child of parent.children) {
          if (container && previous?.position && child.position) {
            // 块之间的首个空行是分隔符，其余空行才转换为可编辑的空段落。
            const count = child.position.start.line - previous.position.end.line - 2;
            for (let i = 0; i < count; i++) children.push(empty());
          }
          normalize(child);
          if (container && child.type === 'html') child.type = 'mokiHtmlBlock';
          else if (container && child.type === 'paragraph' && child.children?.length
            && child.children.every((item) => item.type === 'html')) {
            child.value = child.children.map((item) => item.value).join(''); child.type = 'mokiHtmlBlock'; delete child.children;
          }
          children.push(child); previous = child;
        }
        parent.children = container && children.some((child) => child.type === 'mokiHtmlBlock')
          ? groupDetails(children) : children;
      };
      normalize(tree);
      if (!tree.children.length && !source.trim()) {
        const count = (source.match(/\r\n|\r|\n/g)?.length || 0) + 1;
        for (let i = 0; i < count; i++) tree.children.push(empty());
      }
      const first = tree.children[0];
      const last = tree.children.at(-1);
      if (first?.position) {
        for (let i = 1; i < first.position.start.line; i++) tree.children.unshift(empty());
      }
      if (last?.position) {
        const tail = source.slice(last.position.end.offset);
        const endings = tail.match(/\r\n|\r|\n/g)?.length || 0;
        for (let i = 1; i < endings; i++) tree.children.push(empty());
      }
    }
  };
}
