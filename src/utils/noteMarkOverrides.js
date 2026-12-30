import { normalizeNoteMarks } from '@utils/noteMarks';

const STORAGE_KEY = 'mokidown:note-mark-overrides';

/** 优先用文件路径标识文档专属笔记标记，未命名文档回退到标签标识。 */
export function noteMarkOverrideKey(tab) {
  if (!tab) return '';
  return tab.path ? `path:${tab.path}` : tab.id ? `tab:${tab.id}` : '';
}

/** 读取并校验持久化的笔记标记覆盖配置。 */
function readAll() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

/** 读取本地保存的文档级标记数组，缺少记录或记录不是数组时返回 null。 */
export function readNoteMarkOverride(key) {
  if (!key) return null;
  const entry = readAll()[key];
  return Array.isArray(entry) ? entry : null;
}

/** 仅持久化文档的标记颜色和标签，快捷键继续由全局配置控制。 */
export function writeNoteMarkOverride(key, marks) {
  if (!key) return;
  try {
    const all = readAll();
    all[key] = normalizeNoteMarks(marks).map(({ color, label }) => ({ color, label }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // 单文档外观保存失败不影响正文编辑。
  }
}

/** 按下标把文档专属颜色和标签叠加到全局标记上，缺少的项目沿用全局值。 */
export function resolveNoteMarks(tab, baseMarks) {
  const base = normalizeNoteMarks(baseMarks);
  const override = readNoteMarkOverride(noteMarkOverrideKey(tab));
  if (!override) return base;
  return base.map((mark, index) => {
    const entry = override[index];
    return entry ? { ...mark, color: entry.color || mark.color, label: entry.label ?? mark.label } : mark;
  });
}
