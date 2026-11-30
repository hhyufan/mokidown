import { useEffect, useMemo, useState } from 'react';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';
import { readBackgroundImage } from '@utils/backgroundImage';
import { getCustomBackgroundId, getDefaultBackgroundUrl } from '@utils/workspaceBackground';

/** 在切换图片和卸载时释放 Blob URL，异步读取旧图片不能覆盖新选择。 */
export function useBackgroundImage({ enabled = true, preview = false, theme: preferredTheme } = {}) {
  const theme = useThemeStore((state) => preferredTheme ?? state.theme);
  const visible = useConfigStore((state) => enabled && (preview || state.backgroundEnabled));
  const defaultUrl = useConfigStore((state) =>
    visible ? getDefaultBackgroundUrl(state, theme) : undefined,
  );
  const id = useConfigStore((state) => (visible ? getCustomBackgroundId(state) : ''));
  const request = useMemo(() => ({ id }), [id]);
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    if (!request.id) return undefined;
    let cancelled = false;
    let url;
    readBackgroundImage(request.id)
      .then((blob) => {
        if (cancelled) return;
        if (!blob) throw new Error('Background image not found');
        url = URL.createObjectURL(blob);
        setLoaded({ request, url });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ request, error: true });
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [request]);
  if (defaultUrl) return { url: defaultUrl };
  if (loaded?.request !== request) return {};
  return { id, url: loaded.url, error: loaded.error };
}
