import { normalizeTextColor } from '@utils/color';

export const DEFAULT_NOTE_MARKS = Object.freeze([
  { color: '#ef4444', label: '重点', shortcut: 'Ctrl+Digit1' },
  { color: '#f59e0b', label: '难点', shortcut: 'Ctrl+Digit2' },
  { color: '#3b82f6', label: '易错点', shortcut: 'Ctrl+Digit3' },
]);

export function normalizeNoteMarks(value) {
  const source = Array.isArray(value) ? value : [];
  return DEFAULT_NOTE_MARKS.map((fallback, index) => {
    const item = source[index] || {};
    return {
      color: normalizeTextColor(item.color, true) || fallback.color,
      label: typeof item.label === 'string' ? item.label : fallback.label,
      shortcut:
        typeof item.shortcut === 'string' ? item.shortcut : fallback.shortcut,
    };
  });
}

export function noteMarkWash(color, alpha = 0.28) {
  const normalized = normalizeTextColor(color, true);
  return normalized
    ? `color-mix(in srgb, ${normalized} ${Math.round(alpha * 100)}%, transparent)`
    : 'transparent';
}

export function noteMarkBrush(color, alpha = 0.28) {
  const wash = noteMarkWash(color, alpha);
  if (wash === 'transparent') return 'transparent';
  return `linear-gradient(to bottom, transparent 0%, transparent 44%, ${wash} 44%, ${wash} 96%, transparent 96%, transparent 100%)`;
}

export function noteLabelWidth(label) {
  const units = [...String(label ?? '')].reduce(
    (total, character) => total + (/[\u3400-\u9fff]/u.test(character) ? 1 : 0.62),
    0,
  );
  return Math.max(1, units);
}

export function hasDyeSyntax(content) {
  return /moki-text-color|data-moki-color/i.test(String(content || ''));
}
