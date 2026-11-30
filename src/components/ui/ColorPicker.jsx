import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Tooltip } from 'antd';
import useNotificationStore from '@store/useNotificationStore';
import { usePickColor } from '@hooks/usePickColor';
import { cn } from '@utils/classNames';
import {
  DEFAULT_COLOR,
  alphaPosition,
  hsvToRgb,
  huePosition,
  panelPosition,
  parseColor,
  toCssColor,
  toHex,
} from '@utils/color';
import { editorPopupBounds, placeEditorPopup } from '@components/editor/editorPopupPlacement';
import './color-picker.scss';

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function toPercent(ratio) {
  return `${(clamp01(ratio) * 100).toFixed(3)}%`;
}

function EyedropperIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
      <path d="M19.41 3c-.78-.78-2.05-.78-2.83 0l-2.59 2.59L12.7 4.3l-1.41 1.41L12.58 7l-8.29 8.29c-.13.13-.22.29-.26.46l-1 4c-.08.34.01.7.26.95.19.19.45.29.71.29.08 0 .16 0 .24-.03l4-1c.18-.04.34-.13.46-.26l8.29-8.29 1.29 1.29 1.41-1.41L18.4 10l2.59-2.59c.78-.78.78-2.05 0-2.83L19.4 2.99ZM7.48 18.1l-2.11.53.53-2.11 8.1-8.1 1.59 1.59-8.1 8.1Zm9.51-9.51L15.4 7l2.59-2.59L19.58 6z" />
    </svg>
  );
}

/**
 * Interactive HSV + Alpha colour selector panel inspired by Azulene-Vanadium-Editor,
 * styled with Mokidown's design tokens. Can be rendered standalone inside any popover
 * (such as the Markdown text-dyeing toolbar) or hosted by {@link ColorPicker}.
 */
export function ColorPickerPanel({
  value,
  defaultValue = toHex(DEFAULT_COLOR, true),
  allowAlpha = true,
  onChange,
  onCommit,
  disabled = false,
  showInput = true,
  compact = false,
  previewOnPick = false,
  action = null,
  className,
}) {
  const { t } = useTranslation();
  const notify = useNotificationStore((state) => state.notify);

  const [innerColor, setInnerColor] = useState(
    () => parseColor(defaultValue, allowAlpha) ?? DEFAULT_COLOR,
  );
  const current = (value === undefined ? null : parseColor(value, allowAlpha)) ?? innerColor;
  const [draft, setDraft] = useState(null);
  const dragRef = useRef(null);
  const currentRef = useRef(current);
  currentRef.current = current;

  const commit = useCallback(
    (next, options = {}) => {
      const normalized = allowAlpha ? next : { ...next, a: 1 };
      setInnerColor(normalized);
      if (options.keepDraft !== true) setDraft(null);
      const hex = toHex(normalized, allowAlpha);
      onChange?.(hex);
      if (options.final) onCommit?.(hex);
    },
    [allowAlpha, onChange, onCommit],
  );

  const applyPointer = useCallback(
    (target, clientX, clientY, element) => {
      if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const x = clamp01((clientX - rect.left) / rect.width);
      const base = currentRef.current;
      let next;
      if (target === 'panel') {
        const y = clamp01((clientY - rect.top) / rect.height);
        next = { ...base, s: x, v: 1 - y };
      } else if (target === 'hue') {
        next = { ...base, h: x * 360 };
      } else {
        next = { ...base, a: x };
      }

      if (
        next.h === base.h &&
        next.s === base.s &&
        next.v === base.v &&
        next.a === base.a
      ) {
        return;
      }
      commit(next);
    },
    [commit],
  );

  const { busy: picking, preview, pick } = usePickColor();
  const lastPreviewRef = useRef(null);

  useEffect(() => {
    if (!previewOnPick || !picking || !preview) {
      lastPreviewRef.current = null;
      return;
    }
    if (lastPreviewRef.current === preview) return;
    lastPreviewRef.current = preview;
    onChange?.(preview);
  }, [onChange, picking, preview, previewOnPick]);

  const pickFromScreen = useCallback(async () => {
    const outcome = await pick();
    if (outcome.status === 'unavailable') {
      notify('warning', t('colorPicker.pick'), t('colorPicker.unavailable'));
      return;
    }
    if (outcome.status === 'cancelled') return;

    const parsed = parseColor(outcome.color, allowAlpha);
    if (parsed === null) {
      notify('warning', t('colorPicker.pick'), t('colorPicker.unavailable'));
      return;
    }
    commit({ ...parsed, a: allowAlpha ? currentRef.current.a : 1 }, { final: true });
  }, [allowAlpha, commit, notify, pick, t]);

  const handlePointerDown = (target) => (event) => {
    if (disabled) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic events or unsupported environments can still drag via pointermove.
    }
    dragRef.current = target;
    applyPointer(target, event.clientX, event.clientY, event.currentTarget);
  };

  const handlePointerMove = (target) => (event) => {
    if (dragRef.current !== target) return;
    applyPointer(target, event.clientX, event.clientY, event.currentTarget);
  };

  const handlePointerUp = () => {
    if (dragRef.current) {
      dragRef.current = null;
      onCommit?.(toHex(currentRef.current, allowAlpha));
    }
  };

  const panel = panelPosition(current);
  const hue = huePosition(current);
  const alpha = alphaPosition(current);
  const cssColor = toCssColor(current, allowAlpha);
  const opaqueRgb = hsvToRgb(current);
  const opaqueCss = `rgb(${opaqueRgb.r} ${opaqueRgb.g} ${opaqueRgb.b})`;
  const text = toHex(current, allowAlpha);

  const selectorStyle = useMemo(
    () => ({
      '--moki-picker-hue': `${current.h.toFixed(2)}`,
      '--moki-picker-opaque': opaqueCss,
    }),
    [current.h, opaqueCss],
  );

  return (
    <div
      className={cn(
        'moki-color-picker__selector',
        compact && 'moki-color-picker__selector--compact',
        className,
      )}
      style={selectorStyle}
      data-disabled={disabled || undefined}
    >
      <div
        className="moki-color-picker__panel"
        role="slider"
        aria-label={t('colorPicker.saturationValue')}
        aria-valuetext={text}
        onPointerDown={handlePointerDown('panel')}
        onPointerMove={handlePointerMove('panel')}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div
          className="moki-color-picker__slider"
          data-track="panel"
          style={{
            left: toPercent(panel.x),
            top: toPercent(panel.y),
            background: opaqueCss,
          }}
        />
      </div>

      <div className="moki-color-picker__controls">
        <Tooltip title={t('colorPicker.pick')} placement="top" mouseEnterDelay={0.35}>
          <button
            type="button"
            className="moki-color-picker__eyedropper"
            disabled={disabled || picking}
            aria-label={t('colorPicker.pick')}
            aria-pressed={picking}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void pickFromScreen()}
          >
            <EyedropperIcon />
          </button>
        </Tooltip>

        <div className="moki-color-picker__bars">
          <div
            className="moki-color-picker__hue"
            role="slider"
            aria-label={t('colorPicker.hue')}
            aria-valuemin={0}
            aria-valuemax={360}
            aria-valuenow={Math.round(current.h)}
            onPointerDown={handlePointerDown('hue')}
            onPointerMove={handlePointerMove('hue')}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          >
            <div
              className="moki-color-picker__slider"
              data-track="hue"
              style={{
                left: toPercent(hue),
                top: '50%',
                background: `hsl(${current.h} 100% 50%)`,
              }}
            />
          </div>

          {allowAlpha && (
            <div
              className="moki-color-picker__alpha"
              role="slider"
              aria-label={t('colorPicker.alpha')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(current.a * 100)}
              onPointerDown={handlePointerDown('alpha')}
              onPointerMove={handlePointerMove('alpha')}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            >
              <div
                className="moki-color-picker__slider"
                data-track="alpha"
                style={{
                  left: toPercent(alpha),
                  top: '50%',
                  background: cssColor,
                }}
              />
            </div>
          )}
        </div>
      </div>

      {showInput && (
        <div className="moki-color-picker__footer">
          <span className="moki-color-picker__mini-block" aria-hidden="true">
            <span
              className="moki-color-picker__mini-swatch"
              style={{ background: (picking && preview) || cssColor }}
            />
          </span>
          <input
            type="text"
            className="moki-color-picker__input"
            aria-label={t('colorPicker.inputLabel')}
            placeholder={t('colorPicker.placeholder')}
            disabled={disabled}
            value={draft ?? text}
            spellCheck={false}
            onChange={(event) => {
              const next = event.currentTarget.value;
              setDraft(next);
              const parsed = parseColor(next, allowAlpha);
              if (parsed !== null) commit(parsed, { keepDraft: true });
            }}
            onBlur={() => setDraft(null)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                setDraft(null);
                onCommit?.(toHex(currentRef.current, allowAlpha), { trigger: 'enter' });
              }
            }}
          />
          {action}
        </div>
      )}

      {picking &&
        preview !== null &&
        createPortal(
          <div className="moki-color-picker__hud" role="status">
            <span className="moki-color-picker__hud-swatch" style={{ background: preview }} />
            <span className="moki-color-picker__hud-value">{preview}</span>
            <span className="moki-color-picker__hud-hint">{t('colorPicker.picking')}</span>
          </div>,
          document.body,
        )}
    </div>
  );
}

/**
 * Composite colour field (swatch + text input + anchored popover panel),
 * reusable across settings, snapshot studio, and editor colour editing.
 */
export default function ColorPicker({
  size = 'medium',
  allowAlpha = true,
  value,
  defaultValue = toHex(DEFAULT_COLOR, true),
  onChange,
  disabled = false,
  presets,
  placement = 'below',
  previewOnPick = false,
  className,
  ...props
}) {
  const { t } = useTranslation();
  const [innerColor, setInnerColor] = useState(
    () => parseColor(defaultValue, allowAlpha) ?? DEFAULT_COLOR,
  );
  const current = (value === undefined ? null : parseColor(value, allowAlpha)) ?? innerColor;
  const [draft, setDraft] = useState(null);
  const [open, setOpen] = useState(false);

  const triggerRef = useRef(null);
  const popoverRef = useRef(null);

  const cssColor = toCssColor(current, allowAlpha);
  const text = toHex(current, allowAlpha);

  const commitHex = useCallback(
    (hex) => {
      const parsed = parseColor(hex, allowAlpha);
      if (!parsed) return;
      const normalized = allowAlpha ? parsed : { ...parsed, a: 1 };
      setInnerColor(normalized);
      setDraft(null);
      onChange?.(toHex(normalized, allowAlpha));
    },
    [allowAlpha, onChange],
  );

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !popoverRef.current) return undefined;
    const anchor = triggerRef.current;
    const panel = popoverRef.current;
    const win = anchor.ownerDocument.defaultView;
    const position = () => {
      if (!anchor.isConnected) return;
      const bounds = editorPopupBounds(win);
      const rect = anchor.getBoundingClientRect();
      const width = panel.offsetWidth || 248;
      const height = panel.scrollHeight + panel.offsetHeight - panel.clientHeight || 260;
      const placed = placeEditorPopup(
        bounds,
        { top: rect.top, bottom: rect.bottom, left: rect.left },
        width,
        height,
        placement,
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
    observer?.observe(anchor);
    observer?.observe(panel);
    win.addEventListener('scroll', position, true);
    win.addEventListener('resize', position);
    return () => {
      observer?.disconnect();
      win.removeEventListener('scroll', position, true);
      win.removeEventListener('resize', position);
    };
  }, [open, placement]);

  useEffect(() => {
    if (!open) return undefined;
    const doc = triggerRef.current?.ownerDocument || document;
    const onOutside = (event) => {
      if (
        !triggerRef.current?.contains(event.target) &&
        !popoverRef.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
      }
    };
    doc.addEventListener('pointerdown', onOutside);
    doc.addEventListener('keydown', onKeyDown);
    return () => {
      doc.removeEventListener('pointerdown', onOutside);
      doc.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={triggerRef}
      className={cn(
        'moki-color-picker',
        `moki-color-picker--${size}`,
        open && 'is-open',
        className,
      )}
      data-disabled={disabled || undefined}
      {...props}
    >
      <Tooltip title={t('colorPicker.openPalette')} placement="top" mouseEnterDelay={0.4}>
        <button
          type="button"
          className="moki-color-picker__block"
          disabled={disabled}
          aria-label={t('colorPicker.openPalette')}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span className="moki-color-picker__swatch" style={{ background: cssColor }} />
        </button>
      </Tooltip>
      <input
        type="text"
        className="moki-color-picker__field-input"
        aria-label={t('colorPicker.inputLabel')}
        placeholder={t('colorPicker.placeholder')}
        disabled={disabled}
        value={draft ?? text}
        spellCheck={false}
        onChange={(event) => {
          const next = event.currentTarget.value;
          setDraft(next);
          const parsed = parseColor(next, allowAlpha);
          if (parsed !== null) {
            const normalized = allowAlpha ? parsed : { ...parsed, a: 1 };
            setInnerColor(normalized);
            onChange?.(toHex(normalized, allowAlpha));
          }
        }}
        onBlur={() => setDraft(null)}
      />

      {open &&
        !disabled &&
        createPortal(
          <div
            ref={popoverRef}
            className="moki-color-picker__popover"
            role="dialog"
            aria-label={t('colorPicker.openPalette')}
          >
            {presets?.length > 0 && (
              <div className="moki-color-picker__presets">
                {presets.map((item) => {
                  const presetColor = typeof item === 'string' ? item : item.color;
                  const label = typeof item === 'string' ? item : t(item.labelKey);
                  const active = text.toLowerCase() === presetColor.toLowerCase();
                  return (
                    <Tooltip key={presetColor} title={label} placement="top" mouseEnterDelay={0.35}>
                      <button
                        type="button"
                        className={cn('moki-color-picker__preset', active && 'is-active')}
                        aria-label={label}
                        style={{ backgroundColor: presetColor }}
                        onClick={() => commitHex(presetColor)}
                      />
                    </Tooltip>
                  );
                })}
              </div>
            )}
            <ColorPickerPanel
              value={text}
              allowAlpha={allowAlpha}
              disabled={disabled}
              showInput={false}
              previewOnPick={previewOnPick}
              onChange={commitHex}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}
