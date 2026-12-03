import { useMemo } from 'react';
import { sanitizePluginSvg } from '@/services/pluginSvg';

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
