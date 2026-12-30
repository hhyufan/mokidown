import { Image } from '@components/ui';
import { useMarkdownImage } from '@hooks/useMarkdownImage';

/** 根据文档位置解析插件图片。 */
export default function ResolvedImage({ src, alt, documentPath }) {
  const direct = /^(?:data:image\/|https?:\/\/|blob:)/i.test(src || '');
  const asset = useMarkdownImage(direct ? null : src, documentPath);
  const resolved = direct ? src : asset?.src;

  if (!src) return null;
  if (!resolved) return <div className="plugin-ui-view__pending-media" aria-hidden="true" />;
  return <Image src={resolved} alt={alt || ''} />;
}
