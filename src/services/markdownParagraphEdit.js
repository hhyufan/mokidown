/**
 * 只为已完整解析过的轻量预览定位一处单行段落编辑。两侧必须是空行或文档边界，
 * 首尾空白和换行都不能变，避免影响列表、缩进折叠及相邻块的解析。
 * 返回值中的行号从 1 开始，区间为 UTF-16 左闭右开偏移。
 */
export function findParagraphEdit(before, after, rows) {
  if (!rows?.length || before === after) return null;
  const limit = Math.min(before.length, after.length);
  let start = 0;
  while (start < limit && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid].to < start) lo = mid + 1;
    else hi = mid;
  }
  const row = rows[lo];
  if (!row || row.level || start < row.from) return null;
  const { line, from, to } = row;
  const end = to + after.length - before.length;
  if (end <= from || end - from > 16384 || end < start) return null;
  if (from && !/(?:^|\n)\r?\n$/.test(before.slice(Math.max(0, from - 4), from))) return null;
  if (to < before.length && !/^ *(?:\r?\n(?:\r?\n|$)|$)/.test(before.slice(to))) return null;
  if (!after.endsWith(before.slice(to))) return null;
  const changed = after.slice(from, end);
  if (/^\s|\s$|[\r\n]/.test(changed)) return null;
  return { index: lo, from, to: end, line };
}

/** 保留未改动的行内结构和大纲。长度变化只需平移后续行的源文位置。 */
export function patchParagraph(rows, index, next) {
  const delta = next.to - rows[index].to;
  const updated = rows.slice();
  updated[index] = next;
  if (delta) {
    for (let i = index + 1; i < rows.length; i++) {
      const row = rows[i];
      updated[i] = { ...row, from: row.from + delta, to: row.to + delta };
    }
  }
  return updated;
}
