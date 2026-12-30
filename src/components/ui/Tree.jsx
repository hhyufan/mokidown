/** @file 为目录和层级列表提供统一的树形控件。 */

import RcTree from 'rc-tree';
import { cn } from '../../utils/classNames';
import { DownOutlined, RightOutlined } from './icons';

/**
 * 显示层级数据。叶节点省略展开图标，分支节点可自定义图标。
 * @param {Object} props 展开、选中和拖放等行为透传给 rc-tree。
 * @param {Array} [props.treeData] 树节点数组，节点的 key 应在整棵树内唯一。
 * @param {boolean} [props.blockNode] 让节点内容区域占满整行。
 * @param {boolean} [props.showLine] 显示层级连线，底层只接收布尔值。
 * @param {Function} [props.switcherIcon] 接收分支节点属性并返回图标，可依据 expanded 切换样式。
 */
export function Tree({ blockNode, showLine, className, switcherIcon, ...props }) {
  return (
    <RcTree
      {...props}
      prefixCls="moki-ui-tree"
      showLine={!!showLine}
      className={cn(
        showLine && 'moki-ui-tree-show-line',
        blockNode && 'moki-ui-tree-block-node',
        className,
      )}
      switcherIcon={(node) => {
        if (node.isLeaf) return null;
        if (switcherIcon) return switcherIcon(node);
        return node.expanded ? <DownOutlined /> : <RightOutlined />;
      }}
    />
  );
}
