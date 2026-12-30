import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImagePreviewButton, ImagePreviewSplitButton } from '@components/ui/ImageViewer';
import ImageCopyIcon from '@components/ui/ImageCopyIcon';
import FileTypeIcon from '@components/ui/FileTypeIcon';
import { ExportOutlined, LinkOutlined } from '@components/ui/icons';
import { matchesHotkey } from '@hooks/useHotkeys';
import { isImeComposing } from '@utils/keyboard';
import { copyMarkdownImage } from './milkdownImageClipboard';

/** 正文图片与图表共用同一个复制选项，快捷键和主按钮始终执行相同的操作。 */
export default function MarkdownImageActions({ address, documentPath, svgMarkup, onOpenTab }) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState('image');
  const options = [
    { key: 'image', label: t('media.image'), action: t('media.copyImage'), icon: <ImageCopyIcon /> },
  ];
  if (svgMarkup || /^(?:data:image\/svg\+xml[;,]|[^?#]+\.svg(?:[?#]|$))/i.test(address)) {
    options.push({
      key: 'svg',
      label: 'SVG',
      action: t('media.copySvg'),
      icon: <FileTypeIcon fileName="image.svg" monochrome size={18} />,
    });
  }
  if (address && !/^blob:/i.test(address)) {
    options.push({
      key: 'link',
      label: t('media.imageLink'),
      action: t('media.copyImageLink'),
      icon: <LinkOutlined aria-hidden="true" />,
    });
  }
  const format = options.some(({ key }) => key === selected) ? selected : 'image';
  /** 按当前选项复制图片内容。 */
  const copyCurrent = useCallback(
    () => copyMarkdownImage(address, documentPath, { format, svgMarkup }),
    [address, documentPath, format, svgMarkup],
  );
  useEffect(() => {
    /** 执行指定格式的图片复制。 */
    const copy = (event) => {
      if (
        isImeComposing(event) ||
        !matchesHotkey(event, 'editCopy') ||
        event.target.closest?.('input, textarea, [contenteditable="true"]')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      void copyCurrent();
    };
    document.addEventListener('keydown', copy, true);
    return () => document.removeEventListener('keydown', copy, true);
  }, [copyCurrent]);

  return (
    <>
      {onOpenTab && (
        <ImagePreviewButton label={t('media.openImageTab')} onClick={onOpenTab}>
          <ExportOutlined />
        </ImagePreviewButton>
      )}
      <ImagePreviewSplitButton
        label={t('media.copyFormat')}
        options={options}
        value={format}
        onChange={setSelected}
        onClick={copyCurrent}
      />
    </>
  );
}
