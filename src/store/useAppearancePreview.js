import { create } from 'zustand';
import useThemeStore from './useThemeStore';

// 演示只作用于界面，不能触发持久化主题、系统窗口和插件的订阅。
export const useAppearancePreview = create(() => ({ theme: null, settingsPage: null, background: null }));

/** 取得画面当前显示的配色，保存配置和通知其他窗口时仍使用原主题。 */
export function useDisplayTheme() {
  const saved = useThemeStore((state) => state.theme);
  const preview = useAppearancePreview((state) => state.theme);
  return preview ?? saved;
}
