import { useMemo } from 'react';
import { sanitizePluginSvg } from '@/services/pluginSvg';

/** 清理插件提供的 SVG 后以图片形式展示，内容为空或解析失败时显示备用图标。 */
export default function ExtensionIcon({ svg, size = 24, fallback = null }) {
  const src = useMemo(() => {
    if (typeof svg !== 'string' || !svg) return '';
    try {
      return `data:image/svg+xml,${encodeURIComponent(sanitizePluginSvg(svg))}`;
    } catch {
      return '';
    }
  }, [svg]);

  return src ? <img src={src} width={size} height={size} alt="" draggable={false} /> : fallback;
}
