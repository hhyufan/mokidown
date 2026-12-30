import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ImagePreviewButton } from '@components/ui/ImageViewer';
import ImageCopyIcon from '@components/ui/ImageCopyIcon';
import { ExportOutlined } from '@components/ui/icons';
import { matchesHotkey } from '@hooks/useHotkeys';
import { isImeComposing } from '@utils/keyboard';
import { copyMarkdownImage } from './milkdownImageClipboard';

/** 正文图片与图表共用位图复制和打开标签的操作。独立阅读窗口没有标签栏。 */
export default function MarkdownImageActions({ address, documentPath, onOpenTab }) {
  const { t } = useTranslation();
  useEffect(() => {
    const copy = (event) => {
      if (
        isImeComposing(event) ||
        !matchesHotkey(event, 'editCopy') ||
        event.target.closest?.('input, textarea, [contenteditable="true"]')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      void copyMarkdownImage(address, documentPath);
    };
    document.addEventListener('keydown', copy, true);
    return () => document.removeEventListener('keydown', copy, true);
  }, [address, documentPath]);

  return (
    <>
      {onOpenTab && (
        <ImagePreviewButton label={t('media.openImageTab')} onClick={onOpenTab}>
          <ExportOutlined />
        </ImagePreviewButton>
      )}
      <ImagePreviewButton label={t('media.copyImage')} onClick={() => copyMarkdownImage(address, documentPath)}>
        <ImageCopyIcon />
      </ImagePreviewButton>
    </>
  );
}
