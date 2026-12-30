import { useRef } from 'react';
import usePreviewFrame from '@hooks/usePreviewFrame';

/** 按需打开内置插件文档，在启用背景时让文档与宿主共享壁纸和透明度。 */
export default function PluginDocsPage({ title }) {
  const frameRef = useRef(null);
  const { syncFrameTheme, wallpaperProps, editorTheme, wallpaperEnabled } = usePreviewFrame(frameRef, {
    selfStyled: true,
  });
  const url = new URL(`${import.meta.env.BASE_URL}docs/plugins/index.html`, document.baseURI);
  return (
    <div className="editor-content__builtin-html preview-wallpaper" {...wallpaperProps}>
      <iframe
        ref={frameRef}
        data-moki-docs={editorTheme}
        data-wallpaper={wallpaperEnabled || undefined}
        onLoad={syncFrameTheme}
        className="editor-content__builtin-html__frame"
        title={title}
        src={url.href}
        sandbox="allow-scripts allow-same-origin allow-downloads"
      />
    </div>
  );
}
