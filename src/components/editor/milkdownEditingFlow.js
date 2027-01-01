import { EditorState, Plugin, PluginKey, NodeSelection, TextSelection } from '@milkdown/kit/prose/state';
import { gapCursor, GapCursor } from '@milkdown/kit/prose/gapcursor';
import { closeHistory, history, isHistoryTransaction, redo, undo } from '@milkdown/kit/prose/history';
import { Fragment } from '@milkdown/kit/prose/model';
import { EditorView as CodeMirrorView } from '@codemirror/view';
import { completionStatus } from '@codemirror/autocomplete';
import { $prose } from '@milkdown/kit/utils';
import { isImeComposing } from '@utils/keyboard';
import { matchesHotkey } from '@hooks/useHotkeys';
import { liftInlineMath, inlineMathSlot } from './milkdownMathPreview';
import { liftMilkdownListItems } from './milkdownListEditing';
import { milkdownCaretNavigation } from './milkdownEditingScroll';
import { persistentInputState } from './milkdownComposition';

const enclosedBlocks = new Set(['code_block', 'table', 'math_block', 'table_source_block', 'math_source_block', 'html_block', 'hr']);
const listTypes = new Set(['bullet_list', 'ordered_list']);
const temporaryParagraphsKey = new PluginKey('moki-temporary-paragraphs');

/**
 * 导航不会占用撤销次数。第一次实际编辑落点时，只在历史记录中把空段和输入合并为一步。
 * 先抵消导航留下的位置映射，保证更早的撤销仍能找到下方的块。视图和输入法只收到原事务。
 */
export function createLandingHistory(options) {
  const { spec } = history(options);
  const field = spec.state;
  return new Plugin({
    ...spec,
    state: {
      ...field,
      /** 仅重建临时段落里的首次编辑，保留原生撤销、重做和组词的分组规则。 */
      apply(tr, value, previous, next) {
        const { $from } = previous.selection;
        if (!tr.docChanged || !$from.depth || !temporaryParagraphsKey.getState(previous)?.includes($from.before())
          || isHistoryTransaction(tr) || tr.getMeta('addToHistory') === false
          || tr.getMeta('appendedTransaction')?.getMeta('addToHistory') === false) {
          return field.apply(tr, value, previous, next);
        }
        const pos = $from.before();
        const mapped = tr.mapping.mapResult(pos);
        // 回车会把选区送进新段落，即使原落点仍为空，这次主动换行也必须能撤销。
        if (!mapped.deleted && isBlankParagraph(tr.doc.nodeAt(mapped.pos)) && tr.mapping.map(pos + 1) === mapped.pos + 1)
          return field.apply(tr, value, previous, next);
        const remove = previous.tr.delete(pos, $from.after()).setMeta('addToHistory', false);
        const base = EditorState.create({ doc: remove.doc, selection: remove.selection });
        const edit = closeHistory(base.tr).insert(pos, $from.parent).setTime(tr.time);
        if (tr.getMeta('composition') != null) edit.setMeta('composition', tr.getMeta('composition'));
        for (const step of tr.steps) edit.step(step);
        return field.apply(edit, field.apply(remove, value, previous, base), base, next);
      },
    },
  });
}

/**
 * 为保存、复制和跨模式撤销生成文档快照，过滤仅用于安放光标的临时空段落。
 * 不派发事务，不影响当前选区，也保留用户主动输入的空行。
 */
export function persistentMilkdownDocument(state) {
  state = persistentInputState(state);
  const positions = temporaryParagraphsKey.getState(state) || [];
  if (!positions.length) return state.doc;
  const tr = state.tr;
  for (const pos of [...positions].sort((a, b) => b - a)) {
    const node = tr.doc.nodeAt(pos);
    if (node?.type.name === 'paragraph' && !node.content.size) tr.delete(pos, pos + node.nodeSize);
  }
  return tr.doc;
}

/** 撤销未实际使用的临时段落。 */
function cancelUnusedParagraphs(view) {
  if (!view.editable || view.composing || !temporaryParagraphsKey.getState(view.state)?.length) return;
  view.dispatch(view.state.tr.setMeta(temporaryParagraphsKey, { clear: true }).setMeta('addToHistory', false));
}

/** 定位光标所在块。 */
function enclosingBlock($pos) {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (enclosedBlocks.has(node.type.name)) return { node, pos: $pos.before(depth) };
  }
  const node = $pos.nodeAfter;
  return node && enclosedBlocks.has(node.type.name) ? { node, pos: $pos.pos } : null;
}

/**
 * 把光标移到块前（direction < 0）或块后（direction > 0）。方向键可以直接进入标题，
 * 显式退出块时只复用相邻正文段落，避免续写时修改章节名。缺少落点时尝试插入临时段落。
 */
export function moveOutsideBlock(view, block, direction, { proseOnly = false } = {}) {
  if (!view.editable || !block) return false;
  const { state } = view;
  const pos = block.pos + (direction > 0 ? block.node.nodeSize : 0);
  const $pos = state.doc.resolve(pos);
  const sibling = direction > 0 ? $pos.nodeAfter : $pos.nodeBefore;
  const tr = state.tr;
  const canReuse = proseOnly
    ? sibling?.type === state.schema.nodes.paragraph
    : sibling?.isTextblock && !sibling.type.spec.code;
  if (canReuse) {
    tr.setSelection(TextSelection.create(tr.doc, direction > 0 ? pos + 1 : pos - 1));
  } else {
    const paragraph = state.schema.nodes.paragraph;
    if (!$pos.parent.canReplaceWith($pos.index(), $pos.index(), paragraph)) return false;
    // 导航本身不应占用撤销栈。首次输入时再将临时段落和内容合为一次实际编辑。
    closeHistory(tr).insert(pos, paragraph.create()).setMeta('addToHistory', false);
    tr.setMeta(temporaryParagraphsKey, { add: pos });
    tr.setSelection(TextSelection.create(tr.doc, pos + 1));
    tr.setStoredMarks([]);
  }
  view.dispatch(tr.setMeta(milkdownCaretNavigation, true).scrollIntoView());
  view.focus();
  return true;
}

const nativePointer = Symbol('nativePointer');

/** 检查空白段落。 */
function isBlankParagraph(node) {
  return node?.type.name === 'paragraph' && !node.content.size;
}

/** 判断块内是否仍可输入。 */
function hasEditableChildren({ node, dom }) {
  return node.childCount && !node.isTextblock && !node.isAtom && !node.type.spec.isolating
    && dom.dataset.mdCollapsed !== 'true';
}

/** 查找点击位置对应的空白插入点。 */
function blankCaretAtPoint(view, target, clientX, clientY) {
  const { doc, schema } = view.state;
  const rtl = view.dom.ownerDocument.defaultView.getComputedStyle(view.dom).direction === 'rtl';
  const x = rtl ? -clientX : clientX;
  /** 取得行内内容起点。 */
  const inlineStart = (rect) => rtl ? -rect.right : rect.left;
  /** 取得行内内容终点。 */
  const inlineEnd = (rect) => rtl ? -rect.left : rect.right;

  /** 沿目标方向寻找可编辑位置。 */
  function seek(parent, start, outerIndent) {
    let preceding;
    let before;
    let after;
    let hit;
    parent.forEach((node, offset, index) => {
      if (after || (hit && !isBlankParagraph(hit.node)) || !node.isBlock) return;
      const pos = start + offset;
      const dom = view.nodeDOM(pos);
      if (!(dom instanceof Element)) return;
      const surface = node.type.spec.tableRole === 'table' ? dom.querySelector('table') ?? dom : dom;
      const rect = surface.getBoundingClientRect();
      if (rect.bottom <= rect.top) return;
      const block = { node, dom, surface, pos, index, rect };
      if (hit || clientY < rect.top) {
        after = block;
      } else if (clientY >= rect.bottom) {
        preceding = before;
        before = block;
      } else {
        hit = block;
      }
    });

    const nearerBefore = before && (!after || clientY - before.rect.bottom <= after.rect.top - clientY);
    const block = hit ?? (nearerBefore ? before : after);
    if (!block) return null;
    const { node, surface, pos, rect, index } = block;
    const indent = inlineStart(rect);
    // 文字边缘留少量点击余量，最多占到上一级可落点缩进距离的一半。
    if (indent > outerIndent && x < indent - Math.min(8, (indent - outerIndent) / 2)) return null;

    const direction = hit ? (clientY < (rect.top + rect.bottom) / 2 ? -1 : 1) : nearerBefore ? 1 : -1;
    const boundaryIndex = index + (direction > 0 ? 1 : 0);
    const canInsert = parent.canReplaceWith(boundaryIndex, boundaryIndex, schema.nodes.paragraph);
    if (hasEditableChildren(block)) {
      // 即使点击落在末块下方，也尝试在最近的列表项或引用内续写。
      const inner = seek(node, pos + 1, canInsert ? indent : outerIndent);
      if (inner) return inner;
    } else if (isBlankParagraph(node)) {
      // 减少缩进后的空行占满整行。点击行首落在本段，点击缩进区域可回到相邻容器内。
      const neighbors = [block === before ? preceding : before, block === after ? null : after];
      for (const neighbor of neighbors) {
        if (!neighbor || !hasEditableChildren(neighbor)) continue;
        const inner = seek(neighbor.node, neighbor.pos + 1, indent);
        if (inner && inner !== nativePointer && inner.indent > indent) return inner;
      }
      return { position: pos + 1, indent };
    } else if (hit && (surface.contains(target) || (x >= indent && x <= inlineEnd(rect)))) {
      return nativePointer;
    }

    if (node.isTextblock && !node.type.spec.code && !enclosedBlocks.has(node.type.name)
      && !(node.type.name === 'heading' && direction > 0)) {
      return { position: direction > 0 ? pos + node.nodeSize - 1 : pos + 1, indent };
    }
    return canInsert ? { block, direction, indent } : null;
  }

  const caret = seek(doc, 0, Infinity);
  return caret === nativePointer ? null : caret;
}

/**
 * 将编辑区留白处的主键点击映射为可输入的位置，覆盖空文档和正文下方的可视区域。
 * 命中交互控件、滚动条或已有文本时保留原生行为。仅在已安放光标时拦截事件。
 */
export function handleMilkdownBlankPointerDown(view, event) {
  if (!view.editable || view.composing || event.button !== 0 || event.isPrimary === false
    || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
  const target = event.target instanceof Element ? event.target : null;
  const wrapper = view.dom.closest('.md-preview--milkdown');
  if (!target || !wrapper?.contains(target)
    || target.closest('input, textarea, button, select, a, [contenteditable="false"], .milkdown-code-block, .md-code-execution-mount, .editor-context-menu')) return false;
  // 原生滚动条上的事件也可能以滚动容器为目标。
  if (target === wrapper || target.matches('.tableWrapper')) {
    const { left, top } = target.getBoundingClientRect();
    const x = event.clientX - left - target.clientLeft;
    const y = event.clientY - top - target.clientTop;
    if ((target.scrollHeight > target.clientHeight && (x < 0 || x >= target.clientWidth))
      || (target.scrollWidth > target.clientWidth && y >= target.clientHeight)) return false;
  }
  const { state } = view;
  const first = state.doc.firstChild;
  const empty = !first || (state.doc.childCount === 1 && first.type.name === 'paragraph' && !first.content.size);
  if (empty) {
    const tr = state.tr;
    if (!first) tr.insert(0, state.schema.nodes.paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, 1)).setStoredMarks([]);
    view.dispatch(tr.scrollIntoView()); view.focus();
  } else {
    if (target.closest('h1, h2, h3, h4, h5, h6, .tableWrapper table')) return false;
    const paragraph = target.closest('p');
    if (paragraph && view.dom.contains(paragraph)) {
      const $start = state.doc.resolve(view.posAtDOM(paragraph, 0));
      if ($start.parent.type === state.schema.nodes.paragraph && $start.parent.content.size) return false;
    }
    const caret = blankCaretAtPoint(view, target, event.clientX, event.clientY);
    if (!caret) return false;
    if (caret.position != null) {
      view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, caret.position)).scrollIntoView());
      view.focus();
    } else if (!moveOutsideBlock(view, caret.block, caret.direction)) return false;
  }
  event.preventDefault(); event.stopPropagation(); return true;
}

/** 降低当前列表项缩进。 */
function outdentListLine(view) {
  const { state } = view;
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset || $from.parent.type.name !== 'paragraph' || $from.depth < 3) return false;
  const item = $from.node(-1), list = $from.node(-2);
  if (item.type.name !== 'list_item' || !listTypes.has(list.type.name)) return false;
  const paragraphIndex = $from.index(-1);
  if (!paragraphIndex) {
    if ($from.node(-3).type.name !== 'list_item') {
      // 空项结束有序列表时保留后半段的原编号，其余外层首段沿用原生换行。
      if (list.type.name !== 'ordered_list' || $from.index(-2) + 1 === list.childCount
        || $from.parent.content.size || item.childCount > 1) return false;
    } else if (!$from.parent.content.size && typeof item.attrs.checked !== 'boolean') return false;
    return liftMilkdownListItems(view);
  }

  // 从当前列表项的续行处分开，前面的块仍留在列表内，续行和后续块按原顺序移出。
  const itemIndex = $from.index(-2), listPos = $from.before($from.depth - 2);
  const precedingItem = item.copy(item.content.cutByIndex(0, paragraphIndex));
  const preceding = list.copy(list.content.cutByIndex(0, itemIndex).append(Fragment.from(precedingItem)));
  let replacement = Fragment.from(preceding).append(item.content.cutByIndex(paragraphIndex, item.childCount));
  if (itemIndex + 1 < list.childCount) {
    const attrs = list.type.name === 'ordered_list' ? { ...list.attrs, order: list.attrs.order + itemIndex + 1 } : list.attrs;
    replacement = replacement.append(Fragment.from(list.type.create(attrs, list.content.cutByIndex(itemIndex + 1, list.childCount))));
  }
  const $list = state.doc.resolve(listPos);
  if (!$list.parent.canReplace($list.index(), $list.index() + 1, replacement)) return false;
  const tr = closeHistory(state.tr).replaceWith(listPos, listPos + list.nodeSize, replacement);
  tr.setSelection(TextSelection.create(tr.doc, listPos + preceding.nodeSize + 1));
  view.dispatch(tr.scrollIntoView());
  return true;
}

/** 移除光标附近的分隔线。 */
function removeHorizontalRule(view, backward) {
  const { state } = view;
  const { selection } = state;
  const { $from } = selection;
  let boundary = $from;
  if (selection instanceof NodeSelection) {
    if (selection.node.type.name !== 'hr') return false;
    backward = false;
  } else if (selection instanceof TextSelection && selection.empty && $from.parent.isTextblock) {
    const atEdge = $from.parentOffset === (backward ? 0 : $from.parent.content.size);
    if (!atEdge) return false;
    boundary = state.doc.resolve(backward ? $from.before() : $from.after());
  } else if (!(selection instanceof GapCursor)) {
    return false;
  }
  const rule = backward ? boundary.nodeBefore : boundary.nodeAfter;
  if (rule?.type.name !== 'hr') return false;
  const from = backward ? boundary.pos - rule.nodeSize : boundary.pos;
  view.dispatch(closeHistory(state.tr).delete(from, from + rule.nodeSize).scrollIntoView());
  view.focus();
  return true;
}

/** 将光标移出当前列表。 */
function movePastList(view, key) {
  const { doc, selection } = view.state;
  const { $from } = selection;
  if (!(selection instanceof TextSelection) || !selection.empty || $from.depth < 3) return false;
  const list = $from.node(1);
  if (!listTypes.has(list.type.name)) return false;
  const after = doc.resolve($from.after(1));
  if (after.nodeAfter && (after.nodeAfter.type.name !== 'paragraph' || after.nodeAfter.content.size))
    return false;

  const last = TextSelection.findFrom(after, -1, true);
  const atEnd = last && (key === 'ArrowRight' ? $from.pos === last.from
    : $from.sameParent(last.$from) && view.endOfTextblock('down'));
  return atEnd ? moveOutsideBlock(view, { node: list, pos: $from.before(1) }, 1) : false;
}

/**
 * 在外层捕获代码块与正文的撤销、重做和跨块导航，覆盖 ProseMirror 收不到的 CodeMirror 按键。
 * 输入法组词期间放行按键。只有命令执行成功或需要保护块边界时才拦截事件。
 */
export function handleMilkdownBlockKeyDown(view, event) {
  if (!view.editable || view.composing || isImeComposing(event)) return false;
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return false;
  // 收起 Mermaid 源码后焦点还在切换按钮，允许立即撤销或重做刚刚的编辑。
  const control = target.closest('input, textarea, button, select, .md-code-execution-mount');
  if (control && (event.altKey || !control.matches('.milkdown-code-block .preview-toggle-button'))) return false;
  if ((event.ctrlKey || event.metaKey) && view.dom?.contains(target)) {
    const key = event.key.toLowerCase();
    const command = key === 'z' ? (event.shiftKey ? redo : undo) : key === 'y' && !event.shiftKey ? redo : null;
    if (command?.(view.state, view.dispatch)) {
      event.preventDefault();
      event.stopPropagation();
      if (!target.isConnected) view.focus();
      return true;
    }
  }
  if (control) return false;
  const exitBlock = matchesHotkey(event, 'markdownExitBlock', 'markdownExitBlockAbove');
  if (!exitBlock && (event.altKey ||
    !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Home', 'End', 'Backspace', 'Delete'].includes(event.key))) return false;
  
  // 公式内的 Enter 优先交给公式插件，避免先拆开列表项。
  if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.shiftKey && !target.closest('.cm-editor')) {
    const { state } = view;
    const { selection } = state;
    if (selection.empty) {
      const slot = inlineMathSlot(state);
      if (slot && liftInlineMath(view, slot)) {
        event.preventDefault(); event.stopPropagation(); return true;
      }
    }
    
    if (outdentListLine(view)) {
      event.preventDefault(); event.stopPropagation(); return true;
    }
  }
  const { selection } = view.state;
  if (['ArrowDown', 'ArrowRight'].includes(event.key)
    && !event.ctrlKey && !event.metaKey && !event.shiftKey && !target.closest('.cm-editor')
    && movePastList(view, event.key)) {
    event.preventDefault(); event.stopPropagation(); return true;
  }
  if (['Backspace', 'Delete'].includes(event.key)
    && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    if (target.closest('.cm-editor')) return false;
    if (removeHorizontalRule(view, event.key === 'Backspace')) {
      event.preventDefault(); event.stopPropagation(); return true;
    }
    if (!selection.empty) return false;
    const { $from } = selection;
    // 块间光标代表两个块的边界。退格时保护相邻的 HTML、代码块和表格。
    if (selection instanceof GapCursor) {
      event.preventDefault(); event.stopPropagation(); return true;
    }
    // 删除用户输入的空行时保留相邻块；在标题开头退格时优先删掉前一空段落。
    if ($from.depth > 0) {
      const pos = $from.before();
      const paragraph = $from.parent;
      const parent = $from.node($from.depth - 1);
      if (paragraph.type.name === 'paragraph' && !$from.parentOffset
        && parent.type.name === 'list_item' && $from.index(-1) === 0) {
        // 列表项的首段落是必需节点。提升整个项，保留后续子项和有序列表的编号。
        const emptyHead = !paragraph.content.size && parent.childCount > 1;
        const list = $from.node(-2);
        const firstItem = event.key === 'Backspace' && $from.index(-2) === 0
          && $from.node(-3).type.name !== 'list_item'
          && (parent.childCount > 1 || (list.type.name === 'ordered_list' && list.childCount > 1));
        if (emptyHead || firstItem) {
          if (!liftMilkdownListItems(view)) return false;
          view.focus();
          event.preventDefault(); event.stopPropagation(); return true;
        }
      }
      const previous = view.state.doc.resolve(pos).nodeBefore;
      let from;
      let to;
      if (paragraph.type.name === 'paragraph' && !paragraph.content.size && $from.node($from.depth - 1).childCount > 1) {
        from = pos; to = pos + paragraph.nodeSize;
      } else if (event.key === 'Backspace' && paragraph.type.name === 'heading' && !$from.parentOffset
        && previous?.type.name === 'paragraph' && !previous.content.size) {
        from = pos - previous.nodeSize; to = pos;
      }
      if (from != null) {
        const tr = view.state.tr.delete(from, to);
        const $boundary = tr.doc.resolve(from);
        const besideBlock = $boundary.nodeBefore?.isAtom || $boundary.nodeAfter?.isAtom
          || $boundary.nodeBefore?.type.spec.isolating || $boundary.nodeAfter?.type.spec.isolating;
        tr.setSelection(paragraph.type.name === 'heading'
          ? TextSelection.create(tr.doc, tr.mapping.map(selection.from))
          : besideBlock && GapCursor.valid($boundary) ? new GapCursor($boundary)
            : TextSelection.near($boundary, event.key === 'Backspace' ? -1 : 1));
        view.dispatch(tr.scrollIntoView()); view.focus();
        event.preventDefault(); event.stopPropagation(); return true;
      }
      const side = event.key === 'Backspace' ? $from.nodeBefore : $from.nodeAfter;
      if (side?.type.name === 'html') {
        const cursor = $from.pos + (event.key === 'Backspace' ? -side.nodeSize : side.nodeSize);
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, cursor)).scrollIntoView());
        event.preventDefault(); event.stopPropagation(); return true;
      }
    }
    return false;
  }
  if (['Home', 'End'].includes(event.key) && selection.empty && selection.$from.parent.type.name === 'heading'
    && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    // 点击正文后 selectionchange 可能晚于按键。此时浏览器已在别处，不能把光标拉回旧标题。
    const focusNode = view.dom.ownerDocument.getSelection()?.focusNode;
    if (focusNode && !view.nodeDOM(selection.$from.before())?.contains(focusNode)) return false;
    // Chromium 的 Home/End 可能落在居中标题的装饰伪元素上。首尾行需显式同步文档选区。
    const start = selection.$from.start();
    const end = selection.$from.end();
    const caret = view.coordsAtPos(selection.from);
    const first = view.coordsAtPos(start);
    const last = view.coordsAtPos(end);
    const position = event.key === 'End' && caret.bottom > last.top ? end
      : event.key === 'Home' && caret.top < first.bottom ? start : null;
    if (position == null) return false;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, position)));
    event.preventDefault(); event.stopPropagation(); return true;
  }
  const cmDOM = target.closest('.cm-editor');
  let block;
  let direction;
  const exitDirection = exitBlock === 'markdownExitBlockAbove' ? -1 : 1;
  if (cmDOM) {
    const cm = CodeMirrorView.findFromDOM(cmDOM);
    if (!cm || !cm.state.selection.main.empty || completionStatus(cm.state) === 'active') return false;
    const codeDOM = cmDOM.closest('.milkdown-code-block');
    block = enclosingBlock(view.state.doc.resolve(view.posAtDOM(codeDOM, 0)));
    if (!block) return false;
    if (exitBlock) direction = exitDirection;
    else {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return false;
      const { head } = cm.state.selection.main;
      const line = cm.state.doc.lineAt(head);
      const caret = cm.coordsAtPos(head);
      const first = cm.coordsAtPos(0);
      const last = cm.coordsAtPos(cm.state.doc.length);
      // 长代码行可能折成多个视觉行。上下键到达首尾视觉行后才允许离开代码块。
      if (event.key === 'ArrowDown' && line.to === cm.state.doc.length && caret && last && caret.bottom > last.top) direction = 1;
      if (event.key === 'ArrowUp' && line.from === 0 && caret && first && caret.top < first.bottom) direction = -1;
      if (event.key === 'ArrowRight' && head === cm.state.doc.length) direction = 1;
      if (event.key === 'ArrowLeft' && head === 0) direction = -1;
    }
  } else {
    const { selection } = view.state;
    block = selection instanceof NodeSelection && enclosedBlocks.has(selection.node.type.name)
      ? { pos: selection.from, node: selection.node } : enclosingBlock(selection.$from);
    if (!block || (!selection.empty && !(selection instanceof NodeSelection))) return false;
    if (exitBlock) direction = exitDirection;
    else {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return false;
      if (selection instanceof NodeSelection) {
        if (['Enter', 'ArrowDown', 'ArrowRight'].includes(event.key)) direction = 1;
        if (['ArrowUp', 'ArrowLeft'].includes(event.key)) direction = -1;
      } else if (block.node.type.name === 'table') {
        // 首尾单元格的边界才允许方向键离开表格，其余单元格保留原生导航。
        const { $from } = selection;
        if ($from.pos === block.pos + block.node.nodeSize - 4 && event.key === 'ArrowDown' && view.endOfTextblock('down')) direction = 1;
        if ($from.pos === block.pos + 4 && event.key === 'ArrowUp' && view.endOfTextblock('up')) direction = -1;
      }
    }
  }
  if (!direction || !moveOutsideBlock(view, block, direction, { proseOnly: Boolean(exitBlock) })) return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}

/** 跟踪为跨块导航创建的临时段落。选区移出或编辑器失焦后清理未使用的段落，清理不计入撤销历史。 */
export const createMilkdownEditingFlowPlugin = () => new Plugin({
  key: temporaryParagraphsKey,
  state: {
    /** 建立空白编辑状态。 */
    init: () => [],
    /** 按事务更新临时段落位置。 */
    apply(tr, positions) {
      const next = [];
      for (const pos of positions) {
        const mapped = tr.mapping.mapResult(pos, 1);
        const node = tr.doc.nodeAt(mapped.pos);
        if (!mapped.deleted && isBlankParagraph(node)) next.push(mapped.pos);
      }
      const added = tr.getMeta(temporaryParagraphsKey)?.add;
      if (Number.isInteger(added)) next.push(added);
      return [...new Set(next)];
    },
  },
  /** 编辑完成后清理占位内容。 */
  appendTransaction(transactions, _previous, state) {
    const positions = temporaryParagraphsKey.getState(state) || [];
    const clear = transactions.some((tr) => tr.getMeta(temporaryParagraphsKey)?.clear);
    const unused = positions.filter((pos) => {
      const node = state.doc.nodeAt(pos);
      if (!node || node.type.name !== 'paragraph' || node.content.size) return false;
      const inside = state.selection.from >= pos + 1 && state.selection.to <= pos + node.nodeSize - 1;
      return clear || !inside;
    });
    if (!unused.length) return null;
    const tr = state.tr.setMeta('addToHistory', false);
    for (const pos of unused.sort((a, b) => b - a)) tr.delete(pos, pos + state.doc.nodeAt(pos).nodeSize);
    return tr;
  },
  /** 监听临时段落的交互。 */
  view(view) {
    let disposed = false;
    const document = view.dom.ownerDocument;
    let pressedControl = null;
    let cleanupTimer;
    /** 等浏览器派发完点击再撤掉空段，避免按下与抬起之间按钮向上移动，首次点击落空。 */
    const finishPress = (event) => {
      if (pressedControl == null || (event.pointerId != null && event.pointerId !== pressedControl)) return;
      pressedControl = null;
      cleanupTimer = setTimeout(() => cancelUnusedParagraphs(view), 0);
    };
    /** 按指针位置准备空白插入点。 */
    const pointerdown = (event) => {
      if (event.button !== 0 || event.isPrimary === false || view.composing) return;
      clearTimeout(cleanupTimer);
      pressedControl = null;
      const positions = temporaryParagraphsKey.getState(view.state) || [];
      if (!positions.length) return;
      if (view.dom.contains(event.target) && event.target.closest?.('button, a, [role="button"]')) {
        pressedControl = event.pointerId;
        return;
      }
      const within = positions.some((pos) => view.nodeDOM(pos)?.contains(event.target));
      if (!within) cancelUnusedParagraphs(view);
    };
    /** 移出焦点时清理临时段落。 */
    const focusout = () => queueMicrotask(() => {
      if (disposed || pressedControl != null) return;
      const active = document.activeElement;
      if (active === view.dom) return;
      const positions = temporaryParagraphsKey.getState(view.state) || [];
      if (!positions.some((pos) => view.nodeDOM(pos)?.contains(active))) cancelUnusedParagraphs(view);
    });
    document.addEventListener('pointerdown', pointerdown, true);
    document.addEventListener('pointerup', finishPress, true);
    document.addEventListener('pointercancel', finishPress, true);
    document.defaultView.addEventListener('blur', finishPress);
    view.dom.addEventListener('focusout', focusout);
    return {
      /** 解除编辑流程监听。 */
      destroy() {
        disposed = true;
        clearTimeout(cleanupTimer);
        document.removeEventListener('pointerdown', pointerdown, true);
        document.removeEventListener('pointerup', finishPress, true);
        document.removeEventListener('pointercancel', finishPress, true);
        document.defaultView.removeEventListener('blur', finishPress);
        view.dom.removeEventListener('focusout', focusout);
      },
    };
  },
  props: {
    /** 将空白区域点击转成可输入位置。 */
    handleClick(view, _pos, event) {
      if (!view.editable || event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey) return false;
      const target = event.target instanceof Element ? event.target : null;
      const heading = target?.closest('h1,h2,h3,h4,h5,h6');
      if (heading && view.dom.contains(heading)) {
        const start = view.posAtDOM(heading, 0);
        const $start = view.state.doc.resolve(start);
        if ($start.parent.type.name !== 'heading') return false;
        const end = start + $start.parent.content.size;
        const first = view.coordsAtPos(start);
        const last = view.coordsAtPos(end);
        let position;
        if (event.clientX >= last.right && event.clientY >= last.top && event.clientY <= last.bottom) position = end;
        if (event.clientX <= first.left && event.clientY >= first.top && event.clientY <= first.bottom) position = start;
        if (position == null) return false;
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, position)));
        view.focus(); return true;
      }
      return false;
    },
  },
});

export const milkdownEditingFlow = $prose(() => createMilkdownEditingFlowPlugin());

export const milkdownGapCursor = $prose(() => gapCursor());
