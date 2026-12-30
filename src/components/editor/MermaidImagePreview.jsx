import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image } from '@components/ui/Image';
import { ImagePreviewButton } from '@components/ui/ImageViewer';
import { CopyOutlined, DownloadOutlined, PictureOutlined } from '@components/ui/icons';
import useNotificationStore from '@store/useNotificationStore';
import { saveImageBlob } from '@utils/imageExport';
import { captureMermaidImage, copyMermaidSvg, mermaidPng } from '@utils/mermaidImage';
import MarkdownImageActions from './MarkdownImageActions';

export const mermaidImageSelector = '.md-preview__mermaid[data-mermaid-engine][role="button"]';

function MermaidActions({ diagram, onOpenTab }) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const notify = useNotificationStore.getState().notify;

  async function copy() {
    try {
      await copyMermaidSvg(diagram);
      notify('success', t('preview.copiedToClipboard'), '', 2200);
    } catch (error) {
      notify('error', t('preview.copyFailed'), error?.message, 3000);
    }
  }

  async function save(format) {
    if (saving) return;
    setSaving(true);
    try {
      const blob = format === 'png'
        ? await mermaidPng(diagram)
        : new Blob([diagram.markup], { type: 'image/svg+xml' });
      const { saved, path } = await saveImageBlob(blob, 'mermaid.' + format);
      if (saved) notify('success', t('preview.mermaidSaved'), path, 2600);
    } catch (error) {
      notify('error', t('preview.mermaidSaveFailed'), error?.message, 3000);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <MarkdownImageActions address={diagram.src} onOpenTab={onOpenTab} />
      <ImagePreviewButton label={t('preview.mermaidCopySvg')} onClick={copy}>
        <CopyOutlined />
      </ImagePreviewButton>
      <ImagePreviewButton label={t('preview.mermaidSaveSvg')} disabled={saving} onClick={() => save('svg')}>
        <DownloadOutlined />
      </ImagePreviewButton>
      <ImagePreviewButton label={t('preview.mermaidSavePng')} disabled={saving} onClick={() => save('png')}>
        <PictureOutlined />
      </ImagePreviewButton>
    </>
  );
}

/** 每个正文窗格只挂一个预览器。图表可能由独立 React 根渲染，离屏回收后仍可操作已打开的原图。 */
export default function MermaidImagePreview({ rootRef, boundsRef = rootRef, openImageTab }) {
  const { t } = useTranslation();
  const [diagram, setDiagram] = useState(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    function open(event) {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      if (event.type === 'keydown') {
        if (event.repeat || event.isComposing || !['Enter', ' '].includes(event.key)) return;
      } else if (event.button !== 0) return;
      const block = event.target.closest?.(mermaidImageSelector);
      if (!block || event.target.closest('a, button, input, textarea, select')) return;
      if (event.type === 'keydown' && event.target !== block) return;
      const selection = root.ownerDocument.getSelection();
      if (event.type === 'click' && !selection?.isCollapsed && block.contains(selection?.anchorNode)) return;
      const svg = block.querySelector(':scope > svg');
      if (!svg) return;
      event.preventDefault();
      event.stopPropagation();
      try {
        setDiagram(captureMermaidImage(svg));
      } catch (error) {
        useNotificationStore.getState().notify('error', t('media.imageLoadFailed'), error?.message);
      }
    }
    root.addEventListener('click', open, true);
    root.addEventListener('keydown', open, true);
    return () => {
      root.removeEventListener('click', open, true);
      root.removeEventListener('keydown', open, true);
    };
  }, [rootRef, t]);

  if (!diagram) return null;
  function openTab() {
    openImageTab(diagram.src, 'mermaid.svg');
    setDiagram(null);
  }

  return (
    <Image
      previewOnly
      src={diagram.src}
      alt={t('preview.mermaidImage')}
      preview={{
        visible: true,
        boundsRef,
        onVisibleChange: (open) => { if (!open) setDiagram(null); },
        toolbarExtra: <MermaidActions diagram={diagram} onOpenTab={openImageTab && openTab} />,
      }}
    />
  );
}
