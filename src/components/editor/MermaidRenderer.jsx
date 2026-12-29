import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import MermaidDiagnostic from './MermaidDiagnostic';
import { describeMermaidFailure } from '@/services/mermaidLanguage/editor';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';
import { mermaidDrawingInk, renderMermaid } from '@utils/renderMermaid';
import './mermaid-renderer.scss';

// Milkdown replaces the inline preview portal on every edit. Keep only the
// surface color on the surviving block, never the source or the previous SVG.
const surfaceInks = new WeakMap();

function getSurface(node, surfaceRef) {
  return surfaceRef?.current ?? node?.closest('.milkdown-code-block') ?? node;
}

/**
 * Mermaid 图表渲染组件。
 * 负责接收 Markdown 中提取出的 Mermaid 源码，并根据当前明暗主题异步生成 SVG 预览；
 * 当渲染失败时，改为展示本地化错误提示，避免预览区域直接空白。
 */
function MermaidRenderer({ code, isDark, engine = 'auto', onRendered, onLocate, eager = false, settingsPreview = false, surfaceRef }) {
  const { drawingStyle, palette, fallbackTheme, backdrop } = useConfigStore((state) => state.mermaid);
  const dark = useThemeStore((state) => isDark ?? state.theme === 'dark');
  const ref = useRef(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [visible, setVisible] = useState(eager);
  const theme = [dark, drawingStyle, palette, fallbackTheme, engine].join('|');

  // Both engines emit SVGs with their own pixel or percentage widths. Use a
  // shared intrinsic size so a typography change can scale them without a redraw.
  useLayoutEffect(() => {
    const svg = ref.current?.querySelector(':scope > svg');
    if (!svg || !svg.closest('.md-preview')) return;
    const width = svg.width.baseVal;
    const natural = width.unitType === 1 ? width.value : svg.viewBox.baseVal.width;
    if (natural > 0 && svg.viewBox.baseVal.height > 0) {
      svg.style.setProperty('width', `calc(min(100%, ${natural}px) * var(--mermaid-zoom, 1))`, 'important');
      svg.style.setProperty('max-width', 'none', 'important');
      svg.style.setProperty('height', 'auto', 'important');
    }
  }, [result]);

  // Milkdown replaces offscreen code editors with a short <pre> after five
  // seconds. Keep the last measured height on the surviving node view.
  useLayoutEffect(() => {
    const block = ref.current?.closest('.milkdown-code-block');
    if ((!result && !error) || !block || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const height = entry.borderBoxSize?.[0]?.blockSize;
      if (height && ref.current?.getClientRects().length && !block.getAnimations().length) {
        block.style.setProperty('--mermaid-block-height', `${height}px`);
      }
    });
    observer.observe(block);
    return () => observer.disconnect();
  }, [result, error]);

  // The surface belongs to the block, including its source and diagnostics.
  // Do not tear it down on every keystroke or when the SVG disappears.
  const ink = result?.ink || error?.ink;
  useLayoutEffect(() => {
    const surface = getSurface(ref.current, surfaceRef);
    if (!surface) return undefined;
    const previous = surfaceInks.get(surface);
    const pendingInk = previous?.theme === theme ? previous.color : 'var(--text)';
    surface.dataset.mermaidBackdrop = backdrop;
    surface.style.setProperty('--mermaid-ink', ink || pendingInk);
    return () => {
      delete surface.dataset.mermaidBackdrop;
      surface.style.removeProperty('--mermaid-ink');
    };
  }, [backdrop, ink, theme, surfaceRef]);

  useEffect(() => {
    if (result || error || !code) onRendered?.();
  }, [result, error, code, onRendered]);

  useEffect(() => {
    const node = ref.current;
    if (eager || !node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: '300px' });
    // A pending preview can be clipped entirely by the block's saved height
    // after the user expands the source. The block itself is still visible.
    observer.observe(node.closest('.milkdown-code-block') ?? node);
    return () => observer.disconnect();
  }, [code, eager]);

  useEffect(() => {
    if (!code || !visible) return undefined;
    let cancelled = false;
    const preferences = { drawingStyle, palette, fallbackTheme };
    const surface = getSurface(ref.current, surfaceRef);

    (async () => {
      try {
        const rendered = await renderMermaid(code, { isDark: dark, preferences, engine, settingsPreview });
        if (cancelled) return;
        if (surface) surfaceInks.set(surface, { theme, color: rendered.ink });
        setResult(rendered);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        const previous = surfaceInks.get(surface);
        const [diagnostic, color] = await Promise.all([
          describeMermaidFailure(code, err),
          previous?.theme === theme ? previous.color : mermaidDrawingInk(preferences, dark),
        ]);
        if (cancelled) return;
        if (surface) surfaceInks.set(surface, { theme, color });
        setError({ ...diagnostic, ink: color });
        setResult(null);
      }
    })();

    // 异步渲染未完成时组件可能已卸载，用标记避免后续状态回写。
    return () => { cancelled = true; };
  }, [code, dark, drawingStyle, engine, fallbackTheme, palette, settingsPreview, visible, theme, surfaceRef]);

  if (code && error) {
    return (
      <div ref={ref} className="md-preview__mermaid md-preview__mermaid--error">
        <MermaidDiagnostic diagnostic={error} dark={dark} onLocate={onLocate} />
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className="md-preview__mermaid"
      data-mermaid-engine={code ? result?.engine : undefined}
      data-mermaid-tone={code ? result?.tone : undefined}
      data-startup-pending={code && !result ? '' : undefined}
      dangerouslySetInnerHTML={{ __html: code ? result?.svg ?? '' : '' }}
    />
  );
}

export default memo(MermaidRenderer);
