/** @file Windows 选择器的路径、文件类型和排序规则。 */
const rootPattern = /^(?:[a-z]:\\|\\\\[^\\]+\\[^\\]+(?:\\|$))/i;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** 返回绝对路径的根目录，UNC 共享根不可继续向上拆分。 */
export function rootOf(path) {
  return path.replaceAll('/', '\\').match(rootPattern)?.[0] || '';
}

/** 合并手输的相对或绝对地址，处理上级和当前目录，拒绝设备命名空间和盘符相对地址。 */
export function resolvePath(base, input) {
  let value = input.trim().replace(/^"(.*)"$/, '$1').replaceAll('/', '\\');
  if (!value || (value.startsWith('\\\\') && !rootOf(value))) return '';
  if (/^[a-z]:$/i.test(value)) value += '\\';
  if (/^\\(?!\\)/.test(value)) value = rootOf(base) + value.slice(1);
  if (!rootOf(value)) value = base + '\\' + value;
  const root = rootOf(value);
  if (!root || /^\\\\[?.]\\/.test(root) || (root.startsWith('\\\\') && /[:*?"<>|]/.test(root))) return '';
  const parts = [];
  for (const name of value.slice(root.length).split('\\')) {
    if (!name || name === '.') continue;
    if (name === '..') parts.pop();
    else if (validName(name)) parts.push(name);
    else return '';
  }
  return root.replace(/\\?$/, '\\') + parts.join('\\');
}

/** 仅展开系统提供的常用文件夹别名，保留路径其余部分的大小写。 */
export function expandPath(input, { aliases = {}, folders }) {
  const home = folders.find(([key]) => key === 'home')?.[1];
  return input.replace(/^~(?=[\\/]|$)/, () => home || '~')
    .replace(/%([^%\\/]+)%/g, (original, key) => aliases[key.toUpperCase()] || original);
}

/** Windows 多选框接受逐个带双引号的名称，单个无引号的名称可以包含空格。 */
export function typedNames(value, multiple) {
  const text = value.trim();
  if (!text.includes('"')) return text ? [text] : [];
  if (!/^"[^"]+"(?:\s+"[^"]+")*$/.test(text)) return [];
  const names = Array.from(text.matchAll(/"([^"]+)"/g), (m) => m[1]);
  return multiple || names.length === 1 ? names : [];
}

/** 在当前目录按文件名栏的分号分隔掩码筛选，转义普通字符，避免把输入作为正则执行。 */
export function maskMatches(name, mask) {
  return mask.split(';').some((raw) => {
    const glob = raw.trim().toLowerCase();
    if (glob === '*.*') return true;
    const text = name.toLowerCase();
    let i = 0, j = 0, star = -1, resume = 0;
    while (i < text.length) {
      if (glob[j] === '?' || glob[j] === text[i]) { i++; j++; }
      else if (glob[j] === '*') { star = j++; resume = i; }
      else if (star >= 0) { j = star + 1; i = ++resume; }
      else return false;
    }
    return /^\**$/.test(glob.slice(j));
  });
}

/** 为重名的新建项预选下一个可用的资源管理器式编号，最终写入仍做独占创建。 */
export function availableName(name, entries) {
  const taken = new Set(entries.map((entry) => entry.name.toLowerCase()));
  const split = name.lastIndexOf('.') > 0 ? name.lastIndexOf('.') : name.length;
  let candidate = name;
  for (let i = 2; taken.has(candidate.toLowerCase()); i++) {
    candidate = name.slice(0, split) + ' (' + i + ')' + name.slice(split);
  }
  return candidate;
}

/** 排除 Windows 保留名称、控制字符和会被系统隐式截断的末尾字符。 */
export function validName(name) {
  return Boolean(name) && !/[\\/:*?"<>|]|[. ]$/.test(name)
    && !Array.from(name).some((c) => c.charCodeAt(0) < 32)
    && !/^(?:aux|prn|con|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
}

/** 生成可点击的面包屑，同时保留每一级的完整目录。 */
export function crumbs(path) {
  const root = rootOf(path);
  if (!root) return [];
  const result = [{ name: root.replace(/\\$/, ''), path: root }];
  let current = root;
  for (const name of path.slice(root.length).split('\\').filter(Boolean)) {
    current = current.replace(/\\$/, '') + '\\' + name;
    result.push({ name, path: current });
  }
  return result;
}

/** 按后缀匹配，允许 *.tar.gz 等多段类型，目录始终可浏览。 */
export function matchesFilter(name, filter) {
  return !filter?.extensions?.length || filter.extensions.some((ext) =>
    ext === '*' || name.toLowerCase().endsWith('.' + ext.toLowerCase()));
}

/** 保留显式输入的后缀，只有没有后缀的名称才自动补齐。 */
export function withExtension(path, filter) {
  const ext = filter?.extensions?.[0];
  return !ext || ext === '*' || path.split('\\').at(-1).includes('.') ? path : path + '.' + ext;
}

/** 目录与文件分组，组内自然排序，同值按文件名稳定排列。 */
export function sortEntries(entries, column, descending) {
  return entries.sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
    const primary = typeof a[column] === 'number' ? a[column] - b[column] : collator.compare(a[column], b[column]);
    return (descending ? -1 : 1) * (primary || collator.compare(a.name, b.name));
  });
}

/** Windows 详细信息视图以 KB 为单位向上取整。 */
export function entrySize(file) {
  return file.is_dir ? '' : Math.ceil(file.size / 1024).toLocaleString() + ' KB';
}
