import { matchesHotkey } from '@hooks/useHotkeys';

// 编辑器挂载期间由原生历史保留分组和选区。切换模式后使用这里的共享记录衔接原先的编辑组。
const histories = new Map();
const maxGroups = 100;
const maxSourceCharacters = 4 * 1024 * 1024;
/** 计算对应历史记录所占的源文本长度。 */
const sourceLength = (value) => typeof value === 'string' ? value.length : 0;

/**
 * 记录跨编辑器的撤销组，连续同组编辑只更新末态。新编辑丢弃重做分支，按组数和正文总量淘汰旧记录。
 * 可延迟提供正文，持久化操作另记原文件是否存在，供撤销新建和重做恢复时核对。
 */
export function recordMarkdownEdit(tabId, group, before, after, { persisted = false, beforeMissing = false } = {}) {
  let history = histories.get(tabId);
  if (!history) {
    history = { entries: [], index: 0 };
    histories.set(tabId, history);
  }
  const { entries } = history;
  entries.splice(history.index);
  const last = entries.at(-1);
  if (last?.group === group && group != null) last.after = after;
  else entries.push({ group, before, after, persisted, beforeMissing });
  let characters = 0;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    characters += sourceLength(entries[i].before) + sourceLength(entries[i].after);
    if (i < entries.length - 1 && (entries.length - i > maxGroups || characters > maxSourceCharacters)) {
      entries.splice(0, i + 1);
      break;
    }
  }
  history.index = entries.length;
}

/** 原生编辑器已完成撤销或重做，移动共享历史游标。游标越界说明两端失配，清除失效记录。 */
export function noteNativeMarkdownUndo(tabId, direction) {
  const history = histories.get(tabId);
  if (!history) return;
  const index = history.index + direction;
  if (index < 0 || index > history.entries.length) histories.delete(tabId);
  else history.index = index;
}

/**
 * 查询上一组或下一组可应用的变化。只在写盘或替换正文成功后调用返回值的 commit 推进游标。
 * @param {string} tabId 文档标识。
 * @param {-1|1} direction 撤销为 -1，重做为 1。
 * @param {string} current 当前完整源码，用来跳过重复的内存版本。
 */
export function markdownUndoStep(tabId, direction, current) {
  const history = histories.get(tabId);
  if (!history) return null;
  for (let index = history.index + direction; index >= 0 && index <= history.entries.length; index += direction) {
    const entry = history.entries[direction < 0 ? index : index - 1];
    const value = direction < 0 ? entry.before : entry.after;
    const text = typeof value === 'function' ? value() : value;
    if (entry.persisted || text !== current) {
      return {
        text,
        persisted: entry.persisted,
        expected: direction < 0 ? entry.after : entry.before,
        expectedMissing: direction > 0 && entry.beforeMissing,
        remove: direction < 0 && entry.beforeMissing,
        /** 在编辑器成功应用撤销或重做后推进历史游标。 */
        commit: () => { history.index = index; },
      };
    }
  }
  return null;
}

/** 按游标判断指定方向是否还有历史组，不读取惰性正文。 */
export function hasMarkdownUndoStep(tabId, direction) {
  const history = histories.get(tabId);
  return Boolean(history && (direction < 0 ? history.index > 0 : history.index < history.entries.length));
}

/** 关闭文档或用外部版本覆盖正文后释放对应历史，防止重开后回到无关内容。 */
export function clearMarkdownUndo(tabId) {
  histories.delete(tabId);
}

/** 改名时把原文档历史和当前位置一并迁移到新标识。 */
export function renameMarkdownUndo(from, to) {
  if (from === to) return;
  const history = histories.get(from);
  histories.delete(from);
  if (history) histories.set(to, history);
}

/** 匹配用户配置的快捷键，返回撤销 -1、重做 1 或无操作 0。跳过已处理的事件和输入法组词。 */
export function markdownUndoDirection(event) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return 0;
  const action = matchesHotkey(event, 'editUndo', 'editRedo');
  return action === 'editUndo' ? -1 : action === 'editRedo' ? 1 : 0;
}
