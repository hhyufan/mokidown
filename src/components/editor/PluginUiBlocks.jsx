import { ColorMark, Swatch, TextViewport } from '@components/ui/Primitives';
import { layout } from '@components/ui/layout';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Button, Empty, Image, Input, Segmented, Select, Space, Tag, Tooltip } from '@components/ui';
import { CheckOutlined, CloseOutlined, DeleteOutlined, EyeInvisibleOutlined, PlusOutlined } from '@components/ui/icons';
import { useTranslation } from 'react-i18next';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';
import ImageCopyIcon from '@components/ui/ImageCopyIcon';
import MokiStatusEmpty from '@components/moki/MokiStatusEmpty';
import PluginBadge from '@components/ui/PluginBadge';
import { DyeText } from '@components/ui/PluginDrawing';
import PluginComponent from '@components/ui/PluginComponent';
import ColoredOptionDropdown from '@components/ui/ColoredOptionDropdown';
import { ImagePreviewBounds } from '@components/ui/imagePreviewBounds';
import ResolvedImage from './ResolvedImage';
import { resolveMarkdownAssetPath, loadMarkdownImageSrc } from '@utils/markdownAssets';
import { watchImageFile } from '@/services/imageFileEvents';
import { normalizeTextColor } from '@utils/color';
import { normalizePluginBadge } from '@utils/pluginBadge';
import { isImeComposing } from '@utils/keyboard';
import { noteMarkBrush } from '@utils/noteMarks';
import useNotificationStore from '@store/useNotificationStore';
import './markdown-preview.scss';
import '../layout/content/note-legend.scss';
import './plugin-ui-blocks.scss';

const PluginMarkdown = lazy(() => import('./PluginMarkdown'));

const BUTTON_ICONS = {
  copy: ImageCopyIcon,
  plus: PlusOutlined,
  delete: DeleteOutlined,
  check: CheckOutlined,
};

/** 按明暗主题选取插图。 */
function themedArt(art, theme) {
  const src = art?.[theme === 'dark' ? 'dark' : 'light'];
  return typeof src === 'string' && /^data:image\/(?:png|webp|avif|jpeg);base64,/i.test(src)
    ? src : undefined;
}

/** 限制敏感图片的直接展示。 */
function RedactedImage({ source, label, documentPath, onDimensions }) {
  const [sample, setSample] = useState(null);
  const mediaRef = useRef(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const path = resolveMarkdownAssetPath(source, documentPath);
    if (!path || /^(?:data:|blob:|https?:|\/\/)/i.test(path)) return;
    return watchImageFile(path, () => {
      setSample(null);
      setRevision((n) => n + 1);
    });
  }, [source, documentPath]);

  useEffect(() => {
    if (!source) return undefined;
    let active = true;
    const image = new window.Image();
    image.referrerPolicy = 'no-referrer';
    /** 绘制模糊预览。 */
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
        // 将绘制区域延伸到画布外，避免模糊后边缘半透明。
        context.filter = 'blur(4.5px)';
        context.drawImage(image, -12, -12, canvas.width + 24, canvas.height + 24);
        setSample({ source, documentPath, preview: canvas.toDataURL() });
      } catch {
        // 图片不允许读取像素时使用主题色。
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
  }, [source, documentPath, onDimensions, revision]);

  const blurred = sample && sample.source === source && sample.documentPath === documentPath ? sample : null;
  return (
    <div ref={mediaRef} className="plugin-ui-view__redacted-media" data-has-preview={Boolean(blurred)}
      {...layout.variable('--redacted-preview', blurred ? 'url(' + JSON.stringify(blurred.preview) + ')' : undefined)}>
      <span><EyeInvisibleOutlined aria-hidden="true" />{label}</span>
    </div>
  );
}

/** 在提交前保留字段草稿。 */
function DraftTextField({ block, onAction }) {
  const [draft, setDraft] = useState(block.value ?? '');
  useEffect(() => {
    setDraft(block.value ?? '');
  }, [block.value]);

  /** 确认字段值并发送操作。 */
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

/** 渲染插件代码块。 */
function CodeBlockItem({ block }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const language = typeof block.language === 'string' ? block.language.trim() : '';
  const code = useRef(null);
  const marked = Array.isArray(block.tokens) && block.tokens.length > 0;
  const grammar = !marked && /^[a-z0-9_+.#-]+$/i.test(language) ? language.toLowerCase().replace(/^c#$/, 'csharp') : '';
  useEffect(() => {
    if (!grammar) return;
    const element = code.current;
    let current = true;
    import('@utils/prismLanguages').then(({ highlightCode }) => {
      if (current && element) highlightCode(element);
    });
    return () => { current = false; };
  }, [grammar, block.text]);
  const reset = useRef(null);
  useEffect(() => () => clearTimeout(reset.current), []);

  /** 将代码块内容复制到剪贴板。 */
  const handleCopy = async () => {
    const { notify } = useNotificationStore.getState();
    try {
      await navigator.clipboard.writeText(block.text || '');
      clearTimeout(reset.current);
      setCopied(true);
      notify('success', t('preview.copiedToClipboard'), '', 2000);
      reset.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      notify('error', t('preview.copyFailed'), '', 2500);
    }
  };

  return (
    <div className="plugin-ui-view__code-wrap">
      {block.title && <h3>{block.title}</h3>}
      <pre>
        {language && <span className="plugin-ui-view__code-language">{language}</span>}
        <code key={grammar} ref={code} className={grammar ? 'language-' + grammar : undefined}>
          {marked
            ? block.tokens.map((tok, index) => <DyeText key={index} text={tok.text} color={tok.dye} />)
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

/** 判断节点是否声明交互标识。 */
const hasActionId = (id) => typeof id === 'string' && id.trim().length > 0;

/** 新标签只在明确提交时发送。已提交的标签由插件回传，避免本地列表和文档不一致。 */
function GalleryTags({ tags, onAdd, onRemove }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState('');
  const items = Array.isArray(tags) ? tags.filter((tag) => typeof tag === 'string' && tag.trim()) : [];
  if (!onAdd && !items.length) return null;
  /** 追加待渲染的界面项。 */
  const add = () => {
    const value = draft.trim();
    if (!value) return;
    onAdd(value);
    setDraft('');
  };

  return (
    <Space wrap className="plugin-ui-view__gallery-tags">
      {items.map((tag, index) => (
        <Tag key={index}>
          {tag}
          {onRemove && (
            <Button
              size="small"
              type="text"
              aria-label={`${t('media.remove')} ${tag}`}
              icon={<CloseOutlined />}
              onClick={() => onRemove(tag)}
            />
          )}
        </Tag>
      ))}
      {onAdd && (
        <Space.Compact size="small">
          <Input
            size="small"
            aria-label={t('pluginUi.addTag')}
            placeholder={t('pluginUi.addTag')}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onPressEnter={(event) => {
              if (!isImeComposing(event)) add();
            }}
          />
          <Button size="small" icon={<PlusOutlined />} aria-label={t('pluginUi.addTag')}
            disabled={!draft.trim()} onClick={add} />
        </Space.Compact>
      )}
    </Space>
  );
}

/** 绘制图集中的单张卡片。 */
function ImageGalleryCard({ item, block, documentPath, onAction }) {
  const { t } = useTranslation();
  const source = item.redactedLabel ? item.redactedColorSource : item.src;
  const [measurement, setMeasurement] = useState(null);
  const dimensions = measurement?.source === source && measurement?.documentPath === documentPath ? measurement : null;
  /** 回传图片实际尺寸。 */
  const reportDimensions = useCallback((width, height) => {
    if (width > 0 && height > 0) setMeasurement({ source, documentPath, width, height });
  }, [source, documentPath]);
  const options = Array.isArray(item.ratingOptions) ? item.ratingOptions : [];
  /** 同步图集选择变化。 */
  const change = (actionId, value) => onAction?.({
    type: 'uiAction', actionId, itemId: item.id, meta: item.meta, value,
  });
  const addTag = hasActionId(block.tagAddActionId);
  const removeTag = hasActionId(block.tagRemoveActionId);

  return (
    <table className="plugin-ui-view__image-table" {...layout.gallery(dimensions)}>
      <thead>
        <tr>
          <th>
            <div className="plugin-ui-view__table-head-bar">
              <ColoredOptionDropdown
                compact
                value={item.rating}
                options={options}
                label={`rating-${item.rating}`}
                onChange={block.ratingActionId ? (value) => change(block.ratingActionId, String(value)) : undefined}
              />

              {hasActionId(block.captionActionId) ? (
                <Input
                  key={item.caption}
                  size="small"
                  aria-label={block.captionPlaceholder || t('media.description')}
                  placeholder={block.captionPlaceholder}
                  defaultValue={item.caption ?? ''}
                  onPressEnter={(event) => {
                    // 回车和点击别处统一由失焦提交，避免插件回传前重复发送。
                    if (!isImeComposing(event)) event.currentTarget.blur();
                  }}
                  onBlur={({ target }) => {
                    if (target.value !== (item.caption ?? '')) change(block.captionActionId, target.value);
                  }}
                />
              ) : (
                <span className="plugin-ui-view__table-title">
                  {item.caption || ''}
                </span>
              )}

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
            {(addTag || removeTag) && (
              <GalleryTags
                tags={item.tags}
                onAdd={addTag ? (value) => change(block.tagAddActionId, value) : undefined}
                onRemove={removeTag ? (value) => change(block.tagRemoveActionId, value) : undefined}
              />
            )}
          </td>
        </tr>
      </tbody>
    </table>
  );
}

/** 组合图集与文件操作区。 */
function ImageGalleryBlock({ block, documentPath, onAction }) {
  const items = Array.isArray(block.items) ? block.items : [];

  /** 读取用户选中的图片集合。 */
  const handleFiles = (fileList) => {
    if (!block.dropActionId) return;
    for (const file of Array.from(fileList || [])) {
      if (!file.type.startsWith('image/') || file.size > 16 * 1024 * 1024) continue;
      const reader = new FileReader();
      /** 文件读取完成后更新图集。 */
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
      <Image.PreviewGroup>
        <div className="plugin-ui-view__table-grid">
          {items.map((item) => (
            <ImageGalleryCard key={item.id} item={item} block={block} documentPath={documentPath} onAction={onAction} />
          ))}
        </div>
      </Image.PreviewGroup>
    </div>
  );
}

/** 展示插件指定的染色图例。 */
function PluginDyeLegend({ legend }) {
  const { t } = useTranslation();
  const valid = (Array.isArray(legend) ? legend : []).filter(
    (item) => item && normalizeTextColor(item.color, true) && typeof item.label === 'string' && item.label,
  );
  if (!valid.length) return null;

  return (
    <aside className="note-legend" aria-label={t('noteLegend.title')}>
      <div className="note-legend__marks">
        {valid.map((item, index) => {
          const color = normalizeTextColor(item.color, true);
          return (
            <ColorMark key={index} className="note-legend__item" color={color}>
              <Swatch className="plugin-ui-view__legend-dot" color={color} />
              <Swatch
                className="plugin-ui-view__legend-text"
                color={noteMarkBrush(color)}
              >
                {item.label}
              </Swatch>
            </ColorMark>
          );
        })}
      </div>
    </aside>
  );
}

/** 按节点类型递归渲染界面块。 */
function renderBlock(block, index, context) {
  if (!block || typeof block !== 'object') return null;
  const { documentPath, onAction, emptyTitle, theme } = context;
  const key = block.id || `${block.type}-${index}`;

  if (block.type === 'component') {
    return (
      <PluginComponent key={key} block={block} onAction={onAction}
        renderImage={(src, alt) => <ResolvedImage src={src} alt={alt} documentPath={documentPath} />}>
        {Array.isArray(block.children) && block.children.map((child, i) => renderBlock(child, i, context))}
      </PluginComponent>
    );
  }

  if (block.type === 'markdown') {
    return <Suspense key={key} fallback={null}><PluginMarkdown block={block} documentPath={documentPath} onAction={onAction} /></Suspense>;
  }

  if (block.type === 'alert') {
    return <PluginComponent key={key} block={{ component: 'Alert', props: { tone: block.tone, text: block.message } }} />;
  }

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
    const tags = Array.isArray(block.tags)
      ? block.tags.filter((item) => typeof item?.text === 'string' && item.text.trim())
      : [];
    return (
      <header key={key} className="plugin-ui-view__header">
        <h1>{block.title}</h1>
        {tags.length > 0 && (
          <div className="plugin-ui-view__metadata">
            {tags.map((tag, index) => {
              const badge = typeof tag.color === 'string' && normalizePluginBadge(tag);
              return badge
                ? <PluginBadge key={index} badge={badge} />
                : <Tag key={index}>{tag.text.trim()}</Tag>;
            })}
          </div>
        )}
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
        <p className={block.multiline ? 'moki-ui-multiline' : undefined}>{block.text}</p>
      </blockquote>
    );
  }

  if (block.type === 'section') {
    return (
      <section key={key}>
        {block.title && (
          <div className="plugin-ui-view__section-head">
            <h2>{block.title}</h2>
            {typeof block.badge === 'string' && block.badge.trim() && (
              <Tag className="plugin-ui-view__metadata">{block.badge.trim()}</Tag>
            )}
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
            {...layout.variable('--plugin-tag-color', normalizeTextColor(item.color, true) || undefined)}
          >
            #{item.label}
          </span>
        ))}
      </div>
    );
  }

  if (block.type === 'filterBar') {
    if (!hasActionId(block.id) || !Array.isArray(block.options)) return null;
    const options = block.options
      .filter((option) => typeof option?.value === 'string' && typeof option.label === 'string')
      .map(({ value, label, count }) => ({
        value,
        label: Number.isFinite(count) ? `${label} (${count})` : label,
      }));
    if (!options.length) return null;
    return (
      <Segmented
        key={key}
        className="plugin-ui-view__filters"
        size="small"
        value={block.selected}
        options={options}
        onChange={(value) => onAction?.({ type: 'uiAction', actionId: block.id, value })}
      />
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

/** 按插件视图模型渲染宿主支持的界面块，解析文档关联图片，并通过 onAction 回传用户操作。 */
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
  const context = { documentPath, onAction, emptyTitle: t('empty.pluginPreview.title'), theme };

  return (
    <>
      <TextViewport
        className={`plugin-ui-view md-preview${empty ? ' plugin-ui-view--empty' : ''}`}
        fontSize={previewFontSize} lineHeight={lineHeight}
      >
        <ImagePreviewBounds.Provider value={previewBoundsRef}>
          {blocks.map((block, index) => renderBlock(block, index, context))}
        </ImagePreviewBounds.Provider>
      </TextViewport>
      <PluginDyeLegend legend={viewModel?.legend} />
    </>
  );
}
