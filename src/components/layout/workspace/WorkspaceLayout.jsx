import { cn } from '@utils/classNames';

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
