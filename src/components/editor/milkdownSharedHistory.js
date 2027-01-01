import { parserCtx, serializerCtx } from '@milkdown/kit/core';
import { history, historyProviderConfig, historyProviderPlugin } from '@milkdown/kit/plugin/history';
import { isHistoryTransaction, redoDepth, undoDepth } from '@milkdown/kit/prose/history';
import { Plugin, Selection } from '@milkdown/kit/prose/state';
import { $prose } from '@milkdown/kit/utils';
import { getBuffer } from '@utils/editorBuffer';
import { markdownUndoStep, noteNativeMarkdownUndo, recordMarkdownEdit } from '@utils/markdownUndo';
import { createLandingHistory, persistentMilkdownDocument } from './milkdownEditingFlow';
import { compositionSession } from './milkdownComposition';

const landingHistory = $prose((ctx) => createLandingHistory(ctx.get(historyProviderConfig.key)));
export const milkdownHistory = history.map((plugin) => plugin === historyProviderPlugin ? landingHistory : plugin);

/**
 * 按 ProseMirror 的撤销分组记录当前标签页的 Markdown 变更，供其他编辑模式接续撤销。
 * 首次编辑从标签页缓冲区读取原文，后续按需序列化文档。原生撤销与重做只同步历史游标。
 */
export function milkdownSharedHistory(tabId, isCurrent, fileText) {
  return $prose((ctx) => {
    let group;
    let atInitialState = true;
    return new Plugin({
      /** 将编辑事务合并到共享历史。 */
      appendTransaction(transactions, previous, next) {
        if (!isCurrent() || compositionSession(next)) return null;
        // 组词中的拼音、假名只存在于视图，确认时从整次组词开始前的状态记一笔。
        const session = compositionSession(previous);
        previous = session?.origin ?? previous;
        if (next.doc === previous.doc || (session && next.doc.eq(previous.doc))) return null;
        const depth = undoDepth(next);
        const previousDepth = undoDepth(previous);
        if (transactions.some(isHistoryTransaction)) {
          if (depth !== previousDepth) noteNativeMarkdownUndo(tabId, depth < previousDepth ? -1 : 1);
          group = undefined;
          atInitialState = false;
          return null;
        }
        if (!depth || (!session && !transactions.some((tr) => tr.docChanged && tr.getMeta('addToHistory') !== false))) return null;
        const serializer = ctx.get(serializerCtx);
        const previousDoc = persistentMilkdownDocument(previous);
        const nextDoc = persistentMilkdownDocument(next);
        const before = atInitialState ? getBuffer(tabId) : () => fileText(serializer(previousDoc));
        atInitialState = false;
        if (!group || depth !== previousDepth || redoDepth(previous)) group = Symbol();
        recordMarkdownEdit(tabId, group, before, () => fileText(serializer(nextDoc)));
        return null;
      },
    });
  });
}

/**
 * 本地历史耗尽时，从共享历史回放一步。direction 为负表示撤销，否则重做。
 * 组词中或无法回放时返回 null。成功后同时返回原始文本和编辑器序列化结果，供调用方区分格式差异。
 */
export function replayMilkdownHistory(ctx, view, tabId, direction) {
  if (view.isDestroyed || !view.editable || view.composing) return null;
  if (direction < 0 ? undoDepth(view.state) : redoDepth(view.state)) return null;
  const step = markdownUndoStep(tabId, direction, getBuffer(tabId));
  if (!step) return null;
  const doc = ctx.get(parserCtx)(step.text);
  if (!doc) return null;

  const { state } = view;
  const tr = state.tr.replaceWith(0, state.doc.content.size, doc.content).setMeta('addToHistory', false);
  const position = Math.min(state.selection.head, tr.doc.content.size);
  view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(position))).scrollIntoView());

  // 跨模式替换整篇文档后，反方向的本地历史也已失效。重新挂载历史插件以清空两个栈。
  const { plugins } = view.state;
  const historyKey = landingHistory.key();
  view.updateState(view.state.reconfigure({
    plugins: plugins.filter((plugin) => plugin.spec.key !== historyKey),
  }).reconfigure({ plugins }));
  view.focus();
  step.commit();
  return {
    text: step.text,
    serialized: ctx.get(serializerCtx)(persistentMilkdownDocument(view.state)),
  };
}
