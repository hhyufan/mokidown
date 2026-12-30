import { collectTasks } from './taskListTree';

/** 判断节点是否为给定标签的元素。 */
const element = (node, tag) => node?.type === 'element' && node.tagName === tag;
/** 检查输入节点是否为任务复选框。 */
const checkbox = (node) => element(node, 'input') && node.properties.type === 'checkbox';

/**
 * 把任务列表的复选框置于列表项首部，将正文标签与子列表分开，并同步可访问性状态。
 * 默认根据子任务计算父级的勾选状态，preserveStates 开启时优先复用已记录的状态。
 */
export default function rehypeTaskListTree({ cascade = true, preserveStates = false } = {}) {
  return (tree) => {
    const tasks = collectTasks(tree, (node) => node.children || [], (node) => {
      if (!element(node, 'li')) return null;
      const capturedState = preserveStates ? node.properties.dataTaskState : null;
      if (!capturedState && !node.properties.className?.includes('task-list-item')) return null;
      const label = node.children.find((child) => child.type !== 'text' || child.value.trim());
      const container = element(label, 'p') ? label : node;
      const existing = container.children.find(checkbox);
      if (!capturedState && !existing) return null;
      const input = existing || {
        type: 'element', tagName: 'input', properties: { type: 'checkbox' }, children: [],
      };
      const checked = capturedState ? capturedState === 'true' : input.properties.checked === true;
      return { node, label, input, container, capturedState, checked };
    });

    for (const task of tasks) {
      const { node, label, input, container } = task;
      const state = task.capturedState || (cascade ? task.state : String(task.checked));
      node.properties.dataTaskState = state;
      Object.assign(input.properties, {
        className: ['md-preview__task-checkbox'],
        checked: state === 'true',
        ariaChecked: state,
      });
      const index = container.children.indexOf(input);
      if (index !== -1) container.children.splice(index, 1);
      if (container === node) {
        const boundary = node.children.findIndex((child) => element(child, 'ul') || element(child, 'ol'));
        const labelChildren = node.children.splice(0, boundary < 0 ? node.children.length : boundary);
        if (labelChildren.length) {
          node.children.unshift({
            type: 'element', tagName: 'span',
            properties: { className: ['md-preview__task-label'] },
            children: labelChildren,
          });
        }
      } else {
        label.properties.className = [...(label.properties.className || []), 'md-preview__task-label'];
      }
      node.children.unshift(input);
    }
  };
}
