import { cn } from '@utils/classNames';

/** 按视口、平台和背景设置组合工作区样式，安排侧栏、编辑区、控制台及拖放浮层的位置。 */
export default function WorkspaceLayout({
  viewport,
  hasBackground,
  onMouseDown,
  sidebar,
  titleBar,
  tabBar,
  content,
  consolePanel,
  footer,
  dragOverlay,
}) {
  const { isMobileLayout, isAndroid, isPortrait } = viewport;
  return (
    <div
      onMouseDown={onMouseDown}
      className={cn(
        'app',
        hasBackground && 'app--background',
        isMobileLayout && 'app--mobile',
        isAndroid && 'app--android',
        isPortrait && 'app--portrait',
      )}
    >
      {sidebar}
      <div className="app__main">
        {titleBar}
        {tabBar}
        {content}
        {consolePanel}
        {footer}
      </div>
      {dragOverlay}
    </div>
  );
}
