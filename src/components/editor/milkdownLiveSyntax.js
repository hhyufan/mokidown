import { parserCtx, serializerCtx } from '@milkdown/kit/core';
import { InputRule } from '@milkdown/kit/prose/inputrules';
import { closeHistory, undo } from '@milkdown/kit/prose/history';
import { Fragment } from '@milkdown/kit/prose/model';
import { Plugin, TextSelection } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { EditorView as CodeMirrorView } from '@codemirror/view';
import { $inputRule, $nodeSchema, $prose } from '@milkdown/kit/utils';
import { isImeComposing } from '@utils/keyboard';
import useConfigStore from '@store/useConfigStore';
import { activeMarkdownPairs, emptyAsteriskPair, emptyMarkdownMarkPair, markdownAsteriskEdit, markdownBacktickEdit, markdownBrackets, markdownPairDeletion, markdownPairEnabled, matchingMarkdownBracket } from '@utils/markdownPairs';
import { CODE_FENCE_LANGUAGE_EVENT, completedFenceLanguage, readMarkdownFence } from '@utils/markdownCodeFence';
import { markdownPopupScroller } from './editorPopupPlacement';
import { isMathEditing, mathDraftAt, mathDraftRange, mathMarkName } from './milkdownMathMark';
import { characterEscapeMarkName, syntaxScanText } from './milkdownRawText';
import { compositionSession, confirmComposition, liveSyntaxKey, mapComposition } from './milkdownComposition';
import { activeReference } from './milkdownReferences';

const sourceTypeName = 'moki_inline_syntax_source';
export { liveSyntaxKey };
const inlinePointerGestures = new WeakMap();
const inlineLinkPattern = /(?<!\\)!?\[([^\n[\]]*)\]\((?:[^()\n]|\([^()\n]*\))*\)$/;
const graphemes = Intl.Segmenter && new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const autoOpenedFences = new WeakSet();
const inlineCompositions = new WeakMap();
const focusTimes = new WeakMap();

// 输入完整语言名时已自动打开代码块，紧接的 Enter 只确认一次，避免在代码首行插入空行。
/** 撤销尚未确认的代码围栏。 */
function clearFenceConfirmation(view) {
  return autoOpenedFences.delete(view.dom.closest('.milkdown-code-block'));
}

export const milkdownFenceConfirmation = [
  CodeMirrorView.domEventHandlers({
    /** 按键时检查围栏确认状态。 */
    keydown(event, view) {
      if (['Shift', 'Alt', 'Control', 'Meta'].includes(event.key)) return false;
      return (
        clearFenceConfirmation(view) &&
        event.key === 'Enter' &&
        !event.repeat &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !view.composing &&
        !isImeComposing(event) &&
        view.state.doc.length === 0
      );
    },
    /** 点到其他位置时退出确认。 */
    pointerdown(_event, view) {
      clearFenceConfirmation(view);
    },
    /** 失焦时放弃未完成的确认。 */
    blur(_event, view) {
      clearFenceConfirmation(view);
    },
  }),
  CodeMirrorView.updateListener.of((update) => {
    if (update.docChanged) clearFenceConfirmation(update.view);
  }),
];

/** 保留尚未闭合的行内源码，让 Markdown 序列化器原样写出定界符。 */
export const milkdownInlineSyntaxSource = $nodeSchema(sourceTypeName, () => ({
  inline: true,
  group: 'inline',
  content: 'text*',
  marks: '',
  code: true,
  parseDOM: [{ tag: 'span[data-moki-inline-source]', preserveWhitespace: 'full' }],
  /** 生成可编辑标记容器。 */
  toDOM: () => ['span', { 'data-moki-inline-source': '' }, 0],
  parseMarkdown: {
    /** 避免解析时生成临时源码节点。 */
    match: () => false,
    /** 为空解析分支保留接口。 */
    runner: () => {},
  },
  toMarkdown: {
    /** 匹配编辑中的源码类型。 */
    match: (node) => node.type.name === sourceTypeName,
    /** 按原始标记导出文本。 */
    runner: (state, node) => state.addNode('html', undefined, node.textContent),
  },
}));

/** 取得格式两端的语法标志。 */
function markDelimiters(mark, text) {
  const marker = mark.attrs.marker === '_' ? '_' : '*';
  switch (mark.type.name) {
    case 'emphasis': return [marker, marker];
    case 'strong': return [marker.repeat(2), marker.repeat(2)];
    case 'strike_through': return ['~~', '~~'];
    // 行内公式的定界符不进文档：正文只存 LaTeX，两个 `$` 由这里画出来。
    // 于是序列化交回 remark 的永远是「mark + 正文」，结构上就写不出双层 `$`。
    case 'math': return ['$', '$'];
    case 'inlineCode': {
      let length = 1;
      for (const match of text.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);
      const fence = '`'.repeat(length);
      const padding = /^`|`$|^ .* $/s.test(text) && /[^ ]/.test(text) ? ' ' : '';
      return [fence + padding, padding + fence];
    }
    case 'link': {
      const ref = activeReference(mark.attrs);
      if (ref && !ref.missing) {
        if (ref.referenceType === 'shortcut') return ['[', ']'];
        if (ref.referenceType === 'collapsed') return ['[', '][]'];
        return ['[', `][${ref.label}]`];
      }
      const href = String(mark.attrs.href || '');
      const destination = /\s/.test(href)
        ? `<${href.replace(/>/g, '\\>')}>`
        : href.replace(/[()\\]/g, '\\$&');
      const title = mark.attrs.title ? ` "${mark.attrs.title.replace(/["\\]/g, '\\$&')}"` : '';
      return ['[', `](${destination}${title})`];
    }
    default:
      return null;
  }
}

/** 收集选区涉及的行内格式。 */
function activeMarkRanges($caret, side = 1) {
  const { parent } = $caret;
  const previous = side < 0 && !$caret.textOffset;
  const index = $caret.index() - Number(previous);
  if (index < 0) return [];
  const child = parent.maybeChild(index);
  if (!child) return [];
  const start = $caret.pos - (previous ? child.nodeSize : $caret.textOffset);
  return child.marks.flatMap((mark, order) => {
    let from = start,
      to = start + child.nodeSize;
    for (let i = index - 1; i >= 0 && mark.isInSet(parent.child(i).marks); i--)
      from -= parent.child(i).nodeSize;
    for (let i = index + 1; i < parent.childCount && mark.isInSet(parent.child(i).marks); i++)
      to += parent.child(i).nodeSize;
    const text = mark.type.spec.code
      ? parent.textBetween(from - $caret.start(), to - $caret.start())
      : '';
    const delimiters = markDelimiters(mark, text);
    return delimiters ? [{ from, to, order, delimiters, mark }] : [];
  });
}

// 公式的定界符只在「这条公式正在编辑」时才摆出来（判定见 isMathEditing）：光标贴着边界路过
// 既不落格子也不画 `$`，正文保持渲染态。斜体那类标记照旧贴边就摊开——它们的源码就是渲染
// 结果，摊开不改变任何东西。
/** 整理可直接输入的范围。 */
function editableRanges(state, selection, caret, ranges) {
  return ranges.filter(
    ({ mark, from, to }) =>
      mark.type.name !== mathMarkName || isMathEditing(state, selection, caret, { from, to }),
  );
}

/** 计算格式标记引入的偏移。 */
function offsetForMarks(parts, marks) {
  let offset = 0;
  for (const part of parts) {
    if (part.mark && part.opens !== part.mark.isInSet(marks)) break;
    offset += part.text.length;
  }
  return offset;
}

/**
 * 读取虚拟定界符内的光标位置，未安装实时语法插件时返回 null。
 * 拖选期间与公式预览共用按下时的光标，避免预览仍覆盖正文时提前显示 `$`。
 */
export function delimiterCaret(state) {
  const syntax = liveSyntaxKey.getState(state);
  if (!syntax) return null;
  return syntax.pointer ? syntax.pointer.caret : syntax.caret;
}

/** 返回用于绘制行内标记和公式的选区。指针按下期间冻结原选区，避免重排干扰浏览器选词和拖选。 */
export function pendingPointerSelection(state) {
  return liveSyntaxKey.getState(state)?.pointer?.selection ?? state.selection;
}

/** 定位语法字符边界。 */
export function delimiterBoundary(
  state,
  $pos,
  selection = state.selection,
  caret = liveSyntaxKey.getState(state).caret,
) {
  if (!$pos.parent.isTextblock || $pos.parent.type.spec.code || $pos.textOffset) return null;
  const closing = editableRanges(state, selection, caret, activeMarkRanges($pos, -1))
    .filter(({ to }) => to === $pos.pos)
    .sort((a, b) => b.from - a.from || b.order - a.order);
  const opening = editableRanges(state, selection, caret, activeMarkRanges($pos))
    .filter(({ from }) => from === $pos.pos)
    .sort((a, b) => b.to - a.to || a.order - b.order);
  const heading = $pos.parent.type.name === 'heading' && $pos.parentOffset === 0;
  const parts = closing.map(({ mark, delimiters, from, to }) => ({
    mark,
    text: delimiters[1],
    opens: false,
    from,
    to,
  }));
  const closingLength = parts.reduce((length, { text }) => length + text.length, 0);
  if (heading) parts.push({ text: '#'.repeat($pos.parent.attrs.level) });
  parts.push(
    ...opening.map(({ mark, delimiters, from, to }) => ({
      mark,
      text: delimiters[0],
      opens: true,
      from,
      to,
    })),
  );
  if (!parts.length) return null;
  const text = parts.map((part) => part.text).join('');
  const marks = liveSyntaxKey.getState(state).pointer?.marks ??
    ($pos.pos === state.selection.from ? state.storedMarks ?? $pos.marks() : $pos.marks());
  return {
    text,
    parts,
    closingLength,
    defaultOffset: offsetForMarks(parts, marks),
  };
}

/** 检查光标是否位于标记内部。 */
function insideDelimiter(boundary, offset) {
  let end = 0;
  return boundary?.parts.some(({ text }) => {
    const start = end;
    end += text.length;
    return start < offset && offset < end;
  });
}

/** 判断选区是否需要展开标记。 */
function revealsDelimiter(mark, marks, inside) {
  return inside || mark.type.name === mathMarkName || mark.isInSet(marks);
}

/** 查找相邻的可见标记。 */
function adjacentVisibleDelimiter(state, $pos, forward) {
  const boundary = delimiterBoundary(state, $pos);
  if (!boundary) return null;
  const offset = liveSyntaxKey.getState(state).caret?.offset ?? boundary.defaultOffset;
  const inside = insideDelimiter(boundary, offset);
  const marks = state.storedMarks ?? $pos.marks();
  let adjacent = null;
  let end = 0;
  for (const part of boundary.parts) {
    const start = end;
    end += part.text.length;
    if (part.mark && !revealsDelimiter(part.mark, marks, inside)) continue;
    if (forward && offset < end) return { part, index: Math.max(0, offset - start) };
    if (!forward && offset > start) {
      adjacent = { part, index: Math.min(part.text.length - 1, offset - start - 1) };
    }
  }
  return adjacent;
}

// 定界符不占用正文位置，其内部光标偏移只写入插件状态。
/** 将选区定位到语法符号处。 */
function selectDelimiterPosition(view, $pos, boundary, offset, scroll = true, math) {
  const tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, $pos.pos));
  const meta = { pointer: null, math };
  if (boundary) {
    let marks = $pos.nodeBefore?.marks || [];
    let end = 0;
    for (const { mark, text, opens } of boundary.parts) {
      end += text.length;
      if (!mark || offset < end) continue;
      marks = opens ? mark.addToSet(marks) : mark.removeFromSet(marks);
    }
    tr.setStoredMarks(marks);
    if (offset !== offsetForMarks(boundary.parts, marks)) meta.caret = { offset };
    const insideMath = marks.some((mark) => mark.type.name === mathMarkName);
    if (math === null && insideMath) {
      const range = [...activeMarkRanges($pos), ...activeMarkRanges($pos, -1)].find(
        ({ mark }) => mark.type.name === mathMarkName && mark.isInSet(marks),
      );
      if (range) meta.math = { from: range.from, to: range.to, inspect: true };
    } else if (math === undefined && !insideMath && boundary.parts.some(({ mark }) => mark?.type.name === mathMarkName)) {
      meta.math = null;
    }
  }
  tr.setMeta(liveSyntaxKey, meta);
  view.dispatch(scroll ? tr.scrollIntoView() : tr);
  return true;
}

/**
 * 聚焦后的短时间内，ProseMirror 会检查并恢复选区。此时若浏览器已经移动光标，
 * 而 selectionchange 仍在排队，恢复动作可能覆盖刚按下的键。让浏览器计算字形与
 * 视觉行的边界，在同一次按键里同步文档选区。只有 Ctrl+Home/End 可跨普通段落。
 */
function moveAfterFocus(view, event) {
  const focused = focusTimes.get(view);
  if (focused == null || event.timeStamp - focused > 200) return false;
  const line = event.key === 'Home' || event.key === 'End';
  if (!line && event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return false;
  const native = view.dom.ownerDocument.getSelection();
  const text = native?.focusNode;
  /** 判断光标是否处于普通段落。 */
  const inParagraph = (node) => node?.nodeType === Node.TEXT_NODE
    && node.parentElement?.tagName === 'P' && view.dom.contains(node);
  if (!native?.isCollapsed || !native.modify || !inParagraph(text)) return false;
  const offset = native.focusOffset;
  const left = event.key === 'Home' || event.key === 'ArrowLeft';
  if (!line && (left ? offset === 0 : offset === text.length)) return false;
  if (event.ctrlKey) native.modify('move', left ? 'backward' : 'forward', 'documentboundary');
  else native.modify('move', left ? 'left' : 'right', line ? 'lineboundary' : 'character');
  const target = native.focusNode;
  if (target !== text && !(event.ctrlKey && inParagraph(target))) {
    native.collapse(text, offset);
    return false;
  }
  if (target === text && native.focusOffset === offset) return false;
  const pos = view.posAtDOM(target, native.focusOffset);
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)).scrollIntoView());
  return true;
}

/** 段落首尾的虚拟标记没有独立的文档位置，Home / End 需要显式落在标记外侧。 */
function moveToOuterDelimiter(view, end) {
  const { state } = view;
  const { $cursor } = state.selection;
  if (!$cursor || $cursor.parent.type.name !== 'paragraph') return false;
  const target = state.doc.resolve(end ? $cursor.end() : $cursor.start());
  const boundary = delimiterBoundary(state, target);
  // 公式源码允许在末尾续写，继续使用公式编辑器的原生光标。
  if (!boundary || boundary.parts.some(({ mark }) => mark?.type.name === mathMarkName)) return false;
  const caret = view.coordsAtPos($cursor.pos);
  const edge = view.coordsAtPos(target.pos, end ? -1 : 1);
  // 自动换行后的中间行由浏览器定位，不能跳过整段。
  if (caret.bottom <= edge.top || caret.top >= edge.bottom) return false;
  return selectDelimiterPosition(view, target, boundary, end ? boundary.text.length : 0);
}

/** 按方向跨过格式定界符。 */
function moveAcrossDelimiters(view, direction) {
  const { state } = view;
  const { $from } = state.selection;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false;
  const caret = liveSyntaxKey.getState(state).caret;
  const boundary = delimiterBoundary(state, $from);
  /** 将光标移到目标位置。 */
  const moveTo = ($pos, next, offset) => selectDelimiterPosition(view, $pos, next, offset);
  if (boundary) {
    const offset = (caret?.offset ?? boundary.defaultOffset) + direction;
    if (offset >= 0 && offset <= boundary.text.length) return moveTo($from, boundary, offset);
  }

  const adjacent = direction < 0 ? $from.nodeBefore : $from.nodeAfter;
  if (adjacent?.isText) {
    const { text } = adjacent;
    const character =
      graphemes?.segment(text).containing(direction < 0 ? text.length - 1 : 0).segment ??
      Array.from(text).at(direction < 0 ? -1 : 0);
    const size = character.length;
    const $next = state.doc.resolve($from.pos + direction * size);
    const next = delimiterBoundary(state, $next);
    if (next || boundary || adjacent.marks.length)
      return moveTo($next, next, direction < 0 ? next?.text.length : 0);
  } else if (!adjacent) {
    const edge = direction < 0 ? $from.before() : $from.after();
    const selection = TextSelection.findFrom(state.doc.resolve(edge), direction);
    if (selection instanceof TextSelection) {
      const next = delimiterBoundary(state, selection.$from);
      // 最外侧的虚拟偏移已经恢复为默认值，仍要跨过两个文本块之间的间隙。
      if (next || caret || boundary)
        return moveTo(selection.$from, next, direction < 0 ? next?.text.length : 0);
    }
  }
  return false;
}

/** 将行内片段还原为源码。 */
const serializeInline = (serialize, schema, content) =>
  serialize(schema.topNodeType.create(null, schema.nodes.paragraph.create(null, content))).replace(
    /\r?\n$/,
    '',
  );

/**
 * 删除键命中虚拟 `$` 时，把整条公式还原为带字面定界符的草稿，保留外层样式。
 * forward 为真时检查光标右侧（Delete），否则检查左侧（Backspace）。
 * 返回 true 表示已处理本次按键，第二次按键才会真正删除字符，撤销可单独恢复公式。
 */
export function unfoldMathPair(view, forward) {
  const { state } = view;
  const { empty, $from } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return false;
  const boundary = delimiterBoundary(state, $from);
  if (!boundary) return false;
  // 文档位置只有一个，光标切在第几格由插件状态记着；没走过定界符就按默认那一格算。
  const offset = liveSyntaxKey.getState(state).caret?.offset ?? boundary.defaultOffset;
  const index = forward ? offset : offset - 1;
  if (index < 0 || index >= boundary.text.length) return false;
  let start = 0;
  for (const part of boundary.parts) {
    const end = start + part.text.length;
    if (index < end) {
      if (part.mark?.type.name !== mathMarkName) return false;
      const [prefix, suffix] = markDelimiters(part.mark, state.doc.textBetween(part.from, part.to));
      // 公式还挂在粗体这类标记里时，定界符跟着正文一起留下那几层，摊开再折回去才不会丢样式。
      const shared = (state.doc.resolve(part.from).nodeAfter?.marks || []).filter(
        (mark) => !mark.eq(part.mark),
      );
      const tr = closeHistory(state.tr)
        .removeMark(part.from, part.to, part.mark)
        .insertText(suffix, part.to, part.to, shared)
        .insertText(prefix, part.from, part.from, shared);
      // 右端先插入，避免改动左端的位置。两端都插好后，右端光标还要加上左定界符的长度。
      const caret = (part.opens ? part.from : part.to + prefix.length) + offset - start;
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, caret)).scrollIntoView());
      return true;
    }
    start = end;
  }
  return false;
}

/** 处理语法定界符删除。 */
function deleteDelimiter(ctx, view, event) {
  if (event.key !== 'Backspace' && event.key !== 'Delete') return false;
  if (
    !view.editable ||
    view.composing ||
    isImeComposing(event) ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    event.target.closest?.('.cm-editor, input, textarea, button, select')
  )
    return false;
  const { state } = view;
  const { selection, schema } = state;
  const { $from } = selection;
  if (!selection.empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return false;

  const forward = event.key === 'Delete';
  const target = adjacentVisibleDelimiter(state, $from, forward);
  const range = target?.part;
  // 公式插件会先将公式展开成草稿，保留两侧定界符。
  if (range?.mark?.type.name === mathMarkName) return false;
  const preference = activeMarkdownPairs(useConfigStore.getState());
  if (!range?.mark) {
    // Chromium 退格有时只移除浊点或重音符，留下基础字符。按一个可见字形删除。
    const previous = !forward && $from.nodeBefore?.text;
    if (graphemes && previous && /\p{Mark}$/u.test(previous)) {
      const start = graphemes.segment(previous).containing(previous.length - 1).index;
      if (start < previous.length - 1) {
        view.dispatch(state.tr.delete($from.pos - previous.length + start, $from.pos).scrollIntoView());
        event.preventDefault();
        return true;
      }
    }
    let text = '';
    $from.parent.forEach((node) => {
      text +=
        node.isText && !node.marks.some((mark) => mark.type.spec.code)
          ? node.text
          : '\ufffc'.repeat(node.nodeSize);
    });
    const symbol = text[$from.parentOffset - Number(!forward)];
    if (!markdownPairEnabled(preference, symbol)) return false;
    const pair = markdownPairDeletion(text, $from.parentOffset, event.key);
    if (!pair) return false;
    const tr = closeHistory(state.tr);
    const start = $from.start();
    for (const part of [...pair].reverse()) tr.delete(start + part.from, start + part.to);
    event.preventDefault();
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  const [prefix, suffix] = markDelimiters(
    range.mark,
    state.doc.textBetween(range.from, range.to),
  );
  const paired = markdownPairEnabled(preference, prefix[0]) &&
    (range.mark.type.name !== 'inlineCode' || range.text[target.index] === '`');
  if (paired && (range.mark.type.name !== 'inlineCode' || prefix === '`')) {
    const tr = closeHistory(state.tr).removeMark(range.from, range.to, range.mark);
    if (range.mark.type.name === 'strong') {
      tr.addMark(
        range.from,
        range.to,
        schema.marks.emphasis.create({ marker: range.mark.attrs.marker }),
      );
    }
    tr.setSelection(TextSelection.create(tr.doc, $from.pos)).setStoredMarks([]);
    event.preventDefault();
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  const content = state.doc.slice(range.from, range.to).content;
  let shared = content.firstChild.marks.filter((mark) => !mark.eq(range.mark));
  content.forEach((child) => {
    shared = shared.filter((mark) => mark.isInSet(child.marks));
  });
  const bodyNodes = [];
  content.forEach((child) =>
    bodyNodes.push(
      child.mark(child.marks.filter((mark) => !mark.eq(range.mark) && !mark.isInSet(shared))),
    ),
  );
  const body = range.mark.type.spec.code
    ? state.doc.textBetween(range.from, range.to)
    : serializeInline(ctx.get(serializerCtx), schema, Fragment.fromArray(bodyNodes));
  const source = prefix + body + suffix;
  const index = target.index + (range.opens ? 0 : prefix.length + body.length);
  const next = paired
    ? `${prefix.replace('`', '')}${body}${suffix.replace(/`(?=[^`]*$)/, '')}`
    : source.slice(0, index) + source.slice(index + 1);
  const tr = closeHistory(state.tr).replaceWith(
    range.from,
    range.to,
    schema.nodes[sourceTypeName].create(null, schema.text(next), shared),
  );
  tr.setSelection(
    TextSelection.create(
      tr.doc,
      range.from + 1 + Math.min(next.length, paired && index > 0 ? index - 1 : index),
    ),
  );
  event.preventDefault();
  view.dispatch(tr.scrollIntoView());
  return true;
}

/** 检查指定位置的颜色标记。 */
function colorMarkOn(state, node) {
  const colorType = state.schema.marks.text_color;
  if (!colorType || !node) return null;
  return colorType.isInSet(node.marks) || null;
}

/** 创建可见语法标志挂件。 */
function markerWidget(position, text, side, { heading = false, offset, start, colorMark = null } = {}) {
  const colorKey = colorMark?.attrs?.color || '';
  return Decoration.widget(
    position,
    (view) => {
      const marker = view.dom.ownerDocument.createElement('span');
      marker.className = `moki-markdown-marker${heading ? ' moki-markdown-heading-marker' : ''}`;
      marker.setAttribute('aria-hidden', 'true');
      marker.dataset.mokiMarker = text;
      marker.dataset.markerSide = String(side);
      if (start !== undefined) marker.dataset.markerStart = String(start);
      if (offset !== undefined) {
        marker.classList.add('moki-markdown-marker--with-caret');
        marker.dataset.markerBefore = text.slice(0, offset);
        marker.dataset.markerAfter = text.slice(offset);
        marker.append(view.dom.ownerDocument.createElement('i'));
      }
      return marker;
    },
    {
      side,
      marks: colorMark ? [colorMark] : [],
      ignoreForCoords: true,
      key: `markdown-marker:${side}:${text}:${offset ?? ''}:${start ?? ''}:${heading}:${colorKey}`,
    },
  );
}

/** 收集选区边界的标记。 */
function boundaryMarkers(state, $pos, boundary, offset, revealMark) {
  const position = $pos.pos;
  const beforeColor = colorMarkOn(state, $pos.nodeBefore);
  const afterColor = colorMarkOn(state, $pos.nodeAfter);
  const markers = [];
  let end = 0;
  let widgetBeforeCaret = false;
  for (const { mark, text, opens } of boundary.parts) {
    const start = end;
    end += text.length;
    if (mark && !revealMark(mark)) continue;
    const inside = start < offset && offset < end;
    const side = end <= offset || inside ? -1 : 1;
    widgetBeforeCaret ||= side < 0;
    const colorMark = !mark || opens ? afterColor : beforeColor;
    markers.push(markerWidget(position, text, side, {
      heading: !mark, start, offset: inside ? offset - start : undefined, colorMark,
    }));
  }
  if (!widgetBeforeCaret && boundary.closingLength && offset >= boundary.closingLength) {
    // 收起结束标记时，把 DOM 选区留在前一个样式节点之外，避免多绘制一个光标。
    markers.unshift(Decoration.widget(position, (view) => {
      const edge = view.dom.ownerDocument.createElement('span');
      edge.className = 'moki-markdown-native-edge';
      edge.setAttribute('aria-hidden', 'true');
      return edge;
    }, { side: -1, marks: [], key: 'markdown-native-edge' }));
  }
  return markers;
}

/** 命中测试指针下的定界符。 */
function delimiterPointerHit(view, event, marker) {
  const $pos = view.state.doc.resolve(view.posAtDOM(marker, 0));
  const boundary = delimiterBoundary(view.state, $pos);
  if (!boundary) return null;
  const box = marker.getBoundingClientRect();
  const length = marker.dataset.mokiMarker.length;
  const rtl = marker.ownerDocument.defaultView.getComputedStyle(marker).direction === 'rtl';
  const x = rtl ? box.right - event.clientX : event.clientX - box.left;
  const ratio = box.width ? x / box.width : 0;
  const start = marker.dataset.markerStart === undefined
    ? Number(marker.dataset.markerSide) < 0 ? boundary.text.length - length : 0
    : Number(marker.dataset.markerStart);
  const offset = start + Math.round(Math.max(0, Math.min(1, ratio)) * length);
  return { $pos, boundary, offset };
}

/** 决定指针对应的标记展示方式。 */
function pointerPresentation(view) {
  const { selection, storedMarks } = view.state;
  return {
    selection,
    caret: liveSyntaxKey.getState(view.state).caret,
    marks: storedMarks ?? selection.$from.marks(),
    focused: view.hasFocus(),
  };
}

/** 启动跨标记拖选。 */
function beginDelimiterSelectionDrag(view, down, { $pos, boundary, offset }) {
  const window = view.dom.ownerDocument.defaultView;
  const doc = view.state.doc;
  const pointer = pointerPresentation(view);
  const listeners = new AbortController();
  const { signal } = listeners;
  let dragging = false;
  /** 中止本次标记拖选。 */
  const cancel = () => {
    listeners.abort();
    inlinePointerGestures.delete(view);
  };
  /** 检查拖选上下文是否有效。 */
  const current = () => !view.isDestroyed && view.state.doc === doc &&
    liveSyntaxKey.getState(view.state).pointer === pointer;
  /** 释放拖选监听。 */
  const release = (click = false) => {
    cancel();
    if (!current()) return;
    if (click) {
      selectDelimiterPosition(view, $pos, boundary, offset, false, null);
      if (!view.hasFocus()) view.focus();
    } else {
      view.dispatch(view.state.tr.setMeta(liveSyntaxKey, { pointer: null }));
    }
  };
  /** 按指针移动延伸选区。 */
  const extend = (event) => {
    if (!current() || !view.hasFocus()) return;
    if (!dragging && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < 3) return;
    dragging = true;
    const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
    if (!hit) return;
    const selection = TextSelection.between($pos, doc.resolve(hit.pos));
    if (!selection.eq(view.state.selection)) {
      view.dispatch(view.state.tr.setSelection(selection).setMeta('pointer', true));
    }
  };
  down.preventDefault();
  inlinePointerGestures.get(view)?.cancel();
  inlinePointerGestures.set(view, {
    cancel,
    /** 结束拖选并保留最终选区。 */
    finish: () => release(),
    /** 合并拖选位置计算。 */
    schedule: () => { if (!current()) cancel(); },
  });
  window.addEventListener('mousemove', extend, { capture: true, signal });
  window.addEventListener('mouseup', (event) => {
    if (event.button !== 0) return;
    extend(event);
    release(!dragging && view.dom.contains(event.target));
  }, { capture: true, signal });
  window.addEventListener('pointercancel', () => release(), { signal });
  window.addEventListener('blur', () => release(), { signal });
  view.dom.addEventListener('blur', () => release(), { signal });
  // 拖选结束并确定落点前保持语法展开，否则首个选区事务就会让指针下的文字移位。
  view.dispatch(view.state.tr.setMeta(liveSyntaxKey, { pointer }));
  return true;
}

/** 定位鼠标下的格式标记。 */
function markerAtPointer(block, event) {
  const marker = event.target.closest?.('.moki-markdown-marker');
  if (marker || !block) return marker;
  const window = block.ownerDocument.defaultView;
  for (const candidate of block.querySelectorAll('.moki-markdown-marker')) {
    const style = window.getComputedStyle(candidate);
    const margin = style.direction === 'rtl' ? style.marginLeft : style.marginRight;
    const width = parseFloat(margin);
    if (!(width > 0)) continue;
    for (const rect of candidate.getClientRects()) {
      if (event.clientY < rect.top || event.clientY >= rect.bottom) continue;
      const inMargin = style.direction === 'rtl'
        ? event.clientX < rect.left && event.clientX >= rect.left - width
        : event.clientX > rect.right && event.clientX <= rect.right + width;
      if (inMargin) return candidate;
    }
  }
  return null;
}

/** 排除行内边界外的标记。 */
function marksOutsideInlineBoundary($pos) {
  if (!$pos.parent.isTextblock || $pos.parent.type.spec.code || $pos.textOffset) return null;
  const before = $pos.nodeBefore?.marks ?? [];
  const after = $pos.nodeAfter?.marks ?? [];
  const marks = $pos.marks();
  const outside = marks.filter((mark) =>
    !markDelimiters(mark, '') || (mark.isInSet(before) && mark.isInSet(after)),
  );
  return outside.length === marks.length ? null : outside;
}

/** 检测正文文字上的点击。 */
function inlineTextHit(view, inline, { clientX, clientY }) {
  if (!inline) return null;
  const doc = inline.ownerDocument;
  const range = doc.createRange();
  const textNodes = doc.createTreeWalker(inline, NodeFilter.SHOW_TEXT);
  for (let node = textNodes.nextNode(); node; node = textNodes.nextNode()) {
    if (!node.length || node.parentElement?.closest('.ProseMirror-widget')) continue;
    range.selectNodeContents(node);
    for (const { left, right, top, bottom } of range.getClientRects()) {
      // MouseEvent 的坐标是整像素，字形边界是小数。第一列不足一个像素时仍属该字形。
      if (clientX >= Math.floor(left) && clientX <= right && clientY >= Math.floor(top) && clientY < bottom) {
        return { from: view.posAtDOM(node, 0), to: view.posAtDOM(node, node.length) };
      }
    }
  }
  return null;
}

/** 检测行内空隙上的点击。 */
function inlineGapHit(view, block, selector, { clientX, clientY }) {
  if (!block) return null;
  const range = block.ownerDocument.createRange();
  for (const inline of block.querySelectorAll(selector)) {
    const boxes = inline.getClientRects();
    for (const before of [true, false]) {
      let text = before ? inline.previousSibling : inline.nextSibling;
      while (text?.classList?.contains('moki-markdown-native-edge')) {
        text = before ? text.previousSibling : text.nextSibling;
      }
      if (text?.nodeType !== Node.TEXT_NODE) continue;
      // 单个分隔空格与相邻行内样式共用点击区，多空格仍由浏览器逐字定位。
      const separator = before ? /(?:^|[^ \u00a0])[ \u00a0]$/ : /^[ \u00a0](?![ \u00a0])/;
      if (!separator.test(text.data)) continue;
      const offset = before ? text.length - 1 : 0;
      const box = boxes[before ? 0 : boxes.length - 1];
      if (!box || clientY < box.top || clientY >= box.bottom) continue;
      range.setStart(text, offset);
      range.setEnd(text, offset + 1);
      for (const space of range.getClientRects()) {
        if (!space.width || clientY < space.top || clientY >= space.bottom) continue;
        const edge = space.left + space.right < box.left + box.right ? box.left : box.right;
        if (clientX < Math.floor(Math.min(space.left, edge)) || clientX > Math.max(space.right, edge)) continue;
        const from = view.posAtDOM(text, offset);
        const to = view.posAtDOM(text, offset + 1);
        return { from, to, position: before ? to : from };
      }
    }
  }
  return null;
}

/** 确认浏览器选区是否已稳定。 */
function nativeSelectionIsCommitted(view) {
  const { doc, selection } = view.state;
  if (!(selection instanceof TextSelection) || !view.hasFocus() || !view.dom.ownerDocument.hasFocus()) return true;
  const native = view.root.getSelection?.() ?? view.dom.ownerDocument.getSelection();
  if (!native || !view.dom.contains(native.anchorNode) || !view.dom.contains(native.focusNode)) return true;
  const anchor = view.posAtDOM(native.anchorNode, native.anchorOffset, 1);
  const head = view.posAtDOM(native.focusNode, native.focusOffset, 1);
  if (selection.anchor === anchor && selection.head === head) return true;
  const $anchor = doc.resolve(anchor);
  const $head = doc.resolve(head);
  return (!$anchor.parent.inlineContent || !$head.parent.inlineContent) &&
    TextSelection.between($anchor, $head, 1).eq(selection);
}

/** 跟踪行内点击与拖选。 */
function beginInlinePointerGesture(view, event, inline, gap) {
  const doc = view.dom.ownerDocument;
  const window = doc.defaultView;
  const mathElement = event.target.closest?.('[data-moki-math-mark]');
  const mathFrom = mathElement && view.posAtDOM(mathElement, 0);
  const mathTo = mathElement && view.posAtDOM(mathElement, mathElement.childNodes.length);
  // 装饰可能引起重排，先记录指针落在实际文本的哪一侧。
  const textHit = mathElement ? null : inlineTextHit(view, inline, event);
  const taskCodeRow = event.target.closest?.('li[data-task-state]')?.querySelector('p code');
  const taskDoc = taskCodeRow && view.state.doc;
  const anchor = taskCodeRow && view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
  const pointer = pointerPresentation(view);
  const listeners = new AbortController();
  const { signal } = listeners;
  let frame = 0;
  let released = false;
  let clicked = false;
  /** 取消行内手势跟踪。 */
  const cancel = () => {
    listeners.abort();
    if (frame) window.cancelAnimationFrame(frame);
    inlinePointerGestures.delete(view);
  };
  /** 结束行内选区处理。 */
  const finish = () => {
    if (!released) return;
    if (view.isDestroyed || liveSyntaxKey.getState(view.state).pointer !== pointer) {
      cancel();
      return;
    }
    // 刷新装饰时，避免用旧的 ProseMirror 选区覆盖浏览器刚更新的选区。
    if (!nativeSelectionIsCommitted(view)) return;
    cancel();
    const { state } = view;
    let { $cursor } = state.selection;
    const tr = state.tr;
    let math = null;
    if (clicked && view.hasFocus() && $cursor) {
      if (gap && $cursor.pos >= gap.from && $cursor.pos <= gap.to && $cursor.pos !== gap.position) {
        // 光标仍隐藏时处理本次间隙点击。保留文档中的分隔空格，方向键仍能移入。
        tr.setSelection(TextSelection.create(tr.doc, gap.position));
        $cursor = tr.selection.$cursor;
      }
      const range = mathElement && [...activeMarkRanges($cursor), ...activeMarkRanges($cursor, -1)]
        .find(({ mark, from, to }) => mark.type.name === mathMarkName && from <= mathFrom && to >= mathTo);
      if (range) {
        math = { from: range.from, to: range.to, inspect: true };
        const marks = $cursor.pos === range.to ? $cursor.nodeBefore?.marks : $cursor.nodeAfter?.marks;
        if (marks) tr.setStoredMarks(marks);
      } else {
        const edge = $cursor.pos === textHit?.from
          ? $cursor.nodeAfter
          : $cursor.pos === textHit?.to
            ? $cursor.nodeBefore
            : null;
        const marks = edge?.marks ?? marksOutsideInlineBoundary($cursor);
        if (marks || state.storedMarks) tr.setStoredMarks(marks);
      }
    }
    view.dispatch(tr.setMeta(liveSyntaxKey, { pointer: null, math }));
  };
  /** 延后同步浏览器选区。 */
  const schedule = () => {
    if (liveSyntaxKey.getState(view.state).pointer !== pointer) {
      cancel();
      return;
    }
    if (!released || frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      finish();
    });
  };
  /** 记录指针是否形成拖动。 */
  const moved = (point) =>
    Math.hypot(point.clientX - event.clientX, point.clientY - event.clientY) > 4;
  let dragged = false;
  inlinePointerGestures.get(view)?.cancel();
  inlinePointerGestures.set(view, { cancel, finish, schedule });
  window.addEventListener('mousemove', (move) => { dragged ||= moved(move); }, { capture: true, signal });
  window.addEventListener('mouseup', (up) => {
    if (up.button !== 0) return;
    const inside = view.dom.contains(up.target);
    clicked = !dragged && !moved(up) && inside;
    if (!clicked && inside && anchor != null && taskDoc === view.state.doc) {
      const head = view.posAtCoords({ left: up.clientX, top: up.clientY })?.pos;
      if (head != null && anchor !== head) {
        const selection = TextSelection.between(taskDoc.resolve(anchor), taskDoc.resolve(head));
        if (!selection.empty && !selection.eq(view.state.selection)) {
          view.dispatch(view.state.tr.setSelection(selection).setMeta('pointer', true));
        }
      }
    }
    released = true;
    schedule();
  }, { capture: true, signal });
  /** 结束不会再触发点击的手势。 */
  const releaseWithoutClick = () => {
    clicked = false;
    released = true;
    finish();
    schedule();
  };
  window.addEventListener('dragend', releaseWithoutClick, { capture: true, signal });
  window.addEventListener('pointercancel', releaseWithoutClick, { capture: true, signal });
  window.addEventListener('blur', releaseWithoutClick, { signal });
  doc.addEventListener('selectionchange', schedule, { signal });
  view.dispatch(view.state.tr.setMeta(liveSyntaxKey, { pointer }));
}

/** 按点击位置决定行内编辑状态。 */
function handleInlinePointer(view, event) {
  const target = event.target;
  if (
    !view.editable ||
    view.composing ||
    event.detail !== 1 ||
    event.shiftKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    target.closest?.('a, button, input, textarea, select, .cm-editor')
  )
    return false;

  const block = target.closest?.('p, h1, h2, h3, h4, h5, h6, td, th');
  const marker = markerAtPointer(block, event);
  const delimiter = marker && delimiterPointerHit(view, event, marker);
  if (delimiter) return beginDelimiterSelectionDrag(view, event, delimiter);
  const inlineSelector = 'strong, b, em, i, del, s, code, [data-moki-math-mark]';
  const inline = target.closest?.(inlineSelector);
  if (inline || block?.querySelector(inlineSelector) ||
      view.dom.querySelector('.moki-markdown-marker, .moki-math-source')) {
    const gap = !inline && inlineGapHit(view, block, inlineSelector, event);
    beginInlinePointerGesture(view, event, inline, gap);
  }
  return false;
}

/** 将虚拟插入符对齐行内标记。 */
function alignVirtualCaret(view) {
  if (!view.dom.classList.contains('moki-markdown-virtual-caret')) return;
  const cursor = view.dom.querySelector('.moki-markdown-marker--with-caret i');
  if (!cursor) return;
  const anchor = cursor.getBoundingClientRect();
  if (!anchor.height) return;
  const { $head } = view.state.selection;
  const middle = (anchor.top + anchor.bottom) / 2;
  let { top, bottom } = anchor;
  for (const side of [1, -1]) {
    const text = side > 0 ? $head.nodeAfter : $head.nodeBefore;
    if (!text?.isText) continue;
    // 跳过选区处的装饰节点，用同一行的相邻文字测量光标位置。
    const rect = view.coordsAtPos($head.pos + side, -side);
    if (rect.bottom <= rect.top || middle < rect.top || middle > rect.bottom) continue;
    ({ top, bottom } = rect);
    break;
  }
  cursor.style.setProperty('--moki-caret-top', `${top - anchor.top}px`);
  cursor.style.setProperty('--moki-caret-height', `${bottom - top}px`);
}

/** 收集尚未成对的输入标志。 */
function pendingMarkers($caret) {
  const before = $caret.nodeBefore;
  if (!before?.isText || before.marks.length) return [];
  const text = before.text.slice(-2048);
  const start = $caret.pos - text.length;
  /** 生成临时可见的标记提示。 */
  const ghost = (from, to) =>
    Decoration.inline(start + from, start + to, { class: 'moki-markdown-ghost' });
  const after = $caret.nodeAfter;
  // 成对草稿的那两枚 `$` 由预览插件负责染透明，这里再抹一层灰就是两个插件抢同一段字。
  const draft = mathDraftAt($caret);
  /** 判断标记是否仍为输入草稿。 */
  const isDraftMarker = (from, to) =>
    !!draft && to - from === 1 && (from === draft.anchor || from === draft.close);
  if (after?.isText && !after.marks.length) {
    const width = emptyAsteriskPair(text + after.text.slice(0, 3), text.length);
    if (width) return [ghost(text.length - width, text.length + width)];
  }
  if ($caret.parent.type.name === 'paragraph' && start === $caret.start()) {
    const prefix = /^( {0,3})(#{1,6}|>+|[-+*]|\d{1,9}[.)]|`{3,}|~{3,})(?=$|[ \t])/.exec(text);
    if (prefix) return [ghost(prefix[1].length, prefix[0].length)];
  }

  for (const match of text.matchAll(/\*+|_+|~+|`+|\$+|!?\[/g)) {
    const token = match[0];
    const from = match.index;
    const to = from + token.length;
    if (isDraftMarker(start + from, start + to)) continue;
    if (from && /[\w:/\\]/.test(text[from - 1])) continue;
    const rest = text.slice(to);
    if (/^\s/.test(rest) || (token === '$' && /^\d/.test(rest))) continue;
    if (token.endsWith('[')) {
      if (/\]\([^)]*\)$/.test(rest)) continue;
      const address = rest.indexOf('](');
      return address < 0
        ? [ghost(from, to)]
        : [ghost(from, to), ghost(to + address, to + address + 2)];
    }
    if (rest.includes(token)) continue;
    const partialClose = token.length > 1 ? rest.match(/([*_~`])\1*$/)?.[0] : null;
    return partialClose && token.startsWith(partialClose)
      ? [ghost(from, to), ghost(text.length - partialClose.length, text.length)]
      : [ghost(from, to)];
  }
  return [];
}

/** 识别尚未提交的代码围栏。 */
function pendingCodeFence(view) {
  const { selection } = view.state;
  const { $from } = selection;
  if (
    !view.editable ||
    !selection.empty ||
    $from.parent.type.name !== 'paragraph' ||
    $from.parentOffset !== $from.parent.content.size ||
    $from.parent.childCount !== 1 ||
    !$from.parent.firstChild.isText ||
    $from.parent.firstChild.marks.length ||
    !markdownPairEnabled(activeMarkdownPairs(useConfigStore.getState()), '`')
  )
    return null;
  const fence = readMarkdownFence($from.parent.textContent);
  return fence && { ...fence, $from };
}

/** 按选定语言创建代码块。 */
function openCodeFence(view, $pos, language, autoOpened = false) {
  const { state } = view;
  const type = state.schema.nodes.code_block;
  const pos = $pos.before();
  const parent = $pos.node(-1),
    index = $pos.index(-1);
  const code = type.create({ language });
  const replacement = parent.canReplaceWith(index, index + 1, type)
    ? Fragment.from(code)
    : Fragment.fromArray([state.schema.nodes.paragraph.create(), code]);
  if (!parent.canReplace(index, index + 1, replacement)) return false;
  const tr = closeHistory(state.tr).replaceWith(pos, $pos.after(), replacement);
  const codePos = pos + replacement.size - code.nodeSize;
  tr.setSelection(TextSelection.create(tr.doc, codePos + 1));
  view.dispatch(tr.scrollIntoView());
  const block = view.nodeDOM(codePos);
  // 若派发事务后节点视图仍未获得焦点，在这里补上。
  if (!block?.contains(view.dom.ownerDocument.activeElement)) view.focus();
  if (autoOpened && block) autoOpenedFences.add(block);
  return true;
}

/** 处理反引号的行内配对与围栏输入。 */
function typeBacktick(view, $pos, value) {
  const { state } = view;
  const leftMarks = $pos.nodeBefore?.marks || [];
  const rightCode = $pos.nodeAfter?.marks.some((mark) => mark.type.spec.code);
  const currentMarks = state.storedMarks ?? leftMarks;
  if (currentMarks.some((mark) => mark.type.spec.code) && !rightCode) {
    view.dispatch(state.tr.setStoredMarks(currentMarks.filter((mark) => !mark.type.spec.code)));
    return true;
  }
  if (leftMarks.some((mark) => mark.type.spec.code) || rightCode) return false;
  const action = markdownBacktickEdit(value, $pos.parentOffset);
  if (!action) return false;
  const tr = closeHistory(state.tr);
  if (action.kind !== 'skip') tr.insertText('`', $pos.pos);
  const position = $pos.pos + (action.kind === 'fence' ? 2 : Number(action.kind === 'skip'));
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, position)).scrollIntoView());
  return true;
}

const bracketKeys = new Set([...markdownBrackets.keys(), ...markdownBrackets.values()]);

/** 计算连续星号长度。 */
function asteriskWidth(mark) {
  if (mark.attrs.marker !== '*') return 0;
  return mark.type.name === 'strong' ? 2 : Number(mark.type.name === 'emphasis');
}

/** 闭合星号并应用对应格式。 */
function completeClosedAsterisk(view, $pos, value) {
  const { state } = view;
  const offset = $pos.parentOffset;
  if (value.length !== $pos.parent.content.size) return false;
  const next = value.slice(0, offset) + '*' + value.slice(offset);
  const pair = markdownPairDeletion(next, offset + 1, 'Backspace');
  if (!pair) return false;
  const [opening, closing] = pair;
  const start = opening.from - 1,
    end = closing.from + 2;
  if (
    next.slice(start, opening.to) !== '**' ||
    next.slice(closing.from, end) !== '**' ||
    next[start - 1] === '*' ||
    next[end] === '*' ||
    opening.to >= closing.from
  )
    return false;
  const type = state.schema.marks.strong;
  if (!type) return false;
  const mark = type.create({ marker: '*' });
  const from = $pos.start();
  const tr = closeHistory(state.tr).insertText('*', $pos.pos);
  // 只删除定界符，保留已有行内样式和周围文字。
  tr.delete(from + closing.from, from + end).delete(from + start, from + opening.to);
  const contentEnd = from + closing.from - 2;
  tr.addMark(from + start, contentEnd, mark);
  const opens = offset < opening.to;
  tr.setSelection(TextSelection.create(tr.doc, opens ? from + start : contentEnd));
  if (!opens) tr.setStoredMarks(mark.removeFromSet(tr.selection.$from.marks()));
  view.dispatch(tr.scrollIntoView());
  return true;
}

/** 处理粗体与斜体标记输入。 */
function typeAsterisk(view, $pos, value, text) {
  const { state } = view;
  const marks = state.storedMarks ?? $pos.marks();
  if (
    marks.some((mark) => mark.type.spec.code) ||
    $pos.nodeAfter?.marks.some((mark) => mark.type.spec.code)
  )
    return false;
  if (text === '*') {
    const after = $pos.nodeAfter?.marks || [];
    const ending = marks.find(
      (mark) =>
        asteriskWidth(mark) && !mark.isInSet(after) && mark.isInSet($pos.nodeBefore?.marks || []),
    );
    if (ending) {
      const tr = state.tr;
      if (asteriskWidth(ending) === 2 && !liveSyntaxKey.getState(state).closing)
        tr.setMeta(liveSyntaxKey, { closing: true });
      else tr.setStoredMarks(ending.removeFromSet(marks));
      view.dispatch(tr);
      return true;
    }
    const offset = $pos.parentOffset;
    const edit = markdownAsteriskEdit(value, offset);
    if (!edit) return false;
    // 在已有文字前或最后一个字符后，第二个星号延长定界符，避免插入空标记对。
    const left = value[offset - 2] || '',
      right = value[offset] || '';
    if (
      edit.text === '*' &&
      edit.advance === 0 &&
      (/[^\s\p{Ps}\p{Pi}]/u.test(left) ||
        (/\S/u.test(right) && markdownBrackets.get(left) !== right))
    )
      return false;
    const tr = closeHistory(state.tr);
    if (edit.text) tr.insertText(edit.text, $pos.pos);
    view.dispatch(
      tr.setSelection(TextSelection.create(tr.doc, $pos.pos + edit.advance)).scrollIntoView(),
    );
    return true;
  }
  if (
    /^[\t \u00a0]$/.test(text) &&
    $pos.parent.type.name === 'paragraph' &&
    /^ {0,3}\*{4}$/.test(value) &&
    emptyAsteriskPair(value, $pos.parentOffset) === 2
  ) {
    // 第三个星号也可能触发分隔线快捷输入。
    const type = state.schema.nodes.hr;
    const index = $pos.index(-1);
    if ($pos.node(-1).canReplaceWith(index, index + 1, type)) {
      view.dispatch(
        closeHistory(state.tr)
          .replaceWith($pos.before(), $pos.after(), type.create())
          .scrollIntoView(),
      );
      return true;
    }
  }
  return false;
}

// 打 `\$` 想要的是普通文字里的 `$`：把前面那个反斜杠吃掉，换成和文件里 `\$` 读进来
// 一样的形状（挂转义 mark 的 `$`），扫描据此不再把它当定界符，见 syntaxScanText。
// 公式正文与代码里不适用：`$` 在正文里是收界符，remark-math 也写不出转义的 `$`；
// 还没闭合的 `$$` 草稿里则照旧留给草稿判定，别把用户正在写的 LaTeX 搅了。
/** 输入转义的美元符号。 */
function typeEscapeDollar(view, $pos, value, text) {
  const { state } = view;
  if (text !== '$') return false;
  const type = state.schema.marks[characterEscapeMarkName];
  if (!type) return false;
  const marks = state.storedMarks ?? $pos.marks();
  if (marks.some((mark) => mark.type.spec.code)) return false;
  let back = 0;
  while (value[$pos.parentOffset - back - 1] === '\\') back++;
  if (!(back % 2) || mathDraftRange(value, $pos.parentOffset)) return false;
  const tr = state.tr.replaceWith($pos.pos - 1, $pos.pos,
    state.schema.text('$', [...$pos.nodeBefore.marks, type.create()]));
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, $pos.pos)).scrollIntoView());
  return true;
}

// 行首连打三下 `$` 是块级公式的成对手势，与 `*` 两下成斜体、第三下升成粗体同一条路子。
// 判据与 `$$ ` 那条输入规则对齐：空对独占整段、光标正踩在收尾那枚上，才把整段换成可编辑
// 的公式源码块。行中还挂着别的字（`正文 $|$`）时，第三下说的仍是「这条行内公式写完了」，
// 照旧只把光标递到定界符外面。
/** 创建成对的块公式标记。 */
function openMathBlockPair(view, $pos, value, draft) {
  if (
    !draft ||
    draft.anchor ||
    draft.from !== draft.to ||
    draft.close !== $pos.parentOffset ||
    draft.close !== value.length - 1
  )
    return false;
  const { state } = view;
  const type = state.schema.nodes.math_source_block;
  if (!type || !$pos.node(-1).canReplaceWith($pos.index(-1), $pos.indexAfter(-1), type))
    return false;
  const from = $pos.before();
  const tr = closeHistory(state.tr).replaceWith(from, $pos.after(), type.create());
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1)).scrollIntoView());
  return true;
}

// 打字判定只看向刚敲下的这个字符：`$` 要么收尾已有公式，要么把之前打下的字面 `$`
// 连同中间的正文一起折成 math mark，两个定界符都不留在文档里；成对手势打出的那对 `$`
// 先以字面文本摊着（见 mathDraftRange），光标离开这一段才折。
// 判据照抄 pendingMarkers 对 `$` 的保护（数字开头是价格、转义的是正文），
// 让打字看到的样子和折叠的结果一致。
/** 区分公式输入与普通美元符号。 */
function typeDollar(view, $pos, value, text, preference) {
  if (text !== '$') return false;
  const { state } = view;
  const type = state.schema.marks.math;
  if (!type) return false;
  const marks = state.storedMarks ?? $pos.marks();
  // 光标在公式正文里：把 mark 收到 caret 为止，后面的正文退回普通文字。
  // 直接留个字面 $ 在正文里不行——remark-math 里 $ 没法转义，写回去会变成两段公式。
  if (type.isInSet(marks)) {
    const range = activeMarkRanges($pos).find((item) => item.mark.type === type);
    if (!range) return false;
    const tr = closeHistory(state.tr);
    if (range.to > $pos.pos) tr.removeMark($pos.pos, range.to, type);
    view.dispatch(tr.setStoredMarks(type.removeFromSet(marks)));
    return true;
  }
  // inclusive:false 让公式右边界的 marks() 早就摘掉了 math，只能看文档两侧。
  const left = $pos.nodeBefore?.marks || [];
  const right = $pos.nodeAfter?.marks || [];
  if (!$pos.textOffset && type.isInSet(left) && !type.isInSet(right)) {
    view.dispatch(state.tr.setStoredMarks(type.removeFromSet(marks)));
    return true;
  }
  if (marks.some((mark) => mark.type.spec.code) || right.some((mark) => mark.type.spec.code)) return false;
  const offset = $pos.parentOffset;
  // 「公式」这一项管成对手势那两下：补出右半截把光标放进中间，以及行首第三下升级成块级
  // 公式。关掉之后 `$` 就是一枚普通字符，`$$ ` 也凑不出空对，块级入口自然跟着关。
  // 已经写好的 `$x^2$` 收尾即折不归这项——那是公式预览的活，不是配对补全。
  const paired = markdownPairEnabled(preference, '$');
  // 贴在草稿的收尾 `$` 前面再打 `$`，是老手感里「$$x$$ 写完了」的那一下：这一笔不吃正文
  // 也不另开一对，只把光标递到定界符外面。光标已经离开那一段，预览插件紧接着折成公式。
  const draft = mathDraftRange(value, offset);
  if (paired && openMathBlockPair(view, $pos, value, draft)) return true;
  const atClose =
    value[offset] === '$' &&
    (draft?.close === offset ||
      (value[offset - 1] === '$' &&
        value[offset - 2] !== '$' &&
        !(offset > 1 && /[\w:/\\]/.test(value[offset - 2]))));
  if (atClose) {
    view.dispatch(
      closeHistory(state.tr).setSelection(TextSelection.create(state.doc, $pos.pos + 1)),
    );
    return true;
  }
  // 成对手势的第二下：`$` 紧跟在另一枚 `$` 后面时补出右半截，光标留在两枚中间，
  // 与 `**` 同一套手感——紧接着打的字才算公式正文，那两枚定界符由预览插件染透明、
  // 光标一走就折掉。连写的第三枚、贴着字母数字的那一枚都不算开界，与 mathDraftRange 同源。
  if (
    paired &&
    value[offset - 1] === '$' &&
    value[offset - 2] !== '$' &&
    !/[^\s]/.test(value[offset] || '') &&
    !(offset > 1 && /[\w:/\\]/.test(value[offset - 2]))
  ) {
    const tr = closeHistory(state.tr).insertText('$', $pos.pos);
    view.dispatch(
      tr.setSelection(TextSelection.create(tr.doc, $pos.pos)).scrollIntoView(),
    );
    return true;
  }
  for (let index = offset - 1; index >= 0; index--) {
    if (value[index] !== '$') continue;
    // 连写的 `$` 归草稿判定管，不能拿半截去折一个单 `$` 公式。
    if (value[index - 1] === '$') return false;
    let escaped = 0;
    for (let back = index - 1; back >= 0 && value[back] === '\\'; back--) escaped++;
    if (escaped % 2) continue;
    const body = value.slice(index + 1, offset);
    // 正文跨了 inline 子节点或占位符就交给默认插入，折叠只负责单个文本节点里的 LaTeX。
    if (!body || /^[\s\r\n]|\s$|[\n\ufffc]/.test(body) || /^\d/.test(body)) return false;
    if (index > 0 && /[\w:/\\]/.test(value[index - 1])) return false;
    const from = $pos.pos - body.length - 1;
    const tr = closeHistory(state.tr);
    tr.delete(from, from + 1);
    tr.addMark(from, $pos.pos - 1, type.create());
    tr.setSelection(TextSelection.create(tr.doc, $pos.pos - 1));
    tr.setStoredMarks(type.removeFromSet(tr.selection.$from.marks()));
    view.dispatch(tr.scrollIntoView());
    return true;
  }
  return false;
}

/** 补全行内标记的另一端。 */
function completeInlinePair(view, $pos, value, text, composition, paste = false) {
  const { state } = view;
  const offset = $pos.parentOffset;
  const symbol = value[offset];
  const width = emptyMarkdownMarkPair(value, offset);
  if (
    !width ||
    !text ||
    text === symbol ||
    /[\r\n]/.test(text) ||
    (symbol !== '`' && text.trim() !== text)
  )
    return false;
  const marks = state.storedMarks ?? $pos.marks();
  if (
    marks.some((mark) => mark.type.spec.code) ||
    $pos.nodeAfter?.marks.some((mark) => mark.type.spec.code)
  )
    return false;
  const type =
    state.schema.marks[
      symbol === '`'
        ? 'inlineCode'
        : symbol === '~'
          ? 'strike_through'
          : width === 2
            ? 'strong'
            : 'emphasis'
    ];
  if (!type) return false;
  const nextMarks = type.create({ marker: symbol }).addToSet(marks);
  const from = $pos.pos - width;
  // 输入法确认的文字已经写入文档，替换区间必须包含它。普通输入和粘贴尚未写入。
  const insertedLength = composition?.length ?? 0;
  const tr = composition ? state.tr : closeHistory(state.tr);
  if (paste) tr.setMeta('paste', true).setMeta('uiEvent', 'paste');
  if (composition?.id) tr.setMeta('composition', composition.id);
  tr.replaceWith(from, $pos.pos + insertedLength + width, state.schema.text(text, nextMarks));
  tr.setSelection(TextSelection.create(tr.doc, from + text.length)).setStoredMarks(nextMarks);
  view.dispatch(tr.scrollIntoView());
  return true;
}

/**
 * 把粘贴的单行文本填入光标两侧的空标记对，用一次粘贴事务完成样式转换。
 * 选区非空、输入法正在组词或不符合配对规则时返回 false，交给常规粘贴流程。
 */
export function completePastedInlinePair(view, text) {
  const { empty, $from } = view.state.selection;
  if (
    !view.editable ||
    view.composing ||
    !empty ||
    !$from.parent.isTextblock ||
    $from.parent.type.spec.code
  )
    return false;
  const value = $from.parent.textBetween(0, $from.parent.content.size, '\n', '\ufffc');
  return completeInlinePair(view, $from, value, text, undefined, true);
}

/** 在同一段落内用已启用的括号包住选区，保留内部格式以及正向或反向选择。 */
function wrapSelectedText(view, selection, text, composition) {
  const close = markdownBrackets.get(text);
  const { $from, $to, from, to, anchor, head } = selection;
  if (!close || selection.empty || !(selection instanceof TextSelection)
    || !$from.sameParent($to) || !$from.parent.isTextblock || $from.parent.type.spec.code
    || !markdownPairEnabled(activeMarkdownPairs(useConfigStore.getState()), text)) return false;
  const { state } = view;
  const marks = $from.marks().filter((mark) => mark.isInSet($to.marks()));
  const tr = composition ? restoreCompositionSelection(view, selection, composition) : closeHistory(state.tr);
  if (!tr) return false;
  tr.insert(to, state.schema.text(close, marks)).insert(from, state.schema.text(text, marks));
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, anchor + text.length, head + text.length)).scrollIntoView());
  return true;
}

/** 对输入法已写入的单个括号补齐另一端，或越过原有闭括号，和键盘输入保持一致。 */
function completeComposedBracket(view, before, value, text, composition) {
  if (!bracketKeys.has(text) || !markdownPairEnabled(activeMarkdownPairs(useConfigStore.getState()), text)) return;
  const edit = matchingMarkdownBracket(value, before.parentOffset, text);
  if (!edit) return;
  const tr = view.state.tr;
  if (composition.id) tr.setMeta('composition', composition.id);
  if (edit.text) tr.insertText(edit.text.slice(text.length), before.pos + text.length);
  else tr.delete(before.pos, before.pos + text.length);
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, before.pos + edit.advance)).scrollIntoView());
}

/** 还原被候选和相邻不间断空格覆盖的选区，仅当事务能精确重建组词前的文档时返回。 */
function restoreCompositionSelection(view, original, { length, id }) {
  const { state } = view;
  const start = state.doc.resolve(original.from);
  const end = state.selection.$from;
  if (end.pos !== start.pos + length || !start.sameParent(end) || start.parent.type !== original.$from.parent.type) return;
  const left = start.nodeBefore?.text?.endsWith('\u00a0') ? 1 : 0;
  const right = end.nodeAfter?.text?.startsWith('\u00a0') ? 1 : 0;
  const from = original.from - left;
  const to = original.to + right;
  if (from < original.$from.start() || to > original.$to.end()) return;
  const previous = original.$from.doc;
  const tr = state.tr.replace(from, end.pos + right, previous.slice(from, to));
  if (!tr.doc.eq(previous)) return;
  if (id) tr.setMeta('composition', id);
  return tr.setSelection(TextSelection.create(tr.doc, original.anchor, original.head));
}

/** 核实组词发生在原选区，再执行配对或清理链接内残留的候选前缀。 */
function finishInlineComposition(view, pending, final) {
  const { selection: original, previousId, candidates } = pending;
  const { $from: before, $to: after } = original;
  const { doc, selection } = view.state;
  if (!selection.empty || before.pos > doc.content.size) return;
  const $pos = doc.resolve(before.pos);
  const offset = before.parentOffset;
  const length = $pos.parent.content.size - before.parent.content.size + original.to - original.from;
  const id = liveSyntaxKey.getState(view.state).composition;
  // 沿用本次组词的事务编号，即使选词耗时超过历史分组间隔，也能一次撤销输入和样式转换。
  const composition = { length, id: id !== previousId ? id : null };
  if (final === '' && !original.empty && length === 0) {
    const tr = restoreCompositionSelection(view, original, composition);
    if (tr) view.dispatch(tr);
    return;
  }
  if (length <= 0 || selection.from !== before.pos + length
    || $pos.parent.type !== before.parent.type || $pos.parentOffset !== offset
    || !$pos.sameParent(selection.$from)) return;
  const text = $pos.parent.textBetween(offset, offset + length);
  if (text.length !== length) return;
  if (!original.empty && text === final && wrapSelectedText(view, original, text, composition)) return;
  if (!$pos.parent.content.cut(0, offset).eq(before.parent.content.cut(0, offset))
    || !$pos.parent.content.cut(offset + length).eq(before.parent.content.cut(after.parentOffset))) return;
  if (!original.empty) {
    // Edge 在链接末尾增量更新候选时，会把增长的后缀放到链接外。仅移除本次组词的已知残留。
    if (final && text.endsWith(final) && candidates?.has(text.slice(0, -final.length))) {
      const tr = view.state.tr.delete(before.pos, before.pos + length - final.length);
      if (composition.id) tr.setMeta('composition', composition.id);
      view.dispatch(tr);
    }
    return;
  }
  const value = syntaxScanText(before.parent);
  if (!completeInlinePair(view, $pos, value, text, composition) && text === final) {
    completeComposedBracket(view, before, value, text, composition);
  }
}

/** 取消组词且原文可精确重建时，整体恢复输入前的编辑状态，保留原本的撤销和重做记录。 */
function endCompositionSession(view, pending, final) {
  if (view.isDestroyed || view.composing || !view.editable) return;
  const session = compositionSession(view.state);
  if (!session || session.origin !== pending.origin) return;
  const { state } = view;
  const { origin, canRestore } = session;
  const unchangedSelection = state.selection.eq(origin.selection)
    || (state.selection.empty && state.selection.from === origin.selection.from);
  if (final === '' && canRestore && unchangedSelection && state.plugins === origin.plugins) {
    const cancelled = state.doc.eq(origin.doc) || (!origin.selection.empty
      && restoreCompositionSelection(view, origin.selection, { length: 0 }));
    if (cancelled) {
      view.updateState(origin);
      return;
    }
  }
  view.dispatch(state.tr.setMeta(liveSyntaxKey, { session: null }));
  finishInlineComposition(view, pending, final);
}

/** 在普通插入前处理自动配对。 */
function handleSmartTextInput(view, from, to, text) {
  if (view.composing) return false;
  const { state } = view;
  if (from !== to) {
    return from === state.selection.from && to === state.selection.to && wrapSelectedText(view, state.selection, text);
  }
  const $pos = state.doc.resolve(from);
  if (!$pos.parent.isTextblock || $pos.parent.type.spec.code) return false;
  const value = syntaxScanText($pos.parent);
  const preference = activeMarkdownPairs(useConfigStore.getState());
  if (markdownPairEnabled(preference, '`')) {
    if (text === '`') return typeBacktick(view, $pos, value);
    if (from === state.selection.from && pendingCodeFence(view)) {
      if (text === ' ') {
        // 保留 Markdown 中的普通空格，避免 Chromium 把行尾空格换成不换行空格。
        view.dispatch(state.tr.insertText(text, from, to).scrollIntoView());
        return true;
      }
      if (/^[\w+.#-]+$/.test(text)) {
        const next = readMarkdownFence(value + text);
        const language = next && completedFenceLanguage(next.language);
        if (language && openCodeFence(view, $pos, language, true)) return true;
      }
    }
  }
  if (
    text === '*' &&
    !(state.storedMarks ?? $pos.marks()).some((mark) => mark.type.spec.code) &&
    !$pos.nodeAfter?.marks.some((mark) => mark.type.spec.code) &&
    completeClosedAsterisk(view, $pos, value)
  )
    return true;
  if (markdownPairEnabled(preference, '*') && typeAsterisk(view, $pos, value, text)) return true;
  if (typeEscapeDollar(view, $pos, value, text)) return true;
  if (typeDollar(view, $pos, value, text, preference)) return true;
  if (completeInlinePair(view, $pos, value, text)) return true;
  // 显式退出行内样式后，下一次输入应优先采用指定样式，忽略 DOM 继承的样式。
  if (
    text &&
    state.storedMarks &&
    (liveSyntaxKey.getState(state).caret ||
      $pos.nodeBefore?.marks.some(
        (mark) =>
          !mark.isInSet(state.storedMarks) &&
          !mark.isInSet($pos.nodeAfter?.marks || []) &&
          markDelimiters(mark, ''),
      ))
  ) {
    view.dispatch(state.tr.insertText(text, from, to).scrollIntoView());
    return true;
  }
  if (text.length !== 1 || !markdownPairEnabled(preference, text)) return false;
  const edit = matchingMarkdownBracket(value, $pos.parentOffset, text);
  if (!edit) return false;
  if (
    text === ')' &&
    !edit.text &&
    inlineLinkPattern.test(value.slice(0, $pos.parentOffset) + text)
  )
    return false;
  const tr = state.tr;
  if (edit.text) tr.insertText(edit.text, from);
  tr.setSelection(TextSelection.create(tr.doc, from + edit.advance));
  view.dispatch(tr.scrollIntoView());
  return true;
}

/** 将虚拟定界符的光标、拖选和输入法状态保存在插件中，让装饰变化与正文编辑分离。 */
export const milkdownLiveSyntax = $prose((ctx) => new Plugin({
  key: liveSyntaxKey,
  state: {
    /** 初始化语法输入和指针状态。 */
    init: () => ({ closing: false, caret: null, composition: null, session: null, pointer: null }),
    /** 根据事务更新临时标记。 */
    apply(tr, previous, oldState) {
      const update = tr.getMeta(liveSyntaxKey);
      const session = mapComposition(tr, previous.session, update);
      if (!update && session === previous.session && !tr.docChanged && !tr.selectionSet && !tr.storedMarksSet) return previous;
      const caret = update ? update.caret ?? null
        : !tr.docChanged && !tr.getMeta('pointer') && tr.selection.eq(oldState.selection) ? previous.caret : null;
      return { closing: update?.closing || false, caret,
        composition: tr.getMeta('composition') ?? previous.composition,
        session,
        pointer: update && 'pointer' in update ? update.pointer : tr.docChanged ? null : previous.pointer };
    },
  },
  /** 建立实时语法视图。 */
  view(editorView) {
    let previous = '';
    const resize =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => alignVirtualCaret(editorView))
        : null;
    resize?.observe(editorView.dom);
    return {
      /** 对齐拖选和虚拟光标。 */
      update(view) {
        inlinePointerGestures.get(view)?.schedule();
        alignVirtualCaret(view);
        const pending = pendingCodeFence(view);
        const key = pending && `${pending.$from.pos}:${pending.$from.parent.textContent}`;
        if (key === previous) return;
        previous = key;
        let detail = null;
        if (pending && view.hasFocus()) {
          const { doc } = view.state;
          /** 判断围栏候选是否仍有效。 */
          const current = () => !view.isDestroyed && view.state.doc === doc && pendingCodeFence(view)?.$from.pos === pending.$from.pos;
          detail = {
            query: pending.language,
            scroller: markdownPopupScroller(view.dom),
            /** 检查目标是否属于候选界面。 */
            containsTarget: (target) => view.dom.contains(target),
            /** 读取围栏菜单锚点。 */
            getAnchor: () => {
              if (!current()) return null;
              const { left } = view.coordsAtPos(pending.$from.start(), 1);
              const { top, bottom } = view.coordsAtPos(pending.$from.pos);
              return { left, top, bottom };
            },
            /** 采用选定语言创建代码块。 */
            select: (language) => { if (current()) openCodeFence(view, view.state.selection.$from, language); },
            /** 撤销围栏补全。 */
            undo: () => { if (current()) undo(view.state, view.dispatch); },
            /** 恢复编辑器焦点。 */
            focus: () => { if (!view.isDestroyed) view.focus(); },
          };
        }
        view.dom.dispatchEvent(new CustomEvent(CODE_FENCE_LANGUAGE_EVENT, { bubbles: true, detail }));
      },
      /** 释放手势和临时状态。 */
      destroy() {
        resize?.disconnect();
        inlinePointerGestures.get(editorView)?.cancel();
      },
    };
  },
  /** 修正连续输入产生的标记变化。 */
  appendTransaction(transactions, _oldState, state) {
    if (!transactions.some((tr) => tr.docChanged)) {
      const { $cursor } = state.selection;
      if (!$cursor || state.storedMarks ||
          !transactions.some((tr) => tr.selectionSet && tr.getMeta('pointer'))) return null;
      const marks = marksOutsideInlineBoundary($cursor);
      return marks ? state.tr.setStoredMarks(marks) : null;
    }
    const { $from } = state.selection;
    const source = $from.parent;
    if (source.type.name !== sourceTypeName) return null;
    const parsed = ctx.get(parserCtx)(source.textContent);
    const paragraph = parsed.firstChild;
    // 只有能逐字还原为原始源码的单段内容才转回行内节点，避免吞掉尚未写完的语法。
    if (parsed.childCount !== 1 || paragraph?.type.name !== 'paragraph'
      || serializeInline(ctx.get(serializerCtx), state.schema, paragraph.content) !== source.textContent) return null;
    const nodes = [];
    paragraph.forEach((child) => child.isInline && nodes.push(child.mark(
      source.marks.reduce((marks, mark) => mark.addToSet(marks), child.marks),
    )));
    const replacement = Fragment.fromArray(nodes);
    const prefix = paragraph.firstChild?.marks.map((mark) => markDelimiters(mark, paragraph.textContent)?.[0].length || 0)
      .reduce((total, length) => total + length, 0) || 0;
    const from = $from.before();
    const tr = state.tr.replaceWith(from, $from.after(), replacement);
    const offset = Math.max(0, Math.min(replacement.size, $from.parentOffset - prefix));
    return tr.setSelection(TextSelection.create(tr.doc, from + offset));
  },
  props: {
    /** 根据编辑状态设置视图属性。 */
    attributes(state) {
      const { caret, pointer } = liveSyntaxKey.getState(state);
      if (pointer) return { class: 'moki-markdown-native-gesture' };
      const { empty, $from } = state.selection;
      return caret && empty && insideDelimiter(delimiterBoundary(state, $from), caret.offset)
        ? { class: 'moki-markdown-virtual-caret' }
        : {};
    },
    handleTextInput: handleSmartTextInput,
    handleDOMEvents: {
      /** 恢复焦点时同步标志。 */
      focus(view, event) {
        if (event.target === view.dom) focusTimes.set(view, event.timeStamp);
        return false;
      },
      /** 保存组词前的选区，等浏览器确认最后一个候选后再配对。 */
      compositionstart(view) {
        if (compositionSession(view.state)) {
          if (inlineCompositions.has(view)) return false;
          view.dispatch(view.state.tr.setMeta(liveSyntaxKey, { session: null }));
        }
        inlineCompositions.delete(view);
        const origin = view.state;
        const { selection } = origin;
        const { empty, $from, $to } = selection;
        if (!view.editable || !(selection instanceof TextSelection) || !$from.sameParent($to)
          || !$from.parent.isTextblock || $from.parent.type.spec.code) return false;
        // 浏览器在第一轮候选时会收起选区，此时插入虚拟定界符会截断原生组词区。
        view.dispatch(origin.tr.setMeta(liveSyntaxKey, { session: { origin, canRestore: true } }));
        const previousId = liveSyntaxKey.getState(view.state).composition;
        const candidates = !empty && $from.nodeAfter?.marks.some((mark) => mark.type.name === 'link') ? new Set() : null;
        inlineCompositions.set(view, { origin, selection, previousId, candidates });
        return false;
      },
      /** 仅记录链接选区实际出现过的候选，供确认时核对浏览器是否留下候选前缀。 */
      compositionupdate(view, event) {
        if (event.data) inlineCompositions.get(view)?.candidates?.add(event.data);
        return false;
      },
      /** 组合输入结束后恢复语法更新。 */
      compositionend(view, event) {
        const pending = inlineCompositions.get(view);
        inlineCompositions.delete(view);
        if (!pending) return false;
        if (event.data) confirmComposition(pending.origin);
        // 等待 ProseMirror 提交组词结果。只有原位置新增或替换了纯文本且两侧内容不变，才处理标记。
        setTimeout(() => endCompositionSession(view, pending, event.data), 0);
        return false;
      },
      /** 响应定界符附近的键盘操作。 */
      keydown(view, event) {
        inlinePointerGestures.get(view)?.finish();
        const boundary = event.key === 'Home' || event.key === 'End';
        if (view.editable && !view.composing && !isImeComposing(event)
          && (!event.ctrlKey || boundary) && !event.metaKey && !event.altKey
          && !event.target.closest?.('.cm-editor, input, textarea, button')
          && view.state.selection.empty) {
          const { from, to } = view.state.selection;
          if (!event.shiftKey && !event.ctrlKey && boundary
            && moveToOuterDelimiter(view, event.key === 'End')) {
            event.preventDefault();
            return true;
          }
          if (!event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
            && moveAcrossDelimiters(view, event.key === 'ArrowLeft' ? -1 : 1)) {
            event.preventDefault();
            return true;
          }
          if (!event.shiftKey && moveAfterFocus(view, event)) {
            event.preventDefault();
            return true;
          }
          const enter = event.key === 'Enter' && !event.shiftKey;
          const pending = (enter || event.key === ' ') && pendingCodeFence(view);
          const pairedKey = event.key === '`' || event.key === '*' || bracketKeys.has(event.key) || (event.key === ' ' && pending);
          if ((enter && pending && openCodeFence(view, pending.$from, pending.language))
            || (pairedKey && handleSmartTextInput(view, from, to, event.key))) {
            event.preventDefault();
            return true;
          }
        }
        return deleteDelimiter(ctx, view, event);
      },
      /** 根据鼠标按下位置准备选区。 */
      mousedown(view, event) {
        if (event.button === 0) return handleInlinePointer(view, event);
        if (event.button !== 2 || !event.target.closest?.('a[href]')) return false;
        // 此时聚焦会插入标记，在媒体菜单收到 contextmenu 前移动链接。
        event.preventDefault();
        return true;
      },
      /** 在浏览器提交输入前检查自动配对。 */
      beforeinput(view, event) {
        inlinePointerGestures.get(view)?.finish();
        // 跨格式替换有时绕过 ProseMirror 的 handleTextInput，在浏览器改写选区前保留原节点。
        if (view.editable && !view.composing && !event.isComposing && event.cancelable
          && event.inputType === 'insertText' && !view.state.selection.empty
          && wrapSelectedText(view, view.state.selection, event.data)) {
          event.preventDefault();
          return true;
        }
        return false;
      },
    },
    /** 绘制当前语法标记。 */
    decorations(state) {
      const { doc } = state;
      const { caret, pointer, session } = liveSyntaxKey.getState(state);
      if ((session && !session.origin.selection.empty) || (pointer && !pointer.focused)) return null;
      const selection = pointer?.selection || state.selection;
      const { $from } = selection;
      if (!$from.parent.isTextblock || $from.parent.type.spec.code) return null;
      if (!selection.empty) return null;
      const delimiterPosition = pointer ? pointer.caret : caret;
      const boundary = delimiterBoundary(state, $from, selection, delimiterPosition);
      const offset = delimiterPosition?.offset ?? boundary?.defaultOffset;
      const inside = insideDelimiter(boundary, offset);
      const marks = pointer?.marks ?? state.storedMarks ?? $from.marks();
      /** 临时展开光标所在格式。 */
      const revealMark = (mark) => revealsDelimiter(mark, marks, inside);
      const decorations = pendingMarkers($from);
      const opening = new Map(), closing = new Map();
      const ranges = editableRanges(state, selection, delimiterPosition, [
        ...activeMarkRanges($from),
        ...activeMarkRanges($from, -1).filter(({ to }) => to === $from.pos),
      ]).filter(({ from, to, mark }) => (from < $from.pos && $from.pos < to) || revealMark(mark));
      ranges.sort((a, b) => a.from - b.from || b.to - a.to || a.order - b.order);
      for (const { from, to, delimiters: [open, close] } of ranges) {
        opening.set(from, (opening.get(from) || '') + open);
        closing.set(to, close + (closing.get(to) || ''));
      }
      if ($from.parent.type.name === 'heading' && $from.parentOffset === 0) {
        decorations.push(Decoration.node($from.before(), $from.after(), { class: 'moki-markdown-heading-source' }));
      }
      if (boundary) {
        opening.delete($from.pos);
        closing.delete($from.pos);
        decorations.push(...boundaryMarkers(state, $from, boundary, offset, revealMark));
      }
      for (const [pos, text] of opening) {
        const colorMark = colorMarkOn(state, doc.resolve(pos).nodeAfter);
        decorations.push(markerWidget(pos, text, -1, { colorMark }));
      }
      for (const [pos, text] of closing) {
        const colorMark = colorMarkOn(state, doc.resolve(pos).nodeBefore);
        decorations.push(markerWidget(pos, text, 1, { colorMark }));
      }
      return decorations.length ? DecorationSet.create(doc, decorations) : null;
    },
  },
}));

export const milkdownBlockSelection = $prose(
  () =>
    new Plugin({
      props: {
        /** 提供展开标记的视图装饰。 */
        decorations({ doc, selection }) {
          if (selection.empty) return null;
          const { from, to } = selection,
            blocks = [];
          doc.nodesBetween(from, to, (node, pos) => {
            const end = pos + node.nodeSize;
            if (
              node.type.name === 'code_block' &&
              from <= pos + 1 &&
              to >= end - 1 &&
              (from <= pos || to >= end)
            ) {
              blocks.push(Decoration.node(pos, end, { class: 'moki-block-selected' }));
            }
            if (node.type.name !== 'blockquote') return;
            const first = TextSelection.findFrom(doc.resolve(pos + 1), 1, true);
            const last = TextSelection.findFrom(doc.resolve(end - 1), -1, true);
            if (
              (from <= pos && to >= end) ||
              (first &&
                last &&
                first.from < end &&
                last.to > pos &&
                from <= first.from &&
                to >= last.to)
            ) {
              blocks.push(Decoration.node(pos, end, { class: 'moki-block-selected' }));
            }
          });
          return blocks.length ? DecorationSet.create(doc, blocks) : null;
        },
      },
    }),
);

/** 用加载文档时的 Markdown 解析器校验刚闭合的链接和图片。通过输入规则转换，支持原生撤销。 */
export const milkdownInlineLinkRule = $inputRule(
  (ctx) =>
    new InputRule(inlineLinkPattern, (state, match, start, end) => {
      const paragraph = ctx.get(parserCtx)(match[0]).firstChild;
      if (!paragraph?.childCount || paragraph.type.name !== 'paragraph') return null;
      if (
        markdownPairEnabled(activeMarkdownPairs(useConfigStore.getState()), ')') &&
        state.doc.resolve(end).nodeAfter?.text?.startsWith(')')
      )
        end++;
      if (paragraph.childCount === 1 && paragraph.firstChild.type.name === 'image') {
        return state.tr.replaceWith(start, end, paragraph.content);
      }
      const link = paragraph.firstChild.marks.find((mark) => mark.type.name === 'link');
      if (!link) return null;
      let valid = true;
      paragraph.forEach((node) => {
        if (!link.isInSet(node.marks)) valid = false;
      });
      if (!valid) return null;
      const labelStart = start + 1,
        labelEnd = labelStart + match[1].length;
      const label = state.doc.slice(labelStart, labelEnd).content;
      let alreadyFormatted = false;
      label.forEach((node) => {
        if (!node.isText || node.marks.length) alreadyFormatted = true;
      });
      const tr = alreadyFormatted
        ? state.tr
            .delete(labelEnd, end)
            .delete(start, labelStart)
            .addMark(start, start + label.size, link)
        : state.tr.replaceWith(start, end, paragraph.content);
      return tr.setStoredMarks(state.storedMarks || []);
    }),
);
