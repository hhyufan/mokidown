import { layout } from '@components/ui/layout';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useEditorStore from '@store/useEditorStore';
import { Tooltip } from '@components/ui';
import { ExpandOutlined, ZoomInOutlined, ZoomOutOutlined } from '@components/ui/icons';
import { useEditorBufferContent } from '@hooks/useEditorBufferContent';
import { ImageWorkspace } from '@components/ui/imageEditor/ImageEditor';
import { identical, rememberImageBaseline, watchImageFile } from '@/services/imageFileEvents';
import { imageSession } from '@/services/imageTabSessions';
import useNotificationStore from '@store/useNotificationStore';
import { openImageSession } from '@components/ui/imageEditor/file';
import { initialTransform } from '@components/ui/imageTransform';
import { editableImage } from '@utils/imageSource';
import './media-file-preview.scss';

const svgNamespace = 'http://www.w3.org/2000/svg';
const minZoom = 0.125;
const maxZoom = 8;

/** 生成可展示的矢量图片。 */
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
  const showTools = useEditorStore((s) => svg || s.imageToolbarVisible !== false);
  const content = useEditorBufferContent(svg ? tab.id : null, '');
  const source = useDeferredValue(content);
  const request = useMemo(() => ({
    id: tab.id,
    path: tab.path,
    name: tab.name,
    imageSource: tab.imageSource,
    imageSourceIsFile: tab.imageSourceIsFile,
    svg,
    source,
  }), [tab.id, tab.path, tab.name, tab.imageSource, tab.imageSourceIsFile, svg, source]);
  const [asset, setAsset] = useState(null);
  const replacement = useRef(null);
  const [reload, setReload] = useState(0);
  const [loaded, setLoaded] = useState(null);
  const [zoom, setZoom] = useState(null);
  const image = asset?.request === request ? asset : null;
  const dimensions = image && loaded?.url === image.url ? loaded : null;
  const error = image?.error || dimensions?.error;

  useEffect(() => {
    const path = request.path || (request.imageSourceIsFile && request.imageSource);
    if (request.svg || !path) return;
    let revision = 0;
    const stop = watchImageFile(path, async (blob) => {
      const id = ++revision;
      const previous = imageSession(request.id);
      if (blob && previous?.baseline && await identical(previous.baseline, blob)) return;
      if (id !== revision) return;
      const current = imageSession(request.id);
      if (current?.dirty || current?.writing) {
        useNotificationStore.getState().notify('warning', t('imageEditor.changed'));
        return;
      }
      replacement.current = { request, blob };
      setReload((n) => n + 1);
    });
    return () => { revision++; stop(); };
  }, [request, t]);

  useEffect(() => {
    let cancelled = false;
    let url;
    /** 加载当前媒体文件。 */
    const load = async () => {
      try {
        if (request.svg) {
          url = URL.createObjectURL(svgImage(request.source));
          setAsset({ request, url });
          return;
        }
        const incoming = replacement.current?.request === request ? replacement.current.blob : undefined;
        replacement.current = null;
        if (incoming === null) throw new Error('missing');
        const file = await openImageSession(request, incoming);
        if (cancelled) return;
        if (file.path && file.baseline) rememberImageBaseline(file.path, file.baseline);
        if (file.blob) url = URL.createObjectURL(file.blob);
        const element = new Image();
        element.src = url || request.imageSource;
        await element.decode();
        if (cancelled) return;
        // 远程图片即使不允许跨域读取，也仍旧可以查看。
        const readable = await editableImage(element).catch(() => null);
        if (cancelled) return;
        // 解码期间用户可能已经开始标注旧图，不能让迟到的磁盘结果覆盖编辑草稿。
        const current = imageSession(request.id);
        if (current !== file && (current?.dirty || current?.writing)) {
          useNotificationStore.getState().notify('warning', t('imageEditor.changed'));
          return;
        }
        const session = { image: readable || element, transform: initialTransform, tool: 'move' };
        setAsset({ request, url: element.src, session, file, readable: !!readable });
      } catch (failure) {
        if (!cancelled) setAsset({ request, error: failure?.kind || failure?.message || String(failure) });
      }
    };
    void load();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [request, reload, t]);

  useEffect(() => {
    if (error || dimensions || image?.session) onReady();
  }, [dimensions, error, image, onReady]);

  if (!svg && !error && !image?.session) return <section className="media-file-preview" aria-busy="true" />;
  if (image?.readable) return (
    <section className="media-file-preview" aria-label={t('media.imagePreview')}>
      <ImageWorkspace key={image.url} source={image.session.image} session={image.session}
        name={tab.name} file={image.file} originalUrl={image.url} editable={showTools} />
    </section>
  );

  /** 更新预览缩放比例。 */
  const changeZoom = (factor) => {
    setZoom((previous) => Math.min(maxZoom, Math.max(minZoom, (previous ?? 1) * factor)));
  };
  const imageSize = showTools && zoom && dimensions && !error
    ? { width: dimensions.width * zoom, height: dimensions.height * zoom }
    : undefined;

  return (
    <section className="media-file-preview" data-view-only={!showTools || undefined}
      aria-label={t(svg ? 'media.svgPreview' : 'media.imagePreview')}>
      {showTools && <div className="media-file-preview__toolbar">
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
        {!svg && image?.session && <span>{t('imageEditor.unreadable')}</span>}
        {dimensions?.width > 0 && (
          <span className="media-file-preview__dimensions">{dimensions.width} × {dimensions.height}</span>
        )}
      </div>}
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
