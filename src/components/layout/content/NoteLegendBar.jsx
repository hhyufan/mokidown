import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useConfigStore from '@store/useConfigStore';
import useEditorStore, { useEditorViewMode } from '@store/useEditorStore';
import NoteMarkColor from '@components/ui/NoteMarkColor';
import { hsvToRgb, parseColor } from '@utils/color';
import { noteLabelWidth, noteMarkBrush, normalizeNoteMarks } from '@utils/noteMarks';
import {
  noteMarkOverrideKey,
  readNoteMarkOverride,
  writeNoteMarkOverride,
} from '@utils/noteMarkOverrides';
import './note-legend.scss';

const IGNORED_OVERLAY_SELECTOR = [
  '.note-legend',
  '.ft',
  '.editor-context-menu',
  '.monaco-context-menu',
  '.editor-scroll-edges',
  '.md-preview__selection-markers',
  '.md-preview__selection-cells',
].join(', ');

function parseCssRgba(value) {
  if (!value || value === 'transparent') return null;
  const parsed = parseColor(String(value).trim(), true);
  if (!parsed || parsed.a <= 0) return null;
  const { r, g, b } = hsvToRgb(parsed);
  return { r, g, b, a: parsed.a };
}

function blendRgba(bottom, top) {
  if (!top || top.a <= 0) return bottom;
  if (top.a >= 1) return { r: top.r, g: top.g, b: top.b, a: 1 };
  const inv = 1 - top.a;
  const outA = top.a + bottom.a * inv;
  if (outA <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: (top.r * top.a + bottom.r * bottom.a * inv) / outA,
    g: (top.g * top.a + bottom.g * bottom.a * inv) / outA,
    b: (top.b * top.a + bottom.b * bottom.a * inv) / outA,
    a: outA,
  };
}

function extractCssUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed.startsWith('url(') || !trimmed.endsWith(')')) return '';
  const inner = trimmed.slice(4, -1).trim();
  if (
    (inner.startsWith('"') && inner.endsWith('"')) ||
    (inner.startsWith("'") && inner.endsWith("'"))
  ) {
    return inner.slice(1, -1).replace(/\\"/g, '"');
  }
  return inner;
}

function sampleUnderlyingOverlay(legend, box) {
  const doc = legend.ownerDocument;
  const host = legend.parentElement;
  if (
    !host ||
    typeof doc.elementsFromPoint !== 'function' ||
    !(box.width > 0 && box.height > 0)
  ) {
    return null;
  }

  const samples = [];
  const y = box.top + box.height * 0.5;
  for (const ratio of [0.2, 0.5, 0.8]) {
    const x = box.left + box.width * ratio;
    const hits = doc.elementsFromPoint(x, y) || [];
    const chain = [];
    for (const el of hits) {
      if (!(el instanceof Element)) continue;
      if (legend.contains(el) || el.closest(IGNORED_OVERLAY_SELECTOR)) continue;
      if (!host.contains(el)) break;
      if (el === host) continue;
      const style = doc.defaultView.getComputedStyle(el);
      if (style.display === 'inline') continue;
      const bg = parseCssRgba(style.backgroundColor);
      if (bg) chain.push(bg);
    }
    if (!chain.length) {
      samples.push({ r: 0, g: 0, b: 0, a: 0 });
      continue;
    }
    let acc = { r: 0, g: 0, b: 0, a: 0 };
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      acc = blendRgba(acc, chain[i]);
    }
    samples.push(acc);
  }

  if (!samples.some((sample) => sample.a > 0)) return null;
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  for (const sample of samples) {
    r += sample.r * sample.a;
    g += sample.g * sample.a;
    b += sample.b * sample.a;
    a += sample.a;
  }
  const avgA = a / samples.length;
  if (avgA <= 0) return null;
  return {
    r: r / a,
    g: g / a,
    b: b / a,
    a: Math.min(1, avgA),
  };
}

function sampleWallpaperBase(legend, box, baseColor, opacity, imageUrl, cacheRef, onReady) {
  if (!imageUrl || !(opacity > 0)) return baseColor;
  const doc = legend.ownerDocument;
  try {
    if (cacheRef.current?.url !== imageUrl) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = onReady;
      img.src = imageUrl;
      cacheRef.current = {
        url: imageUrl,
        img,
        canvas: cacheRef.current?.canvas || doc.createElement('canvas'),
      };
    }
    const { img, canvas } = cacheRef.current;
    if (!img.complete || !(img.naturalWidth > 0 && img.naturalHeight > 0)) {
      return baseColor;
    }
    const workspace = legend.closest('.app') || doc.querySelector('.app') || doc.body;
    const wsRect = workspace.getBoundingClientRect();
    const wsW = wsRect.width || doc.defaultView?.innerWidth || img.naturalWidth;
    const wsH = wsRect.height || doc.defaultView?.innerHeight || img.naturalHeight;
    const scale = Math.max(wsW / img.naturalWidth, wsH / img.naturalHeight) || 1;
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    const drawX = wsRect.left + (wsW - drawW) / 2;
    const drawY = wsRect.top + (wsH - drawH) / 2;

    canvas.width = 8;
    canvas.height = 4;
    const ctx = canvas.getContext?.('2d', { willReadFrequently: true });
    if (!ctx) return baseColor;
    ctx.fillStyle = `rgb(${Math.round(baseColor.r)}, ${Math.round(baseColor.g)}, ${Math.round(baseColor.b)})`;
    ctx.fillRect(0, 0, 8, 4);
    ctx.globalAlpha = opacity;
    const sx = (box.left - 12 - drawX) / scale;
    const sy = (box.top - 8 - drawY) / scale;
    const sw = Math.max(1, (box.width + 24) / scale);
    const sh = Math.max(1, (box.height + 16) / scale);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, 8, 4);
    ctx.globalAlpha = 1;
    const data = ctx.getImageData(0, 0, 8, 4).data;
    let r = 0;
    let g = 0;
    let b = 0;
    const pixels = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
    }
    return { r: r / pixels, g: g / pixels, b: b / pixels, a: 1 };
  } catch {
    return baseColor;
  }
}

/**
 * Content-area wash legend. Labels are intentionally local state: each open
 * document gets its own temporary wording and loses it when the tab changes.
 */
export default function NoteLegendBar({ open = true }) {
  const { t } = useTranslation();
  const savedMarks = useConfigStore((state) => state.noteMarks);
  const backgroundEnabled = useConfigStore((state) => state.backgroundEnabled);
  const defaultBackgroundEnabled = useConfigStore((state) => state.defaultBackgroundEnabled);
  const backgroundImage = useConfigStore((state) => state.backgroundImage);
  const backgroundTransparency = useConfigStore((state) => state.backgroundTransparency);
  const darkBackgroundTransparency = useConfigStore((state) => state.darkBackgroundTransparency);
  const viewMode = useEditorViewMode();
  const activeTab = useEditorStore((state) =>
    state.tabs.find((item) => item.id === state.activeTabId),
  );
  const overrideKey = noteMarkOverrideKey(activeTab);
  const overrideRef = useRef(readNoteMarkOverride(overrideKey));
  const legendRef = useRef(null);
  const imageCacheRef = useRef(null);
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

  const syncShadowColor = useCallback(() => {
    const legend = legendRef.current;
    if (!legend || legend.hidden) return;
    const doc = legend.ownerDocument;
    const root = doc.documentElement;
    const body = doc.body;
    const rootStyle = doc.defaultView.getComputedStyle(root);
    const legendStyle = doc.defaultView.getComputedStyle(legend);
    const isDark = root.dataset.theme === 'dark';
    const hasBackground =
      body.classList.contains('moki-has-background') ||
      Boolean(legend.closest('.app--background'));
    const box = legend.getBoundingClientRect();

    if (hasBackground) {
      legend.style.setProperty('--moki-popup-x', `${box.left}px`);
      legend.style.setProperty('--moki-popup-y', `${box.top}px`);
    }

    let base;
    if (hasBackground) {
      const rawBase =
        legendStyle.getPropertyValue('--moki-background-base').trim() ||
        rootStyle.getPropertyValue('--moki-background-base').trim();
      const baseColor =
        parseCssRgba(rawBase) ||
        (isDark ? { r: 24, g: 24, b: 24, a: 1 } : { r: 255, g: 255, b: 255, a: 1 });
      const rawOpacity = Number.parseFloat(
        legendStyle.getPropertyValue('--moki-background-opacity').trim() ||
          rootStyle.getPropertyValue('--moki-background-opacity').trim(),
      );
      const opacity = Number.isFinite(rawOpacity)
        ? Math.min(1, Math.max(0, rawOpacity))
        : 0.2;
      const imageUrl = extractCssUrl(
        legendStyle.getPropertyValue('--moki-background-image') ||
          rootStyle.getPropertyValue('--moki-background-image'),
      );
      base = sampleWallpaperBase(
        legend,
        box,
        baseColor,
        opacity,
        imageUrl,
        imageCacheRef,
        syncShadowColor,
      );
    } else {
      const rawSurface =
        legendStyle.getPropertyValue('--surface').trim() ||
        rootStyle.getPropertyValue('--surface').trim();
      base =
        parseCssRgba(rawSurface) ||
        (isDark ? { r: 30, g: 30, b: 30, a: 1 } : { r: 255, g: 255, b: 255, a: 1 });
    }

    const overlay = sampleUnderlyingOverlay(legend, box);
    const finalColor = blendRgba(base, overlay);
    const shadowRgb = `rgb(${Math.round(finalColor.r)}, ${Math.round(finalColor.g)}, ${Math.round(finalColor.b)})`;
    const overlayCss =
      overlay && overlay.a > 0
        ? `rgba(${Math.round(overlay.r)}, ${Math.round(overlay.g)}, ${Math.round(overlay.b)}, ${Number(overlay.a.toFixed(3))})`
        : 'transparent';

    if (legend.style.getPropertyValue('--note-legend-shadow') !== shadowRgb) {
      legend.style.setProperty('--note-legend-shadow', shadowRgb);
    }
    if (legend.style.getPropertyValue('--note-legend-overlay') !== overlayCss) {
      legend.style.setProperty('--note-legend-overlay', overlayCss);
    }
  }, []);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const legend = legendRef.current;
    if (!legend) return undefined;
    const doc = legend.ownerDocument;
    const root = doc.documentElement;
    const body = doc.body;
    const host = legend.parentElement;
    let frame = null;
    const schedule = () => {
      if (frame !== null) return;
      frame = doc.defaultView.requestAnimationFrame(() => {
        frame = null;
        syncShadowColor();
      });
    };

    syncShadowColor();

    const attrObserver = new MutationObserver(() => {
      syncShadowColor();
    });
    attrObserver.observe(root, {
      attributes: true,
      attributeFilter: ['data-theme', 'style', 'class'],
    });
    attrObserver.observe(body, {
      attributes: true,
      attributeFilter: ['class', 'style'],
    });

    const resize =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => syncShadowColor()) : null;
    resize?.observe(legend);
    if (host) resize?.observe(host);

    host?.addEventListener('scroll', schedule, true);
    doc.defaultView.addEventListener('resize', schedule);
    return () => {
      attrObserver.disconnect();
      resize?.disconnect();
      host?.removeEventListener('scroll', schedule, true);
      doc.defaultView.removeEventListener('resize', schedule);
      if (frame !== null) doc.defaultView.cancelAnimationFrame(frame);
    };
  }, [
    open,
    syncShadowColor,
    backgroundEnabled,
    defaultBackgroundEnabled,
    backgroundImage,
    backgroundTransparency,
    darkBackgroundTransparency,
    viewMode,
    activeTab?.id,
    marks.length,
  ]);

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
    <aside
      ref={legendRef}
      className="note-legend"
      aria-label={t('noteLegend.title')}
      hidden={!open}
    >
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
