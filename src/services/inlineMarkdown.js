import { repeatsProse } from './inlineOverlap';

const marker = /^([ \t]*)(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX-]\][ \t]+)?/;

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
    if (/^(?:#{1,6}\s+|> |\x60{3,}|~{3,})/.test(text)) return '';
  }
  // 多行回复中下一项、标题或说明不能插到现有列表项内部。
  text = text.split('\n', 1)[0].trimEnd();
  if (!text.trim()) return '';
  if ((list.empty || text.length >= 8) && list.items.some((item) => repeatsProse(text, item)))
    return '';
  return text;
}
