import { StateField } from '@codemirror/state';
import { EditorView as CodeMirrorView } from '@codemirror/view';
import { NodeSelection, Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { $prose } from '@milkdown/kit/utils';

const scrollKey = new PluginKey('moki-editing-scroll');
export const milkdownCaretNavigation = 'moki-caret-navigation';
export const milkdownPreserveScroll = 'moki-preserve-editing-scroll';
const stablePaneSelector = '.md-preview--milkdown-stable-scroll';
const wheelScrolledPanes = new WeakSet();
const codeScrollFrames = new WeakMap();

const codeEdit = StateField.define({
  /** 创建初始编辑状态。 */
  create: () => false,
  /** 按正文变化更新编辑标志。 */
  update(editing, transaction) {
    if (transaction.docChanged) return true;
    return transaction.selection ? false : editing;
  },
});

/** 滚动到可见的插入位置。 */
function revealCaret(pane, caret, downOnly = false) {
  const paneHeight = pane.clientHeight;
  if (!caret || !paneHeight) return;
  const styles = pane.ownerDocument.defaultView.getComputedStyle(pane);
  const gap = Math.min(paneHeight / 3, parseFloat(styles.scrollPaddingBottom) || 0);
  const top = pane.getBoundingClientRect().top + pane.clientTop;
  const height = paneHeight - gap;
  const bottom = top + height;
  const edge = Math.min(caret.bottom, caret.top + height);
  if (!downOnly && caret.top < top) pane.scrollTop += caret.top - top - Math.min(8, gap);
  else if (edge > bottom) pane.scrollTop += edge - bottom;
}

/** 在代码排版完成后先处理内部滚动，再用最新坐标调整外层文档。用户接管滚动或光标变化时丢弃旧任务。 */
function scheduleCodeReveal(view, pane) {
  const win = pane.ownerDocument.defaultView;
  const previous = codeScrollFrames.get(view);
  if (previous !== undefined) win.cancelAnimationFrame(previous);
  const { doc, selection } = view.state;
  const frame = win.requestAnimationFrame(() => {
    codeScrollFrames.delete(view);
    if (!view.dom.isConnected || !view.hasFocus || wheelScrolledPanes.has(pane)
        || view.state.doc !== doc || !view.state.selection.eq(selection)) return;

    const { head } = selection.main;
    for (const box of [view.scrollDOM, view.dom.closest('.codemirror-host')]) {
      if (!box || (box.scrollWidth <= box.clientWidth && box.scrollHeight <= box.clientHeight))
        continue;
      const caret = view.coordsAtPos(head);
      if (!caret) continue;
      const { top, left } = box.getBoundingClientRect();
      box.scrollLeft +=
        Math.max(0, caret.right - left - box.clientWidth) + Math.min(0, caret.left - left);
      box.scrollTop +=
        Math.max(0, caret.bottom - top - box.clientHeight) + Math.min(0, caret.top - top);
    }
    revealCaret(pane, view.coordsAtPos(head));
  });
  codeScrollFrames.set(view, frame);
}

export const milkdownCodeEditingScroll = [
  codeEdit,
  CodeMirrorView.updateListener.of(({ view, docChanged, selectionSet, transactions }) => {
    if (!docChanged && !selectionSet) return;
    const pane = view.dom.closest(stablePaneSelector);
    if (!pane) return;
    wheelScrolledPanes.delete(pane);
    // 工具命令和定位跳转可能只派发选区，没有请求 CodeMirror 滚动。鼠标拖选仍由浏览器控制。
    if (selectionSet && view.state.selection.main.empty &&
        !transactions.some((tr) => tr.isUserEvent('select.pointer'))) scheduleCodeReveal(view, pane);
  }),
  CodeMirrorView.scrollHandler.of((view) => {
    const pane = view.dom.closest(stablePaneSelector);
    if (!view.state.field(codeEdit) || !pane) return false;
    if (!wheelScrolledPanes.has(pane)) scheduleCodeReveal(view, pane);
    return true;
  }),
];

/** 长文允许把末行滚到视口中部。短文只使用现有空余空间，扣除编辑器自身的点击区以避免反复撑高。 */
function fitWritingSpace(pane, editor) {
  if (!pane.clientHeight || !editor.offsetHeight) return;
  const win = pane.ownerDocument.defaultView;
  const host = win.getComputedStyle(pane);
  const body = win.getComputedStyle(editor);
  const textHeight = editor.offsetHeight - parseFloat(body.paddingBottom);
  const reserve = parseFloat(host.scrollPaddingBottom) || 0;
  const available = pane.clientHeight - parseFloat(host.paddingTop) - reserve - textHeight;
  const gap = available < 0
    ? Math.max(0, Math.round(pane.clientHeight / 2) - reserve)
    : Math.min(Math.floor(available), 3 * parseFloat(body.fontSize));
  const size = gap + 'px';
  if (pane.style.getPropertyValue('--milkdown-writing-space') !== size)
    pane.style.setProperty('--milkdown-writing-space', size);
}

/** 测量光标矩形。 */
function caretRect(view, active) {
  const cmRoot = active.closest('.cm-editor');
  const cm = cmRoot && view.dom.contains(cmRoot) && CodeMirrorView.findFromDOM(cmRoot);
  if (cm) return cm.coordsAtPos(cm.state.selection.main.head);
  const { selection } = view.state;
  if (selection instanceof NodeSelection)
    return view.nodeDOM(selection.from)?.getBoundingClientRect?.();
  return view.coordsAtPos(selection.head);
}

export const milkdownEditingScroll = $prose(
  () =>
    new Plugin({
      key: scrollKey,
      state: {
        /** 初始化滚动跟随状态。 */
        init: () => false,
        /** 从事务推断滚动需求。 */
        apply(tr, previous) {
          const appendedTo = tr.getMeta('appendedTransaction');
          const root = appendedTo ?? tr;
          // 恢复会话时，选区可能有意停在视口外。阻止首次聚焦时 ProseMirror 自动滚回选区。
          if (!tr.docChanged && tr.selectionSet && tr.getMeta(milkdownPreserveScroll)) return true;
          return Boolean(
            (tr.docChanged || (appendedTo && previous)) &&
            !root.getMeta(milkdownCaretNavigation) &&
            !root.getMeta(milkdownPreserveScroll),
          );
        },
      },
      props: {
        /** 接管默认选区滚动。 */
        handleScrollToSelection(view) {
          return (
            scrollKey.getState(view.state) && Boolean(view.dom.closest(stablePaneSelector))
          );
        },
      },
      /** 安装视口跟随逻辑。 */
      view(view) {
        const pane = view.dom.closest(stablePaneSelector);
        if (!pane) return {};
        const win = pane.ownerDocument.defaultView;
        let pending = null;
        let nativeTop = null;
        let frame = 0;
        let followCaret = false;

        /** 撤销待执行的滚动。 */
        const clear = () => {
          pending = null;
          nativeTop = null;
          followCaret = false;
        };
        /** 在下一帧跟随光标。 */
        const scheduleFollow = () => {
          if (frame) return;
          frame = win.requestAnimationFrame(() => {
            frame = 0;
            if (nativeTop != null && pane.scrollTop !== nativeTop) pane.scrollTop = nativeTop;
            nativeTop = null;
            const active = pane.ownerDocument.activeElement;
            if (followCaret && active && view.dom.contains(active)) {
              revealCaret(pane, caretRect(view, active));
              // 输入帧绘制后，上方图片、代码预览或字体加载仍可能让光标移出视口。
              pending = { selection: view.state.selection, top: pane.scrollTop };
            }
            followCaret = false;
          });
        };
        /** 手动滚动时暂停跟随。 */
        const onWheel = () => {
          wheelScrolledPanes.add(pane);
          clear();
        };
        /** 输入前记录光标状态。 */
        const beforeInput = (event) => {
          const active = pane.ownerDocument.activeElement;
          if (event.defaultPrevented || (active !== view.dom && !active?.closest('.cm-editor')))
            return;
          nativeTop ??= pane.scrollTop;
          followCaret = true;
          scheduleFollow();
        };
        /** 尺寸变化后重新保证光标可见。 */
        const onResize = () => {
          fitWritingSpace(pane, view.dom);
          if (followCaret || !pending || !view.state.selection.eq(pending.selection)) return;
          const active = pane.ownerDocument.activeElement;
          if (!view.dom.contains(active) || Math.abs(pane.scrollTop - pending.top) > 1) {
            pending = null;
            return;
          }
          revealCaret(pane, caretRect(view, active), true);
          pending.top = pane.scrollTop;
        };
        const resize = win.ResizeObserver ? new win.ResizeObserver(onResize) : null;
        resize?.observe(view.dom);
        resize?.observe(pane);
        for (const event of ['pointerdown', 'touchmove'])
          pane.addEventListener(event, clear, true);
        pane.addEventListener('wheel', onWheel, { capture: true, passive: true });
        pane.addEventListener('beforeinput', beforeInput);

        return {
          /** 根据选区和正文变化调整视口。 */
          update(next, previous) {
            const { doc, selection } = next.state;
            if (doc === previous.doc) {
              if (!followCaret && !selection.eq(previous.selection)) clear();
              return;
            }
            pending = null;
            if (scrollKey.getState(next.state)) {
              followCaret = true;
              scheduleFollow();
            } else {
              nativeTop = null;
              followCaret = false;
            }
          },
          /** 取消滚动任务并移除监听。 */
          destroy() {
            resize?.disconnect();
            if (frame) win.cancelAnimationFrame(frame);
            for (const event of ['pointerdown', 'touchmove'])
              pane.removeEventListener(event, clear, true);
            pane.removeEventListener('wheel', onWheel, true);
            wheelScrolledPanes.delete(pane);
            pane.removeEventListener('beforeinput', beforeInput);
            pane.style.removeProperty('--milkdown-writing-space');
          },
        };
      },
    }),
);
