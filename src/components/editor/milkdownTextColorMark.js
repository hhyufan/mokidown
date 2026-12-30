import { marksCtx } from '@milkdown/kit/core';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $markSchema, $prose } from '@milkdown/kit/utils';
import { normalizeTextColor, textColorInlineStyle } from '@utils/color';
import { liveSyntaxKey } from './milkdownLiveSyntax';

export const textColorMarkName = 'text_color';
const inlineCodeDyeBridgeKey = new PluginKey('moki-inline-code-dye-bridge');

/**
 * 将笔刷颜色和笔记标记级别附在文字上。优先级 40 让颜色包裹粗体、斜体等标记，
 * 同一颜色的文字即使含多种样式，也能序列化为一个 span。
 */
export const milkdownTextColorMark = $markSchema(textColorMarkName, () => ({
  inclusive: false,
  priority: 40,
  attrs: {
    color: { default: '#4091ff', validate: 'string' },
    noteMarkIndex: { default: null },
  },
  parseDOM: [
    {
      tag: 'span[data-moki-color]',
      /** 解析行内颜色属性。 */
      getAttrs: (dom) => {
        const raw =
          dom.getAttribute('data-moki-color') ||
          dom.style?.getPropertyValue('--moki-color') ||
          dom.style?.color ||
          '';
        const color = normalizeTextColor(raw, true);
        return color
          ? {
              color,
              noteMarkIndex: dom.getAttribute('data-moki-mark-index') || null,
            }
          : false;
      },
    },
    {
      tag: 'span.moki-text-color',
      /** 读取元素样式声明中的文字色。 */
      getAttrs: (dom) => {
        const raw =
          dom.getAttribute('data-moki-color') ||
          dom.style?.getPropertyValue('--moki-color') ||
          dom.style?.color ||
          '';
        const color = normalizeTextColor(raw, true);
        return color
          ? {
              color,
              noteMarkIndex: dom.getAttribute('data-moki-mark-index') || null,
            }
          : false;
      },
    },
  ],
  /** 生成带颜色的行内标记。 */
  toDOM: (mark) => {
    const color = normalizeTextColor(mark.attrs.color, true) || '#4091ff';
    const noteMarkIndex = mark.attrs.noteMarkIndex;
    return [
      'span',
      {
        class: 'moki-text-color',
        'data-moki-color': color,
        ...(noteMarkIndex != null
          ? { 'data-moki-mark-index': String(noteMarkIndex) }
          : {}),
        style: textColorInlineStyle(color),
      },
      0,
    ];
  },
  parseMarkdown: {
    /** 识别带颜色的文本片段。 */
    match: (node) => node.type === 'mokiTextColor',
    /** 应用文字颜色属性。 */
    runner: (state, node, markType) => {
      const color = normalizeTextColor(node.color, true);
      if (!color) {
        state.next(node.children);
        return;
      }
      state.openMark(markType, {
        color,
        noteMarkIndex: node.noteMarkIndex ?? null,
      });
      state.next(node.children);
      state.closeMark(markType);
    },
  },
  toMarkdown: {
    /** 匹配编辑器中的颜色标记。 */
    match: (mark) => mark.type.name === textColorMarkName,
    /** 还原文字的颜色声明。 */
    runner: (state, mark) => {
      state.withMark(mark, 'mokiTextColor', undefined, {
        color: mark.attrs.color,
        noteMarkIndex: mark.attrs.noteMarkIndex,
      });
    },
  },
}));

/** 从光标所在或紧邻的文本节点向两侧查找连续的同色标记范围。 */
function findColorMarkRange(state, markType, $pos) {
  const { parent } = $pos;
  if (!parent.isTextblock) return null;
  const parentStart = $pos.start();

  /** 校验当前语法偏移。 */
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

/** 优先读取待输入的颜色，否则取选区内首个颜色或光标旁的颜色。找不到时返回 null。 */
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

/** 为选区或光标处的连续色段设置颜色和可选的标记级别。未命中色段时设置下一次输入的颜色。 */
export function applyMilkdownTextColor(view, markType, rawColor, noteMarkIndex = null) {
  const color = normalizeTextColor(rawColor, true);
  if (!view || !markType || !color) return false;
  const { state } = view;
  const { selection } = state;
  const mark = markType.create({
    color,
    noteMarkIndex: noteMarkIndex == null ? null : String(noteMarkIndex),
  });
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

/** 在图例调色时实时更新文档中同级别的标记。只有实际修改了文字标记才返回 true。 */
export function updateMilkdownNoteMarkColor(
  view,
  markType,
  noteMarkIndex,
  rawColor,
  rawFromColor = null,
) {
  const color = normalizeTextColor(rawColor, true);
  const fromColor = normalizeTextColor(rawFromColor, true);
  const index = noteMarkIndex == null ? null : String(noteMarkIndex);
  if (!view || !markType || !color || index == null) return false;

  const { state } = view;
  const tr = state.tr;
  let changed = false;
  state.doc.descendants((node, pos) => {
    if (!node.isText) return;
    const mark = markType.isInSet(node.marks);
    if (!mark) return;
    const sameLevel =
      mark.attrs.noteMarkIndex != null &&
      String(mark.attrs.noteMarkIndex) === index;
    // 旧文档只记录颜色。首次按该级别的旧颜色匹配，更新时补记级别。
    const legacyLevel =
      mark.attrs.noteMarkIndex == null &&
      fromColor &&
      normalizeTextColor(mark.attrs.color, true) === fromColor;
    if (!sameLevel && !legacyLevel) return;
    const next = markType.create({
      ...mark.attrs,
      color,
      noteMarkIndex: index,
    });
    tr.removeMark(pos, pos + node.nodeSize, markType);
    tr.addMark(pos, pos + node.nodeSize, next);
    changed = true;
  });

  if (changed) view.dispatch(tr);
  return changed;
}

/** 移除选区或光标处连续色段的颜色，并清除待输入的颜色。 */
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

/** 调整标记的 DOM 嵌套顺序，让行内代码包裹颜色，颜色再包裹粗体、斜体、链接和删除线。 */
export const orderInlineCodeBeforeTextColor = (ctx) => async () => {
  ctx.update(marksCtx, (marks) => {
    const codeEntry = marks.find(([key]) => key === 'inlineCode');
    const colorIndex = marks.findIndex(([key]) => key === textColorMarkName);
    if (!codeEntry || colorIndex < 0) return marks;
    const withoutCode = marks.filter(([key]) => key !== 'inlineCode');
    const targetIndex = withoutCode.findIndex(([key]) => key === textColorMarkName);
    withoutCode.splice(targetIndex, 0, codeEntry);
    return withoutCode;
  });
};

/** 连接代码片段与周围文字色。 */
function createCodeDyeBridge(doc, edge, color) {
  const bridge = doc.createElement('span');
  bridge.className = `moki-code-dye-bridge moki-code-dye-bridge--${edge}`;
  bridge.setAttribute('aria-hidden', 'true');
  bridge.style.setProperty('--moki-color', color);
  return bridge;
}

/** 判断代码定界符是否展开。 */
function isInlineCodeDelimiterExpanded(state, runStartPos, runEndPos, inlineCodeType) {
  const syntax = liveSyntaxKey.getState(state);
  if (syntax?.pointer && !syntax.pointer.focused) return false;
  const selection = syntax?.pointer?.selection || state.selection;
  if (!selection?.empty) return false;
  const pos = selection.from;
  if (runStartPos < pos && pos < runEndPos) return true;
  if (pos !== runStartPos && pos !== runEndPos) return false;
  const activeMarks = syntax?.pointer?.marks ?? state.storedMarks ?? selection.$from.marks();
  if (inlineCodeType.isInSet(activeMarks)) return true;
  const caret = syntax?.pointer ? syntax.pointer.caret : syntax?.caret;
  return Boolean(caret?.offset);
}

/** 补齐行内代码两侧的着色范围。 */
function buildInlineCodeDyeBridges(state, inlineCodeType, colorType) {
  const { doc } = state;
  if (!inlineCodeType || !colorType) return DecorationSet.empty;
  const decorations = [];
  /** 取得指定位置的文字颜色。 */
  const colorOf = (node) => {
    const mark = node && colorType.isInSet(node.marks);
    return mark ? normalizeTextColor(mark.attrs.color, true) : null;
  };

  doc.descendants((node, pos) => {
    if (!node.isTextblock || node.type.spec.code) return;
    let offset = pos + 1;
    for (let i = 0; i < node.childCount; ) {
      const child = node.child(i);
      if (!inlineCodeType.isInSet(child.marks)) {
        offset += child.nodeSize;
        i += 1;
        continue;
      }

      const runStartPos = offset;
      let runEndIndex = i;
      let runEndPos = offset + child.nodeSize;
      while (
        runEndIndex + 1 < node.childCount &&
        inlineCodeType.isInSet(node.child(runEndIndex + 1).marks)
      ) {
        runEndIndex += 1;
        runEndPos += node.child(runEndIndex).nodeSize;
      }

      const firstChild = node.child(i);
      const lastChild = node.child(runEndIndex);
      const prevChild = i > 0 ? node.child(i - 1) : null;
      const nextChild = runEndIndex + 1 < node.childCount ? node.child(runEndIndex + 1) : null;
      const delimiterExpanded = isInlineCodeDelimiterExpanded(
        state,
        runStartPos,
        runEndPos,
        inlineCodeType,
      );

      const startColor = colorOf(firstChild);
      if (startColor && (delimiterExpanded || startColor === colorOf(prevChild))) {
        const marks = firstChild.marks.filter((mark) => mark.type.rank <= inlineCodeType.rank);
        decorations.push(
          Decoration.widget(
            runStartPos,
            (view) => createCodeDyeBridge(view.dom.ownerDocument, 'start', startColor),
            {
              side: 10,
              marks,
              relaxedSide: true,
              ignoreSelection: true,
              ignoreForCoords: true,
              key: `code-dye-start:${startColor}`,
            },
          ),
        );
      }

      const endColor = colorOf(lastChild);
      if (endColor && (delimiterExpanded || endColor === colorOf(nextChild))) {
        const marks = lastChild.marks.filter((mark) => mark.type.rank <= inlineCodeType.rank);
        decorations.push(
          Decoration.widget(
            runEndPos,
            (view) => createCodeDyeBridge(view.dom.ownerDocument, 'end', endColor),
            {
              side: -10,
              marks,
              relaxedSide: true,
              ignoreSelection: true,
              ignoreForCoords: true,
              key: `code-dye-end:${endColor}`,
            },
          ),
        );
      }

      offset = runEndPos;
      i = runEndIndex + 1;
    }
    return false;
  });

  return decorations.length ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

/** 行内代码边界两侧的颜色相同时，用装饰填补水平内外边距，让笔刷背景连续。 */
export const milkdownInlineCodeTextColorBridge = $prose((ctx) => {
  /** 构建颜色装饰集合。 */
  const build = (state) =>
    buildInlineCodeDyeBridges(
      state,
      state.schema.marks.inlineCode,
      milkdownTextColorMark.type(ctx),
    );
  return new Plugin({
    key: inlineCodeDyeBridgeKey,
    state: {
      /** 初始化文字着色。 */
      init: (_, state) => build(state),
      /** 随编辑事务重算样式。 */
      apply: (tr, prev, _oldState, newState) =>
        tr.docChanged || tr.selectionSet || Boolean(tr.getMeta(liveSyntaxKey))
          ? build(newState)
          : prev,
    },
    props: {
      /** 提供文字颜色装饰。 */
      decorations(state) {
        return inlineCodeDyeBridgeKey.getState(state);
      },
    },
  });
});
