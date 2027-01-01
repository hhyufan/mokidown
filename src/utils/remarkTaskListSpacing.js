const taskPrefix = /^([ \t]*(?:>[ \t]*)*)(?:[-+*]|\d{1,9}[.)])[ \t\u00a0]+\[[ xX\u00a0]\](?:[ \t\u00a0]+|(?=\r?$))/gm;
const opaqueTypes = new Set(['code', 'inlineCode', 'html', 'yaml', 'toml', 'math', 'inlineMath', 'link', 'image', 'definition']);

/** 从原始列表行补认没有正文的任务项，区分列表内部的空行与下一个引用块前的分隔。 */
function restoreListSpacing(tree, source) {
  /** 核对尚未识别为任务的列表节点。 */
  function visit(node) {
    // 引用中的无序列表紧接另一种列表时，解析器可能把两组之间的空行算在第一组内部。
    if (node.type === 'list' && node.spread && node.children.length > 1
      && node.children.every((item, index, items) => !index
        || item.position.start.line === items[index - 1].position.end.line + 1)) {
      node.spread = false;
    }
    if (node.type === 'listItem' && node.checked == null) {
      const paragraph = node.children[0];
      const first = paragraph?.children?.[0];
      const position = first?.position;
      if (paragraph?.type === 'paragraph' && paragraph.children.length === 1 && first.type === 'text' && position) {
        const raw = source.slice(position.start.offset, position.end.offset);
        const marker = /^\[([ xX])\][ \t]*$/.exec(raw);
        if (marker) {
          node.checked = marker[1] !== ' ';
          paragraph.children = [];
        }
      }
    }
    node.children?.forEach(visit);
  }
  if (source.includes('[') || source.includes('>')) visit(tree);
  return tree;
}

/**
 * 扩展 Markdown 解析器以识别空任务项和含不换行空格的任务前缀。
 * 仅在代码、原始 HTML 等保留区之外等长替换前缀空格，避免后续节点的源码偏移变化。
 */
export default function remarkTaskListSpacing() {
  const parse = this.parser;
  /** 包装 Markdown 解析器以补偿任务标记空格差异。 */
  this.parser = function parseWithTaskSpacing(source, file) {
    const tree = parse.call(this, source, file);
    if (!source.includes('\u00a0')) return restoreListSpacing(tree, source);

    const opaque = [];
    /** 收集代码等不应改写任务空格的源文区间。 */
    function visit(node) {
      if (opaqueTypes.has(node.type) && node.position) {
        opaque.push([node.position.start.offset, node.position.end.offset]);
        return;
      }
      node.children?.forEach(visit);
    }
    visit(tree);

    let range = 0;
    const normalized = source.replace(taskPrefix, (prefix, indentation, start) => {
      const marker = start + indentation.length;
      while (range < opaque.length && opaque[range][1] <= marker) range++;
      if (range < opaque.length && opaque[range][0] <= marker) return prefix;
      return prefix.replaceAll('\u00a0', ' ');
    });
    // 仅在前缀确有变化时重新解析，等长替换能保留下游使用的源码偏移。
    return restoreListSpacing(normalized === source ? tree : parse.call(this, normalized, file), normalized);
  };
}
