import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_NOTE_MARKS } from './noteMarks';
import {
  noteMarkOverrideKey,
  readNoteMarkOverride,
  resolveNoteMarks,
  writeNoteMarkOverride,
} from './noteMarkOverrides';

beforeEach(() => {
  localStorage.clear();
});

describe('note mark per-file overrides', () => {
  it('keys a file by path so closing and reopening finds the same entry', () => {
    expect(noteMarkOverrideKey({ path: 'C:\\notes\\a.md', id: 'tab-1' })).toBe(
      'path:C:\\notes\\a.md',
    );
    expect(noteMarkOverrideKey({ id: 'draft-1' })).toBe('tab:draft-1');
  });

  it('stores temporary colours and labels without replacing shortcuts', () => {
    const key = 'path:C:\\notes\\a.md';
    const marks = DEFAULT_NOTE_MARKS.map((mark) => ({ ...mark }));
    marks[0] = { ...marks[0], color: '#22c55e', label: '复习' };

    writeNoteMarkOverride(key, marks);

    expect(readNoteMarkOverride(key)).toEqual([
      { color: '#22c55e', label: '复习' },
      { color: DEFAULT_NOTE_MARKS[1].color, label: DEFAULT_NOTE_MARKS[1].label },
      { color: DEFAULT_NOTE_MARKS[2].color, label: DEFAULT_NOTE_MARKS[2].label },
    ]);

    const resolved = resolveNoteMarks(
      { path: 'C:\\notes\\a.md', id: 'reopened' },
      DEFAULT_NOTE_MARKS,
    );
    expect(resolved[0]).toMatchObject({
      color: '#22c55e',
      label: '复习',
      shortcut: DEFAULT_NOTE_MARKS[0].shortcut,
    });
    expect(resolved[1]).toMatchObject(DEFAULT_NOTE_MARKS[1]);
  });

  it('falls back to defaults for a different file', () => {
    writeNoteMarkOverride('path:a.md', [
      { color: '#22c55e', label: 'A' },
      { color: '#f59e0b', label: 'B' },
      { color: '#3b82f6', label: 'C' },
    ]);

    expect(
      resolveNoteMarks({ path: 'b.md', id: 'tab-b' }, DEFAULT_NOTE_MARKS),
    ).toEqual(DEFAULT_NOTE_MARKS.map((mark) => ({ ...mark })));
  });
});
