import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import MermaidDiagnostic from './MermaidDiagnostic';
import { describeMermaidFailure } from '@/services/mermaidLanguage/editor';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';
import { mermaidDrawingInk, renderMermaid } from '@utils/renderMermaid';
import './mermaid-renderer.scss';

// Milkdown 每次编辑都会替换行内预览挂载点。以持续存在的代码块为键，只缓存主题与前景色，不保留源码和旧 SVG。
const surfaceInks = new WeakMap();

/** 取得当前图表绘制容器。 */
function getSurface(node, surfaceRef) {
  return surfaceRef?.current ?? node?.closest('.milkdown-code-block') ?? node;
}

/**
 * 按需异步渲染 Mermaid。首次接近视口时开始绘制，失败后在同一容器内显示可定位的诊断。
 * @param {Object} props 当前代码块及预览选项。
 * @param {string} props.code 不含围栏的图表源码，空串时清空预览。
 * @param {boolean} [props.isDark] 显式指定明暗模式，省略时跟随应用主题。
 * @param {string} [props.engine="auto"] 传 official 时强制使用 Mermaid 官方引擎。
 * @param {Function} [props.onRendered] 有渲染结果、错误或空源码时通知外层更新就绪状态，可能多次触发。
 * @param {Function} [props.onLocate] 用户点击错误位置时接收完整诊断，由外层定位原文。
 * @param {boolean} [props.eager=false] 立即开始渲染，适用于截图或需要等待内容就绪的阅读器。
 * @param {boolean} [props.settingsPreview=false] 使用设置页示例图布局。
 * @param {import("react").RefObject<HTMLElement>} [props.surfaceRef] 承载底纹与前景色的外层节点，默认寻找最近的 Milkdown 代码块。
 * @returns {import("react").ReactElement} 图表或诊断容器。
 */
function MermaidRenderer({ code, isDark, engine = 'auto', onRendered, onLocate, eager = false, settingsPreview = false, surfaceRef }) {
  const { t } = useTranslation();
  const { drawingStyle, palette, fallbackTheme, backdrop } = useConfigStore((state) => state.mermaid);
  const dark = useThemeStore((state) => isDark ?? state.theme === 'dark');
  const ref = useRef(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [visible, setVisible] = useState(eager);
  const theme = [dark, drawingStyle, palette, fallbackTheme, engine].join('|');

  // 两种引擎导出的宽度可能是数值或百分比。无单位数值按固有宽度处理，其余取 viewBox 宽度，让 CSS 缩放不触发重绘。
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

  // Milkdown 会在离屏约五秒后用较矮的 pre 替换代码编辑器。只在可见且动画结束时记录外框高度，供占位时复用。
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

  // 底纹覆盖源码、图表和诊断。它随外层代码块生效，输入期间可复用同一主题的前景色。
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
    // 展开源码后，待绘制区域可能被已保存的块高完全裁掉。观察仍可见的外框，避免内部预览一直无法启动。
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

    // 源码、主题变化或卸载只使本轮结果失效。渲染和诊断均可能晚到，写入状态或缓存前要再次检查。
    return () => { cancelled = true; };
  }, [code, dark, drawingStyle, engine, fallbackTheme, palette, settingsPreview, visible, theme, surfaceRef]);

  if (code && error) {
    return (
      <div ref={ref} className="md-preview__mermaid md-preview__mermaid--error">
        <MermaidDiagnostic diagnostic={error} dark={dark} onLocate={onLocate} />
      </div>
    );
  }

  const previewable = !settingsPreview && code && result?.svg;
  return (
    <div
      ref={ref}
      className="md-preview__mermaid"
      role={previewable ? 'button' : undefined}
      tabIndex={previewable ? 0 : undefined}
      aria-label={previewable ? t('preview.mermaidImage') : undefined}
      data-mermaid-paper={previewable ? result.paper : undefined}
      data-mermaid-engine={code ? result?.engine : undefined}
      data-mermaid-tone={code ? result?.tone : undefined}
      data-startup-pending={code && !result ? '' : undefined}
      dangerouslySetInnerHTML={{ __html: code ? result?.svg ?? '' : '' }}
    />
  );
}

export default memo(MermaidRenderer);
