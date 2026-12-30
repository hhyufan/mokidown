import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image } from '@components/ui/Image';
import { ImagePreviewButton } from '@components/ui/ImageViewer';
import { DownloadOutlined, PictureOutlined } from '@components/ui/icons';
import useNotificationStore from '@store/useNotificationStore';
import { saveImageBlob } from '@utils/imageExport';
import { captureMermaidImage, mermaidPng, mermaidPreviewAt } from '@utils/mermaidImage';
import MarkdownImageActions from './MarkdownImageActions';

function diagramTarget(event) {
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return null;
  if (event.target.closest?.('a, button, input, textarea, select')) return null;
  const block = mermaidPreviewAt(event.target);
  if (block && event.target === block && block.scrollWidth > block.clientWidth) {
    const y = event.clientY - block.getBoundingClientRect().top - block.clientTop;
    if (y >= block.clientHeight) return null; // 保留原生横向滚动条
  }
  return block;
}

function MermaidActions({ diagram, onOpenTab }) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const notify = useNotificationStore.getState().notify;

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
      <MarkdownImageActions address={diagram.src} svgMarkup={diagram.markup} onOpenTab={onOpenTab} />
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
    let pan = null;
    let dragged = false;
    function start(event) {
      if (!event.isPrimary || event.button !== 0) return;
      dragged = false;
      const block = diagramTarget(event);
      if (!block || event.pointerType === 'touch') return;
      // 捕获到稳定的容器，按下和松开落在不同的图元上也能收到同一次点击。
      const surface = block.closest('.preview-panel') || block;
      surface.setPointerCapture(event.pointerId);
      pan = {
        id: event.pointerId, block, x: event.clientX, y: event.clientY, left: block.scrollLeft,
      };
    }
    function move(event) {
      if (event.pointerId !== pan?.id) return;
      const dx = event.clientX - pan.x;
      if (!dragged) {
        if (Math.hypot(dx, event.clientY - pan.y) < 5) return;
        dragged = true;
        if (pan.block.scrollWidth > pan.block.clientWidth) pan.block.dataset.panning = '';
      }
      if (pan.block.hasAttribute('data-panning')) pan.block.scrollLeft = pan.left - dx;
    }
    function finish(event) {
      if (event.pointerId !== pan?.id) return;
      delete pan.block.dataset.panning;
      pan = null;
    }
    function open(event) {
      if (event.defaultPrevented) return;
      if (event.type === 'keydown') {
        if (event.repeat || event.isComposing || !['Enter', ' '].includes(event.key)) return;
      } else if (event.button !== 0) return;
      const block = diagramTarget(event);
      if (!block || (event.type === 'keydown' && event.target !== block)) return;
      // 只拦截本次拖动产生的点击。旧选区可以在代码块失焦后保留。
      if (event.type === 'click' && event.detail && dragged) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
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
    const events = {
      pointerdown: start, pointermove: move, pointerup: finish, pointercancel: finish,
      lostpointercapture: finish, click: open, keydown: open,
    };
    for (const [name, handler] of Object.entries(events)) root.addEventListener(name, handler, true);
    return () => {
      for (const [name, handler] of Object.entries(events)) root.removeEventListener(name, handler, true);
      if (pan) delete pan.block.dataset.panning;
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
