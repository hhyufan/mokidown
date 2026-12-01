import { $markSchema } from '@milkdown/kit/utils';
import { normalizeTextColor, textColorInlineStyle } from '@utils/color';

export const textColorMarkName = 'text_color';

/**
 * Inline brush-dyed text mark for Milkdown.
 *
 * Uses priority 40 (outer to emphasis/strong/strikethrough/link at 50) so a
 * coloured run containing nested bold/italic serializes as a single clean span.
 */
export const milkdownTextColorMark = $markSchema(textColorMarkName, () => ({
  inclusive: false,
  priority: 40,
  attrs: {
    color: { default: '#4091ff', validate: 'string' },
  },
  parseDOM: [
    {
      tag: 'span[data-moki-color]',
      getAttrs: (dom) => {
        const raw =
          dom.getAttribute('data-moki-color') ||
          dom.style?.getPropertyValue('--moki-color') ||
          dom.style?.color ||
          '';
        const color = normalizeTextColor(raw, true);
        return color ? { color } : false;
      },
    },
    {
      tag: 'span.moki-text-color',
      getAttrs: (dom) => {
        const raw =
          dom.getAttribute('data-moki-color') ||
          dom.style?.getPropertyValue('--moki-color') ||
          dom.style?.color ||
          '';
        const color = normalizeTextColor(raw, true);
        return color ? { color } : false;
      },
    },
  ],
  toDOM: (mark) => {
    const color = normalizeTextColor(mark.attrs.color, true) || '#4091ff';
    return [
      'span',
      {
        class: 'moki-text-color',
        'data-moki-color': color,
        style: textColorInlineStyle(color),
      },
      0,
    ];
  },
  parseMarkdown: {
    match: (node) => node.type === 'mokiTextColor',
    runner: (state, node, markType) => {
      const color = normalizeTextColor(node.color, true);
      if (!color) {
        state.next(node.children);
        return;
      }
      state.openMark(markType, { color });
      state.next(node.children);
      state.closeMark(markType);
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === textColorMarkName,
    runner: (state, mark) => {
      state.withMark(mark, 'mokiTextColor', undefined, {
        color: mark.attrs.color,
      });
    },
  },
}));

/**
 * Finds the contiguous document range of a `text_color` mark at `$pos`
 * (preferring the mark on the text node under or immediately adjacent to the caret).
 */
function findColorMarkRange(state, markType, $pos) {
  const { parent } = $pos;
  if (!parent.isTextblock) return null;
  const parentStart = $pos.start();

  const checkIndex = (index) => {
    if (index < 0 || index >= parent.childCount) return null;
    const child = parent.child(index);
    const mark = markType.isInSet(child.marks);
    if (!mark) return null;

    let startIndex = index;
    while (startIndex > 0 && mark.isInSet(parent.child(startIndex - 1).marks)) {
      startIndex -= 1;
    }
    let endIndex = index;
    while (
      endIndex + 1 < parent.childCount &&
      mark.isInSet(parent.child(endIndex + 1).marks)
    ) {
      endIndex += 1;
    }
    let from = parentStart;
    for (let i = 0; i < startIndex; i += 1) from += parent.child(i).nodeSize;
    let to = from;
    for (let i = startIndex; i <= endIndex; i += 1) to += parent.child(i).nodeSize;
    return { from, to, mark };
  };

  const currentIndex = $pos.index();
  const offset = $pos.textOffset;
  if (offset > 0) {
    return checkIndex(currentIndex);
  }
  return checkIndex(currentIndex) || checkIndex(currentIndex - 1);
}

export function getActiveMilkdownTextColor(state, markType) {
  if (!state || !markType) return null;
  const { selection, storedMarks } = state;
  if (storedMarks) {
    const stored = markType.isInSet(storedMarks);
    if (stored) return stored.attrs.color;
  }
  if (!selection.empty) {
    let found = null;
    state.doc.nodesBetween(selection.from, selection.to, (node) => {
      if (found) return false;
      const mark = markType.isInSet(node.marks);
      if (mark) {
        found = mark.attrs.color;
        return false;
      }
      return undefined;
    });
    return found;
  }
  return findColorMarkRange(state, markType, selection.$from)?.mark?.attrs?.color ?? null;
}

export function applyMilkdownTextColor(view, markType, rawColor) {
  const color = normalizeTextColor(rawColor, true);
  if (!view || !markType || !color) return false;
  const { state } = view;
  const { selection } = state;
  const mark = markType.create({ color });
  const tr = state.tr;

  if (!selection.empty) {
    tr.removeMark(selection.from, selection.to, markType);
    tr.addMark(selection.from, selection.to, mark);
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  const existing = findColorMarkRange(state, markType, selection.$from);
  if (existing) {
    tr.removeMark(existing.from, existing.to, markType);
    tr.addMark(existing.from, existing.to, mark);
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  tr.removeStoredMark(markType);
  tr.addStoredMark(mark);
  view.dispatch(tr);
  return true;
}

export function clearMilkdownTextColor(view, markType) {
  if (!view || !markType) return false;
  const { state } = view;
  const { selection } = state;
  const tr = state.tr;

  if (!selection.empty) {
    tr.removeMark(selection.from, selection.to, markType);
    tr.removeStoredMark(markType);
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  const existing = findColorMarkRange(state, markType, selection.$from);
  if (existing) {
    tr.removeMark(existing.from, existing.to, markType);
  }
  tr.removeStoredMark(markType);
  view.dispatch(tr);
  return true;
}
