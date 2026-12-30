/** 将元素的 title 移入自定义提示属性，由 React 更新并交给统一提示层展示。保留 iframe 的原始标题。 */
export default function rehypeTooltipTitles() {
  return (tree) => {
    /** 遍历渲染节点并将原生标题提示交给统一提示组件。 */
    const visit = (node) => {
      if (node.type === 'element' && node.tagName !== 'iframe' && node.properties?.title != null) {
        node.properties['data-moki-tooltip'] = node.properties.title;
        delete node.properties.title;
      }
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}
