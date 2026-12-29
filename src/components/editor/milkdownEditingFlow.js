import { Plugin, PluginKey, NodeSelection, TextSelection } from '@milkdown/kit/prose/state';
import { gapCursor, GapCursor } from '@milkdown/kit/prose/gapcursor';
import { closeHistory, redo, undo } from '@milkdown/kit/prose/history';
import { Fragment } from '@milkdown/kit/prose/model';
import { liftListItem } from '@milkdown/kit/prose/schema-list';
import { EditorView as CodeMirrorView } from '@codemirror/view';
import { completionStatus } from '@codemirror/autocomplete';
import { $prose } from '@milkdown/kit/utils';
import { isImeComposing } from '@utils/keyboard';
import { matchesHotkey } from '@hooks/useHotkeys';
import { liftInlineMath, inlineMathSlot } from './milkdownMathPreview';
import { milkdownCaretNavigation } from './milkdownEditingScroll';

const enclosedBlocks = new Set(['code_block', 'table', 'math_block', 'table_source_block', 'math_source_block', 'html_block', 'hr']);
const listTypes = new Set(['bullet_list', 'ordered_list']);
const temporaryParagraphsKey = new PluginKey('moki-temporary-paragraphs');

// Empty caret landing places are view state, not document content. Keep them
// out of Markdown, autosave, and clipboard/file consumers until real input.
export function persistentMilkdownDocument(state) {
  const positions = temporaryParagraphsKey.getState(state) || [];
  if (!positions.length) return state.doc;
  const tr = state.tr;
  for (const pos of [...positions].sort((a, b) => b - a)) {
    const node = tr.doc.nodeAt(pos);
    if (node?.type.name === 'paragraph' && !node.content.size) tr.delete(pos, pos + node.nodeSize);
  }
  return tr.doc;
}

function cancelUnusedParagraphs(view) {
  if (!view.editable || view.composing || !temporaryParagraphsKey.getState(view.state)?.length) return;
  view.dispatch(view.state.tr.setMeta(temporaryParagraphsKey, { clear: true }).setMeta('addToHistory', false));
}

function enclosingBlock($pos) {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (enclosedBlocks.has(node.type.name)) return { node, pos: $pos.before(depth) };
  }
  const node = $pos.nodeAfter;
  return node && enclosedBlocks.has(node.type.name) ? { node, pos: $pos.pos } : null;
}

// Reuse adjacent prose, or insert a paragraph on demand. Opening a document
// never adds trailing nodes or modifies its Markdown just to make it editable.
export function moveOutsideBlock(view, block, direction) {
  if (!view.editable || !block) return false;
  const { state } = view;
  const pos = block.pos + (direction > 0 ? block.node.nodeSize : 0);
  const $pos = state.doc.resolve(pos);
  const sibling = direction > 0 ? $pos.nodeAfter : $pos.nodeBefore;
  const tr = state.tr;
  if (sibling?.isTextblock && !sibling.type.spec.code) {
    tr.setSelection(TextSelection.create(tr.doc, direction > 0 ? pos + 1 : pos - 1));
  } else {
    const paragraph = state.schema.nodes.paragraph;
    if (!$pos.parent.canReplaceWith($pos.index(), $pos.index(), paragraph)) return false;
    tr.insert(pos, paragraph.create());
    tr.setMeta(temporaryParagraphsKey, { add: pos });
    tr.setSelection(TextSelection.create(tr.doc, pos + 1));
    tr.setStoredMarks([]);
  }
  view.dispatch(tr.setMeta(milkdownCaretNavigation, true).scrollIntoView());
  view.focus();
  return true;
}

const nativePointer = Symbol('nativePointer');

function isBlankParagraph(node) {
  return node?.type.name === 'paragraph' && !node.content.size;
}

function hasEditableChildren({ node, dom }) {
  return node.childCount && !node.isTextblock && !node.isAtom && !node.type.spec.isolating
    && dom.dataset.mdCollapsed !== 'true';
}

function blankCaretAtPoint(view, target, clientX, clientY) {
  const { doc, schema } = view.state;
  const rtl = view.dom.ownerDocument.defaultView.getComputedStyle(view.dom).direction === 'rtl';
  const x = rtl ? -clientX : clientX;
  const inlineStart = (rect) => rtl ? -rect.right : rect.left;
  const inlineEnd = (rect) => rtl ? -rect.left : rect.right;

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
    // Allow a small margin at the text edge. In tight indents, use at most
    // half of the distance to the next shallower legal caret position.
    if (indent > outerIndent && x < indent - Math.min(8, (indent - outerIndent) / 2)) return null;

    const direction = hit ? (clientY < (rect.top + rect.bottom) / 2 ? -1 : 1) : nearerBefore ? 1 : -1;
    const boundaryIndex = index + (direction > 0 ? 1 : 0);
    const canInsert = parent.canReplaceWith(boundaryIndex, boundaryIndex, schema.nodes.paragraph);
    if (hasEditableChildren(block)) {
      // Follow the nearest child even beyond its bottom edge: a list item or
      // quote can accept a continuation below its last visible block.
      const inner = seek(node, pos + 1, canInsert ? indent : outerIndent);
      if (inner) return inner;
    } else if (isBlankParagraph(node)) {
      // An outdented caret line covers the full editor width. Its left edge
      // belongs to this paragraph, and its indented area can lead back into
      // an adjacent container.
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

// The viewport can be much taller than the contenteditable DOM. Capture clicks
// on that surrounding whitespace too, so an empty file is ready for typing.
export function handleMilkdownBlankPointerDown(view, event) {
  if (!view.editable || view.composing || event.button !== 0 || event.isPrimary === false
    || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
  const target = event.target instanceof Element ? event.target : null;
  const wrapper = view.dom.closest('.md-preview--milkdown');
  if (!target || !wrapper?.contains(target)
    || target.closest('input, textarea, button, select, a, [contenteditable="false"], .milkdown-code-block, .md-code-execution-mount, .editor-context-menu')) return false;
  // Native scrollbar events can target the scroll container itself.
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

function outdentListLine(view) {
  const { state } = view;
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset || $from.parent.type.name !== 'paragraph' || $from.depth < 3) return false;
  const item = $from.node(-1), list = $from.node(-2);
  if (item.type.name !== 'list_item' || !listTypes.has(list.type.name)) return false;
  const paragraphIndex = $from.index(-1);
  if (!paragraphIndex) {
    if ($from.depth < 4 || $from.node(-3).type.name !== 'list_item' ||
        (!$from.parent.content.size && typeof item.attrs.checked !== 'boolean')) return false;
    return liftListItem(item.type)(state, (tr) => view.dispatch(closeHistory(tr)));
  }

  // Split the list at the current item, leaving the preceding blocks in it.
  // The continuation and any following blocks of that item keep their order.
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

// Capture at the wrapper because CodeMirror owns its keyboard events and the
// normal ProseMirror keymap does not see them.
export function handleMilkdownBlockKeyDown(view, event) {
  if (!view.editable || view.composing || isImeComposing(event)) return false;
  const target = event.target instanceof Element ? event.target : null;
  if (!target || target.closest('input, textarea, button, select, .md-code-execution-mount')) return false;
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
  const exitBlock = matchesHotkey(event, 'markdownExitBlock', 'markdownExitBlockAbove');
  if (!exitBlock && (event.altKey ||
    !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Home', 'End', 'Backspace', 'Delete'].includes(event.key))) return false;
  
  // Check if cursor is inside a formula - if so, handle it with the math plugin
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
    // A gap caret is a block boundary, not an empty paragraph. Backspace here
    // must not delete the preceding HTML/code/table as if it were whitespace.
    if (selection instanceof GapCursor) {
      event.preventDefault(); event.stopPropagation(); return true;
    }
    // Deleting an authored empty line must not select/delete the block before
    // it. At a heading boundary, remove the empty paragraph before downgrading.
    if ($from.depth > 0) {
      const pos = $from.before();
      const paragraph = $from.parent;
      const parent = $from.node($from.depth - 1);
      // 列表项的首段落是必需节点；直接删它会被补回，必须提升整个列表项。
      if (paragraph.type.name === 'paragraph' && !paragraph.content.size
        && parent.type.name === 'list_item' && $from.index(-1) === 0 && parent.childCount > 1) {
        if (!liftListItem(parent.type)(view.state, (tr) => view.dispatch(closeHistory(tr)))) return false;
        view.focus();
        event.preventDefault(); event.stopPropagation(); return true;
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
    // Chromium's native Home/End can land on a centered heading's decorative
    // pseudo-element. Keep the document selection in sync at its outer lines.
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
      // A single long code line can wrap over several screen lines. Let the
      // editor traverse those lines before leaving the block.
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
        // Only escape at the outermost cell, with the caret at its boundary.
        // Enter/Tab and arrows inside other cells keep their native behavior.
        const { $from } = selection;
        if ($from.pos === block.pos + block.node.nodeSize - 4 && event.key === 'ArrowDown' && view.endOfTextblock('down')) direction = 1;
        if ($from.pos === block.pos + 4 && event.key === 'ArrowUp' && view.endOfTextblock('up')) direction = -1;
      }
    }
  }
  if (!direction || !moveOutsideBlock(view, block, direction)) return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}

export const createMilkdownEditingFlowPlugin = () => new Plugin({
  key: temporaryParagraphsKey,
  state: {
    init: () => [],
    apply(tr, positions) {
      const next = [];
      for (const pos of positions) {
        const mapped = tr.mapping.mapResult(pos, 1);
        const node = tr.doc.nodeAt(mapped.pos);
        // Typing, pasting an image, or converting the paragraph to a heading
        // commits it. Never remove an existing or user-authored empty line.
        if (!mapped.deleted && node?.type.name === 'paragraph' && !node.content.size) next.push(mapped.pos);
      }
      const added = tr.getMeta(temporaryParagraphsKey)?.add;
      if (Number.isInteger(added)) next.push(added);
      return [...new Set(next)];
    },
  },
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
  view(view) {
    let disposed = false;
    const document = view.dom.ownerDocument;
    const pointerdown = (event) => {
      if (event.button !== 0 || event.isPrimary === false || view.composing) return;
      const positions = temporaryParagraphsKey.getState(view.state) || [];
      const within = positions.some((pos) => view.nodeDOM(pos)?.contains(event.target));
      if (!within) cancelUnusedParagraphs(view);
    };
    const focusout = () => queueMicrotask(() => {
      if (disposed) return;
      const active = document.activeElement;
      if (active === view.dom) return;
      const positions = temporaryParagraphsKey.getState(view.state) || [];
      if (!positions.some((pos) => view.nodeDOM(pos)?.contains(active))) cancelUnusedParagraphs(view);
    });
    document.addEventListener('pointerdown', pointerdown, true);
    view.dom.addEventListener('focusout', focusout);
    return { destroy() {
      disposed = true;
      document.removeEventListener('pointerdown', pointerdown, true);
      view.dom.removeEventListener('focusout', focusout);
    } };
  },
  props: {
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
