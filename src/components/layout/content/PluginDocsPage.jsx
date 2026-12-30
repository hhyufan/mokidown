import { useRef } from 'react';
import usePreviewFrame from '@hooks/usePreviewFrame';
import useConfigStore from '@store/useConfigStore';
import { hasWorkspaceBackground } from '@utils/workspaceBackground';

/** 按需打开内置插件文档，在启用背景时让文档与宿主共享壁纸和透明度。 */
export default function PluginDocsPage({ title }) {
  const backgroundOn = useConfigStore(hasWorkspaceBackground);
  const frameRef = useRef(null);
  const { syncFrameTheme, wallpaperProps } = usePreviewFrame(frameRef, { transparent: true });
  const url = new URL(`${import.meta.env.BASE_URL}docs/plugins/index.html`, document.baseURI);
  if (backgroundOn) url.searchParams.set('transparent', '1');
  return (
    <div className="editor-content__builtin-html preview-wallpaper" {...wallpaperProps}>
      <iframe
        ref={frameRef}
        onLoad={syncFrameTheme}
        className="editor-content__builtin-html__frame"
        title={title}
        src={url.href}
        sandbox="allow-scripts allow-same-origin allow-downloads"
      />
    </div>
  );
}
