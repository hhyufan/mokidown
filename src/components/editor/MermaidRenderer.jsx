import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from 'antd';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';
import { renderMermaid } from '@utils/renderMermaid';
import './mermaid-renderer.scss';

/**
 * Mermaid 图表渲染组件。
 * 负责接收 Markdown 中提取出的 Mermaid 源码，并根据当前明暗主题异步生成 SVG 预览；
 * 当渲染失败时，改为展示本地化错误提示，避免预览区域直接空白。
 */
function MermaidRenderer({ code, isDark, engine = 'auto', onRendered, eager = false, settingsPreview = false, surfaceRef }) {
  const { t } = useTranslation();
  const { drawingStyle, palette, fallbackTheme, backdrop } = useConfigStore((state) => state.mermaid);
  const dark = useThemeStore((state) => isDark ?? state.theme === 'dark');
  const ref = useRef(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [visible, setVisible] = useState(eager);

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
    if (!result || !block || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const height = entry.borderBoxSize?.[0]?.blockSize;
      if (height && ref.current?.getClientRects().length && !block.getAnimations().length) {
        block.style.setProperty('--mermaid-block-height', `${height}px`);
      }
    });
    observer.observe(block);
    return () => observer.disconnect();
  }, [result]);

  useLayoutEffect(() => {
    if (!code || !result) return undefined;
    const node = ref.current;
    const surface = surfaceRef?.current ?? node?.closest('.milkdown-code-block') ?? node;
    if (!surface) return undefined;
    surface.dataset.mermaidBackdrop = backdrop;
    surface.style.setProperty('--mermaid-ink', result.ink);
    return () => {
      delete surface.dataset.mermaidBackdrop;
      surface.style.removeProperty('--mermaid-ink');
    };
  }, [backdrop, code, result, surfaceRef]);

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
    observer.observe(node);
    return () => observer.disconnect();
  }, [code, eager]);

  useEffect(() => {
    if (!code || !visible) return undefined;
    let cancelled = false;

    (async () => {
      try {
        const rendered = await renderMermaid(code, {
          isDark: dark, preferences: { drawingStyle, palette, fallbackTheme }, engine, settingsPreview,
        });
        if (!cancelled) { setResult(rendered); setError(null); }
      } catch (err) {
        // 将底层渲染异常转换为可读提示，供预览区域直接展示。
        if (!cancelled) { setError(err.message || t('preview.mermaidError')); setResult(null); }
      }
    })();

    // 异步渲染未完成时组件可能已卸载，用标记避免后续状态回写。
    return () => { cancelled = true; };
  }, [code, dark, drawingStyle, engine, fallbackTheme, palette, settingsPreview, t, visible]);

  if (error) {
    return (
      <div ref={ref} className="md-preview__mermaid md-preview__mermaid--error">
        <Alert
          type="error"
          showIcon
          message={t('preview.mermaidErrorTitle')}
          description={error}
          style={{ background: 'transparent', border: 'none', padding: 0 }}
        />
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
