import { useTranslation } from 'react-i18next';
import useConfigStore from '@store/useConfigStore';
import NoteMarkColor from '@components/ui/NoteMarkColor';
import {
  DEFAULT_NOTE_MARKS,
  normalizeNoteMarks,
  noteLabelWidth,
  noteMarkBrush,
} from '@utils/noteMarks';
import ShortcutInput from './ShortcutInput';
import './note-marks-settings.scss';

export default function NoteMarksSettings({ SettingGroup, SettingRow }) {
  const { t } = useTranslation();
  const storedMarks = useConfigStore((state) => state.noteMarks);
  const marks = normalizeNoteMarks(storedMarks);
  const setConfig = useConfigStore((state) => state.setConfig);

  const update = (index, patch) => {
    const next = marks.map((mark, markIndex) =>
      markIndex === index ? { ...mark, ...patch } : mark,
    );
    setConfig('noteMarks', normalizeNoteMarks(next));
  };

  return (
    <div className="settings-section">
      <SettingGroup label={t('settings.noteMarks.group')} />
      {marks.map((mark, index) => (
        <SettingRow
          key={index}
          label={t('settings.noteMarks.mark', { index: index + 1 })}
          desc={t('settings.noteMarks.markDesc')}
        >
          <div className="note-mark-setting" style={{ '--note-mark-color': mark.color }}>
            <NoteMarkColor
              value={mark.color}
              label={t('settings.noteMarks.color')}
              onPreview={(color) =>
                window.dispatchEvent(
                  new CustomEvent('mokidown:note-mark-preview', {
                    detail: { index, color },
                  }),
                )
              }
              onChange={(color) => update(index, { color })}
            />
            <input
              className="note-mark-setting__label"
              type="text"
              value={mark.label}
              maxLength={12}
              style={{
                '--note-label-width': `${noteLabelWidth(mark.label)}em`,
                background: noteMarkBrush(mark.color),
              }}
              aria-label={t('settings.noteMarks.label')}
              onChange={(event) => update(index, { label: event.target.value })}
            />
            <ShortcutInput
              value={mark.shortcut}
              isDefault={mark.shortcut === DEFAULT_NOTE_MARKS[index].shortcut}
              onChange={(shortcut) => update(index, { shortcut })}
              onReset={() => update(index, { shortcut: DEFAULT_NOTE_MARKS[index].shortcut })}
            />
          </div>
        </SettingRow>
      ))}
    </div>
  );
}
