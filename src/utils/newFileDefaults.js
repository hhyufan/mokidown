export const DEFAULT_FILE_EXTENSION = '.md';

export function normalizeFileExtension(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return '';
  const extension = trimmed.replace(/^\./, '');
  return /^[\p{L}\p{N}_+-]+(?:\.[\p{L}\p{N}_+-]+)*$/u.test(extension) ? `.${extension}` : null;
}

export function normalizeNewFileStem(value) {
  if (typeof value !== 'string') return null;
  const stem = value.trim();
  return /[<>:"/\\|?*]/.test(stem) || stem.endsWith('.') ||
    [...stem].some((character) => character.charCodeAt(0) < 32) ? null : stem;
}
