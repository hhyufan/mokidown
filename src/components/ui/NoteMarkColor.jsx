import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ColorPickerPanel } from '@components/ui/ColorPicker';
import { cn } from '@utils/classNames';
import { editorPopupBounds, placeEditorPopup } from '../editor/editorPopupPlacement';
import './note-mark-color.scss';

export default function NoteMarkColor({
  value,
  label,
  onChange,
  onPreview,
  small = false,
  placement,
  className,
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const startValue = useRef(value);
  const committed = useRef(false);
  const draftRef = useRef(value);
  const anchorRef = useRef(null);
  const panelRef = useRef(null);
  draftRef.current = draft;

  const changeOpen = useCallback((nextOpen, { commit = false } = {}) => {
    if (nextOpen) {
      startValue.current = value;
      committed.current = false;
      setDraft(value);
      setOpen(true);
      return;
    }
    if (commit && !committed.current) {
      committed.current = true;
      onChange?.(draftRef.current);
    }
    if (!committed.current) {
      setDraft(startValue.current);
      onPreview?.(startValue.current);
    }
    setOpen(false);
  }, [onChange, onPreview, value]);

  useLayoutEffect(() => {
    if (!open || !anchorRef.current || !panelRef.current) return undefined;
    const anchor = anchorRef.current;
    const panel = panelRef.current;
    const win = anchor.ownerDocument.defaultView;
    const position = () => {
      if (!anchor.isConnected) return;
      const bounds = editorPopupBounds(win);
      const rect = anchor.getBoundingClientRect();
      const width = 248;
      const height = panel.scrollHeight + panel.offsetHeight - panel.clientHeight || 280;
      const preferred = placement || (rect.top > bounds.top + bounds.height / 2 ? 'above' : 'below');
      const placed = placeEditorPopup(
        bounds,
        { top: rect.top, bottom: rect.bottom, left: rect.left },
        width,
        height,
        preferred,
      );
      Object.assign(panel.style, {
        left: `${placed.left}px`,
        top: `${placed.top}px`,
        maxWidth: `${placed.maxWidth}px`,
        maxHeight: `${placed.maxHeight}px`,
        visibility: 'visible',
      });
    };
    position();
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position);
    observer?.observe(panel);
    win.addEventListener('resize', position);
    win.addEventListener('scroll', position, true);
    return () => {
      observer?.disconnect();
      win.removeEventListener('resize', position);
      win.removeEventListener('scroll', position, true);
    };
  }, [open, placement]);

  useEffect(() => {
    if (!open) return undefined;
    const doc = anchorRef.current?.ownerDocument || document;
    const outside = (event) => {
      if (
        !anchorRef.current?.contains(event.target) &&
        !panelRef.current?.contains(event.target) &&
        !event.target?.closest?.('.moki-color-picker__hud')
      ) {
        changeOpen(false, { commit: true });
      }
    };
    const keydown = (event) => {
      if (event.key === 'Escape') changeOpen(false);
    };
    doc.addEventListener('pointerdown', outside);
    doc.addEventListener('keydown', keydown);
    return () => {
      doc.removeEventListener('pointerdown', outside);
      doc.removeEventListener('keydown', keydown);
    };
  }, [changeOpen, open]);

  const panel = (
    <div
      ref={panelRef}
      className="note-mark-color-panel"
      role="dialog"
      aria-label={label}
    >
      <ColorPickerPanel
        value={draft}
        allowAlpha={false}
        compact
        previewOnPick
        onChange={(color) => {
          setDraft(color);
          onPreview?.(color);
        }}
        onCommit={(color) => {
          setDraft(color);
          committed.current = true;
          onChange?.(color);
          changeOpen(false);
        }}
      />
    </div>
  );

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        className={cn('note-mark-color-dot', small && 'note-mark-color-dot--small', className)}
        style={{ background: draft }}
        aria-label={label}
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => changeOpen(!open, { commit: open })}
      />
      {open && createPortal(panel, anchorRef.current?.ownerDocument?.body || document.body)}
    </>
  );
}
