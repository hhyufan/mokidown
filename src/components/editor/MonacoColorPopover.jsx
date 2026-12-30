import { Positioned } from '@components/ui/Primitives';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ColorPickerPanel } from '@components/ui/ColorPicker';
import { hsvToRgb, parseColor, toHex } from '@utils/color';
import { colorPresentationText } from './monacoColorDecorations';
import './monaco-color-decorations.scss';

/**
 * 在 Monaco 颜色标记旁打开取色面板，保留原始文本区间，并随编辑器滚动更新位置。
 */
export default function MonacoColorPopover({ info, onClose }) {
  const { t } = useTranslation();
  const panelRef = useRef(null);
  const rangeRef = useRef(info.range);
  const [color, setColor] = useState(() => toHex(parseColor(info.raw, true), true));
  const [position, setPosition] = useState({ left: info.x + 10, top: info.y + 12 });

  useEffect(() => {
    rangeRef.current = info.range;
    setColor(toHex(parseColor(info.raw, true), true));
  }, [info.range, info.raw]);

  /** 即时替换颜色字面量。 */
  const applyLive = (nextHex) => {
    const parsed = parseColor(nextHex, true);
    const editor = info.editor;
    const range = rangeRef.current;
    if (!parsed || !editor || !range) return;
    const rgb = hsvToRgb(parsed);
    const text = colorPresentationText(info.raw, {
      red: rgb.r / 255,
      green: rgb.g / 255,
      blue: rgb.b / 255,
      alpha: parsed.a,
    });
    editor.executeEdits('moki-color-decorations', [
      { range, text, forceMoveMarkers: true },
    ]);
    // 在下一次绘制前更新行内色块，避免在滑块的指针事件中同步修改装饰节点的 DOM。
    queueMicrotask(() => info.refresh?.());
    rangeRef.current = {
      startLineNumber: range.startLineNumber,
      startColumn: range.startColumn,
      endLineNumber: range.startLineNumber,
      endColumn: range.startColumn + text.length,
    };
    setColor(nextHex);
  };

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return undefined;
    const margin = 8;

    /** 跟随代码色块定位。 */
    const followSwatch = () => {
      const editor = info.editor;
      const dom = editor?.getDomNode?.();
      const lineNumber = info.range?.startLineNumber;
      const visible =
        !editor?.getVisibleRanges || !lineNumber
          ? true
          : editor
              .getVisibleRanges()
              .some((range) => range.startLineNumber <= lineNumber && lineNumber <= range.endLineNumber);
      if (!visible) {
        onClose();
        return;
      }
      const point =
        editor && info.range
          ? editor.getScrolledVisiblePosition?.({
              lineNumber: info.range.startLineNumber,
              column: info.range.startColumn,
            })
          : null;
      let rect;
      if (dom && point) {
        const box = dom.getBoundingClientRect();
        rect = {
          left: box.left + point.left,
          top: box.top + point.top,
          width: 0,
          height: point.height,
          bottom: box.top + point.top + point.height,
        };
      } else if (!editor && info.element?.isConnected) {
        rect = info.element.getBoundingClientRect();
      } else {
        onClose();
        return;
      }
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        onClose();
        return;
      }
      const width = panel.offsetWidth || 280;
      const height = panel.offsetHeight || 320;
      const left = Math.max(
        margin,
        Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - margin),
      );
      let top = rect.bottom + 8;
      if (top + height > window.innerHeight - margin) top = rect.top - height - 8;
      setPosition({
        left,
        top: Math.max(margin, Math.min(top, window.innerHeight - height - margin)),
      });
    };

    followSwatch();
    const scrollSubscription = info.editor?.onDidScrollChange?.(followSwatch);
    const layoutSubscription = info.editor?.onDidLayoutChange?.(followSwatch);
    document.addEventListener('scroll', followSwatch, true);
    window.addEventListener('resize', followSwatch);
    window.visualViewport?.addEventListener('scroll', followSwatch);
    window.visualViewport?.addEventListener('resize', followSwatch);
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(followSwatch);
    observer?.observe(panel);
    if (info.element) observer?.observe(info.element);
    return () => {
      scrollSubscription?.dispose?.();
      layoutSubscription?.dispose?.();
      document.removeEventListener('scroll', followSwatch, true);
      window.removeEventListener('resize', followSwatch);
      window.visualViewport?.removeEventListener('scroll', followSwatch);
      window.visualViewport?.removeEventListener('resize', followSwatch);
      observer?.disconnect();
    };
  }, [info.editor, info.element, info.range, onClose]);

  useEffect(() => {
    /** 外部点击时收起取色器。 */
    const outside = (event) => {
      if (
        !panelRef.current?.contains(event.target) &&
        !event.target?.closest?.('.moki-color-picker__hud')
      ) {
        onClose();
      }
    };
    /** 按键确认或取消选色。 */
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  return createPortal(
    <Positioned
      ref={panelRef}
      className="monaco-color-popover"
      x={position.left} y={position.top}
      role="dialog"
      aria-label={t('colorPicker.openPalette')}
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <ColorPickerPanel
        value={color}
        allowAlpha
        compact
        showInput={false}
        previewOnPick
        onChange={applyLive}
      />
    </Positioned>,
    document.body,
  );
}
