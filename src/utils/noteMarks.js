import i18n from '@/i18n';
import { normalizeTextColor } from '@utils/color';

const DEFAULT_NOTE_MARK_LABEL_KEYS = [
  'noteMarks.default.important',
  'noteMarks.default.difficult',
  'noteMarks.default.mistake',
];

export const DEFAULT_NOTE_MARKS = Object.freeze(
  DEFAULT_NOTE_MARK_LABEL_KEYS.map((labelKey, index) => {
    const mark = {
      color: ['#ef4444', '#f59e0b', '#3b82f6'][index],
      get label() {
        return i18n.t(labelKey);
      },
      shortcut: `Ctrl+Digit${index + 1}`,
    };
    Object.defineProperty(mark, 'labelKey', { value: labelKey, enumerable: false });
    return Object.freeze(mark);
  }),
);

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
