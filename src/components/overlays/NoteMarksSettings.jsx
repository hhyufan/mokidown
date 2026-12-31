import { EditOutlined } from '@components/ui/icons';
import NoteLabel from '@components/ui/NoteLabel';
import { ColorMark } from '@components/ui/Primitives';
import { useTranslation } from 'react-i18next';
import useConfigStore from '@store/useConfigStore';
import NoteMarkColor from '@components/ui/NoteMarkColor';
import { DEFAULT_NOTE_MARKS, normalizeNoteMarks } from '@utils/noteMarks';
import ShortcutInput from './ShortcutInput';
import './note-marks-settings.scss';

/** 按级别配置笔记标记的标签、颜色和快捷键。调色预览通过事件广播，确认时再写入设置。 */
export default function NoteMarksSettings({ SettingGroup, SettingRow }) {
  const { t } = useTranslation();
  const storedMarks = useConfigStore((state) => state.noteMarks);
  const marks = normalizeNoteMarks(storedMarks);
  const setConfig = useConfigStore((state) => state.setConfig);

  /** 更新笔记标记选项。 */
  const update = (index, patch) => {
    const next = marks.map((mark, markIndex) =>
      markIndex === index ? { ...mark, ...patch } : mark,
    );
    setConfig('noteMarks', normalizeNoteMarks(next));
  };

  return (
    <div className="settings-section">
      <SettingGroup label={t('settings.notes.group')} icon={<EditOutlined />}>
        {marks.map((mark, index) => (
          <SettingRow
            key={index}
            label={t('settings.notes.mark', { index: index + 1 })}
            desc={t('settings.notes.markDesc')}
          >
            <ColorMark as="div" className="note-mark-setting" color={mark.color}>
              <NoteMarkColor
                value={mark.color}
                label={t('settings.notes.color')}
                onPreview={(color) =>
                  window.dispatchEvent(
                    new CustomEvent('mokidown:note-mark-preview', {
                      detail: { index, color },
                    }),
                  )
                }
                onChange={(color) => update(index, { color })}
              />
              <NoteLabel
                className="note-mark-setting__label"
                mark={mark}
                aria-label={t('settings.notes.label')}
                onChange={(label) => update(index, { label })}
              />
              <ShortcutInput
                value={mark.shortcut}
                isDefault={mark.shortcut === DEFAULT_NOTE_MARKS[index].shortcut}
                onChange={(shortcut) => update(index, { shortcut })}
                onReset={() => update(index, { shortcut: DEFAULT_NOTE_MARKS[index].shortcut })}
              />
            </ColorMark>
          </SettingRow>
        ))}
      </SettingGroup>
    </div>
  );
}
