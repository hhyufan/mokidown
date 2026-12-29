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
  create: () => false,
  update(editing, transaction) {
    if (transaction.docChanged) return true;
    return transaction.selection ? false : editing;
  },
});

function revealCaret(pane, caret, downOnly = false) {
  const paneHeight = pane.clientHeight;
  if (!caret || !paneHeight) return;
  const styles = pane.ownerDocument.defaultView.getComputedStyle(pane);
  const gap = Math.min(paneHeight / 3, parseFloat(styles.scrollPaddingBottom) || 0);
  const top = pane.getBoundingClientRect().top + pane.clientTop;
  const height = paneHeight - gap;
  const bottom = top + height;
  const edge = Math.min(caret.bottom, caret.top + height);
  if (!downOnly && caret.top < top) pane.scrollTop += caret.top - top;
  else if (edge > bottom) pane.scrollTop += edge - bottom;
}

export const milkdownCodeEditingScroll = [
  codeEdit,
  CodeMirrorView.updateListener.of(({ view, docChanged, selectionSet }) => {
    if (!docChanged && !selectionSet) return;
    const pane = view.dom.closest(stablePaneSelector);
    if (pane) wheelScrolledPanes.delete(pane);
  }),
  CodeMirrorView.scrollHandler.of((view, range) => {
    const pane = view.dom.closest(stablePaneSelector);
    if (!view.state.field(codeEdit) || !pane) return false;
    if (wheelScrolledPanes.has(pane)) return true;

    // CodeMirror calls this handler during its update. Read layout after that update.
    const win = pane.ownerDocument.defaultView;
    const previous = codeScrollFrames.get(view);
    if (previous !== undefined) win.cancelAnimationFrame(previous);
    const { doc, selection } = view.state;
    const frame = win.requestAnimationFrame(() => {
      codeScrollFrames.delete(view);
      if (!view.dom.isConnected || !view.hasFocus || wheelScrolledPanes.has(pane)
          || view.state.doc !== doc || !view.state.selection.eq(selection)) return;

      for (const box of [view.scrollDOM, view.dom.closest('.codemirror-host')]) {
        if (!box || (box.scrollWidth <= box.clientWidth && box.scrollHeight <= box.clientHeight))
          continue;
        const caret = view.coordsAtPos(range.head);
        if (!caret) continue;
        const { top, left } = box.getBoundingClientRect();
        box.scrollLeft +=
          Math.max(0, caret.right - left - box.clientWidth) + Math.min(0, caret.left - left);
        box.scrollTop +=
          Math.max(0, caret.bottom - top - box.clientHeight) + Math.min(0, caret.top - top);
      }
      revealCaret(pane, view.coordsAtPos(range.head));
    });
    codeScrollFrames.set(view, frame);
    return true;
  }),
];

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
        init: () => false,
        apply(tr, previous) {
          const appendedTo = tr.getMeta('appendedTransaction');
          const root = appendedTo ?? tr;
          // ProseMirror may try to reveal a restored selection on first focus.
          // A session can intentionally have the selection outside its viewport.
          if (!tr.docChanged && tr.selectionSet && tr.getMeta(milkdownPreserveScroll)) return true;
          return Boolean(
            (tr.docChanged || (appendedTo && previous)) &&
            !root.getMeta(milkdownCaretNavigation) &&
            !root.getMeta(milkdownPreserveScroll),
          );
        },
      },
      props: {
        handleScrollToSelection(view) {
          return (
            scrollKey.getState(view.state) && Boolean(view.dom.closest(stablePaneSelector))
          );
        },
      },
      view(view) {
        const pane = view.dom.closest(stablePaneSelector);
        if (!pane) return {};
        const win = pane.ownerDocument.defaultView;
        let pending = null;
        let nativeTop = null;
        let frame = 0;
        let followCaret = false;

        const clear = () => {
          pending = null;
          nativeTop = null;
          followCaret = false;
        };
        const scheduleFollow = () => {
          if (frame) return;
          frame = win.requestAnimationFrame(() => {
            frame = 0;
            if (nativeTop != null && pane.scrollTop !== nativeTop) pane.scrollTop = nativeTop;
            nativeTop = null;
            const active = pane.ownerDocument.activeElement;
            if (followCaret && active && view.dom.contains(active)) {
              revealCaret(pane, caretRect(view, active));
              // Images, code previews and font loading above a plain paragraph
              // can still move its caret after the input frame has painted.
              pending = { selection: view.state.selection, top: pane.scrollTop };
            }
            followCaret = false;
          });
        };
        const onWheel = () => {
          wheelScrolledPanes.add(pane);
          clear();
        };
        const beforeInput = (event) => {
          const active = pane.ownerDocument.activeElement;
          if (event.defaultPrevented || (active !== view.dom && !active?.closest('.cm-editor')))
            return;
          nativeTop ??= pane.scrollTop;
          followCaret = true;
          scheduleFollow();
        };
        const onResize = () => {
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
        const releaseOffscreenCaret = () => {
          if (followCaret || view.composing) return;
          const active = pane.ownerDocument.activeElement;
          if (!active || !view.dom.contains(active)) return;
          const cmRoot = active.closest('.cm-editor');
          if (cmRoot) {
            const cm = CodeMirrorView.findFromDOM(cmRoot);
            if (!cm || cm.composing || !cm.state.selection.main.empty) return;
          } else if (active !== view.dom || !view.state.selection.empty) return;
          const caret = caretRect(view, active);
          const { top, bottom } = pane.getBoundingClientRect();
          if (!caret || caret.bottom <= top || caret.top >= bottom) {
            clear();
            active.blur();
          }
        };
        resize?.observe(view.dom);
        resize?.observe(pane);
        for (const event of ['pointerdown', 'touchmove'])
          pane.addEventListener(event, clear, true);
        pane.addEventListener('wheel', onWheel, { capture: true, passive: true });
        pane.addEventListener('beforeinput', beforeInput);
        pane.addEventListener('scroll', releaseOffscreenCaret);

        return {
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
          destroy() {
            resize?.disconnect();
            if (frame) win.cancelAnimationFrame(frame);
            for (const event of ['pointerdown', 'touchmove'])
              pane.removeEventListener(event, clear, true);
            pane.removeEventListener('wheel', onWheel, true);
            wheelScrolledPanes.delete(pane);
            pane.removeEventListener('beforeinput', beforeInput);
            pane.removeEventListener('scroll', releaseOffscreenCaret);
          },
        };
      },
    }),
);
