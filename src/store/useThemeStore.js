/** @file 维护亮暗主题、主题修改时间和本地偏好，并同步到文档根节点。 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** 共享当前主题。设置时同步写入文档根节点的 data-theme，使全局样式立即生效。 */
const useThemeStore = create(
  persist(
    (set, get) => ({
      theme: 'light',
      themeUpdatedAt: 0,

      /**
       * 应用指定主题并记录变更时间。
       * @param {'light'|'dark'} theme 目标主题。
       * @param {{updatedAt?:number}} [meta] 同步配置时可沿用来源的毫秒时间戳，缺省时使用当前时间。
       */
      setTheme: (theme, meta = {}) => {
        document.documentElement.dataset.theme = theme;
        set({
          theme,
          themeUpdatedAt: meta.updatedAt ?? Date.now(),
        });
      },

      /** 切换亮暗主题，并将变更时间更新为当前时间。 */
      toggleTheme: () => {
        const next = get().theme === 'dark' ? 'light' : 'dark';
        document.documentElement.dataset.theme = next;
        set({
          theme: next,
          themeUpdatedAt: Date.now(),
        });
      },

      /** 启动时优先读取已保存的主题，缺失时采用当前系统配色偏好。初始化保留已有变更时间。 */
      initTheme: () => {
        const persisted = localStorage.getItem('mokidown-theme');
        const savedTheme = persisted ? JSON.parse(persisted)?.state?.theme : null;
        const initial = savedTheme || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
        document.documentElement.dataset.theme = initial;
        set((state) => ({
          theme: initial,
          themeUpdatedAt: state.themeUpdatedAt || 0,
        }));
      },
    }),
    {
      name: 'mokidown-theme',
      // store 回填完成后立即把持久化主题应用到 DOM，避免首屏闪烁。
      /** 偏好恢复后同步当前主题。 */
      onRehydrateStorage: () => (state) => {
        if (state?.theme) {
          document.documentElement.dataset.theme = state.theme;
        }
      },
    }
  )
);

export default useThemeStore;
