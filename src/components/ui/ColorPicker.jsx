/** @file 用于编辑器文字着色、外观设置及截图工具的颜色面板和输入框。 */

import { ColorThumb, Swatch } from './Primitives';
import { layout } from './layout';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@components/ui';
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

/** 限制归一化颜色分量范围。 */
function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

/** 将颜色分量换算为百分比。 */
function toPercent(ratio) {
  return `${(clamp01(ratio) * 100).toFixed(3)}%`;
}

/** 绘制屏幕吸管图标。 */
function EyedropperIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
      <path d="M19.41 3c-.78-.78-2.05-.78-2.83 0l-2.59 2.59L12.7 4.3l-1.41 1.41L12.58 7l-8.29 8.29c-.13.13-.22.29-.26.46l-1 4c-.08.34.01.7.26.95.19.19.45.29.71.29.08 0 .16 0 .24-.03l4-1c.18-.04.34-.13.46-.26l8.29-8.29 1.29 1.29 1.41-1.41L18.4 10l2.59-2.59c.78-.78.78-2.05 0-2.83L19.4 2.99ZM7.48 18.1l-2.11.53.53-2.11 8.1-8.1 1.59 1.59-8.1 8.1Zm9.51-9.51L15.4 7l2.59-2.59L19.58 6z" />
    </svg>
  );
}

/**
 * 可独立嵌入浮层的 HSV 调色面板，交互设计参考 Azulene-Vanadium-Editor。
 * 拖动和输入过程中可用 onChange 预览，需一次性写回时使用 onCommit。
 * @param {Object} props 面板选项。
 * @param {string} [props.value] 受控颜色，支持十六进制、RGB、HSL 和内置颜色名。解析失败时沿用内部值。
 * @param {string} [props.defaultValue] 内部颜色初值，仅首次挂载时读取。
 * @param {boolean} [props.allowAlpha=true] 关闭后隐藏透明度滑块，提交不透明颜色。
 * @param {(hex:string)=>void} [props.onChange] 颜色变化时接收十六进制颜色，非完全不透明时附带透明通道。
 * @param {(hex:string,meta?:{trigger:'enter'})=>void} [props.onCommit] 拖动结束、取色成功或按回车时确认，回车附带来源信息。
 * @param {boolean} [props.disabled=false] 禁用输入框和取色按钮，并阻止开始拖动。
 * @param {boolean} [props.showInput=true] 是否显示底部文本输入、色块和附加操作。
 * @param {boolean} [props.compact=false] 使用紧凑样式。
 * @param {boolean} [props.previewOnPick=false] 取色期间也向 onChange 报告临时颜色，取消时不自动回滚预览。
 * @param {import('react').ReactNode} [props.action] 输入框旁的自定义内容，其禁用状态由调用方控制。
 * @param {string} [props.className] 面板根节点附加类名。
 * @returns {JSX.Element} 调色面板。屏幕取色时会将预览提示挂到页面主体。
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

  /** 提交当前颜色值。 */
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

  /** 将指针相对控件的位置映射到饱和度与明度、色相或透明度。忽略无效坐标及布局尺寸为零的控件。 */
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

      if (next.h === base.h && next.s === base.s && next.v === base.v && next.a === base.a) {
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

  /** 屏幕取色只替换颜色分量，保留已有透明度。用户取消时不提交，不可用或结果无效时显示警告。 */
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

  /** 记录取色区域起始点。 */
  const handlePointerDown = (target) => (event) => {
    if (disabled) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // 合成事件或不支持指针捕获的环境中，仍可通过控件内的指针移动事件拖动。
    }
    dragRef.current = target;
    applyPointer(target, event.clientX, event.clientY, event.currentTarget);
  };

  /** 跟随指针更新选色。 */
  const handlePointerMove = (target) => (event) => {
    if (dragRef.current !== target) return;
    applyPointer(target, event.clientX, event.clientY, event.currentTarget);
  };

  /** 结束取色并释放捕获。 */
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

  return (
    <div
      className={cn(
        'moki-color-picker__selector',
        compact && 'moki-color-picker__selector--compact',
        className,
      )}
      {...layout.picker(current.h, opaqueCss)}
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
        <ColorThumb
          data-track="panel"
          x={toPercent(panel.x)}
          y={toPercent(panel.y)}
          color={opaqueCss}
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
            <ColorThumb
              data-track="hue"
              x={toPercent(hue)}
              color={'hsl(' + current.h + ' 100% 50%)'}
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
              <ColorThumb data-track="alpha" x={toPercent(alpha)} color={cssColor} />
            </div>
          )}
        </div>
      </div>

      {showInput && (
        <div className="moki-color-picker__footer">
          <span className="moki-color-picker__mini-block" aria-hidden="true">
            <Swatch
              className="moki-color-picker__mini-swatch"
              color={(picking && preview) || cssColor}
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
            <Swatch className="moki-color-picker__hud-swatch" color={preview} />
            <span className="moki-color-picker__hud-value">{preview}</span>
            <span className="moki-color-picker__hud-hint">{t('colorPicker.picking')}</span>
          </div>,
          document.body,
        )}
    </div>
  );
}

/**
 * 组合色块按钮、颜色输入框和浮动调色面板。输入过程中保留未完成的草稿，失焦时恢复解析后的值。
 * 点击外部或按 Escape 关闭浮层，已通过 onChange 传出的颜色保持生效。
 * @param {Object} props 其他属性透传给容器。
 * @param {'small'|'medium'} [props.size='medium'] 输入控件尺寸。
 * @param {boolean} [props.allowAlpha=true] 是否接受透明通道。
 * @param {string} [props.value] 当前受控颜色，调用方需在 onChange 中更新。
 * @param {string} [props.defaultValue] 未受控时的起始颜色。
 * @param {(hex:string)=>void} [props.onChange] 接收规范化后的十六进制颜色。
 * @param {boolean} [props.disabled=false] 禁用按钮和输入框，隐藏调色面板。
 * @param {Array<string|{color:string,labelKey:string}>} [props.presets] 预设颜色，标签使用翻译键，颜色值应唯一。
 * @param {'above'|'below'} [props.placement='below'] 首选弹出方向，空间不足时自动调整。
 * @param {string} [props.popoverClassName] 用于在预览对话框等独立层级中定位色板。
 * @param {boolean} [props.previewOnPick=false] 是否把屏幕取色的预览值也传给 onChange。
 * @param {string} [props.className] 外层附加类名。
 * @returns {JSX.Element} 颜色输入控件。浮层打开时监听滚动和尺寸变化，关闭或卸载时解除监听。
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
  popoverClassName,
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

  /** 校验并提交十六进制色值。 */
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
    /** 将调色板定位到色块附近。 */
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
    /** 点击外部收起面板。 */
    const onOutside = (event) => {
      if (
        !triggerRef.current?.contains(event.target) &&
        !popoverRef.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    /** 处理键盘确认与取消。 */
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
          <Swatch className="moki-color-picker__swatch" color={cssColor} />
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
            className={cn('moki-color-picker__popover', popoverClassName)}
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
                        {...layout.swatch(presetColor)}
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
