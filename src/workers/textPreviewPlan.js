import { headingSections, parseMarkdownBlocks } from '../components/editor/markdownSections';

// 仅接受没有 Markdown 特殊字符的普通正文。句点和短横线仅允许出现在文字之后，
// 有序列表、自动链接、软换行及其他不确定的输入仍然由完整解析器处理。
const simpleText = /^[\p{L}\p{N}，。！？：、；…（）][\p{L}\p{N}\p{M} ，。！？：、；…（）.-]*$/u;

/**
 * 单次扫描得到纯文本长文的预览、大纲、源码折叠。保留原始换行宽度和标题的行内偏移。
 * 只处理空行分隔的单行段落及 ATX 标题，遇到未知语法立即放弃全部快路径结果。
 */
export function plainTextAnalysis(source) {
  const preview = [];
  const headings = [];
  const outline = [];
  let line = 0;
  let offset = 0;
  let paragraph = false;
  while (offset <= source.length) {
    line++;
    const newline = source.indexOf('\n', offset);
    const end = newline < 0 ? source.length : newline;
    const raw = source.slice(
      offset,
      newline > offset && source[newline - 1] === '\r' ? end - 1 : end,
    );
    const start = offset;
    offset = end + 1;
    if (!raw) {
      paragraph = false;
      continue;
    }
    const prefix = raw.match(/^#{1,6} /)?.[0];
    const level = prefix ? prefix.length - 1 : 0;
    if (paragraph && !level) return null;
    paragraph = !level;
    const body = raw.slice(prefix?.length ?? 0);
    if (!simpleText.test(body) || /^\d+\.(?: |$)|www\./i.test(body)) return null;
    const text = body.trimEnd();
    if (level) {
      headings.push({ level, start: preview.length });
      outline.push({ type: 'heading', level, line, text: text.replace(/ +/g, ' ') });
    }
    const from = start + (prefix?.length ?? 0);
    preview.push({ line, level, from, to: from + text.length });
  }
  if (preview.length < 128) return null;
  const folds = [];
  for (const { start, end } of headingSections(headings, preview.length)) {
    const row = preview[start];
    if (end > start + 1) row.fold = end;
    const last = preview[end] ? preview[end].line - 1 : line;
    if (row.line < last) folds.push({ kind: 'heading', start: row.line, end: last });
  }
  return { preview, folds, outline };
}

// 格式只来自解析器确认的白名单。保留块内相对偏移，前文变化时段落仍能使用自己的切片。
const inlineTags = new Map([
  ['strong', 'strong'],
  ['emphasis', 'em'],
  ['delete', 'del'],
]);

/** 将行内语法节点转换为带源偏移的预览片段并限制递归深度。 */
function inlineParts(source, nodes, base, depth = 0) {
  if (depth > 12) return null;
  const parts = [];
  for (const node of nodes) {
    if (!node.position) return null;
    const from = node.position.start.offset;
    const to = node.position.end.offset;
    if (node.type === 'text') {
      if (source.slice(from, to) !== node.value) return null;
      parts.push({ from: from - base, to: to - base });
    } else if (node.type === 'inlineCode') {
      // 反引号和两端空格的规则由 Markdown 解析器处理，不重复推断代码内容。
      parts.push({ tag: 'code', value: node.value });
    } else {
      const tag = inlineTags.get(node.type);
      if (!tag) return null;
      const children = inlineParts(source, node.children, base, depth + 1);
      if (!children) return null;
      parts.push({ tag, children });
    }
  }
  return parts;
}

/**
 * 从已解析的大纲节点生成轻量预览，避免主线程重复解析长文。
 * 仅处理单行段落和标题，支持加粗、斜体、删除线及行内代码。任一节点含链接、转义、公式、HTML、
 * 软换行等结构，就把整篇文档交还原有渲染管线，保留跨段引用与安全过滤。
 *
 * @param {string} source 和节点位置对应的完整源文。
 * @param {Array} blocks 已按预览规则转换的顶层 Markdown 节点。
 * @returns {Array | null} 使用 UTF-16 偏移和从 1 开始的行号。行内代码保留规范化后的字符串。
 */
export function textPreviewPlan(source, blocks) {
  return blocks.length < 128 ? null : buildRows(source, blocks);
}

/** 从块节点生成可渲染的行和标题索引。 */
function buildRows(source, blocks) {
  const rows = [];
  const headings = [];
  for (const block of blocks) {
    const heading = block.type === 'heading';
    if (!heading && block.type !== 'paragraph') return null;
    const line = block.position?.start.line;
    if (!line || line !== block.position.end.line || !block.children.length) return null;
    const text = block.children[0];
    const plain = block.children.length === 1 && text.type === 'text';
    const position = plain ? text.position : block.position;
    if (!position) return null;
    const from = position.start.offset;
    const to = position.end.offset;
    const row = { line, level: heading ? block.depth : 0, from, to };
    if (plain) {
      if (source.slice(from, to) !== text.value) return null;
    } else {
      row.parts = inlineParts(source, block.children, from);
      if (!row.parts) return null;
    }
    if (heading) headings.push({ level: block.depth, start: rows.length });
    rows.push(row);
  }
  for (const { start, end } of headingSections(headings, rows.length)) {
    if (end > start + 1) rows[start].fold = end;
  }
  return rows;
}

/** 由同一解析器确认改动后仍是单个完整段落。复杂语法返回 null，由线程整篇重算。 */
export function parseParagraphEdit(text, edit) {
  const blocks = parseMarkdownBlocks(text);
  if (blocks.length !== 1 || blocks[0].type !== 'paragraph') return null;
  const row = buildRows(text, blocks)?.[0];
  if (!row || row.from !== 0 || row.to !== text.length) return null;
  return { ...row, line: edit.line, from: edit.from, to: edit.to };
}
