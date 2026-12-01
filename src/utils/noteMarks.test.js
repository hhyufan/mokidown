import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NOTE_MARKS,
  hasDyeSyntax,
  normalizeNoteMarks,
  noteLabelWidth,
  noteMarkBrush,
  noteMarkWash,
} from './noteMarks';

describe('note marks', () => {
  it('normalizes a partial or invalid list back to three marks', () => {
    const marks = normalizeNoteMarks([
      { color: 'rgb(239, 68, 68)', label: 'A' },
      { color: 'not-a-color' },
    ]);
    expect(marks).toEqual([
      { color: '#ef4444', label: 'A', shortcut: DEFAULT_NOTE_MARKS[0].shortcut },
      {
        color: DEFAULT_NOTE_MARKS[1].color,
        label: DEFAULT_NOTE_MARKS[1].label,
        shortcut: DEFAULT_NOTE_MARKS[1].shortcut,
      },
      {
        color: DEFAULT_NOTE_MARKS[2].color,
        label: DEFAULT_NOTE_MARKS[2].label,
        shortcut: DEFAULT_NOTE_MARKS[2].shortcut,
      },
    ]);
  });

  it('detects both serialized dye forms', () => {
    expect(hasDyeSyntax('<span class="moki-text-color">x</span>')).toBe(true);
    expect(hasDyeSyntax('<span data-moki-color="#ef4444">x</span>')).toBe(true);
    expect(hasDyeSyntax('plain markdown')).toBe(false);
  });

  it('builds a wash preview from the mark colour', () => {
    expect(noteMarkWash('#ef4444')).toContain('#ef4444');
    expect(noteMarkWash('not-a-color')).toBe('transparent');
    expect(noteMarkBrush('#ef4444')).toContain('linear-gradient');
    expect(noteLabelWidth('重点')).toBe(2);
    expect(noteLabelWidth('Hard')).toBeGreaterThan(2);
  });
});
