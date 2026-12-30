/**
 * 枚举公式、图片和表格的源码节点，位置与 ProseMirror 的 doc.descendants 一致。
 * 每个编辑器按自己的 schema 建立索引。节点不可变，局部键入时只重算变化路径；
 * 缓存位置相对父节点内容起点，复用的段落即使被整体移动也不会指向旧位置。
 * @param {(node: object) => boolean} isSource 判断只含文本的源码节点。
 * @returns {(doc: object, visit: (node: object, pos: number) => void) => void} 按文档顺序访问。
 */
export function createSourceNodeVisitor(isSource) {
  const cache = new WeakMap();
  const empty = [];

  /** 收集需要切换源码状态的节点。 */
  function collect(parent) {
    const known = cache.get(parent);
    if (known) return known;
    let entries;
    parent.forEach((child, offset) => {
      if (child.isLeaf) return;
      if (isSource(child)) {
        (entries ??= []).push({ node: child, pos: offset });
        return;
      }
      for (const { node, pos } of collect(child)) {
        // 进入一个非叶子节点时，起始标记本身占一个位置。
        (entries ??= []).push({ node, pos: offset + 1 + pos });
      }
    });
    cache.set(parent, entries ?? empty);
    return entries ?? empty;
  }

  return (doc, visit) => {
    for (const { node, pos } of collect(doc)) visit(node, pos);
  };
}
