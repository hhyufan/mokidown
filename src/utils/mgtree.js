// 可视化编辑以源码行为单位，保留其他区域的空行、缩进和跳转表达式。
export const TREE_JUMP = />(c\+\+|[a-zA-Z][\w#-]*)(?:\[(\d+)\]|(\+\+)|\+=(\d+))?\s*$/i;

/**
 * 根据缩进解析知识树，制表符折算为两个空格。每种语言单独维护代码块跳转序号。
 * 节点保留从 0 开始的源码行号和子树结束行（不含），供可视化编辑精确定位。
 */
export function parseTreeText(text = '') {
  const roots = [];
  const stack = [];
  const indices = new Map();
  const lines = text.split(/\r?\n/);
  lines.forEach((line, lineIndex) => {
    const originalText = line.trim();
    if (!originalText) return;
    const indent = line.match(/^[\t ]*/)[0];
    const level = indent.replace(/\t/g, '  ').length;
    const match = originalText.match(TREE_JUMP);
    // 行内代码里的跳转标记按普通文本处理。
    const hasJump = match && (originalText.slice(0, match.index).match(/`/g) || []).length % 2 === 0;
    let jumpLanguage = null;
    let jumpIndex = null;
    if (hasJump) {
      jumpLanguage = match[1].toLowerCase();
      const previous = indices.get(jumpLanguage) || 0;
      jumpIndex = match[2] !== undefined ? Number(match[2])
        : match[3] ? previous + 1
          : match[4] !== undefined ? previous + Number(match[4]) : previous || 1;
      if (match[2] !== undefined || match[3] || match[4] !== undefined) indices.set(jumpLanguage, jumpIndex);
    }
    const node = {
      key: `line-${lineIndex}`, lineIndex, endLine: lines.length, indent, level,
      originalText, title: hasJump ? originalText.slice(0, match.index).trimEnd() : originalText,
      jumpLanguage, jumpIndex, children: [],
    };
    while (stack.length && stack.at(-1).level >= level) stack.pop().endLine = lineIndex;
    if (stack.length) stack.at(-1).children.push(node);
    else roots.push(node);
    stack.push(node);
  });
  return roots;
}

/** 按父节点在前的深度优先顺序展开树，保留原节点及其源码位置。 */
export function flattenTree(nodes) {
  return nodes.flatMap((node) => [node, ...flattenTree(node.children)]);
}

/** 根据解析时的行号重命名节点、删除子树或追加子节点。仅改动目标区域，保留原有换行风格。 */
export function editTreeSource(source, { type, node, value = '' }) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = source.split(/\r?\n/);
  if (type === 'rename') {
    const clean = value.replace(/[\r\n]+/g, ' ').trim();
    if (!clean) return source;
    lines[node.lineIndex] = node.indent + clean;
  } else if (type === 'delete') {
    // 只删到最后一个子节点所在行，保留子树外的空行。
    const last = flattenTree([node]).at(-1).lineIndex;
    lines.splice(node.lineIndex, last - node.lineIndex + 1);
  } else if (type === 'add') {
    let index = node ? node.endLine : lines.length;
    while (index > (node ? node.lineIndex + 1 : 0) && !lines[index - 1].trim()) index--;
    lines.splice(index, 0, (node ? node.indent + '  ' : '') + value);
  }
  return lines.join(eol);
}
