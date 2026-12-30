import { useEffect, useMemo, useState } from 'react';
import TreeView, { InlineTreeTitle, TreeNodeRow } from '@components/editor/TreeView';

/** 只转换显示与跳转字段，保持调用方的原始数据不变。 */
const toTreeNodes = (items) =>
  items.map((node) => ({
    key: node.key,
    title: node.title,
    jumpLanguage: node.jump ? node.jump.language : null,
    jumpIndex: node.jump ? node.jump.index : null,
    originalText: node.title,
    children: toTreeNodes(node.children || []),
  }));

/** 阅读器大纲复用编辑器树行。展开状态由当前挂载实例持有，点击后的定位高亮持续四秒。 */
export default function NoteTree({ nodes, initialKeys, onExpand, onSelect }) {
  const [expandedKeys, setExpandedKeys] = useState(initialKeys);
  const [jumpingKey, setJumpingKey] = useState(null);
  useEffect(() => {
    if (!jumpingKey) return undefined;
    const timer = setTimeout(() => setJumpingKey(null), 4000);
    return () => clearTimeout(timer);
  }, [jumpingKey]);
  const treeNodes = useMemo(() => toTreeNodes(nodes), [nodes]);
  /** 为笔记树节点绘制标题。 */
  const renderTitle = (node) => (
    <TreeNodeRow node={node} highlighted={jumpingKey === node.key}>
      <span className="moki-tree__title">
        <InlineTreeTitle title={node.title} />
      </span>
    </TreeNodeRow>
  );
  return (
    <TreeView
      nodes={treeNodes}
      expandedKeys={expandedKeys}
      onExpand={(keys) => {
        setExpandedKeys(keys);
        onExpand(keys);
      }}
      renderTitle={renderTitle}
      onSelect={(_, info) => {
        const target = info && info.node && info.node.treeNode;
        if (!target) return;
        setJumpingKey(target.key);
        onSelect(target);
      }}
    />
  );
}
