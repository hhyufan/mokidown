import { useEffect, useState } from 'react';
import { watchMarkdownImage } from '@utils/markdownAssets';

/** 正文及浮层独立持有各自的图片地址，切换文档期间不会用旧图片覆盖新路径。 */
export function useMarkdownImage(address, documentPath) {
  const [image, setImage] = useState(null);
  useEffect(() => {
    if (!address) {
      setImage(null);
      return;
    }
    return watchMarkdownImage(address, documentPath, ({ src, original, objectUrl }) => {
      setImage({ address, documentPath, src, original, objectUrl });
    });
  }, [address, documentPath]);
  return image?.address === address && image?.documentPath === documentPath ? image : null;
}
