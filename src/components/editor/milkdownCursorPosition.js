import { markdownAnalysis } from '@/services/markdownAnalysis';
import useEditorStore from '@store/useEditorStore';
import { cursorLineSpans } from '../history/markdownHistoryModel';
import { parseMarkdownBlocks } from './markdownSections';
import { delimiterBoundary, delimiterCaret, liveSyntaxKey } from './milkdownLiveSyntax';

const unavailable = { lineNumber: '—', column: '—' };

/** 轻量预览已记录纯文本范围，带行内格式时仅展开光标当前的一行。 */
function previewSpan(row, lines, source) {
  const { line, from, to } = row;
  const raw = lines[line - 1];
  if (row.parts) {
    const [span] = cursorLineSpans(raw, parseMarkdownBlocks(raw));
    if (!span) return null;
    for (let i = 0; i < span.offsets.length; i += 3) span.offsets[i] = line;
    return { ...span, start: line, end: line };
  }
  const column = raw.indexOf(source.slice(from, to)) + 1;
  return { start: line, end: line, offsets: [line, column, to - from] };
}

/** 按同类块的顺序建立对应关系。空白落点没有源码，不能把下一段错误地分给它。 */
function indexTextblocks(doc, { preview, cursorSpans }) {
  const groups = new Map();
  const index = new Map();
  doc.descendants((node, pos, parent) => {
    if (!node.isTextblock && node.type.name !== 'math_block') return;
    const kind = ['table_header', 'table_cell'].includes(parent.type.name)
      ? 'table_cell'
      : node.type.name === 'math_source_block'
        ? 'math_block'
        : node.type.name;
    if (kind === 'paragraph' && !node.content.size) return false;
    if (!groups.has(kind)) groups.set(kind, { positions: [], spans: [] });
    groups.get(kind).positions.push(pos + 1);
    return false;
  });
  for (const span of preview ?? cursorSpans ?? []) {
    const kind = preview ? (span.level ? 'heading' : 'paragraph') : span.kind;
    groups.get(kind)?.spans.push(span);
  }
  for (const { positions, spans } of groups.values()) {
    if (positions.length !== spans.length) continue;
    positions.forEach((pos, i) => index.set(pos, spans[i]));
  }
  return index;
}

/** 校对当前块的实际文本，保留占用一个文档位置的图片、软换行和代码内的 CRLF。 */
function sourceRanges(node, span, lines) {
  const text = node.textBetween(0, node.content.size, '', (leaf) =>
    leaf.type.name === 'hardbreak' ? '\n' : '\ufffc',
  );
  const ranges = [];
  let pos = 0;
  for (let i = 0; i < span.offsets.length; i += 3) {
    const line = span.offsets[i];
    const column = span.offsets[i + 1];
    const length = span.offsets[i + 2];
    const raw = lines[line - 1];
    if (!column || raw == null) return [];
    if (span.kind === 'code_block' || span.kind === 'math_block') {
      if (i) pos += text.startsWith('\r\n', pos) ? 2 : 1;
    } else {
      while (text[pos] === '\n' || text[pos] === '\ufffc') pos++;
    }
    if (text.slice(pos, pos + length) !== raw.slice(column - 1, column - 1 + length)) return [];
    ranges.push({ line, column, start: pos, end: pos + length });
    pos += length;
  }
  return ranges;
}

/** 空段落不在语法树里。只有前一段的真实结束行及后续空行一致时才给出坐标。 */
function emptyParagraphPosition($head, index, lines) {
  if ($head.depth !== 1 || $head.parent.type.name !== 'paragraph' || $head.parent.content.size)
    return unavailable;
  let row = 1;
  let start = $head.start();
  for (let i = $head.index(0) - 1; i >= 0; i--) {
    const previous = $head.doc.child(i);
    start -= previous.nodeSize;
    if (previous.type.name === 'paragraph' && !previous.content.size) {
      row++;
      continue;
    }
    const span = index.get(start);
    if (!span) return unavailable;
    row += (span.end ?? span.line) + 1;
    break;
  }
  return lines[row - 1] === '' ? { lineNumber: row, column: 1 } : unavailable;
}

/** 同一个 ProseMirror 位置可以落在两个星号之间，用编辑器实际绘制的虚拟定界符消除歧义。 */
function delimiterColumn(state, range, raw) {
  const { $head } = state.selection;
  if (!liveSyntaxKey.getState(state) || $head.textOffset) return null;
  const boundary = delimiterBoundary(state, $head);
  if (!boundary) return null;
  const offset = delimiterCaret(state)?.offset ?? boundary.defaultOffset;
  const column = range.column + $head.parentOffset - range.start;
  const start = $head.parentOffset === range.start ? column - boundary.text.length : column;
  if (raw.startsWith(boundary.text, start - 1)) return start + offset;
  // 标题的井号在虚拟光标里不含空格，源码可能有多余的空格或缩进。
  if ($head.parent.type.name === 'heading' && !$head.parentOffset) {
    const heading = /^(\s*)(#{1,6})[ \t]+/.exec(raw);
    if (!heading) return null;
    if (offset < heading[2].length) return heading[1].length + offset + 1;
    return heading[0].length + offset - heading[2].length + 1;
  }
  return null;
}

/**
 * 每个已发布版本只建一次索引。选择移动时只查当前块，列号和 Monaco 一致按 UTF-16 从 1 计数。
 * 语法树、实体或临时源码不能可靠对齐时，只保留可验证的行号。
 */
export function createCursorLookup(doc, source, analysis) {
  const lines = source.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  const index = indexTextblocks(doc, analysis);
  let previous;
  let span;
  let ranges;
  return (state) => {
    const { $head } = state.selection;
    if (!source) return { lineNumber: 1, column: 1 };
    const entry = index.get($head.start());
    if (!entry) return emptyParagraphPosition($head, index, lines);
    if (entry !== previous) {
      previous = entry;
      span = analysis.preview ? previewSpan(entry, lines, source) : entry;
      ranges = span && sourceRanges($head.parent, span, lines);
    }
    const pos = $head.parentOffset;
    const range = ranges?.find(({ start, end }) => start <= pos && pos <= end);
    if (!range) {
      return span && span.start === span.end
        ? { lineNumber: span.start, column: '—' }
        : unavailable;
    }
    return {
      lineNumber: range.line,
      column:
        delimiterColumn(state, range, lines[range.line - 1]) ?? range.column + pos - range.start,
    };
  };
}

/** 仅订阅活动、可编辑的正文。后台回复与标签版本、视图和当前文档都一致时才更新页脚。 */
export function bindMilkdownCursor(view, tabId, revision) {
  let pending;
  let indexedDoc;
  let source;
  let lookup;

  /** 读取当前标签的已发布正文，防止旧标签的异步结果覆盖前台。 */
  function currentTab() {
    if (view.isDestroyed) return null;
    const tab = useEditorStore.getState().getActiveTab();
    return tab?.id === tabId && (tab.contentRevision ?? 0) === revision ? tab : null;
  }

  /** 位置相同不重复通知工作区。 */
  function show(next) {
    const { cursorPosition, setCursorPosition } = useEditorStore.getState();
    if (cursorPosition.lineNumber !== next.lineNumber || cursorPosition.column !== next.column)
      setCursorPosition(next);
  }

  /** 只移动选区时复用现有映射，避免再次读取、序列化或解析整篇文档。 */
  function move() {
    if (lookup && view.state.doc === indexedDoc && currentTab()) show(lookup(view.state));
  }

  /** 编辑器按原有节流周期发布正文后，才为新版本请求一次坐标。 */
  function refresh() {
    const tab = currentTab();
    if (!tab || (indexedDoc === view.state.doc && source === tab.content)) return;
    pending?.abort();
    indexedDoc = view.state.doc;
    source = tab.content ?? '';
    lookup = null;
    const controller = new AbortController();
    pending = controller;
    markdownAnalysis
      .analyze(tabId, source, undefined, controller.signal, true)
      .then((result) => {
        if (controller.signal.aborted || view.state.doc !== indexedDoc || !currentTab()) return;
        if (!result) return show(unavailable);
        lookup = createCursorLookup(indexedDoc, source, result);
        move();
      })
      .catch(() => {
        if (!controller.signal.aborted && currentTab()) show(unavailable);
      });
  }

  show(unavailable);
  refresh();
  return {
    move,
    refresh,
    /** 离开预览或切换标签时取消该视图的后台订阅。 */
    destroy: () => pending?.abort(),
  };
}
