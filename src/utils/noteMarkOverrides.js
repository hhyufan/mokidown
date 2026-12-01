import { normalizeNoteMarks } from '@utils/noteMarks';

const STORAGE_KEY = 'mokidown:note-mark-overrides';

export function noteMarkOverrideKey(tab) {
  if (!tab) return '';
  return tab.path ? `path:${tab.path}` : tab.id ? `tab:${tab.id}` : '';
}

function readAll() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

export function readNoteMarkOverride(key) {
  if (!key) return null;
  const entry = readAll()[key];
  return Array.isArray(entry) ? entry : null;
}

export function writeNoteMarkOverride(key, marks) {
  if (!key) return;
  try {
    const all = readAll();
    all[key] = normalizeNoteMarks(marks).map(({ color, label }) => ({ color, label }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Per-document appearance is a convenience; leaving it unsaved is safe.
  }
}

export function resolveNoteMarks(tab, baseMarks) {
  const base = normalizeNoteMarks(baseMarks);
  const override = readNoteMarkOverride(noteMarkOverrideKey(tab));
  if (!override) return base;
  return base.map((mark, index) => {
    const entry = override[index];
    return entry ? { ...mark, color: entry.color || mark.color, label: entry.label ?? mark.label } : mark;
  });
}
