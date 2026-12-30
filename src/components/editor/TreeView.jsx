import { Tree } from '@components/ui/Tree';
import { Tooltip } from '@components/ui/Popups';
import { CodeOutlined, EditOutlined } from '@components/ui/icons';
import TreeExpansionIcon from '@components/ui/TreeExpansionIcon';
import ChevronIcon from '@components/ui/ChevronIcon';
import { useTranslation } from 'react-i18next';
import './tree-editor.scss';

/** 仅将成对反引号内的标题片段渲染为行内代码，其余文字原样显示。 */
export function InlineTreeTitle({ title }) {
  return title.split(/(`[^`]+`)/g).map((part, index) => part.startsWith('`') && part.endsWith('`')
    ? <code key={index}>{part.slice(1, -1)}</code> : part);
}

/** 组合节点标题、代码引用和操作入口。传入 reference 可替换默认的语言与序号标签。 */
export function TreeNodeRow({ node, children, actions, onContextMenu, showReference = true, highlighted = false, reference }) {
  const { t } = useTranslation();
  return <div className={`moki-tree__node ${node.jumpLanguage ? 'moki-tree__node--linked' : ''} ${highlighted ? 'moki-tree__node--jumping' : ''}`} onContextMenu={onContextMenu}>
    {node.jumpLanguage && <CodeOutlined className="moki-tree__icon" />}
    {children}
    {reference ?? (node.jumpLanguage && showReference && <Tooltip title={t('knowledgeTree.jumpToCode', { language: node.jumpLanguage, index: node.jumpIndex })} mouseEnterDelay={0.3}><span className="moki-tree__reference" >
      {node.jumpLanguage}<span>{node.jumpIndex}</span>
    </span></Tooltip>)}
    {actions}
  </div>;
}

/** 提供整树展开和收起操作。仅在传入 onOpen 时显示编辑入口。 */
export function TreeControls({ onExpandAll, onCollapseAll, onOpen }) {
  const { t } = useTranslation();
  /** 构造树节点可用操作。 */
  const action = (label, icon, onClick) => <Tooltip title={label} placement="bottom" mouseEnterDelay={0.3}>
    <button type="button" aria-label={label} onClick={onClick}>{icon}</button>
  </Tooltip>;
  return <div className="moki-tree__corner-controls" contentEditable={false}>
    {onOpen && action(t('knowledgeTree.openEditor'), <EditOutlined />, onOpen)}
    {action(t('tree.collapseAll'), <TreeExpansionIcon collapse />, onCollapseAll)}
    {action(t('tree.expandAll'), <TreeExpansionIcon />, onExpandAll)}
  </div>;
}

/** 将知识树转换为受控的树形视图。调用方管理展开状态和标题渲染，选择回调可从 treeNode 取回原节点。 */
export default function TreeView({ nodes, expandedKeys, onExpand, renderTitle, onSelect }) {
  /** 按层级递归绘制节点。 */
  const renderNode = (node, index, siblings, depth = 0) => ({
    key: node.key,
    className: [index === siblings.length - 1 ? 'moki-tree__last' : '',
      depth === 0 ? 'moki-tree__root' : '',
      depth === 0 && index === 0 ? 'moki-tree__root--first' : '',
      depth === 0 && index === siblings.length - 1 ? 'moki-tree__root--last' : '',
    ].filter(Boolean).join(' '),
    title: renderTitle(node),
    children: node.children.map((child, childIndex, children) => renderNode(child, childIndex, children, depth + 1)),
    treeNode: node,
  });
  return <Tree treeData={nodes.map(renderNode)} expandedKeys={expandedKeys} onExpand={onExpand} onSelect={onSelect}
    selectedKeys={[]}
    switcherIcon={({ expanded }) => <ChevronIcon className="moki-ui-tree-switcher-line-icon" expanded={expanded} />}
    blockNode showIcon={false} showLine={{ showLeafIcon: false }} />;
}
