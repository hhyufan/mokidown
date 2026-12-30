/**
 * 按文档顺序收集任务。用 childrenOf 遍历节点，taskOf 返回任务数据或空值。
 * 跨过普通列表项关联最近的父任务，自底向上计算选中、未选中和部分选中三种状态。
 */
export function collectTasks(root, childrenOf, taskOf) {
  const tasks = [];
  /** 遍历任务节点并建立父子层级。 */
  function visit(node, parent) {
    const data = taskOf(node);
    const task = data && { ...data, parent, children: [] };
    if (task) {
      tasks.push(task);
      parent?.children.push(task);
    }
    for (const child of childrenOf(node)) visit(child, task || parent);
    if (task) task.state = taskState(task);
  }
  visit(root, null);
  return tasks;
}

/** 根据子项完成情况计算任务的三态显示。 */
function taskState(task) {
  if (!task.children.length) return task.checked ? 'true' : 'false';
  if (task.children.every((child) => child.state === 'true')) return 'true';
  if (task.children.every((child) => child.state === 'false')) return 'false';
  return 'mixed';
}

/**
 * 未选中的任务整支勾选，已选中或部分选中的任务整支取消勾选。
 * 通过 setChecked 写回各项，再向上更新父任务，直到状态不再变化。
 */
export function toggleTaskBranch(task, setChecked) {
  const checked = task.state === 'false';
  /** 将选中的完成状态递归同步到子任务。 */
  function visit(current) {
    current.state = String(checked);
    setChecked(current, checked);
    for (const child of current.children) visit(child);
  }
  visit(task);
  for (let parent = task.parent; parent; parent = parent.parent) {
    const state = taskState(parent);
    if (state === parent.state) break;
    parent.state = state;
    setChecked(parent, state === 'true');
  }
}
