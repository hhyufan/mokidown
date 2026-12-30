export const DEFAULT_FILE_EXTENSION = '.md';

/** 校验并补齐扩展名前的点，允许多段后缀。空串表示无后缀，非法输入返回 null。 */
export function normalizeFileExtension(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return '';
  const extension = trimmed.replace(/^\./, '');
  return /^[\p{L}\p{N}_+-]+(?:\.[\p{L}\p{N}_+-]+)*$/u.test(extension) ? `.${extension}` : null;
}

/** 去掉新文件主名两侧的空白，保留空串。含控制字符、禁用符号或以点结尾时返回 null。 */
export function normalizeNewFileStem(value) {
  if (typeof value !== 'string') return null;
  const stem = value.trim();
  return /[<>:"/\\|?*]/.test(stem) || stem.endsWith('.') ||
    [...stem].some((character) => character.charCodeAt(0) < 32) ? null : stem;
}
