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

function renderedTextFragments(node, lines) {
  if (!node.position || !['text', 'inlineCode'].includes(node.type)) {
    return node.children?.flatMap((child) => renderedTextFragments(child, lines)) ?? [];
  }
  const { start, end } = node.position;
  return node.value.split('\n').flatMap((text, offset) => {
    if (!text) return [];
    const line = start.line + offset;
    const raw = lines[line - 1];
    if (raw == null || line > end.line) return [];
    const column = raw.indexOf(text, offset === 0 ? start.column - 1 : 0) + 1;
    return [{ line, column, text }];
  });
}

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
      ? start.line + Number(/^(?:`{3,}|~{3,})/.test(lines[start.line - 1].slice(start.column - 1)))
      : null;
    const fragments = codeStart == null
      ? renderedTextFragments(block, lines)
      : block.value.split('\n').map((text, offset) => {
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

function taskMarkers(block, lines) {
  const start = block.position?.start;
  const match = start && typeof block.checked === 'boolean' &&
    /^(?:[-+*]|\d+[.)])[ \t]+\[([ xX])\]/.exec(lines[start.line - 1].slice(start.column - 1));
  const nested = block.children?.flatMap((child) => taskMarkers(child, lines)) ?? [];
  return match
    ? [{ line: start.line, column: start.column + match[0].length - 2, checked: block.checked }, ...nested]
    : nested;
}

export function parseDocument(source) {
  // Monaco's text model keeps the BOM outside the first line.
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

export function alignBlocks(left, right, hunks) {
  const slots = [];
  const originalSlots = [];
  const modifiedSlots = [];
  const ends = [];
  let originalLine = 1;
  let modifiedLine = 1;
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

  // Keep each rendered node intact for editing. Several source hunks can
  // share this layout row, with their own positions, colors and actions.
  const [leftStarts, rightStarts] = [[left, originalSlots], [right, modifiedSlots]].map(([document, indexes]) => {
    const starts = new Set();
    for (const { start, end, lineSpans } of document.anchors) {
      const slot = indexes[start];
      ends[slot] = Math.max(ends[slot] ?? slot, indexes[end]);
      starts.add(start);
      for (const span of lineSpans) {
        // Table cells and lines within one rendered paragraph cannot host a block spacer.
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
