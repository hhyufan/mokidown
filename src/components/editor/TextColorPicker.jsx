import { layout } from '@components/ui/layout';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@components/ui';
import { ColorPickerPanel } from '@components/ui/ColorPicker';
import { cn } from '@utils/classNames';
import { TEXT_COLOR_PRESETS, normalizeTextColor } from '@utils/color';
import { editorPopupBounds, placeEditorPopup } from './editorPopupPlacement';
import './text-color-picker.scss';

/** 绘制移除文字颜色的图标。 */
function ClearBrushIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" />
      <path d="M22 21H7" />
      <path d="m5 11 9 9" />
    </svg>
  );
}

/** 调色时通过 onPreview 实时预览，选择预设、按回车或点击应用时通过 onApply 提交。 */
export default function TextColorPicker({
  anchor,
  getBounds,
  initialColor = '#4091ff',
  onApply,
  onPreview,
  onClear,
  onClose,
}) {
  const { t } = useTranslation();
  const [color, setColor] = useState(
    () => normalizeTextColor(initialColor, true) || '#4091ff',
  );
  const panelRef = useRef(null);

  useLayoutEffect(() => {
    if (!anchor) return undefined;
    const panel = panelRef.current;
    const win = anchor.ownerDocument.defaultView;
    /** 对齐取色浮层与触发按钮。 */
    const position = () => {
      if (!anchor.isConnected || !panel) return;
      const area = getBounds?.();
      const bounds = editorPopupBounds(win, area);
      const rect = anchor.getBoundingClientRect();
      const width = 264;
      const height = panel.scrollHeight + panel.offsetHeight - panel.clientHeight || 310;
      const { left, top, maxWidth, maxHeight } = placeEditorPopup(
        bounds,
        { top: rect.top, bottom: rect.bottom, left: rect.left + (rect.width - width) / 2 },
        width,
        height,
        'above',
      );
      Object.assign(panel.style, {
        left: `${left}px`,
        top: `${top}px`,
        maxWidth: `${maxWidth}px`,
        maxHeight: `${maxHeight}px`,
        visibility:
          rect.bottom > bounds.top && rect.top < bounds.bottom && maxHeight > 0
            ? 'visible'
            : 'hidden',
      });
    };
    position();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position);
    observer?.observe(anchor);
    observer?.observe(panel);
    win.addEventListener('scroll', position, true);
    win.addEventListener('resize', position);
    win.visualViewport?.addEventListener('resize', position);
    win.visualViewport?.addEventListener('scroll', position);
    return () => {
      observer?.disconnect();
      win.removeEventListener('scroll', position, true);
      win.removeEventListener('resize', position);
      win.visualViewport?.removeEventListener('resize', position);
      win.visualViewport?.removeEventListener('scroll', position);
    };
  }, [anchor, getBounds]);

  useEffect(() => {
    if (!anchor) return undefined;
    const doc = anchor.ownerDocument;
    /** 点击外部时取消选色。 */
    const outside = (event) => {
      if (
        !anchor.contains(event.target) &&
        !panelRef.current?.contains(event.target) &&
        !event.target?.closest?.('.moki-color-picker__hud')
      ) {
        onClose();
      }
    };
    doc.addEventListener('pointerdown', outside);
    return () => doc.removeEventListener('pointerdown', outside);
  }, [anchor, onClose]);

  const panel = (
    <div
      ref={panelRef}
      className={cn('ft__color-panel', anchor && 'ft__color-panel--anchored')}
      role="dialog"
      aria-label={t('toolbar.textColor')}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <div className="ft__color-header">
        <span className="ft__color-preview">
          <span
            className="moki-text-color"
            data-moki-color={color}
            {...layout.variable('--moki-color', color)}
          >
            {t('colorPicker.previewSample')}
          </span>
        </span>
        <Tooltip title={t('toolbar.clearTextColor')} placement="top" mouseEnterDelay={0.35}>
          <button
            type="button"
            className="ft__color-clear"
            aria-label={t('toolbar.clearTextColor')}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onClear?.()}
          >
            <ClearBrushIcon />
            <span>{t('colorPicker.clear')}</span>
          </button>
        </Tooltip>
      </div>

      <div className="ft__color-presets" role="group" aria-label={t('colorPicker.presets')}>
        {TEXT_COLOR_PRESETS.map((preset) => {
          const active = color.toLowerCase() === preset.color.toLowerCase();
          const label = t(preset.labelKey);
          return (
            <Tooltip key={preset.id} title={label} placement="top" mouseEnterDelay={0.35}>
              <button
                type="button"
                className={cn('ft__color-swatch', active && 'is-active')}
                data-preset={preset.id}
                aria-label={label}
                aria-pressed={active}
                {...layout.variable('--swatch-color', preset.color)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setColor(preset.color);
                  onApply?.(preset.color);
                }}
              />
            </Tooltip>
          );
        })}
      </div>

      <div className="ft__color-divider" />

      <ColorPickerPanel
        value={color}
        allowAlpha
        compact
        previewOnPick
        onChange={(nextColor) => {
          setColor(nextColor);
          onPreview?.(nextColor);
        }}
        onCommit={(nextHex, meta) => {
          setColor(nextHex);
          if (meta?.trigger === 'enter') onApply?.(nextHex);
        }}
        action={
          <button
            type="button"
            className="ft__color-apply"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onApply?.(color)}
          >
            {t('colorPicker.apply')}
          </button>
        }
      />
    </div>
  );

  return anchor ? createPortal(panel, anchor.ownerDocument.body) : panel;
}
