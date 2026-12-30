import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { PluginKey } from '@milkdown/kit/prose/state';
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration as CodeMirrorDecoration, EditorView as CodeMirrorView } from '@codemirror/view';
import { comparisonLineReaders } from '../history/comparisonLineReaders';

export const comparisonLayoutKey = new PluginKey('moki-comparison-layout');

/** 判断对比段落是否为空。 */
const isBlankParagraph = (node) => node.type.name === 'paragraph' && !node.content.size;
const listTypes = new Set(['bullet_list', 'ordered_list']);
const setCodeChanges = StateEffect.define();
const codeChanges = StateField.define({
  /** 创建代码差异装饰集合。 */
  create: () => CodeMirrorDecoration.none,
  /** 按事务效果替换差异装饰。 */
  update(decorations, tr) {
    const effect = tr.effects.find((effect) => effect.is(setCodeChanges));
    return effect ? effect.value : decorations.map(tr.changes);
  },
  /** 向代码视图提供差异标记。 */
  provide: (field) => CodeMirrorView.decorations.from(field),
});

/** 逐块访问对比文档。 */
function visitBlocks(doc, layout, visit) {
  let index = 0;
  let nextBlank = 1;
  let matches = true;
  doc.forEach((node, position) => {
    const source = layout.blocks[index];
    if (isBlankParagraph(node) && !source?.empty) {
      const line = nextBlank++;
      if (!source || line < source.start) visit(node, position, line, line);
    } else if (source) {
      const kind = node.type.name;
      if ((source.list || listTypes.has(kind)) && source.list !== kind) matches = false;
      index++;
      nextBlank = source.end + 2;
      visit(node, position, source.start, source.end, source.lineSpans, source.taskMarkers);
    } else {
      matches = false;
    }
  });
  return matches && index === layout.blocks.length;
}

/** 遍历渲染后的行内范围。 */
function visitRenderedSpans(node, pos, spans, visit) {
  const candidates = [{ node, pos }];
  node.descendants((child, offset) => {
    if (child.isBlock) candidates.push({ node: child, pos: pos + offset + 1 });
  });
  let index = 0;
  for (const span of spans) {
    const found = candidates.findIndex(({ node }, i) => i >= index && (
      node.type.name === span.kind || (span.kind === 'table_cell' && node.type.name === 'table_header')
    ));
    if (found < 0) continue;
    index = found + 1;
    visit(candidates[found], span);
  }
}

/** 取得渲染文本的分段信息。 */
function renderedFragments({ node, pos }, span) {
  if (!node.inlineContent || node.isAtom || !span.fragments.length) return [];
  const segments = [];
  let rendered = '';
  node.forEach((child, offset) => {
    if (!child.isText) {
      rendered += '\0';
      return;
    }
    segments.push({ start: rendered.length, pos: pos + offset + 1, length: child.text.length });
    rendered += child.text;
  });
  let cursor = 0;
  return span.fragments.flatMap((fragment) => {
    const start = rendered.indexOf(fragment.text, cursor);
    if (start < 0) return [];
    cursor = start + fragment.text.length;
    const segment = segments.find((segment) => start >= segment.start && start < segment.start + segment.length);
    return segment ? [{ ...fragment, pos: segment.pos + start - segment.start }] : [];
  });
}

/** 在变更范围内添加差异装饰。 */
function addChangeDecorations(entry, span, layout, decorations) {
  if (!span.fragments?.length) return;
  if (!layout.changes?.slice(span.start, span.end + 1).some(Boolean)) return;
  const tone = layout.side === 'original' ? 'removed' : 'added';
  for (const { line, column, text, pos } of renderedFragments(entry, span)) {
    const changes = layout.changes[line];
    if (!changes) continue;
    if (!column || !text.trim()) continue;
    for (const { from, to } of changes) {
      const start = Math.max(0, from - column);
      const end = Math.min(text.length, to - column);
      if (end > start) {
        decorations.push(Decoration.inline(pos + start, pos + end, { class: `history-markdown-word--${tone}` }));
      }
    }
  }
}

/** 标出任务勾选状态变化。 */
function addTaskChanges(node, position, markers, layout, decorations) {
  if (!markers.length) return;
  const tone = layout.side === 'original' ? 'removed' : 'added';
  let index = 0;
  node.descendants((child, offset) => {
    if (child.type.name !== 'list_item' || typeof child.attrs.checked !== 'boolean') return;
    const marker = markers[index++];
    if (marker?.checked !== child.attrs.checked) return;
    if (layout.changes[marker.line]?.some(({ from, to }) => from <= marker.column && to > marker.column)) {
      decorations.push(Decoration.node(position + offset + 1, position + offset + 1 + child.nodeSize,
        { class: `history-markdown-task--${tone}` }));
    }
  });
}

/** 测量对比内容渲染边界。 */
function renderedBounds(view, element, start, end) {
  const first = view.coordsAtPos(start, 1);
  const last = view.coordsAtPos(end, -1);
  const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
  const top = Math.min(first.top, last.top);
  const bottom = Math.max(first.bottom, last.bottom);
  /** 计算补足目标行高所需的留白。 */
  const extra = (rect) => Math.max(0, (lineHeight || 0) - (rect.bottom - rect.top)) / 2;
  return { top: top - extra(first), bottom: bottom + extra(last) };
}

/** 查找块内代码编辑实例。 */
function readCodeEditor(view, pos) {
  const dom = view.nodeDOM(pos);
  const root = dom?.matches?.('.cm-editor') ? dom : dom?.querySelector?.('.cm-editor');
  return root && CodeMirrorView.findFromDOM(root);
}

/** 同步嵌套编辑器中的差异标记。 */
function syncCodeChanges(cm, span, layout) {
  const ranges = [];
  const tone = layout.side === 'original' ? 'removed' : 'added';
  for (const { line, column, text } of span.fragments) {
    const inline = layout.changes[line];
    const index = line - span.codeStart + 1;
    if (!inline || index > cm.state.doc.lines) continue;
    const { from, to, text: actual } = cm.state.doc.line(index);
    if (actual !== text) continue;
    if (!column) continue;
    for (const change of inline) {
      const start = from + Math.max(0, change.from - column);
      const end = Math.min(to, from + change.to - column);
      if (end > start) {
        ranges.push(CodeMirrorDecoration.mark({ class: `history-markdown-word--${tone}` }).range(start, end));
      }
    }
  }
  const installed = cm.state.field(codeChanges, false);
  if (!installed && !ranges.length) return;
  const effects = [setCodeChanges.of(CodeMirrorDecoration.set(ranges, true))];
  if (!installed) effects.unshift(StateEffect.appendConfig.of(codeChanges));
  cm.dispatch({ effects });
}

/**
 * 注册按源码行测量富文本位置的回调，并返回注销函数。
 * 缓存行到文档节点的映射，实际坐标按需读取，以便跟随换行和代码块加载。
 */
export function bindComparisonLineReader(view, getLayout) {
  let lastLayout;
  let lastDoc;
  const lines = new Map();
  const codeEditors = [];
  const appliedCodeChanges = new WeakMap();
  comparisonLineReaders.set(view.dom, (line) => {
    const layout = getLayout();
    if (!layout) return undefined;
    if (layout !== lastLayout || view.state.doc !== lastDoc) {
      lastLayout = layout;
      lastDoc = view.state.doc;
      lines.clear();
      codeEditors.length = 0;
      visitBlocks(lastDoc, layout, (node, pos, start, end, spans = []) => {
        /** 添加一项对比布局记录。 */
        const add = (number, read) => {
          if (!lines.has(number)) lines.set(number, read);
        };
        if (!spans.length || start === end) {
          for (let line = start; line <= end; line++) {
            add(line, () => view.nodeDOM(pos)?.getBoundingClientRect());
          }
        }
        const assigned = new Set();
        visitRenderedSpans(node, pos, spans, (entry, span) => {
          if (span.kind === 'list_item') return;
          if (span.kind === 'code_block') codeEditors.push({ pos: entry.pos, span });
          const positions = [entry.pos + 1];
          const fragments = new Map();
          for (const fragment of renderedFragments(entry, span)) {
            const from = fragments.get(fragment.line)?.from ?? fragment.pos;
            fragments.set(fragment.line, { from, to: fragment.pos + fragment.text.length });
          }
          entry.node.forEach((child, offset) => {
            if (child.type.name === 'hardbreak') positions.push(entry.pos + offset + 1 + child.nodeSize);
          });
          for (let line = span.start; line <= span.end; line++) {
            if (assigned.has(line)) continue;
            assigned.add(line);
            lines.set(line, () => {
              const dom = view.nodeDOM(entry.pos);
              if (span.kind === 'code_block') {
                const cm = readCodeEditor(view, entry.pos);
                // 起始围栏与第一行可见代码共用位置。
                if (cm && cm.state.doc.lines) {
                  const { from } = cm.state.doc.line(
                    Math.min(cm.state.doc.lines, Math.max(1, line - span.codeStart + 1)),
                  );
                  const box = cm.lineBlockAt(from);
                  return { top: cm.documentTop + box.top, bottom: cm.documentTop + box.bottom };
                }
              }
              if (dom instanceof HTMLElement && entry.node.inlineContent && !entry.node.isAtom) {
                const fragment = fragments.get(line);
                if (fragment) return renderedBounds(view, dom, fragment.from, fragment.to);
                if (positions.length > 1) {
                  const offset = Math.min(line - span.start, positions.length - 1);
                  const end = positions[offset + 1] ?? entry.pos + entry.node.nodeSize - 1;
                  return renderedBounds(view, dom, positions[offset], end);
                }
              }
              return dom?.getBoundingClientRect();
            });
          }
        });
      });
    }
    if (line == null) {
      for (const { pos, span } of codeEditors) {
        const cm = readCodeEditor(view, pos);
        if (!cm || appliedCodeChanges.get(cm) === span) continue;
        appliedCodeChanges.set(cm, span);
        syncCodeChanges(cm, span, layout);
      }
    }
    return lines.get(line)?.();
  });
  return () => comparisonLineReaders.delete(view.dom);
}

/** 将对比装饰映射到编辑后的文档，移除已更换节点的折叠装饰，避免隐藏新内容。 */
export function mapComparisonDecorations(decorations, tr) {
  const mapped = decorations.map(tr.mapping, tr.doc);
  const changedFolds = mapped
    .find(undefined, undefined, ({ node }) => Boolean(node))
    .filter(({ from, spec }) => tr.doc.nodeAt(from) !== spec.node);
  return changedFolds.length ? mapped.remove(changedFolds) : mapped;
}

/** 按对比布局建立行锚点、对齐占位和差异标记。只有文档块与布局匹配时才折叠或着色。 */
export function comparisonDecorations(doc, layout) {
  if (!layout) return DecorationSet.empty;
  const decorations = [];
  const folds = [];
  const changes = [];
  const positions = new Map();
  const syncPositions = new Map();
  /** 保存同步定位信息。 */
  const rememberSync = (line, position) => {
    const point = layout.syncByLine?.get(line);
    if (point && !syncPositions.has(point)) syncPositions.set(point, position);
  };
  const matches = visitBlocks(doc, layout, (node, position, line, end, spans = [], taskMarkers = []) => {
    const row = layout.rowByLine[line];
    if (layout.foldedLines[line] && layout.foldedLines[end]) {
      folds.push(
        Decoration.node(
          position,
          position + node.nodeSize,
          {
            class: 'history-markdown-diff__hidden-draft-node',
          },
          { node },
        ),
      );
    } else {
      if (row !== undefined && !positions.has(row)) positions.set(row, position);
      rememberSync(line, position);
      visitRenderedSpans(node, position, spans, (entry, span) => {
        if (span.kind !== 'table_cell') rememberSync(span.start, entry.pos);
        addChangeDecorations(entry, span, layout, changes);
      });
      addTaskChanges(node, position, taskMarkers, layout, changes);
    }
  });
  const keys = [...layout.keys, 'end'];
  let position = doc.content.size;
  // 缺失行与折叠行共用下一个文档边界。按对比顺序排列装饰，无须包裹或移动可编辑节点。
  for (let index = keys.length - 1; index >= 0; index--) {
    const key = keys[index];
    position = Math.min(position, positions.get(key) ?? position);
    decorations.push(
      Decoration.widget(
        position,
        (view) => {
          const marker = view.dom.ownerDocument.createElement('div');
          marker.className = 'history-markdown-draft__anchor';
          marker.dataset.historyAnchor = key;
          marker.setAttribute('aria-hidden', 'true');
          return marker;
        },
        { side: index + 1, key: `history-anchor:${key}:${index}`, ignoreSelection: true },
      ),
    );
  }
  for (const [{ key, row, striped }, offset] of syncPositions) {
    decorations.push(Decoration.widget(offset, (view) => {
      const spacer = view.dom.ownerDocument.createElement('div');
      spacer.className = 'history-markdown-draft__sync';
      spacer.dataset.historySync = key;
      spacer.dataset.historySyncRow = row;
      if (striped) spacer.dataset.historySyncGap = '';
      spacer.setAttribute('aria-hidden', 'true');
      return spacer;
    }, {
      side: keys.length + 1,
      key: `history-sync:${row}:${key}:${Boolean(striped)}`,
      ignoreSelection: true,
    }));
  }
  // 解析结果与编辑器认定的列表边界可能不同，单凭位置匹配会误隐藏后面的块。
  return DecorationSet.create(doc, matches ? decorations.concat(folds, changes) : decorations);
}
