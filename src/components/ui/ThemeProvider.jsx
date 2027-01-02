/** @file 把当前主题和用户外观设置同步到组件库及挂载到页面根部的浮层。 */

import { useLayoutEffect } from 'react';
import { useDisplayTheme } from '@store/useAppearancePreview';
import useConfigStore from '@store/useConfigStore';
import { DEFAULT_BACKGROUND_TRANSPARENCY } from '@utils/workspaceBackground';
import { getBackgroundTransparency } from '@utils/backgroundImage';
import './components.scss';

/**
 * 在应用入口挂载一次。布局阶段更新文档根节点的装饰边框属性和背景不透明度，
 * 使挂载到 body 的浮层也能继承相同配置。卸载时移除本组件写入的值。
 * @param {Object} props 宿主入口属性。
 * @param {import('react').ReactNode} props.children 使用组件库样式的应用内容。
 */
export default function ThemeProvider({ children }) {
  const theme = useDisplayTheme();
  const borders = useConfigStore((s) => s.componentBorders === true);
  const transparency = useConfigStore(
    (s) => s.defaultBackgroundTransparency ?? DEFAULT_BACKGROUND_TRANSPARENCY,
  );

  // 传送到 body 的浮层也要继承同一组主题变量。
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute('data-hide-decorative-borders', !borders);
    const opacity = 100 - getBackgroundTransparency(transparency, theme);
    root.style.setProperty('--moki-default-background-opacity', opacity + '%');
    return () => {
      root.removeAttribute('data-hide-decorative-borders');
      root.style.removeProperty('--moki-default-background-opacity');
    };
  }, [borders, transparency, theme]);

  return <div className="moki-ui-app">{children}</div>;
}
