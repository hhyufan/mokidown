import { repeatsProse } from './inlineOverlap';

const marker = /^([ \t]*)(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX-]\][ \t]+)?/;
const newBlock = /^(?:#{1,6}(?:\s|$)|>|\x60{3,}|~{3,})/;

/** Markdown 的制表符推进到下一个四列停靠位，任务框不属于列表缩进。 */
function columns(spaces) {
  let width = 0;
  for (const char of spaces) width += char === '\t' ? 4 - (width % 4) : 1;
  return width;
}

/** 按同级列表的边界收集相邻项。只向前后各看几项，遇到正文和标题就停止。 */
export function listContext({ prefix, suffix }) {
  const left = prefix.split('\n');
  const line = left.pop();
  const match = marker.exec(line);
  if (!match) return null;
  const right = suffix.split('\n');
  const rest = right.shift();
  const items = [];
  for (const lines of [left.reverse(), right]) {
    let count = 0;
    for (const row of lines) {
      if (!row.trim()) continue;
      const sibling = marker.exec(row);
      if (!sibling || sibling[1] !== match[1] || count++ >= 4) break;
      items.push(row.slice(sibling[0].length));
    }
  }
  const links = items.filter((item) => /^\s*\[[^\]]+\]/.test(item)).length;
  return {
    empty: !line.slice(match[0].length).trim() && !rest.trim(),
    directory: links >= 2 && links * 2 >= items.length,
    indent: columns(match[0].split('[', 1)[0]),
    atEnd: !rest.trim(),
    items,
  };
}

/** 列表光标已经有项目符号。只接受当前项的新增部分，避免嵌套列表和照抄相邻条目。 */
export function listInsertion(text, context) {
  const list = listContext(context);
  if (!list) return text;
  if (list.empty) {
    text = text.trimStart().replace(marker, '');
    if (list.directory && !/^\[[^\]\n]+\]/.test(text)) return '';
    if (newBlock.test(text)) return '';
  }
  const lines = text.split('\n');
  const first = lines[0].trimEnd();
  if ((list.empty || first.length >= 8) && list.items.some((item) => repeatsProse(first, item)))
    return '';
  if (list.directory || !list.atEnd) return first;
  // 只保留缩进属于当前项的续段，不能把下一项、标题或解释一起带入。
  let end = 1;
  for (; end < lines.length; end++) {
    const line = lines[end];
    const body = line.trimStart();
    if (!body) continue;
    const indent = columns(line.slice(0, line.length - body.length));
    if (indent < list.indent || marker.test(body) || newBlock.test(body)) break;
  }
  return lines.slice(0, end).join('\n').trimEnd();
}
