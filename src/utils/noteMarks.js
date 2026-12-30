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
      /** 在访问标记名称时按当前语言返回译文。 */
      get label() {
        return i18n.t(labelKey);
      },
      shortcut: `Ctrl+Digit${index + 1}`,
    };
    Object.defineProperty(mark, 'labelKey', { value: labelKey, enumerable: false });
    return Object.freeze(mark);
  }),
);

/** 按默认标记的数量和顺序整理颜色、标签与快捷键，缺失或无效的字段逐项回退。 */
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

/** 生成标记色与透明色混合的 CSS 颜色，alpha 为标记色占比，无效颜色返回透明。 */
export function noteMarkWash(color, alpha = 0.28) {
  const normalized = normalizeTextColor(color, true);
  return normalized
    ? `color-mix(in srgb, ${normalized} ${Math.round(alpha * 100)}%, transparent)`
    : 'transparent';
}

/** 生成覆盖文字行下半部的半透明笔刷渐变，保留顶部和底部留白。 */
export function noteMarkBrush(color, alpha = 0.28) {
  const wash = noteMarkWash(color, alpha);
  if (wash === 'transparent') return 'transparent';
  return `linear-gradient(to bottom, transparent 0%, transparent 44%, ${wash} 44%, ${wash} 96%, transparent 96%, transparent 100%)`;
}

/** 按汉字和其他字符的相对宽度估算标签占位，最少保留一个单位。 */
export function noteLabelWidth(label) {
  const units = [...String(label ?? '')].reduce(
    (total, character) => total + (/[\u3400-\u9fff]/u.test(character) ? 1 : 0.62),
    0,
  );
  return Math.max(1, units);
}

/** 快速检查正文是否包含文字染色标识，供调用方决定是否继续解析。 */
export function hasDyeSyntax(content) {
  return /moki-text-color|data-moki-color/i.test(String(content || ''));
}
