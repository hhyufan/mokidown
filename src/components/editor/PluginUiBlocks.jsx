import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Empty, Image, Input, Select, Space, Tooltip } from 'antd';
import { CheckOutlined, DeleteOutlined, EyeInvisibleOutlined, PlusOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';
import ImageCopyIcon from '@components/ui/ImageCopyIcon';
import MokiStatusEmpty from '@components/moki/MokiStatusEmpty';
import PluginBadge from '@components/ui/PluginBadge';
import ColoredOptionDropdown from '@components/ui/ColoredOptionDropdown';
import EditorImagePreviewHost from './EditorImagePreviewHost';
import { loadMarkdownImageSrc } from '@utils/markdownAssets';
import { normalizeTextColor } from '@utils/color';
import { noteMarkBrush } from '@utils/noteMarks';
import useNotificationStore from '@store/useNotificationStore';
import './markdown-preview.scss';
import '../layout/content/note-legend.scss';
import './plugin-ui-blocks.scss';

const BUTTON_ICONS = {
  copy: ImageCopyIcon,
  plus: PlusOutlined,
  delete: DeleteOutlined,
  check: CheckOutlined,
};

function ResolvedImage({ src, alt, documentPath }) {
  const direct = /^(?:data:image\/|https?:\/\/|blob:)/i.test(src || '');
  const [asset, setAsset] = useState(null);
  const localUrl = asset?.source === src && asset?.documentPath === documentPath ? asset?.url : '';
  const resolved = direct ? src : localUrl;

  useEffect(() => {
    setAsset(null);
    if (!src || direct) return undefined;
    let active = true;
    let createdObjectUrl = null;
    void loadMarkdownImageSrc(src, documentPath).then(({ src: nextSrc, objectUrl }) => {
      if (!active) {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        return;
      }
      createdObjectUrl = objectUrl;
      setAsset({ source: src, documentPath, url: nextSrc || src });
    });
    return () => {
      active = false;
      if (createdObjectUrl) URL.revokeObjectURL(createdObjectUrl);
    };
  }, [src, documentPath, direct]);

  if (!src) return null;
  if (!resolved) return <div className="plugin-ui-view__pending-media" aria-hidden="true" />;
  return <Image src={resolved} alt={alt || ''} />;
}

function themedArt(art, theme) {
  const src = art?.[theme === 'dark' ? 'dark' : 'light'];
  return typeof src === 'string' && /^data:image\/(?:png|webp|avif|jpeg);base64,/i.test(src)
    ? src : undefined;
}

function RedactedImage({ source, label, documentPath, onDimensions }) {
  const [sample, setSample] = useState(null);
  const mediaRef = useRef(null);

  useEffect(() => {
    if (!source) return undefined;
    let active = true;
    const image = new window.Image();
    image.referrerPolicy = 'no-referrer';
    const renderBlurredPreview = async () => {
      let objectUrl;
      try {
        const resolved = await loadMarkdownImageSrc(source, documentPath);
        objectUrl = resolved.objectUrl;
        if (!active || !resolved.src) return;
        if (/^https?:\/\//i.test(resolved.src)) image.crossOrigin = 'anonymous';
        image.src = resolved.src;
        await image.decode();
        if (!active) return;
        const { naturalWidth, naturalHeight } = image;
        if (!naturalWidth || !naturalHeight) return;
        onDimensions(naturalWidth, naturalHeight);
        const canvas = document.createElement('canvas');
        const scale = 120 / Math.max(naturalWidth, naturalHeight);
        canvas.width = Math.max(1, Math.round(naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(naturalHeight * scale));
        const context = canvas.getContext('2d');
        if (!context || typeof context.filter !== 'string') return;
        context.imageSmoothingQuality = 'high';
        // Draw slightly beyond the canvas so the blur has no transparent rim.
        context.filter = 'blur(4.5px)';
        context.drawImage(image, -12, -12, canvas.width + 24, canvas.height + 24);
        setSample({ source, documentPath, preview: canvas.toDataURL() });
      } catch {
        // Images without color sampling access use the theme colors.
      } finally {
        image.removeAttribute('src');
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      }
    };
    let observer;
    if (typeof IntersectionObserver !== 'undefined' && mediaRef.current) {
      observer = new IntersectionObserver((entries) => {
        if (!active || !entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void renderBlurredPreview();
      }, { rootMargin: '80px' });
      observer.observe(mediaRef.current);
    } else {
      void renderBlurredPreview();
    }
    return () => {
      active = false;
      observer?.disconnect();
      image.removeAttribute('src');
    };
  }, [source, documentPath, onDimensions]);

  const blurred = sample && sample.source === source && sample.documentPath === documentPath ? sample : null;
  return (
    <div ref={mediaRef} className="plugin-ui-view__redacted-media" data-has-preview={Boolean(blurred)}
      style={blurred ? { '--redacted-preview': `url("${blurred.preview}")` } : undefined}>
      <span><EyeInvisibleOutlined aria-hidden="true" />{label}</span>
    </div>
  );
}

function DraftTextField({ block, onAction }) {
  const [draft, setDraft] = useState(block.value ?? '');
  useEffect(() => {
    setDraft(block.value ?? '');
  }, [block.value]);

  const commit = () => {
    if (draft !== (block.value ?? '')) {
      onAction({ type: 'uiAction', actionId: block.id, value: draft });
    }
  };

  if (block.type === 'textarea') {
    return (
      <blockquote>
        <Input.TextArea
          variant="borderless"
          autoSize={{ minRows: block.rows || 1, maxRows: 6 }}
          value={draft}
          placeholder={block.placeholder || ''}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
              event.preventDefault();
              commit();
            }
          }}
        />
      </blockquote>
    );
  }

  return (
    <Input
      size="small"
      value={draft}
      placeholder={block.placeholder || ''}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onPressEnter={commit}
    />
  );
}

function CodeBlockItem({ block }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(block.text || '').then(() => {
      setCopied(true);
      useNotificationStore.getState().notify('success', t('preview.copiedToClipboard'), '', 2000);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="plugin-ui-view__code-wrap">
      {block.title && <h3>{block.title}</h3>}
      <pre>
        <code>
          {Array.isArray(block.tokens) && block.tokens.length
            ? block.tokens.map((tok, index) => {
                const dyeColor = tok.dye ? normalizeTextColor(tok.dye, true) : null;
                return dyeColor ? (
                  <span
                    key={index}
                    className="moki-text-color"
                    data-moki-color={dyeColor}
                    style={{ '--moki-color': dyeColor }}
                  >
                    {tok.text}
                  </span>
                ) : (
                  <span key={index}>{tok.text}</span>
                );
              })
            : block.text}
        </code>
        {block.copyable !== false && (
          <Tooltip title={t('editor.copyCode')}>
            <button
              type="button"
              className="plugin-ui-view__copy-btn"
              aria-label={t('editor.copyCode')}
              onClick={handleCopy}
            >
              {copied ? <CheckOutlined /> : <ImageCopyIcon />}
            </button>
          </Tooltip>
        )}
      </pre>
    </div>
  );
}

function ImageGalleryCard({ item, block, documentPath, onAction }) {
  const source = item.redactedLabel ? item.redactedColorSource : item.src;
  const [measurement, setMeasurement] = useState(null);
  const dimensions = measurement?.source === source && measurement?.documentPath === documentPath ? measurement : null;
  const reportDimensions = useCallback((width, height) => {
    if (width > 0 && height > 0) setMeasurement({ source, documentPath, width, height });
  }, [source, documentPath]);
  const options = Array.isArray(item.ratingOptions) ? item.ratingOptions : [];

  return (
    <table className="plugin-ui-view__image-table" style={dimensions ? {
      '--gallery-image-ratio': dimensions.width / dimensions.height,
      '--gallery-natural-width': `${dimensions.width}px`,
    } : undefined}>
      <thead>
        <tr>
          <th>
            <div className="plugin-ui-view__table-head-bar">
              <ColoredOptionDropdown
                compact
                value={item.rating}
                options={options}
                label={`rating-${item.rating}`}
                onChange={block.ratingActionId ? (value) => onAction({
                  type: 'uiAction',
                  actionId: block.ratingActionId,
                  itemId: item.id,
                  meta: item.meta,
                  value: String(value),
                }) : undefined}
              />

              <span className="plugin-ui-view__table-title">
                {item.caption || ''}
              </span>

              {block.deleteActionId ? (
                <button
                  type="button"
                  className="plugin-ui-view__delete-x"
                  aria-label="delete"
                  onClick={() =>
                    onAction({
                      type: 'uiAction',
                      actionId: block.deleteActionId,
                      itemId: item.id,
                      meta: item.meta,
                    })
                  }
                >
                  ×
                </button>
              ) : (
                <span />
              )}
            </div>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <div className="plugin-ui-view__table-media" onLoadCapture={({ target }) => {
              if (target instanceof HTMLImageElement) reportDimensions(target.naturalWidth, target.naturalHeight);
            }}>
              {item.redactedLabel ? (
                <RedactedImage source={source} label={item.redactedLabel} documentPath={documentPath} onDimensions={reportDimensions} />
              ) : <ResolvedImage
                src={source}
                alt={item.caption}
                documentPath={documentPath}
              />}
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

function ImageGalleryBlock({ block, documentPath, onAction, previewBoundsRef }) {
  const items = Array.isArray(block.items) ? block.items : [];
  const [previewHost, setPreviewHost] = useState(null);

  const handleFiles = (fileList) => {
    if (!block.dropActionId) return;
    for (const file of Array.from(fileList || [])) {
      if (!file.type.startsWith('image/') || file.size > 16 * 1024 * 1024) continue;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          onAction({
            type: 'uiAction',
            actionId: block.dropActionId,
            value: { dataUrl: reader.result, name: file.name },
          });
        }
      };
      reader.readAsDataURL(file);
    }
  };

  if (!items.length) {
    return block.emptyText ? (
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={block.emptyText} />
    ) : null;
  }

  return (
    <div
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        handleFiles(event.dataTransfer?.files);
      }}
      onPaste={(event) => handleFiles(event.clipboardData?.files)}
    >
      {previewBoundsRef && <EditorImagePreviewHost boundsRef={previewBoundsRef} onHost={setPreviewHost} />}
      <Image.PreviewGroup preview={previewHost ? { getContainer: () => previewHost } : undefined}>
        <div className="plugin-ui-view__table-grid">
          {items.map((item) => (
            <ImageGalleryCard key={item.id} item={item} block={block} documentPath={documentPath} onAction={onAction} />
          ))}
        </div>
      </Image.PreviewGroup>
    </div>
  );
}

function PluginDyeLegend({ legend }) {
  const { t } = useTranslation();
  const valid = (Array.isArray(legend) ? legend : []).filter(
    (item) => item && normalizeTextColor(item.color, true) && item.label,
  );
  if (!valid.length) return null;

  return (
    <aside className="note-legend" aria-label={t('noteLegend.title')}>
      <div className="note-legend__marks">
        {valid.map((item, index) => {
          const color = normalizeTextColor(item.color, true);
          return (
            <span key={index} className="note-legend__item" style={{ '--note-mark-color': color }}>
              <span className="plugin-ui-view__legend-dot" style={{ background: color }} />
              <span
                className="plugin-ui-view__legend-text"
                style={{ background: noteMarkBrush(color) }}
              >
                {item.label}
              </span>
            </span>
          );
        })}
      </div>
    </aside>
  );
}

function renderBlock(block, index, context) {
  if (!block || typeof block !== 'object') return null;
  const { documentPath, onAction, previewBoundsRef, emptyTitle, theme } = context;
  const key = block.id || `${block.type}-${index}`;

  if (block.type === 'heading') {
    const level = block.level || 1;
    const Tag = level === 1 ? 'h1' : level === 3 ? 'h3' : 'h2';
    const centered = block.align === 'center';
    return <Tag key={key} className={centered ? 'plugin-ui-view__heading--center' : undefined}>
      <span className="plugin-ui-view__heading-title">{block.text}</span>
      <PluginBadge badge={block.badge} className="plugin-ui-view__heading-badge" />
    </Tag>;
  }

  if (block.type === 'header') {
    return (
      <header key={key} className="plugin-ui-view__header">
        <h1>{block.title}</h1>
        {Array.isArray(block.controls) && block.controls.length > 0 && (
          <div className="plugin-ui-view__controls">
            {block.controls.map((ctrl, idx) =>
              renderBlock(ctrl, idx, context),
            )}
          </div>
        )}
      </header>
    );
  }

  if (block.type === 'quote') {
    return (
      <blockquote key={key}>
        <p style={block.multiline ? { whiteSpace: 'pre-wrap' } : undefined}>{block.text}</p>
      </blockquote>
    );
  }

  if (block.type === 'section') {
    return (
      <section key={key}>
        {block.title && (
          <div className="plugin-ui-view__section-head">
            <h2>{block.title}</h2>
            {Array.isArray(block.extra) && block.extra.length > 0 && (
              <div className="plugin-ui-view__controls">
                {block.extra.map((ctrl, idx) => renderBlock(ctrl, idx, context))}
              </div>
            )}
          </div>
        )}
        {(block.children || []).map((child, idx) =>
          renderBlock(child, idx, context),
        )}
      </section>
    );
  }

  if (block.type === 'codeBlock') {
    return <CodeBlockItem key={key} block={block} />;
  }

  if (block.type === 'inlineCodes') {
    return (
      <div key={key} className="plugin-ui-view__inline-codes">
        {(block.items || []).map((item, idx) => (
          <code key={idx}>{item}</code>
        ))}
      </div>
    );
  }

  if (block.type === 'tagList') {
    const items = Array.isArray(block.items) ? block.items.filter((item) => item?.label) : [];
    if (!items.length) return null;
    return (
      <div key={key} className="plugin-ui-view__tag-list">
        {items.map((item, idx) => (
          <span
            key={idx}
            className="plugin-ui-view__tag-pill"
            style={item.color ? { '--plugin-tag-color': item.color } : undefined}
          >
            #{item.label}
          </span>
        ))}
      </div>
    );
  }

  if (block.type === 'select') {
    return (
      <span key={key} className="plugin-ui-view__select-wrap">
        {block.label && <span>{block.label}</span>}
        <Select
          size="small"
          value={block.value}
          options={block.options || []}
          popupMatchSelectWidth={false}
          onChange={(value) => onAction({ type: 'uiAction', actionId: block.id, value })}
        />
      </span>
    );
  }

  if (block.type === 'button') {
    const Icon = Object.hasOwn(BUTTON_ICONS, block.icon) ? BUTTON_ICONS[block.icon] : null;
    return (
      <Button
        key={key}
        size="small"
        type={block.variant === 'primary' ? 'primary' : block.variant === 'text' ? 'text' : 'default'}
        danger={block.variant === 'danger'}
        icon={Icon ? <Icon /> : undefined}
        onClick={() =>
          onAction({ type: 'uiAction', actionId: block.id, payload: block.payload })
        }
      >
        {block.label}
      </Button>
    );
  }

  if (block.type === 'input' || block.type === 'textarea') {
    return <DraftTextField key={key} block={block} onAction={onAction} />;
  }

  if (block.type === 'imageGallery') {
    return (
      <ImageGalleryBlock
        key={key}
        block={block}
        documentPath={documentPath}
        onAction={onAction}
        previewBoundsRef={previewBoundsRef}
      />
    );
  }

  if (block.type === 'empty') {
    const illustration = themedArt(block.art, theme);
    return (
      <div key={key} className={`plugin-ui-view__empty${illustration ? ' plugin-ui-view__empty--illustrated' : ''}`}>
        <MokiStatusEmpty title={block.title || emptyTitle} hint={block.description}
          illustration={illustration} />
        {Array.isArray(block.actions) && block.actions.length > 0 && (
          <Space wrap>
            {block.actions.map((act, idx) => renderBlock(act, idx, context))}
          </Space>
        )}
      </div>
    );
  }

  return null;
}

export default function PluginUiBlocks({ viewModel, documentPath, onAction, previewBoundsRef }) {
  const { t } = useTranslation();
  const theme = useThemeStore((state) => state.theme);
  const previewFontSize = useConfigStore((state) =>
    (state.previewZoomSync ? state.fontSize : state.previewFontSize || state.fontSize) || 15);
  const previewLineHeight = useConfigStore((state) =>
    (state.previewZoomSync ? state.lineHeight : state.previewLineHeight || state.lineHeight) || 1.75);
  const blocks = Array.isArray(viewModel?.blocks) ? viewModel.blocks : [];
  const empty = blocks.at(-1)?.type === 'empty' && blocks.slice(0, -1).every((block) => block?.type === 'heading');
  const lineHeight = previewLineHeight > 4 ? `${previewLineHeight}px` : previewLineHeight;
  const context = { documentPath, onAction, previewBoundsRef, emptyTitle: t('empty.pluginPreview.title'), theme };

  return (
    <>
      <div
        className={`plugin-ui-view md-preview${empty ? ' plugin-ui-view--empty' : ''}`}
        style={{ fontSize: `${previewFontSize}px`, lineHeight }}
      >
        {blocks.map((block, index) => renderBlock(block, index, context))}
      </div>
      <PluginDyeLegend legend={viewModel?.legend} />
    </>
  );
}
