import { parseMarkdownBlocks } from '../editor/markdownSections';

const renderedLineKinds = {
  paragraph: 'paragraph',
  heading: 'heading',
  code: 'code_block',
  html: 'html_block',
  math: 'math_block',
  tableCell: 'table_cell',
  thematicBreak: 'hr',
};

/** 按渲染文本拆分行内片段。 */
function renderedTextFragments(node, lines) {
  if (!node.position || !['text', 'inlineCode', 'inlineMath'].includes(node.type)) {
    return node.children?.flatMap((child) => renderedTextFragments(child, lines)) ?? [];
  }
  const { start, end } = node.position;
  return node.value.split(/\r\n?|\n/).flatMap((text, offset) => {
    if (!text) return [];
    const line = start.line + offset;
    const raw = lines[line - 1];
    if (raw == null || line > end.line) return [];
    const column = raw.indexOf(text, offset === 0 ? start.column - 1 : 0) + 1;
    if (line === end.line && column + text.length > end.column) return [];
    return [{ line, column, text }];
  });
}

/** 取得文本对应的渲染行范围。 */
function renderedLineSpans(block, lines) {
  if (block.type === 'listItem' && block.position) {
    return [
      { kind: 'list_item', start: block.position.start.line },
      ...block.children.flatMap((child) => renderedLineSpans(child, lines)),
    ];
  }
  const kind = renderedLineKinds[block.type];
  if (kind && block.position) {
    const { start, end } = block.position;
    const codeStart = kind === 'code_block'
      ? start.line + Number(!!block.data?.mokiFrontmatter ||
        /^(?:`{3,}|~{3,})/.test(lines[start.line - 1].slice(start.column - 1)))
      : null;
    const fragments = codeStart == null
      ? renderedTextFragments(block, lines)
      : block.value.split(/\r\n?|\n/).map((text, offset) => {
        const line = codeStart + offset;
        return { line, column: (lines[line - 1]?.lastIndexOf(text) ?? -1) + 1, text };
      });
    return [{
      kind,
      start: start.line,
      end: end.line,
      codeStart,
      fragments,
    }];
  }
  return block.children?.flatMap((child) => renderedLineSpans(child, lines)) ?? [];
}

/**
 * 仅为可编辑预览提取源码坐标。复用历史对比的同一套语法边界，后台只传递
 * 行、列和 UTF-16 长度，正文仍从当前缓冲读取，不向主线程再拷贝整份文本。
 */
export function cursorLineSpans(source, blocks) {
  const lines = source.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  return blocks.flatMap((block) => renderedLineSpans(block, lines))
    .filter(({ kind }) => ['paragraph', 'heading', 'table_cell', 'code_block', 'math_block'].includes(kind))
    .map(({ kind, start, end, fragments }) => ({
      kind, start, end,
      offsets: kind === 'math_block'
        ? lines.slice(start, end - 1).flatMap((text, i) => [start + i + 1, 1, text.length])
        : fragments.flatMap(({ line, column, text }) => [line, column, text.length]),
    }));
}

/** 提取任务勾选状态及位置。 */
function taskMarkers(block, lines) {
  const start = block.position?.start;
  const match = start && typeof block.checked === 'boolean' &&
    /^(?:[-+*]|\d+[.)])[ \t]+\[([ xX])\]/.exec(lines[start.line - 1].slice(start.column - 1));
  const nested = block.children?.flatMap((child) => taskMarkers(child, lines)) ?? [];
  return match
    ? [{ line: start.line, column: start.column + match[0].length - 2, checked: block.checked }, ...nested]
    : nested;
}

/** 提取对比用的源码行和可渲染块锚点。锚点记录从 1 开始的起止行、行内片段和任务标记。 */
export function parseDocument(source) {
  // Monaco 将字节顺序标记单独保存，首行差异计算也应排除它。
  source = source.replace(/^\uFEFF/, '');
  const lines = source.split(/\r\n|\r|\n/);
  const blocks = parseMarkdownBlocks(source);
  const anchors = blocks
    .filter(({ type }) => type !== 'definition')
    .map((block) => ({
      start: block.position.start.line,
      end: block.position.end.line,
      empty: block.type === 'paragraph' && !block.children.length,
      list: block.type === 'list' ? (block.ordered ? 'ordered_list' : 'bullet_list') : null,
      lineSpans: renderedLineSpans(block, lines),
      taskMarkers: taskMarkers(block, lines),
    }));
  return { lines, anchors };
}

/**
 * 先按源码差异对齐行，再合并被任一侧 Markdown 块或同一差异片段跨越的行。
 * 结果保留各段独立操作，并标出两侧都可插入对齐间距的同步位置。
 */
export function alignBlocks(left, right, hunks) {
  const slots = [];
  const originalSlots = [];
  const modifiedSlots = [];
  const ends = [];
  let originalLine = 1;
  let modifiedLine = 1;
  /** 追加当前行的对比数据。 */
  const append = (originalCount, modifiedCount, hunk) => {
    const length = Math.max(originalCount, modifiedCount);
    if (hunk) ends[slots.length] = slots.length + length - 1;
    for (let offset = 0; offset < length; offset++) {
      const original = offset < originalCount ? originalLine++ : null;
      const modified = offset < modifiedCount ? modifiedLine++ : null;
      if (original != null) originalSlots[original] = slots.length;
      if (modified != null) modifiedSlots[modified] = slots.length;
      slots.push({ original, modified, hunk: offset === 0 ? hunk : undefined });
    }
  };
  for (const hunk of hunks) {
    const { originalRange, modifiedRange } = hunk;
    append(originalRange.start - originalLine, modifiedRange.start - modifiedLine);
    append(originalRange.length, modifiedRange.length, hunk);
  }
  append(left.lines.length + 1 - originalLine, right.lines.length + 1 - modifiedLine);

  // 同一布局行内可容纳多段差异，各自保留位置、颜色和操作，避免拆分正在编辑的节点。
  const [leftStarts, rightStarts] = [[left, originalSlots], [right, modifiedSlots]].map(([document, indexes]) => {
    const starts = new Set();
    for (const { start, end, lineSpans } of document.anchors) {
      const slot = indexes[start];
      ends[slot] = Math.max(ends[slot] ?? slot, indexes[end]);
      starts.add(start);
      for (const span of lineSpans) {
        // 表格单元格和同一段落内的源码行不能插入块级占位元素。
        if (span.kind !== 'table_cell') starts.add(span.start);
      }
    }
    return starts;
  });
  const rows = [];
  for (let start = 0; start < slots.length;) {
    const rowHunks = [];
    let firstOriginal;
    let lastOriginal;
    let firstModified;
    let lastModified;
    let hasContent = false;
    let end = start;
    for (let index = start; index <= end; index++) {
      end = Math.max(end, ends[index] ?? index);
      const { original, modified, hunk } = slots[index];
      if (original != null) {
        firstOriginal ??= original;
        lastOriginal = original;
      }
      if (modified != null) {
        firstModified ??= modified;
        lastModified = modified;
        hasContent ||= Boolean(right.lines[modified - 1].trim());
      }
      if (hunk) rowHunks.push(hunk);
    }
    const syncPoints = [];
    if (rowHunks.length) {
      let originalGap = false;
      let modifiedGap = false;
      for (let index = start; index <= end; index++) {
        const { original, modified } = slots[index];
        originalGap ||= original == null;
        modifiedGap ||= modified == null;
        if (index === start || !leftStarts.has(original) || !rightStarts.has(modified)) continue;
        syncPoints.push({
          key: `${original}:${modified}`,
          original,
          modified,
          gapSide: originalGap === modifiedGap ? undefined : originalGap ? 'original' : 'modified',
        });
        originalGap = false;
        modifiedGap = false;
      }
    }
    rows.push({
      key: firstOriginal ?? `added:${firstModified}`,
      firstOriginal, lastOriginal, firstModified, lastModified, hasContent,
      hunks: rowHunks,
      syncPoints,
      changed: rowHunks.length > 0,
    });
    start = end + 1;
  }
  return rows;
}
