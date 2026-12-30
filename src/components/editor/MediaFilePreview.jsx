import { layout } from '@components/ui/layout';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@components/ui';
import { ExpandOutlined, ZoomInOutlined, ZoomOutOutlined } from '@components/ui/icons';
import { useEditorBufferContent } from '@hooks/useEditorBufferContent';
import { rasterImageType } from '@utils/imageFileTypes';
import { readImageFile } from '@utils/tauriApi';
import './media-file-preview.scss';

const svgNamespace = 'http://www.w3.org/2000/svg';
const minZoom = 0.125;
const maxZoom = 8;

function svgImage(source) {
  const document = new DOMParser().parseFromString(source, 'image/svg+xml');
  const root = document.documentElement;
  if (root.localName !== 'svg' || (root.namespaceURI && root.namespaceURI !== svgNamespace) ||
      document.querySelector('parsererror')) {
    throw new Error('invalid-svg');
  }
  if (!root.namespaceURI) root.setAttribute('xmlns', svgNamespace);
  const markup = new XMLSerializer().serializeToString(root);
  return new Blob([markup], { type: 'image/svg+xml' });
}

/** 预览图片并支持按原始尺寸缩放。SVG 跟随编辑缓冲区，资源切换时释放对象地址并忽略过期结果。 */
export default function MediaFilePreview({ tab, onReady }) {
  const { t } = useTranslation();
  const svg = !tab.image;
  const content = useEditorBufferContent(svg ? tab.id : null, '');
  const source = useDeferredValue(content);
  const request = useMemo(() => ({
    path: tab.path,
    name: tab.name,
    imageSource: tab.imageSource,
    imageSourceIsFile: tab.imageSourceIsFile,
    svg,
    source,
  }), [tab.path, tab.name, tab.imageSource, tab.imageSourceIsFile, svg, source]);
  const [asset, setAsset] = useState(null);
  const [loaded, setLoaded] = useState(null);
  const [zoom, setZoom] = useState(null);
  const image = asset?.request === request ? asset : null;
  const dimensions = image && loaded?.url === image.url ? loaded : null;
  const error = image?.error || dimensions?.error;

  useEffect(() => {
    let cancelled = false;
    let url;
    const load = async () => {
      try {
        if (request.imageSource && !request.imageSourceIsFile) {
          setAsset({ request, url: request.imageSource });
          return;
        }
        const blob = request.svg
          ? svgImage(request.source)
          : await readImageFile(request.path || request.imageSource, rasterImageType(request.name));
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setAsset({ request, url });
      } catch (failure) {
        if (!cancelled) setAsset({ request, error: failure?.kind || failure?.message || String(failure) });
      }
    };
    void load();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [request]);

  useEffect(() => {
    if (error || dimensions) onReady();
  }, [dimensions, error, onReady]);

  const changeZoom = (factor) => {
    setZoom((previous) => Math.min(maxZoom, Math.max(minZoom, (previous ?? 1) * factor)));
  };
  const imageSize = zoom && dimensions && !error
    ? { width: dimensions.width * zoom, height: dimensions.height * zoom }
    : undefined;

  return (
    <section className="media-file-preview" aria-label={t(svg ? 'media.svgPreview' : 'media.imagePreview')}>
      <div className="media-file-preview__toolbar">
        <Tooltip title={t('media.zoomOut')} placement="top" mouseEnterDelay={0.3}>
          <button type="button" aria-label={t('media.zoomOut')}
            disabled={!dimensions || Boolean(error) || zoom === minZoom} onClick={() => changeZoom(0.8)}>
            <ZoomOutOutlined aria-hidden="true" />
          </button>
        </Tooltip>
        <Tooltip title={t('media.actualSize')} placement="top" mouseEnterDelay={0.3}>
          <button type="button" aria-label={t('media.actualSize')}
            disabled={!dimensions || Boolean(error)}
            onClick={() => setZoom(1)}>
            {zoom == null ? '100%' : `${Math.round(zoom * 100)}%`}
          </button>
        </Tooltip>
        <Tooltip title={t('media.zoomIn')} placement="top" mouseEnterDelay={0.3}>
          <button type="button" aria-label={t('media.zoomIn')}
            disabled={!dimensions || Boolean(error) || zoom === maxZoom} onClick={() => changeZoom(1.25)}>
            <ZoomInOutlined aria-hidden="true" />
          </button>
        </Tooltip>
        <Tooltip title={t('media.fitPreview')} placement="top" mouseEnterDelay={0.3}>
          <button type="button" aria-label={t('media.fitPreview')}
            aria-pressed={zoom == null} onClick={() => setZoom(null)}>
            <ExpandOutlined aria-hidden="true" />
          </button>
        </Tooltip>
        {dimensions?.width > 0 && (
          <span className="media-file-preview__dimensions">{dimensions.width} × {dimensions.height}</span>
        )}
      </div>
      <div className="media-file-preview__viewport">
        <div className="media-file-preview__canvas" data-fit={!imageSize || undefined}>
          {error ? (
            <p role="alert">
              {error === 'too-large' ? t('notification.tooLargeMessage', { name: tab.name })
                : t(svg ? 'media.invalidSvg' : 'media.imageLoadFailed')}
            </p>
          ) : image?.url ? (
            <img
              key={image.url}
              src={image.url}
              alt={tab.name}
              {...layout.size(imageSize?.width, imageSize?.height)}
              onLoad={({ currentTarget }) => setLoaded({
                url: image.url, width: currentTarget.naturalWidth, height: currentTarget.naturalHeight,
              })}
              onError={() => setLoaded({ url: image.url, error: 'decode' })}
            />
          ) : (
            <p role="status">{t('media.loadingPreview')}</p>
          )}
        </div>
      </div>
    </section>
  );
}
