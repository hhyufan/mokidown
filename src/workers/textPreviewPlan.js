import { headingSections } from '../components/editor/markdownSections';

// 格式只来自解析器确认的白名单。保留块内相对偏移，前文变化时段落仍能使用自己的切片。
const inlineTags = new Map([
  ['strong', 'strong'],
  ['emphasis', 'em'],
  ['delete', 'del'],
]);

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
  if (blocks.length < 128) return null;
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
