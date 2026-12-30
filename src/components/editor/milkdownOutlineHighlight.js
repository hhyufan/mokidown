import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';

const key = new PluginKey('moki-outline-highlight');

export const milkdownOutlineHighlight = $prose(
  () =>
    new Plugin({
      key,
      state: {
        /** 初始化大纲定位高亮。 */
        init: () => DecorationSet.empty,
        /** 映射或撤销已有高亮。 */
        apply(tr, previous) {
          const update = tr.getMeta(key);
          if (update === undefined)
            return tr.docChanged ? previous.map(tr.mapping, tr.doc) : previous;
          if (update === null) return DecorationSet.empty;
          const node = tr.doc.nodeAt(update);
          return node
            ? DecorationSet.create(tr.doc, [
                Decoration.node(update, update + node.nodeSize, { class: 'markdown-jump-target' }),
              ])
            : DecorationSet.empty;
        },
      },
      props: {
        /** 返回当前定位装饰。 */
        decorations: (state) => key.getState(state),
      },
    }),
);

/** 用不计入撤销历史的装饰突出大纲跳转目标，返回清除高亮的函数。 */
export function highlightOutlinePosition(view, position) {
  /** 向视图提交标题定位范围。 */
  const set = (target) => {
    if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, target).setMeta('addToHistory', false));
  };
  set(position);
  return () => set(null);
}
