import { Plugin, PluginKey, Selection } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import i18n from '@/i18n';
import useConfigStore from '@store/useConfigStore';
import { isImeComposing } from '@utils/keyboard';
import { headingSections } from './markdownSections';
import { clearFoldAnimations, updateFoldControl } from './markdownFoldControl';
import { observeFoldDrawers } from './markdownFoldDrawer';

const key = new PluginKey('moki-markdown-folds');
const codeAnchors = new WeakMap();
/** 判断能否按列表折叠。 */
const isList = (node) => node.type.name === 'ordered_list' || node.type.name === 'bullet_list';

/** 按文档位置恢复折叠且不写入历史。首次挂载若光标已被遮住，仍须调整选区。 */
export function restoreMilkdownFolds(view, positions) {
  const { folded, ranges } = key.getState(view.state) || {};
  if (folded?.size === positions.size && [...positions].every((position) => folded.has(position))
    && !hiddenRange(ranges, view.state.selection))
    return;
  view.dispatch(view.state.tr.setMeta(key, { restore: positions }).setMeta('addToHistory', false));
}

/** 展开所有遮住大纲跳转目标的折叠区间，保留其余折叠状态。 */
export function revealMilkdownOutlineTarget(view, position) {
  const state = key.getState(view.state);
  if (!state) return;
  const hiding = state.ranges.filter(({ from, to }) => position >= from && position < to);
  if (!hiding.length) return;
  const remaining = new Set(state.folded);
  for (const range of hiding) remaining.delete(range.owner);
  restoreMilkdownFolds(view, remaining);
}

/** 按半开区间判断光标或选区是否会读写已隐藏内容。 */
function intersects({ from, to }, selection) {
  return selection.empty ? selection.head >= from && selection.head < to : selection.from < to && selection.to > from;
}

/** 文档顺序中外层范围先于子层，折叠重叠时优先找到最外层可见的开关。 */
function hiddenRange(ranges, selection) {
  return ranges.find((range) => intersects(range, selection));
}

/** 从隐藏区域边缘寻找可见落点，连续的代码块或嵌套折叠不能把光标困在另一段隐藏内容里。 */
function visibleSelection(doc, ranges, range, direction) {
  while (range) {
    const edge = direction > 0 ? range.to : range.from;
    const next = Selection.findFrom(doc.resolve(edge), direction);
    if (!next) return null;
    const hidden = hiddenRange(ranges, next);
    if (!hidden) return next;
    if (direction > 0 ? hidden.to <= edge : hidden.from >= edge) return null;
    range = hidden;
  }
  return null;
}

/** 在普通块级快捷键之前处理隐藏边界。首次向隐藏内容删除只展开，方向键直接跳至可见正文。 */
export function handleMilkdownFoldKeyDown(view, event) {
  if (event.defaultPrevented || view.composing || isImeComposing(event)
    || event.target !== view.dom || event.altKey) return false;
  // 修饰方向键保留选区或按词移动语义，按词删除在行首行尾仍会合并隐藏段落。
  if (event.key.startsWith('Arrow') && (event.shiftKey || event.metaKey || event.ctrlKey)) return false;
  const { state } = view;
  const folds = key.getState(state);
  if (!folds?.ranges.length || !state.selection.empty) return false;
  const { $head } = state.selection;
  if (!$head.parent.isTextblock) return false;
  const forward = event.key === 'Delete' || event.key === 'ArrowRight' || event.key === 'ArrowDown';
  const backward = event.key === 'Backspace' || event.key === 'ArrowLeft' || event.key === 'ArrowUp';
  const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
  if ((!forward && !backward) || (!vertical && $head.parentOffset !== (forward ? $head.parent.content.size : 0))) return false;
  const direction = forward ? 1 : -1;
  const next = Selection.findFrom(state.doc.resolve(forward ? $head.after() : $head.before()), direction);
  const range = next && hiddenRange(folds.ranges, next);
  if (!range || (vertical && !view.endOfTextblock(forward ? 'down' : 'up'))) return false;
  if (event.key.startsWith('Arrow')) {
    const target = visibleSelection(state.doc, folds.ranges, range, direction);
    if (target) view.dispatch(state.tr.setSelection(target).setMeta('addToHistory', false).scrollIntoView());
  } else {
    if (!view.editable) return false;
    const remaining = new Set(folds.folded);
    remaining.delete(range.owner);
    restoreMilkdownFolds(view, remaining);
  }
  event.preventDefault();
  event.stopPropagation();
  return true;
}

/** 构造隐藏内容的省略提示。 */
function ellipsis(doc) {
  const marker = doc.createElement('span');
  marker.className = 'md-preview__fold-ellipsis';
  marker.setAttribute('aria-hidden', 'true');
  return marker;
}

/** 生成折叠入口的挂件。 */
function foldWidget(position, kind, offset) {
  return Decoration.widget(
    position,
    (view, getPos) => {
      const doc = view.dom.ownerDocument;
      const button = doc.createElement('button');
      button.className = 'md-preview__fold';
      button.type = 'button';
      button.addEventListener('mousedown', (event) => event.preventDefault());
      button.addEventListener('click', () => {
        const pos = getPos();
        if (pos == null) return;
        const active = doc.activeElement;
        view.dispatch(view.state.tr.setMeta(key, pos - offset).setMeta('addToHistory', false));
        // 代码编辑器折起时不能让焦点落回页面。没有其他正文时停在开关上，允许键盘重新展开。
        if (view.dom.contains(active) && active?.closest('.moki-folded-block, .moki-folded-under-heading')) {
          if (view.state.selection.$head.parent.type.name === 'code_block') button.focus({ preventScroll: true });
          else view.focus();
        }
      });
      if (kind !== 'code') return button;

      const wrapper = doc.createElement('div');
      wrapper.className = 'moki-code-fold';
      codeAnchors.set(wrapper, getPos);
      const summary = doc.createElement('span');
      summary.className = 'md-preview__folded-code-summary';
      summary.append(doc.createTextNode(''), ellipsis(doc));
      wrapper.append(button, summary);
      return wrapper;
    },
    {
      side: -10,
      marks: [],
      key: `fold-control:${kind}`,
      ignoreSelection: true,
      /** 避免按钮事件影响编辑选区。 */
      stopEvent: () => true,
    },
  );
}

/** 按折叠集合构建隐藏范围。 */
function build(doc, candidates) {
  const blocks = [];
  doc.forEach((node, start) => blocks.push({ start, size: node.nodeSize, level: node.type.name === 'heading' ? node.attrs.level : 0 }));
  const sections = new Map(headingSections(blocks, doc.content.size).map((section) => [section.start, section.end]));
  const decorations = [];
  const folded = new Set();
  const ranges = [];
  let hiddenUntil = 0;
  for (const { start, size } of blocks) {
    if (start < hiddenUntil) decorations.push(Decoration.node(start, start + size, { class: 'moki-folded-under-heading' }));
    const end = sections.get(start);
    if (end > start + size && candidates.has(start)) hiddenUntil = Math.max(hiddenUntil, end);
  }
  doc.descendants((node, start, parent) => {
    const end = start + node.nodeSize;
    const sectionEnd = parent === doc ? sections.get(start) : 0;
    const isHeading = sectionEnd > end;
    const isCode = node.type.name === 'code_block';
    const isItem = node.type.name === 'list_item' && node.firstChild?.isTextblock && node.children.some(isList);
    if (!isHeading && !isCode && !isItem) return;

    const collapsed = candidates.has(start);
    if (collapsed) folded.add(start);
    if (isHeading || isItem) {
      const labelStart = start + (isItem ? 2 : 1);
      const labelSize = (isItem ? node.firstChild : node).content.size;
      decorations.push(
        Decoration.node(start, end, { class: isItem ? 'md-preview__foldable-item' : 'moki-foldable-heading', 'data-md-collapsed': String(collapsed) }),
        foldWidget(labelStart, isItem ? 'item' : 'heading', labelStart - start),
        Decoration.widget(labelStart + labelSize, (view) => ellipsis(view.dom.ownerDocument),
          { side: 1, marks: [], key: 'fold-ellipsis', ignoreForCoords: true, ignoreSelection: true }),
      );
      if (collapsed && isHeading) ranges.push({ from: end, to: sectionEnd, owner: start });
      if (collapsed && isItem) {
        // 源码折叠覆盖完整列表项，首段后的说明、引用、围栏和多组子列表都属于同一分支。
        ranges.push({ from: start + 1 + node.firstChild.nodeSize, to: end - 1, owner: start });
        node.forEach((child, offset, index) => {
          if (index === 0) return;
          const from = start + 1 + offset;
          decorations.push(Decoration.node(from, from + child.nodeSize, { class: 'moki-folded-under-heading' }));
        });
      }
    } else {
      decorations.push(foldWidget(start, 'code', 0), Decoration.node(start, end, {
        class: collapsed ? 'moki-folded-block' : '',
        'data-md-collapsed': String(collapsed), 'data-fold-language': node.attrs.language || '',
      }));
      if (collapsed) ranges.push({ from: start, to: end, code: true, owner: start });
    }
  });
  return { folded, ranges, decorations: DecorationSet.create(doc, decorations) };
}

/** 同步各折叠入口的状态。 */
function updateControls(view, pending) {
  const enabled = useConfigStore.getState().markdownFolding !== false;
  for (const [button, timer] of pending) {
    if (!view.dom.contains(button)) {
      clearTimeout(timer);
      pending.delete(button);
    }
  }
  for (const button of view.dom.querySelectorAll('button.md-preview__fold')) {
    const codeWidget = button.parentElement.closest('.moki-code-fold');
    // 建议、选区等挂件也可能出现在围栏前，按模型位置查找实际代码块。
    const pos = codeWidget && codeAnchors.get(codeWidget)?.();
    const fold = codeWidget ? pos != null && view.nodeDOM(pos) : button.closest('[data-md-collapsed]');
    if (!fold || !fold.hasAttribute('data-md-collapsed')) continue;
    const collapsed = fold.dataset.mdCollapsed === 'true';
    if (codeWidget) {
      codeWidget.hidden = Boolean(fold.closest('.moki-folded-under-heading'));
      codeWidget.dataset.mdCollapsed = String(collapsed);
      const summary = codeWidget.querySelector('.md-preview__folded-code-summary').firstChild;
      const title = `\`\`\`${fold.dataset.foldLanguage || ''}`;
      if (summary.nodeValue !== title) summary.nodeValue = title;
    }
    const label = i18n.t(collapsed ? 'editor.expandSection' : 'editor.collapseSection');
    updateFoldControl(button, collapsed, enabled, label, pending);
  }
}

/** 跟踪编辑后的折叠位置，将光标移出隐藏区间，并通过 initialFolds 和 onFoldsChanged 与外部同步。 */
export const createMilkdownHeadingFoldsPlugin = (options = {}) => new Plugin({
  key,
  state: {
    /** 从初始文档构建折叠索引。 */
    init: (_, { doc }) => build(doc, options.initialFolds?.(doc) || new Set()),
    /** 按事务映射折叠状态。 */
    apply(tr, previous) {
      const toggle = tr.getMeta(key);
      if (!tr.docChanged && toggle == null) return previous;
      if (toggle?.restore instanceof Set) return build(tr.doc, toggle.restore);
      const folded = new Set();
      for (const position of previous.folded) {
        const mapped = tr.mapping.mapResult(position, 1);
        if (!mapped.deleted) {
          folded.add(mapped.pos);
          continue;
        }
        // setNodeMarkup 会替换节点边框但保留内部。只有正文锚点仍存活且类型一致时才继承折叠。
        const inside = tr.mapping.mapResult(position + 1, 1);
        if (!inside.deleted && inside.pos > 0
          && tr.doc.nodeAt(inside.pos - 1)?.type === tr.before.nodeAt(position)?.type) {
          folded.add(inside.pos - 1);
        }
      }
      if (typeof toggle === 'number') {
        if (folded.has(toggle)) folded.delete(toggle);
        else if (useConfigStore.getState().markdownFolding !== false) folded.add(toggle);
      }
      return build(tr.doc, folded);
    },
  },
  /** 建立折叠控件与视图关联。 */
  view(view) {
    const pending = new Map();
    updateControls(view, pending);
    const stopDrawers = observeFoldDrawers(view.dom);
    const stopFoldState = options.registerFoldState?.();
    const unsubscribe = useConfigStore.subscribe((next, previous) => {
      if (next.markdownFolding !== previous.markdownFolding) {
        view.dispatch(view.state.tr.setMeta(key, true).setMeta('addToHistory', false));
      }
    });
    return {
      /** 折叠变化后同步外部记录。 */
      update(view, previous) {
        const currentFolds = key.getState(view.state);
        const previousFolds = key.getState(previous);
        if (currentFolds !== previousFolds) {
          updateControls(view, pending);
          if (!currentFolds.folded.size && !previousFolds.folded.size) return;
          const docChanged = !view.state.doc.eq(previous.doc);
          const changed =
            docChanged ||
            currentFolds.folded.size !== previousFolds.folded.size ||
            [...currentFolds.folded].some((pos) => !previousFolds.folded.has(pos));
          if (changed) {
            options.onFoldsChanged?.(
              view.state,
              currentFolds.folded,
              previousFolds.folded,
              docChanged,
            );
          }
        }
      },
      /** 释放折叠相关资源。 */
      destroy() {
        stopFoldState?.();
        stopDrawers();
        unsubscribe();
        clearFoldAnimations(pending);
      },
    };
  },
  /** 调整落入隐藏内容的选区。 */
  appendTransaction(transactions, previous, state) {
    const folding = transactions.some((tr) => tr.getMeta(key) != null);
    const editing = transactions.some((tr) => tr.docChanged);
    if (!folding && !editing && !transactions.some((tr) => tr.selectionSet)) return null;
    const { ranges, folded } = key.getState(state);
    const range = hiddenRange(ranges, state.selection);
    if (!range) return null;
    if (!folding) {
      // 回车新段、查找跳转和显式选区应展开命中的分支，避免后续输入或删除作用于隐藏正文。
      const remaining = new Set(folded);
      for (const hidden of ranges) {
        if (intersects(hidden, state.selection)) remaining.delete(hidden.owner);
      }
      return state.tr.setMeta(key, { restore: remaining }).setMeta('addToHistory', false);
    }
    const direction = range.code ? 1 : -1;
    const selection = visibleSelection(state.doc, ranges, range, direction)
      || visibleSelection(state.doc, ranges, range, -direction);
    return selection ? state.tr.setSelection(selection).setMeta('addToHistory', false) : null;
  },
  props: {
    /** 返回当前可见的折叠装饰。 */
    decorations: (state) => key.getState(state).decorations },
});

export const milkdownHeadingFolds = $prose(createMilkdownHeadingFoldsPlugin);
