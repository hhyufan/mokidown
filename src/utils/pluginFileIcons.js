/**
 * 按插件声明顺序查找首个扩展名或路径匹配的文件图标，无匹配时返回 null。
 * 路径统一大小写和分隔符，允许完整路径与相对路径按目录边界匹配。
 */
export function matchPluginFileIcon(fileIcons = [], { extension = '', fileName = '', filePath = '' } = {}) {
  if (!fileIcons.length) return null;
  const rawExt =
    String(extension || '').trim() ||
    (String(fileName || '').includes('.') ? String(fileName).split('.').pop() : '');
  const normalizedExt = rawExt.replace(/^\./, '').toLowerCase();
  /** 规范化插件图标的文件匹配条件。 */
  const normalize = (value) => String(value || '').replace(/\\/g, '/').toLowerCase();
  const target = normalize(filePath || fileName);
  return (
    fileIcons.find((entry) => {
      if (normalizedExt && (entry.extensions || []).includes(normalizedExt)) return true;
      if (!target) return false;
      return (entry.paths || []).some((candidate) => {
        const left = normalize(candidate);
        return left && (left === target || target.endsWith(`/${left}`) || left.endsWith(`/${target}`));
      });
    }) || null
  );
}
