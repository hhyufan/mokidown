import { Swatch } from './Primitives';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ColorPickerPanel } from '@components/ui/ColorPicker';
import { cn } from '@utils/classNames';
import { editorPopupBounds, placeEditorPopup } from '../editor/editorPopupPlacement';
import './note-mark-color.scss';

/**
 * 为薄涂图例选择不透明颜色。打开时以 value 初始化本次草稿，拖动和屏幕取色期间可实时预览。
 * 确认颜色、点击外部或再次点击色点时提交，按 Escape 时将预览恢复到打开前的颜色。
 * @param {Object} props 色点与浮层选项。
 * @param {string} props.value 初始颜色，每次打开时重新读取。
 * @param {string} props.label 色点按钮和调色面板共用的无障碍名称。
 * @param {(color:string)=>void} [props.onChange] 确认后接收颜色，用于保存到标记设置。
 * @param {(color:string)=>void} [props.onPreview] 接收临时颜色，取消时也会收到原值。
 * @param {boolean} [props.small=false] 使用小尺寸色点。
 * @param {'above'|'below'} [props.placement] 浮层首选方向，实际位置受视口可用空间限制。
 * @param {string} [props.className] 色点按钮的附加类名。
 * @returns {JSX.Element} 色点和按需挂载在所属文档中的调色面板。
 */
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

  /** 管理单次打开的草稿。面板已直接提交时，随后关闭不会重复保存或回滚预览。 */
  const changeOpen = useCallback(
    (nextOpen, { commit = false } = {}) => {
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
    },
    [onChange, onPreview, value],
  );

  useLayoutEffect(() => {
    if (!open || !anchorRef.current || !panelRef.current) return undefined;
    const anchor = anchorRef.current;
    const panel = panelRef.current;
    const win = anchor.ownerDocument.defaultView;
    /** 按触发按钮定位标记色板。 */
    const position = () => {
      if (!anchor.isConnected) return;
      const bounds = editorPopupBounds(win);
      const rect = anchor.getBoundingClientRect();
      const width = 248;
      const height = panel.scrollHeight + panel.offsetHeight - panel.clientHeight || 280;
      // 视口可能相对页面发生偏移，用可见范围的两条边计算中线。
      const preferred =
        placement || (rect.top > (bounds.top + bounds.bottom) / 2 ? 'above' : 'below');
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
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position);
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
    /** 点击外部关闭色板。 */
    const outside = (event) => {
      if (
        !anchorRef.current?.contains(event.target) &&
        !panelRef.current?.contains(event.target) &&
        !event.target?.closest?.('.moki-color-picker__hud')
      ) {
        changeOpen(false, { commit: true });
      }
    };
    /** 处理色板键盘操作。 */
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
    <div ref={panelRef} className="note-mark-color-panel" role="dialog" aria-label={label}>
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
      <Swatch
        as="button"
        ref={anchorRef}
        type="button"
        className={cn('note-mark-color-dot', small && 'note-mark-color-dot--small', className)}
        color={draft}
        aria-label={label}
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => changeOpen(!open, { commit: open })}
      />
      {open && createPortal(panel, anchorRef.current?.ownerDocument?.body || document.body)}
    </>
  );
}
