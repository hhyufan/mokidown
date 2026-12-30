import { problemPathKey } from '@store/useProblemsStore';

/** 复用问题面板的路径归一规则，便于搜索结果与已打开文档按相同路径键关联。 */
export const searchPathKey = (path) => problemPathKey(path || '');
/** 统一为正斜杠，根目录内的结果显示相对路径，其余保留完整路径。 */
export function relativeSearchPath(path, root = '') {
  const value = (path || '').replace(/\\/g, '/');
  const prefix = root.replace(/\\/g, '/').replace(/\/$/, '') + '/';
  return root && searchPathKey(value).startsWith(searchPathKey(root).replace(/\/$/, '') + '/') ? value.slice(prefix.length) : value;
}
/** 按目录边界判断路径是否属于指定搜索根目录，未限定根目录时全部允许。 */
export function isInSearchRoot(path, root) {
  return !root || Boolean(path && searchPathKey(path).startsWith(searchPathKey(root).replace(/\/$/, '') + '/'));
}
/**
 * 为文件名和路径匹配排序，分值越低越优先。依次考虑文件名全等、前缀、包含、
 * 路径包含和分词子序列匹配，同一等级优先较短文件名，无匹配返回 null。
 */
export function fileSearchScore(name, path, query, caseSensitive = false) {
  /** 统一路径分隔符并按搜索设置处理大小写。 */
  const normalize = (value) => caseSensitive ? value.replace(/\\/g, '/') : value.replace(/\\/g, '/').toLowerCase();
  name = normalize(name); path = normalize(path); query = normalize(query.trim());
  if (!query) return 0;
  /** 按字符顺序匹配非连续的搜索词。 */
  const subsequence = (part) => {
    const wanted = [...part];
    let index = 0;
    for (const char of path) if (char === wanted[index]) index++;
    return index === wanted.length;
  };
  let rank;
  if (name === query) rank = 0;
  else if (name.startsWith(query)) rank = 1;
  else if (name.includes(query)) rank = 2;
  else if (path.includes(query)) rank = 3;
  else if (query.split(/\s+/).every(subsequence)) rank = 4;
  else return null;
  return rank * 10000 + Math.min([...name].length, 9999);
}

// 列号以 UTF-16 计算；大小写折叠的长度变化仍映射回原文位置。
/** 求出正文查询命中的起止区间。 */
export function textSearchRange(text, query, caseSensitive = false) {
  if (!query) return null;
  if (caseSensitive) {
    const start = text.indexOf(query);
    return start < 0 ? null : { start, length: query.length };
  }
  let folded = '', offset = 0;
  const starts = [], ends = [];
  for (const char of text) {
    const lower = char.toLowerCase();
    for (let i = 0; i < lower.length; i++) { starts.push(offset); ends.push(offset + char.length); }
    folded += lower; offset += char.length;
  }
  const needle = query.toLowerCase();
  const at = folded.indexOf(needle);
  return at < 0 ? null : { start: starts[at], length: ends[at + needle.length - 1] - starts[at] };
}
/**
 * 按行搜索已打开标签的当前内容，每行只取首个匹配，达到条数上限即停止。
 * 跳转行列从 1 开始，列号和长度按 UTF-16 计算，摘要按 Unicode 码点截取。
 */
export function contentSearchResults(tab, text, query, caseSensitive, limit = 101) {
  const results = [];
  const lines = text.split(/\r\n|\n|\r/);
  for (let i = 0; i < lines.length; i++) {
    const match = textSearchRange(lines[i], query, caseSensitive);
    if (!match) continue;
    const charsBefore = [...lines[i].slice(0, match.start)].length;
    const chars = [...lines[i]], from = Math.max(0, charsBefore - 50);
    results.push({ name: tab.name, path: tab.path, tabId: tab.id, source: 'open', modified: tab.modified,
      line_number: i + 1, column_number: match.start + 1, match_length: match.length,
      matched_line: `${from ? '…' : ''}${chars.slice(from, from + 180).join('')}${chars.length > from + 180 ? '…' : ''}` });
    if (results.length >= limit) break;
  }
  return results;
}
