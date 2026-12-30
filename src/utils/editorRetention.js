import { getBuffer } from './editorBuffer';
import { hasMarkdownUndoStep } from './markdownUndo';

// 后台预算只计算可重新构建的实例。源码长度是开销的近似值，不等同于实际内存字节数。
const previewBudget = { count: 3, characters: 750_000 };
const modelBudget = { count: 5, characters: 3_000_000 };

/** 按最近使用顺序筛选需要继续驻留的编辑器。 */
function selectRecent(order, activeId, budget, measure) {
  const kept = new Set();
  let { count, characters } = budget;
  // 集合从最早访问排到最近访问。单篇超过预算时仍可保留其他较小的文档。
  for (const id of Array.from(order).reverse()) {
    if (id === activeId) continue;
    const cost = measure(id);
    if (cost === null) continue;
    if (cost !== Infinity) {
      if (count === 0 || cost > characters) continue;
      characters -= cost;
      count--;
    }
    kept.add(id);
  }
  const recent = new Set(Array.from(kept).reverse());
  if (activeId != null) recent.add(activeId);
  return recent;
}

/**
 * 选择继续挂载的富文本和知识树标签。仅淘汰有完整缓冲、没有待保存修改或撤销记录的后台文档。
 * 返回的集合按最近访问顺序排列，渲染时仍需保持标签栏原有顺序。
 * @param {Set<string>} visited 上一帧保留的编辑器。
 * @param {Array} tabs 当前已打开的标签元数据。
 * @param {string|null} activeId 正在显示的编辑器标识。
 */
export function recentPreviewEditors(visited, tabs, activeId) {
  const open = new Map(tabs.map((tab) => [tab.id, tab]));
  return selectRecent(visited, activeId, previewBudget, (id) => {
    const tab = open.get(id);
    if (!tab) return null;
    if (tab.modified || hasMarkdownUndoStep(id, -1) || hasMarkdownUndoStep(id, 1)) return Infinity;
    return getBuffer(id, null)?.length ?? Infinity;
  });
}

/**
 * 在 Monaco 已切换模型、保存旧视口后回收后台模型。正在被其他编辑器使用、有撤销或重做历史、
 * 尚未写回缓冲区的文档都要保留。模型释放不会删除标签、正文缓冲或视口快照。
 * @param {Map} models 当前编辑器持有的模型和视口。
 * @param {Array} tabs 打开的标签。
 * @param {string|null} activeId 刚挂载的模型标识。
 * @param {Function} dispose 释放模型及其投影资源。
 */
export function trimBackgroundModels(models, tabs, activeId, dispose) {
  const active = models.get(activeId);
  if (active) {
    models.delete(activeId);
    models.set(activeId, active);
  }
  const open = new Map(tabs.map((tab) => [tab.id, tab]));
  const keep = selectRecent(models.keys(), activeId, modelBudget, (id) => {
    const tab = open.get(id);
    if (!tab) return null;
    const { model } = models.get(id);
    if (tab.modified || model.isAttachedToEditor() || model.canUndo() || model.canRedo())
      return Infinity;
    return getBuffer(id, null)?.length ?? Infinity;
  });
  for (const [id, entry] of models) {
    if (keep.has(id)) continue;
    models.delete(id);
    dispose(entry.model);
  }
}
