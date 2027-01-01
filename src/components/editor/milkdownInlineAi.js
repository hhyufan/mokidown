import { Plugin, PluginKey, Selection, TextSelection } from '@milkdown/kit/prose/state';
import { GapCursor } from '@milkdown/kit/prose/gapcursor';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { mathDraftAt, mathDraftRange, mathMarkName } from './milkdownMathMark';
import { createTableFrame } from './milkdownTables';
import { syntaxScanText } from './milkdownRawText';
import { completionQueue, useInlineAi } from '@/services/inlineCompletion';
import { highlightSuggestion } from './inlineCodeHighlight';
import { showCompletionToolbar } from './inlineCompletionToolbar';
import { deferMilkdownLayout } from './milkdownPointer';
import './milkdown-inline-ai.scss';

const tags = {
  paragraph: 'p',
  bullet_list: 'ul',
  ordered_list: 'ol',
  list_item: 'li',
  blockquote: 'blockquote',
  table_header_row: 'tr',
  table_row: 'tr',
  table_cell: 'td',
  table_header: 'th',
  hardbreak: 'br',
  hr: 'hr',
};

// 候选可能在首轮 DOM 观察前被取消，以装饰节点的生命周期约束临时源码。
const ghostDiagrams = new WeakMap();

/** 只向编辑器的图表挂载流程提供当前候选，不在预览 DOM 中暴露源码。 */
export function ghostDiagramPreview(element) {
  return ghostDiagrams.get(element);
}

/** 只允许静态结构与宿主 Mermaid 渲染，不加载链接、图片、插件视图或执行 HTML。 */
function renderNode(node) {
  if (node.isText) {
    let text = document.createTextNode(node.text);
    for (const mark of node.marks) {
      const tag = {
        strong: 'strong',
        emphasis: 'em',
        inlineCode: 'code',
        link: 'u',
        strike_through: 's',
      }[mark.type.name];
      if (tag) {
        const wrapper = document.createElement(tag);
        wrapper.append(text);
        text = wrapper;
      }
    }
    return text;
  }
  const name = node.type.name;
  if (name === 'table') {
    const { dom, contentDOM } = createTableFrame(node);
    node.forEach((row) => contentDOM.append(renderNode(row)));
    return dom;
  }
  if (
    name === 'code_block' &&
    /^mermaid$/i.test(node.attrs.language?.trim()) &&
    node.textContent.trim()
  ) {
    const diagram = document.createElement('div');
    diagram.className = 'md-preview__milkdown-mermaid-inline';
    diagram.dataset.inlinePreview = 'ghost-' + crypto.randomUUID();
    diagram.inert = true;
    ghostDiagrams.set(diagram, { source: node.textContent, mermaid: true, ghost: true });
    const block = document.createElement('div');
    block.className = 'moki-ai-diagram';
    const panel = document.createElement('div');
    panel.className = 'preview-panel';
    panel.append(diagram);
    block.append(panel);
    return block;
  }
  if (name === 'code_block') {
    const block = document.createElement('pre');
    const code = document.createElement('code');
    block.append(code);
    void highlightSuggestion(code, node.textContent, { language: node.attrs.language });
    return block;
  }
  const tag =
    name === 'heading'
      ? 'h' + Math.min(6, Math.max(1, Number(node.attrs.level) || 1))
      : tags[name] || 'span';
  const element = document.createElement(tag);
  if (node.isLeaf && tag === 'span')
    element.textContent = node.attrs.alt || node.attrs.value || '[' + name + ']';
  node.forEach((child) => element.append(renderNode(child)));
  return element;
}

/** 尚未键入闭合符时，借用公式草稿规则识别半写的表达式，避开转义符和金额。 */
function unfinishedFormula($from) {
  if ($from.parent.type.spec.code || $from.marks().some((mark) => mark.type.spec.code)) return null;
  const line = syntaxScanText($from.parent).slice(0, $from.parentOffset);
  const start = line.lastIndexOf('$');
  if (start < 0 || !/[^\d.,\s]/.test(line.slice(start + 1))) return null;
  const range = mathDraftRange(line + '$', line.length);
  return range ? { anchor: $from.start() + range.anchor, close: $from.pos } : null;
}

/** 区分公式、行内源码和表格，避免把源码片段再次当作 Markdown 解析。 */
function insertionContext(state) {
  const { $from } = state.selection;
  if (state.selection instanceof GapCursor)
    return { gap: true, language: 'markdown', from: 0, to: state.doc.content.size };
  const type = $from.parent.type.name;
  const marks = state.storedMarks ?? $from.marks();
  const draft = mathDraftAt($from) ?? unfinishedFormula($from);
  const math =
    type === 'math_source_block' || marks.some((mark) => mark.type.name === mathMarkName) || draft;
  const code = marks.some((mark) => mark.type.name === 'inlineCode');
  let cell = false;
  for (let depth = $from.depth; depth > 0; depth--) {
    if (['table_header', 'table_cell'].includes($from.node(depth).type.name)) cell = true;
  }
  const literal = !!(
    math ||
    code ||
    $from.parent.type.spec.code ||
    type === 'moki_inline_syntax_source'
  );
  return {
    language: math ? 'latex' : code ? 'plaintext' : 'markdown',
    literal,
    cell,
    singleLine: cell || code || (math && type !== 'math_source_block'),
    from: draft ? draft.anchor + 1 : literal ? $from.start() : 0,
    to: draft ? draft.close : literal ? $from.end() : state.doc.content.size,
  };
}

/** 首段紧接光标，后面的块独立排版。预览和提交使用同一份片段，保留当前标题、列表和单元格结构。 */
export function markdownSuggestion(state, text, parse, context = insertionContext(state)) {
  const { $from } = state.selection;
  if (context.singleLine) text = text.split(/\r?\n/).find((line) => line.trim()) ?? '';
  if (!text) return null;
  const plain = context.gap
    ? null
    : { text, inline: state.schema.text(text, state.storedMarks ?? $from.marks()) };
  if (context.literal) return plain;
  let doc;
  try {
    doc = parse(text);
  } catch {
    return plain;
  }
  if (!doc?.childCount) return plain;
  if (context.gap) {
    // 块间光标可能直接位于文档根节点。只接受能原位插入的完整块，绝不替换相邻内容。
    const index = $from.index();
    return $from.parent.canReplace(index, index, doc.content)
      ? { text, blocks: doc.content, gap: true }
      : null;
  }
  const first = doc.firstChild;
  const heading = $from.parent.type.name === 'heading';
  const continueLine =
    (first.type.name === 'paragraph' && (!/^\s*\n/.test(text) || !$from.parentOffset)) ||
    (heading && !$from.parent.content.size && first.type.name === 'heading');
  if (context.cell && !continueLine) return plain;
  if (
    continueLine &&
    doc.childCount === 1 &&
    first.textContent === text.trim() &&
    first.childCount === 1 &&
    !first.firstChild.marks.length &&
    !/^\s*\n|\n\s*$/.test(text)
  )
    return plain;
  let inline = null;
  if (continueLine) {
    inline = first.content;
    const leading = text.match(/^[ \t]+/)?.[0];
    const trailing = doc.childCount === 1 && text.match(/[ \t]+$/)?.[0];
    if (leading) inline = inline.addToStart(state.schema.text(leading));
    if (trailing) inline = inline.addToEnd(state.schema.text(trailing));
    if (
      $from.marks().length &&
      first.childCount === 1 &&
      first.firstChild.isText &&
      !first.firstChild.marks.length
    )
      inline = state.schema.text(inline.textBetween(0, inline.size), $from.marks());
  }
  const blocks = continueLine ? doc.content.cut(first.nodeSize) : doc.content;
  if (!blocks.size) return { text, inline };
  const replaceEmpty =
    !inline && !$from.parent.content.size && $from.parent.type.name === 'paragraph';
  const parent = $from.node(-1);
  const after = $from.index(-1) + 1;
  if (!parent.canReplace(after - Number(replaceEmpty), after, blocks))
    return inline ? { text, inline } : plain;
  return { text, inline, blocks, replaceEmpty };
}

/** 保留列表项可见的链接名，不把链接目标、查询参数或本地路径补进请求。 */
function listLabel(node, from, to) {
  let text = '';
  node.nodesBetween(from, to, (child, pos) => {
    if (!child.isText) return;
    const label = child.text.slice(Math.max(0, from - pos), to - pos);
    text += child.marks.some((mark) => mark.type.name === 'link') ? '[' + label + ']' : label;
  });
  return text;
}

/** 按光标两侧分别截取，保留列表、任务、标题和围栏。下一段与当前行之间必须有换行。 */
function completionExcerpt(doc, selection, context, limit, before) {
  const { $from, from } = selection;
  const start = before ? Math.max(context.from, from - limit) : from;
  const end = before ? from : Math.min(context.to, from + limit);
  if (context.literal) return doc.textBetween(start, end, '\n');
  const lines = [];
  doc.nodesBetween(start, end, (node, pos, parent, index) => {
    if (node.type.name === 'hr') lines.push('---');
    if (!node.isTextblock) return;
    const offset = pos + 1;
    const a = Math.max(0, start - offset);
    const b = Math.min(node.content.size, end - offset);
    const current = offset === $from.start();
    const includeMarker = start <= offset && (before || !current);
    const text = node.textBetween(a, b, '\n');
    if (includeMarker && parent.type.name === 'list_item' && index === 0) {
      const point = doc.resolve(pos);
      const list = point.node(-1);
      const marker =
        list.type.name === 'ordered_list' ? list.attrs.order + point.index(-1) + '. ' : '- ';
      const task =
        typeof parent.attrs.checked === 'boolean' ? (parent.attrs.checked ? '[x] ' : '[ ] ') : '';
      const indent = '  '.repeat(Math.max(0, Math.floor(point.depth / 2) - 1));
      lines.push(indent + marker + task + (current ? text : listLabel(node, a, b)));
    } else if (node.type.name === 'heading' && includeMarker)
      lines.push('#'.repeat(node.attrs.level) + ' ' + text);
    else if (node.type.name === 'code_block' && node !== $from.parent)
      lines.push('\x60\x60\x60' + (node.attrs.language || ''), text, '\x60\x60\x60');
    else lines.push(text);
    return false;
  });
  if (context.gap) {
    if (before) lines.push('');
    else lines.unshift('');
  }
  const excerpt = lines.join('\n');
  return before ? excerpt.slice(-limit) : excerpt.slice(0, limit);
}

/** 由同一次事务续写当前行并插入后续块，保证撤销一次即可还原。 */
export function acceptMarkdownSuggestion(state, { inline, blocks, replaceEmpty, gap }) {
  const tr = state.tr;
  if (inline) {
    const pos = tr.selection.from;
    tr.insert(pos, inline);
    tr.setSelection(TextSelection.create(tr.doc, pos + (inline.nodeSize ?? inline.size)));
  }
  if (!blocks) return tr;
  const { $from } = tr.selection;
  const end = gap ? $from.pos : $from.after();
  const start = replaceEmpty ? $from.before() : end;
  tr.replaceWith(start, end, blocks);
  return tr.setSelection(Selection.near(tr.doc.resolve(start + blocks.size), -1));
}

/** 让光标所在段落负责首行排版，后续节点作为同级块挂载，避免继承标题字号或额外缩进。 */
function suggestionDecorations(state, { text, inline, blocks, replaceEmpty, gap, $from }) {
  const decorations = [];
  if (inline) {
    decorations.push(
      Decoration.widget(
        $from.pos,
        () => {
          const span = document.createElement('span');
          span.className = 'moki-ai-ghost';
          span.setAttribute('aria-hidden', 'true');
          if (inline.isText) span.textContent = inline.text;
          else inline.forEach((node) => span.append(renderNode(node)));
          return span;
        },
        {
          side: 1,
          ignoreSelection: true,
          key: 'inline:' + text,
          marks: inline.isText ? inline.marks : [],
        },
      ),
    );
  }
  if (blocks) {
    if (replaceEmpty)
      decorations.push(
        Decoration.node($from.before(), $from.after(), { class: 'moki-ai-replaced' }),
      );
    const pos = gap ? $from.pos : replaceEmpty ? $from.before() : $from.after();
    blocks.forEach((node, _, index) => {
      decorations.push(
        Decoration.widget(
          pos,
          () => {
            const block = renderNode(node);
            block.classList.add('moki-ai-ghost');
            block.setAttribute('aria-hidden', 'true');
            return block;
          },
          { side: index + 1, ignoreSelection: true, key: index + ':' + text, marks: [] },
        ),
      );
    });
  }
  return DecorationSet.create(state.doc, decorations);
}

/** 用 ProseMirror 装饰挂载候选。预览、取消及异步结果均不改正文和撤销栈。 */
export function createMilkdownInlineAi(parse, active) {
  const key = new PluginKey('mokidown-inline');
  let deferDismiss;
  return new Plugin({
    key,
    state: {
      /** 新文档不继承之前标签的候选。 */
      init: () => null,
      /** 内容或光标移动后撤销旧候选。 */
      apply(tr, previous) {
        if (tr.docChanged) return null;
        if (tr.selectionSet) return previous && deferDismiss?.() ? previous : null;
        return tr.getMeta(key) === undefined ? previous : tr.getMeta(key);
      },
    },
    props: {
      /** 按照即将插入的结构显示，忽略装饰内的光标和鼠标选择。 */
      decorations(state) {
        const value = key.getState(state);
        return value ? suggestionDecorations(state, value) : null;
      },
    },
    /** 捕获编辑器焦点、输入法和键盘生命周期，旧请求不得跨选区生效。 */
    view(view) {
      const queue = completionQueue();
      let accepting = false;
      let closeToolbar;
      let stopped = false;
      let composing = false;
      /** 文本插入点与允许新段落的块间光标都能接受建议，节点选择和表格结构边界除外。 */
      function ready() {
        const { selection } = view.state;
        const { $from } = selection;
        return (
          !stopped &&
          active() &&
          view.editable &&
          view.hasFocus() &&
          !view.dom.ownerDocument.activeElement?.closest('.cm-editor') &&
          !composing &&
          !view.composing &&
          selection.empty &&
          ($from.parent.isTextblock ||
            (selection instanceof GapCursor &&
              $from.parent.canReplaceWith(
                $from.index(),
                $from.index(),
                view.state.schema.nodes.paragraph,
              )))
        );
      }
      /** 在插件状态内切换临时内容。 */
      function show(value) {
        const candidate = value && { ...value, $from: view.state.selection.$from };
        view.dispatch(view.state.tr.setMeta(key, candidate).setMeta('addToHistory', false));
      }
      /** 立即中止计时和网络请求。 */
      function dismiss() {
        queue.cancel();
        if (!stopped && key.getState(view.state)) show(null);
      }
      /** 选区已移动时只暂留原位置的装饰，抬手前不重排目标下方的正文。 */
      deferDismiss = () => deferMilkdownLayout(view.dom, dismiss);
      /** 即刻撤销网络请求，视图中的占位等本轮点击结束再回收。 */
      function blur() {
        queue.cancel();
        if (key.getState(view.state) && !deferDismiss()) dismiss();
      }
      /** 延迟截取文本，等待期间发生用户输入则丢弃结果。 */
      async function suggest(manual) {
        const { config } = useInlineAi.getState();
        if (!config.enabled || !config.markdown || !ready()) return;
        const { doc, selection } = view.state;
        const context = insertionContext(view.state);
        const result = await queue.suggest(
          config,
          () =>
            ready() && {
              editor: 'milkdown',
              language: context.language,
              prefix: completionExcerpt(doc, selection, context, config.context, true),
              suffix: completionExcerpt(doc, selection, context, config.context, false),
            },
          manual,
        );
        if (result && ready() && view.state.doc === doc && selection.eq(view.state.selection))
          show(markdownSuggestion(view.state, result, parse, context));
      }
      /** 鼠标和 Tab 共用同一笔编辑事务，不能接受已经过期的候选。 */
      function accept() {
        const value = key.getState(view.state);
        if (!value || !ready() || value.$from.pos !== view.state.selection.from) return;
        accepting = true;
        try {
          view.dispatch(acceptMarkdownSuggestion(view.state, value).scrollIntoView());
        } finally {
          accepting = false;
        }
      }
      /** 清理当前预览并以光标处的最新上下文重新请求。 */
      function retry() {
        dismiss();
        void suggest(true);
      }
      /** 没有候选时让出 Tab 给列表和表格原有的缩进与导航。 */
      function onKey(event) {
        if (event.target.closest?.('.cm-editor, input, textarea')) return;
        if (event.isComposing || composing || event.ctrlKey || event.metaKey || event.shiftKey)
          return;
        const trigger = event.altKey && event.code === 'Backslash';
        // 点击另一段后紧接着按快捷键，浏览器的 selectionchange 可能还在排队。
        // 先由 ProseMirror 同步本次落点，避免请求发往上一段，或将旧建议插到错误位置。
        if (trigger || (event.key === 'Tab' && key.getState(view.state)))
          view.domObserver?.flush?.();
        const value = key.getState(view.state);
        if (trigger) {
          const { config } = useInlineAi.getState();
          if (!config.enabled || !config.markdown || !ready()) return;
          retry();
        } else if (event.key === 'Escape') {
          dismiss();
          if (!value) return;
        } else if (!event.altKey && event.key === 'Tab' && value && ready()) {
          accept();
        } else return;
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      /** 拼音候选期间不发请求。 */
      function start() {
        composing = true;
        dismiss();
      }
      /** 等待 ProseMirror 提交最终组词再请求。 */
      function end() {
        composing = false;
        setTimeout(() => {
          if (!stopped) void suggest(false);
        }, 20);
      }
      const stop = useInlineAi.subscribe((next, prev) => {
        if (next.config !== prev.config || next.providers !== prev.providers) dismiss();
      });
      const events = {
        keydown: onKey,
        blur,
        compositionstart: start,
        compositionend: end,
      };
      for (const [name, handler] of Object.entries(events))
        view.dom.addEventListener(name, handler, true);
      return {
        /** 输入或进入块间插入点时按设置延迟补全，普通移动只取消。 */
        update(current, previous) {
          const value = key.getState(current.state);
          if (value !== key.getState(previous)) {
            closeToolbar?.();
            closeToolbar = value && showCompletionToolbar(view.dom, { accept, retry, dismiss });
          }
          const changed = current.state.doc !== previous.doc;
          if (!changed && previous.selection.eq(current.state.selection)) return;
          queue.cancel();
          if (!accepting && (changed || current.state.selection instanceof GapCursor))
            void suggest(false);
        },
        /** 标签销毁后释放监听和请求。 */
        destroy() {
          stopped = true;
          deferDismiss = undefined;
          closeToolbar?.();
          stop();
          queue.cancel();
          for (const [name, handler] of Object.entries(events))
            view.dom.removeEventListener(name, handler, true);
        },
      };
    },
  });
}
