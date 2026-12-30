/** 将文档标识、块类型与块序号编码成独立的代码块键，避免不同文档的同序号块混用状态。 */
export const codeBlockKey = (documentId, index) => JSON.stringify([documentId, 'code-block', index]);
/** 按文档顺序给每个 pre 节点的 data 写入从 0 开始的块序号，每棵语法树重新计数。 */
export function rehypeCodeBlockIndexes() {
  return (tree) => {
    let index = 0;
    /** 遍历语法树收集 Markdown 代码块的源文范围。 */
    const visit = (node) => {
      if (node.tagName === 'pre') node.data = { ...node.data, mokidownBlockIndex: index++ };
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}
