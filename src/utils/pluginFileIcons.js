export function matchPluginFileIcon(fileIcons = [], { extension = '', fileName = '', filePath = '' } = {}) {
  if (!fileIcons.length) return null;
  const rawExt =
    String(extension || '').trim() ||
    (String(fileName || '').includes('.') ? String(fileName).split('.').pop() : '');
  const normalizedExt = rawExt.replace(/^\./, '').toLowerCase();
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
