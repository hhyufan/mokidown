import { useState } from 'react';
import HtmlPreview from './HtmlPreview';

/** 为 HTML 代码片段分配稳定的同目录预览路径，让相对资源沿用所在文档的目录。 */
export default function HtmlCodePreview({ source, filePath }) {
  const [fileName] = useState(() => `html-snippet-${crypto.randomUUID().slice(0, 8)}.html`);
  const separator = Math.max(filePath?.lastIndexOf('/') ?? -1, filePath?.lastIndexOf('\\') ?? -1);
  const previewPath = separator < 0 ? fileName : `${filePath.slice(0, separator + 1)}${fileName}`;
  return <HtmlPreview source={source} filePath={previewPath} compact />;
}
