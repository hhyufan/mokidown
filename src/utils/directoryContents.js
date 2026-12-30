// 复用本地化排序器，避免在大目录排序的每次比较中重复创建。
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** 返回排序后的副本。目录始终在文件之前，大小或修改时间相同时按名称自然排序。 */
export function sortDirectoryContents(contents, { sortBy = 'name', sortOrder = 'asc' } = {}) {
  const direction = sortOrder === 'desc' ? -1 : 1;
  return [...contents].sort((a, b) => {
    if (Boolean(a.is_dir) !== Boolean(b.is_dir)) return a.is_dir ? -1 : 1;
    let value = 0;
    if (sortBy === 'size') value = (a.size || 0) - (b.size || 0);
    else if (sortBy === 'time') value = (a.modified || 0) - (b.modified || 0);
    return (value || names.compare(a.name, b.name)) * direction;
  });
}
