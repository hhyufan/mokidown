import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createPreferenceStorage } from './preferenceStorage';

export const DEFAULT_SNAPSHOT_PREFS = Object.freeze({
  backdrop: 'vitality',
  customBackdropColor: '#4091ff',
  cardTheme: 'auto',
  padding: 40,
  radius: 14,
  shadow: true,
  windowStyle: 'moki',
  showFileName: true,
  showFileType: true,
  showLineNumbers: true,
  showIndentMarkers: false,
  trimIndent: true,
  showIndentRainbow: true,
  showWatermark: true,
  useAppBackground: false,
  cardWidth: 680,
  scale: 2,
});

export const DEFAULT_QUICK_SNAPSHOT_PREFS = Object.freeze({
  ...DEFAULT_SNAPSHOT_PREFS,
  quickAction: 'copy',
});

/** 筛选快照编辑器的长期偏好。 */
function pickStudioPrefs(source) {
  const picked = {};
  for (const key of Object.keys(DEFAULT_SNAPSHOT_PREFS)) {
    if (key in (source || {})) picked[key] = source[key];
  }
  return picked;
}

const useSnapshotStore = create(
  persist(
    (set) => ({
      open: false,
      payload: null,
      ...DEFAULT_SNAPSHOT_PREFS,
      quick: { ...DEFAULT_QUICK_SNAPSHOT_PREFS },

      /** 按快捷快照偏好开启工作台，复制源文档或选区信息，起始行从 1 计。 */
      openSnapshot: (payload) =>
        set((state) => ({
          ...pickStudioPrefs(state.quick),
          open: true,
          payload: {
            tabId: payload?.tabId,
            mode: payload?.mode === 'markdown' ? 'markdown' : 'code',
            content: String(payload?.content || ''),
            selectionHtml: String(payload?.selectionHtml || ''),
            language: String(payload?.language || 'plaintext'),
            fileName: String(payload?.fileName || ''),
            documentPath: String(payload?.documentPath || ''),
            startLine: Math.max(1, Number(payload?.startLine) || 1),
            isSelection: Boolean(payload?.isSelection),
          },
        })),

      /** 关闭工作台并释放快照内容，不改变快捷快照偏好。 */
      closeSnapshot: () => set({ open: false, payload: null }),

      /** 调整当前工作台的已知选项，忽略未声明的键。 */
      setPref: (key, value) =>
        set((state) => (key in DEFAULT_SNAPSHOT_PREFS ? { ...state, [key]: value } : state)),

      /** 恢复当前工作台的默认外观，保留打开状态和快照内容。 */
      resetPrefs: () => set(DEFAULT_SNAPSHOT_PREFS),

      /** 修改可持久化的快捷快照选项，下次打开工作台时生效。 */
      setQuickPref: (key, value) =>
        set((state) =>
          key in DEFAULT_QUICK_SNAPSHOT_PREFS
            ? { ...state, quick: { ...state.quick, [key]: value } }
            : state,
        ),

      /** 将快捷快照恢复为默认外观及复制操作。 */
      resetQuickPrefs: () => set((state) => ({ ...state, quick: { ...DEFAULT_QUICK_SNAPSHOT_PREFS } })),
    }),
    {
      name: 'mokidown-snapshot-prefs',
      storage: createPreferenceStorage(),
      /** 剔除当前临时快照内容。 */
      partialize: (state) => ({
        quick: state.quick,
      }),
      /** 把已保存偏好合并到默认配置。 */
      merge: (persisted, current) => {
        const source = persisted && typeof persisted === 'object' ? persisted : {};
        const quick = source.quick && typeof source.quick === 'object' ? source.quick : {};
        return {
          ...current,
          quick: {
            ...DEFAULT_QUICK_SNAPSHOT_PREFS,
            ...pickStudioPrefs(quick),
            quickAction: quick.quickAction === 'save' ? 'save' : 'copy',
            showIndentMarkers: quick.showIndentMarkers ?? quick.showWhitespace ?? DEFAULT_SNAPSHOT_PREFS.showIndentMarkers,
          },
        };
      },
    },
  ),
);

export default useSnapshotStore;
