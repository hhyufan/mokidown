import { PluginKey } from '@milkdown/kit/prose/state';

export const liveSyntaxKey = new PluginKey('moki-live-syntax');
const confirmed = new WeakSet();

/** 组词期间保留输入前的不可变状态，外部编辑介入时立即释放，避免覆盖其他事务。 */
export function mapComposition(tr, session, update) {
  if (update && 'session' in update) return update.session;
  if (!session || tr.getMeta('composition') != null) return session;
  if (tr.docChanged) return null;
  // ProseMirror 给组词派生的空事务附上 appendedTransaction。它自身不会改变选区或插件状态。
  if (tr.getMeta('appendedTransaction')?.getMeta('composition') != null
    && !tr.selectionSet && !tr.storedMarksSet && !session.origin.plugins.some((plugin) => tr.getMeta(plugin) !== undefined)) {
    return session;
  }
  // 插件即使只改了折叠、装饰等状态也不回放旧快照，允许局部恢复选中文字。
  if (session.canRestore && (!tr.isGeneric || tr.storedMarksSet)) return { ...session, canRestore: false };
  return session;
}

/** 读取未完成组词的起点，供原生撤销和跨模式历史使用。 */
export function compositionSession(state) {
  return liveSyntaxKey.getState(state)?.session;
}

/** 浏览器已确认文字时立即允许显式保存读取新内容，不等待后续的标记处理。 */
export function confirmComposition(origin) {
  confirmed.add(origin);
}

/** 未确认的候选不能写入文件或点亮未保存标志。 */
export function persistentInputState(state) {
  const origin = compositionSession(state)?.origin;
  return origin && !confirmed.has(origin) ? origin : state;
}
