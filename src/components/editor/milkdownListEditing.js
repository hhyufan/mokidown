import { closeHistory } from '@milkdown/kit/prose/history';
import { liftListItem } from '@milkdown/kit/prose/schema-list';

/**
 * 提升所选列表项。ProseMirror 拆分有序列表时会把起始编号复制给后半段，
 * 用首个未选中项的原位置校准新列表，和提升操作共用一次撤销。
 */
export function liftMilkdownListItems(view) {
  const { state } = view;
  const { $from, $to } = state.selection;
  const item = state.schema.nodes.list_item;
  const range = $from.blockRange($to, (node) => node.firstChild?.type === item);
  if (!range) return false;
  const list = range.parent;
  return liftListItem(item)(state, (tr) => {
    if (list.type.name === 'ordered_list' && range.endIndex < list.childCount) {
      // 后续兄弟项可能挂到被提升项之下。只修正另起的列表，避免覆盖已有子列表的起始编号。
      const $next = tr.doc.resolve(tr.mapping.map(range.end + 1));
      if (
        $next.parent === list.child(range.endIndex) &&
        $next.node(-1).type === list.type &&
        $next.index(-1) === 0
      ) {
        tr.setNodeAttribute($next.before(-1), 'order', list.attrs.order + range.endIndex);
      }
    }
    view.dispatch(closeHistory(tr));
  });
}
