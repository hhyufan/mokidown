import { createRoot } from 'react-dom/client';
import '@/i18n';
import MarkdownContent from './MarkdownContent';
import NoteTree from './NoteTree';

/** 只收集默认展开的前两层，不继续遍历更深的子树。 */
function autoKeys(nodes) {
  const keys = [];
  /** 逐层访问笔记目录。 */
  const walk = (items, depth) => {
    if (depth >= 2) return;
    for (const node of items) {
      if (!node.children?.length) continue;
      keys.push(node.key);
      walk(node.children, depth + 1);
    }
  };
  walk(nodes, 0);
  return keys;
}

/**
 * 在独立容器中挂载笔记树。未提供展开键或列表为空时，默认展开前两层的分支节点。
 * onExpand 接收展开键列表，onSelect 接收带跳转信息的节点。复用容器前应调用返回的 unmount。
 */
export function mountTree(el, nodes, expandedKeys, handlers) {
  const root = createRoot(el);
  const initial = expandedKeys && expandedKeys.length ? expandedKeys : autoKeys(nodes);
  root.render(
    <NoteTree
      nodes={nodes}
      initialKeys={initial}
      onExpand={(keys) => handlers.onExpand(keys)}
      onSelect={handlers.onSelect}
    />,
  );
  return {
    /** 卸载当前笔记视图。 */
    unmount: () => root.unmount(),
  };
}

/**
 * 将 Markdown 字符串挂载为只读笔记，支持公式和已加载语言的代码高亮。
 * 每次挂载都会创建独立的 React 根，替换内容前应先调用返回的 unmount。
 */
export function mountMarkdown(el, markdown) {
  const root = createRoot(el);
  root.render(<MarkdownContent markdown={markdown} />);
  return {
    /** 释放挂载的阅读器实例。 */
    unmount: () => root.unmount(),
  };
}
