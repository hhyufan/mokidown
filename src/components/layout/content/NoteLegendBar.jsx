import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useConfigStore from '@store/useConfigStore';
import useEditorStore from '@store/useEditorStore';
import NoteMarkColor from '@components/ui/NoteMarkColor';
import { noteLabelWidth, noteMarkBrush, normalizeNoteMarks } from '@utils/noteMarks';
import {
  noteMarkOverrideKey,
  readNoteMarkOverride,
  writeNoteMarkOverride,
} from '@utils/noteMarkOverrides';
import './note-legend.scss';

/**
 * Content-area wash legend. Labels are intentionally local state: each open
 * document gets its own temporary wording and loses it when the tab changes.
 */
export default function NoteLegendBar({ open = true }) {
  const { t } = useTranslation();
  const savedMarks = useConfigStore((state) => state.noteMarks);
  const activeTab = useEditorStore((state) =>
    state.tabs.find((item) => item.id === state.activeTabId),
  );
  const overrideKey = noteMarkOverrideKey(activeTab);
  const overrideRef = useRef(readNoteMarkOverride(overrideKey));
  const itemRefs = useRef([]);
  const previewRef = useRef({});
  const loadMarks = () => {
    const base = normalizeNoteMarks(savedMarks);
    const override = readNoteMarkOverride(overrideKey);
    overrideRef.current = override;
    return override
      ? base.map((mark, index) => ({ ...mark, ...(override[index] || {}) }))
      : base;
  };
  const [marks, setMarks] = useState(loadMarks);

  // A restored tab can receive its path after the first paint. Re-read the
  // file override when the key changes so the temporary file settings win.
  useEffect(() => {
    if (overrideKey) setMarks(loadMarks());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overrideKey]);

  // Global defaults stay live for levels this file has not overridden. A
  // per-file override always wins.
  useEffect(() => {
    const base = normalizeNoteMarks(savedMarks);
    setMarks((current) =>
      current.map((mark, index) => {
        const override = overrideRef.current?.[index];
        return {
          ...mark,
          color: override?.color || base[index].color,
          label:
            override && typeof override.label === 'string'
              ? override.label
              : base[index].label,
        };
      }),
    );
  }, [savedMarks]);

  const paintPreview = useCallback((index, color) => {
    const item = itemRefs.current[index];
    if (!item) return;
    item.style.setProperty('--note-mark-color', color);
    const input = item.querySelector('.note-legend__label');
    if (input) input.style.background = noteMarkBrush(color);
    const dot = item.querySelector('.note-mark-color-dot');
    if (dot) dot.style.background = color;
  }, []);

  const applyPreview = useCallback((index, color, fromColor) => {
    previewRef.current[index] = color;
    paintPreview(index, color);
    window.dispatchEvent(
      new CustomEvent('mokidown:note-mark-color', {
        detail: { index, color, fromColor },
      }),
    );
  }, [paintPreview]);

  // React may repaint the legend while the document and highlight are being
  // updated. Keep the dragged colour authoritative until commit/cancel.
  useLayoutEffect(() => {
    for (const [index, color] of Object.entries(previewRef.current)) {
      paintPreview(Number(index), color);
    }
  });

  useEffect(() => {
    const previewFromSettings = (event) => {
      const { index, color } = event.detail || {};
      if (index == null || !color || overrideRef.current?.[index]) return;
      applyPreview(index, color);
    };
    window.addEventListener('mokidown:note-mark-preview', previewFromSettings);
    return () =>
      window.removeEventListener('mokidown:note-mark-preview', previewFromSettings);
  }, [applyPreview]);

  const update = (index, patch, { persist = true } = {}) => {
    if (patch.color) delete previewRef.current[index];
    setMarks((current) => {
      const next = current.map((mark, markIndex) =>
        markIndex === index ? { ...mark, ...patch } : mark,
      );
      if (persist) {
        writeNoteMarkOverride(overrideKey, next);
        const entries = [...(overrideRef.current || [])];
        entries[index] = { color: next[index].color, label: next[index].label };
        overrideRef.current = entries;
      }
      if (patch.color) {
        window.dispatchEvent(
          new CustomEvent('mokidown:note-mark-color', {
            detail: { index, color: patch.color },
          }),
        );
      }
      return next;
    });
  };

  return (
    <aside className="note-legend" aria-label={t('noteLegend.title')} hidden={!open}>
      <div className="note-legend__marks">
        {marks.map((mark, index) => (
          <label
            key={index}
            ref={(element) => {
              itemRefs.current[index] = element;
            }}
            className="note-legend__item"
            style={{ '--note-mark-color': mark.color }}
          >
            <NoteMarkColor
              small
              value={mark.color}
              label={t('noteLegend.editColor', { index: index + 1 })}
              onPreview={(nextColor) => applyPreview(index, nextColor, mark.color)}
              onChange={(nextColor) => update(index, { color: nextColor })}
            />
            <input
              className="note-legend__label"
              value={mark.label}
              maxLength={12}
              style={{
                '--note-label-width': `${noteLabelWidth(mark.label)}em`,
                background: noteMarkBrush(mark.color),
              }}
              aria-label={t('noteLegend.editLabel', { index: index + 1 })}
              onChange={(event) => update(index, { label: event.target.value })}
            />
          </label>
        ))}
      </div>
    </aside>
  );
}
