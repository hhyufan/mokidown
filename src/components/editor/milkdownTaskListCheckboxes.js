import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { DOMSerializer } from '@milkdown/kit/prose/model';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { splitListItem } from '@milkdown/kit/prose/schema-list';
import { closeHistory } from '@milkdown/kit/prose/history';
import i18n from '@/i18n';
import useConfigStore from '@store/useConfigStore';
import { isImeComposing } from '@utils/keyboard';
import { collectTasks, toggleTaskBranch } from '@utils/taskListTree';
import { observeTaskListStrikes } from './taskListStrike';
import { observeTaskListCheckboxes } from './taskListCheckboxMotion';
import { milkdownPreserveScroll } from './milkdownEditingScroll';

const taskListKey = new PluginKey('mokiTaskListCheckboxes');
/** 读取子任务是否联动的偏好。 */
const cascadeEnabled = () => useConfigStore.getState().markdownTaskCascade !== false;

/** 为列表条目创建任务视图。 */
function listItemView(node, view) {
  const { dom, contentDOM } = DOMSerializer.renderSpec(view.dom.ownerDocument, node.type.spec.toDOM(node));
  let current = node;
  return {
    dom,
    contentDOM,
    /** 按最新节点同步勾选状态。 */
    update(next) {
      const checked = next.attrs.checked;
      // 仅勾选状态变化时复用原行，避免 ProseMirror 重建子节点并打断动画。
      if (typeof checked !== typeof current.attrs.checked
        || !next.hasMarkup(current.type, { ...current.attrs, checked }, current.marks)) return false;
      if (checked !== current.attrs.checked) dom.dataset.checked = String(checked);
      current = next;
      return true;
    },
  };
}

/** 收集文档内任务层级。 */
function documentTasks(doc) {
  return collectTasks({ node: doc, pos: -1 }, ({ node, pos }) => {
    const children = [];
    if (!node.isTextblock) node.forEach((child, offset) => children.push({ node: child, pos: pos + 1 + offset }));
    return children;
  }, ({ node, pos }) => node.type.name === 'list_item' && typeof node.attrs.checked === 'boolean'
    ? { node, pos, checked: node.attrs.checked }
    : null);
}

/** 切换指定任务状态。 */
function toggle(view, pos) {
  if (!view.editable || view.composing) return;
  const task = documentTasks(view.state.doc).find((item) => item.pos === pos);
  if (!task) return;
  const tr = closeHistory(view.state.tr);
  /** 写入单个任务的完成标志。 */
  const setChecked = ({ node, pos: itemPos }, checked) => {
    if (node.attrs.checked !== checked) tr.setNodeAttribute(itemPos, 'checked', checked);
  };
  if (cascadeEnabled()) toggleTaskBranch(task, setChecked);
  else setChecked(task, !task.checked);
  if (tr.docChanged) view.dispatch(tr.setMeta(milkdownPreserveScroll, true));
}

/** 为任务生成勾选控件。 */
function decorations(doc) {
  const cascade = cascadeEnabled();
  const widgets = documentTasks(doc).flatMap((task) => {
    const { node, pos } = task;
    const state = cascade ? task.state : String(task.checked);
    const from = pos + 2;
    return [
      Decoration.node(pos, pos + node.nodeSize, { 'data-task-state': state }),
      Decoration.widget(
        from,
        (view, getPos) => {
          const button = view.dom.ownerDocument.createElement('button');
          button.type = 'button';
          button.className = 'md-preview__task-checkbox';
          button.setAttribute('role', 'checkbox');
          button.setAttribute('aria-checked', state);
          button.setAttribute('aria-label', i18n.t('toolbar.taskList'));
          button.disabled = !view.editable;
          const strike = view.dom.ownerDocument.createElementNS(
            'http://www.w3.org/2000/svg',
            'svg',
          );
          strike.setAttribute('class', 'md-preview__task-strike');
          strike.setAttribute('aria-hidden', 'true');
          button.append(strike);
          button.addEventListener('mousedown', (event) => event.preventDefault());
          button.addEventListener('click', (event) => {
            const position = getPos();
            if (typeof position !== 'number') return;
            toggle(view, position - 2);
            // mousedown 保留了原选区，但首次鼠标操作后仍需让正文接收撤销快捷键。
            // 键盘激活保留复选框焦点，触屏操作避免唤起软键盘。
            if (event.detail > 0 && event.pointerType !== 'touch' && !view.hasFocus()) view.focus();
          });
          return button;
        },
        {
          key: 'moki-task-checkbox',
          side: -1,
          /** 阻止控件操作干扰正文选区。 */
          stopEvent: () => true,
          ignoreSelection: true,
        },
      ),
    ];
  });
  return DecorationSet.create(doc, widgets);
}

/** 把任务勾选及其级联变更合并为一次可撤销操作。Enter 根据传入的规则转换任务标记或续写未勾选项。 */
export function milkdownTaskListCheckboxes(marker, convertMarker) {
  return $prose(() => new Plugin({
    key: taskListKey,
    state: {
      /** 建立任务装饰集合。 */
      init: (_, state) => decorations(state.doc),
      /** 按文档事务更新任务位置。 */
      apply: (tr, previous) => tr.docChanged || tr.getMeta(taskListKey) ? decorations(tr.doc) : previous,
    },
    /** 监听任务视图的变化。 */
    view: (view) => {
      const stopStrikes = observeTaskListStrikes(view.dom);
      const stopCheckboxes = observeTaskListCheckboxes(view.dom);
      const unsubscribe = useConfigStore.subscribe((next, previous) => {
        if (next.markdownTaskCascade !== previous.markdownTaskCascade) {
          view.dispatch(view.state.tr.setMeta(taskListKey, true).setMeta('addToHistory', false));
        }
      });
      return {
        /** 刷新受影响任务的显示。 */
        update(updated, previous) {
          if (taskListKey.getState(updated.state) === taskListKey.getState(previous)) return;
          for (const button of updated.dom.querySelectorAll('.md-preview__task-checkbox')) {
            const state = button.closest('li')?.dataset.taskState;
            if (state && button.getAttribute('aria-checked') !== state) button.setAttribute('aria-checked', state);
          }
        },
        /** 清理任务监听器。 */
        destroy() { stopStrikes(); stopCheckboxes(); unsubscribe(); },
      };
    },
    props: {
      nodeViews: { list_item: listItemView },
      /** 返回当前任务控件。 */
      decorations: (state) => taskListKey.getState(state),
      handleDOMEvents: {
        /** 通过按键切换任务状态。 */
        keydown(view, event) {
          const { $from, empty } = view.state.selection;
          if (!view.editable || event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey
            || event.altKey || view.composing || isImeComposing(event) || event.target.closest?.('.cm-editor, input, textarea, button')) return false;
          const match = empty && $from.parentOffset === $from.parent.content.size && marker.exec(`${$from.parent.textContent} `);
          const tr = match && convertMarker(view.state, match, $from.start(), $from.pos);
          if (tr) {
            event.preventDefault();
            view.dispatch(tr.scrollIntoView());
            return true;
          }
          const item = $from.depth > 1 ? $from.node(-1) : null;
          if (item?.type.name !== 'list_item' || typeof item.attrs.checked !== 'boolean' ||
              $from.index(-1) !== 0 || !$from.parent.content.size) return false;
          const split = splitListItem(item.type);
          if (!split(view.state, (transaction) => {
            const cursor = transaction.selection.$from;
            const nextItem = cursor.node(-1);
            view.dispatch(transaction.setNodeMarkup(cursor.before(-1), undefined, { ...nextItem.attrs, checked: false }));
          })) return false;
          event.preventDefault();
          return true;
        },
      },
    },
  }));
}
