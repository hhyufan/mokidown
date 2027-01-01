/** @file 维护编辑器、预览和外观偏好，区分本机配置与需要跨设备同步的设置。 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { readInitialLanguage } from '@/i18n/language';
import { DEFAULT_HOTKEYS, HOTKEY_ACTION_MAP, conflictingHotkey, resolveHotkeys } from '@/configs/hotkeys';
import { validateKeybinding } from '@utils/keybinding';
import { normalizeMarkdownPairSettings } from '@utils/markdownPairs';
import { DEFAULT_NOTE_MARKS, normalizeNoteMarks } from '@utils/noteMarks';
import { DEFAULT_MERMAID_PREFERENCES, normalizeMermaidPreferences } from '@utils/mermaidPreferences';
import {
  DEFAULT_BACKGROUND_TRANSPARENCY,
  normalizeDefaultBackgroundTransparency,
} from '@utils/workspaceBackground';

/** 本机选项的变更只更新 configUpdatedAt，不推进用于设置同步的 settingsUpdatedAt。 */
const DEVICE_LOCAL_CONFIG_KEYS = new Set([
  'workspacePath',
  'gitExecutablePath',
  'settingsDocumentDirectory',
  'imageDefaultDir',
  'imageUploadRule',
  'htmlPreviewPort',
  'htmlPreviewLiveReload',
  'associatedOpenMode',
  'backgroundImage',
  'backgroundImageName',
  'backgroundEnabled',
  'defaultBackgroundEnabled',
  'defaultBackgroundTransparency',
  'backgroundTransparency',
  'componentBorders',
  // 键位取决于本机键盘布局与外接键盘，跨设备同步会把别人机器上的手感带过来。
  'hotkeys',
  'restoreLastSession',
  'startupAnimation',
]);
const initialLanguage = readInitialLanguage();

// 旧版沿用了 Milkdown 的 Mod-E 行内代码快捷键。
const LEGACY_INLINE_CODE_SHORTCUTS = new Set(['Ctrl+KeyE', 'Meta+KeyE']);

/**
 * 回放配置时将旧版行内代码快捷键迁移到当前默认值，保留其他键位。
 * @param {Object} hotkeys 补齐默认动作后的快捷键表。
 * @returns {Object} 迁移后的副本。
 */
function migrateLegacyHotkeys(hotkeys) {
  const next = { ...hotkeys };
  if (LEGACY_INLINE_CODE_SHORTCUTS.has(next.markdownInlineCode)) {
    next.markdownInlineCode = DEFAULT_HOTKEYS.markdownInlineCode;
  }
  return next;
}

/** 重置或导入键位后清空系统占用检测缓存，清理失败时只记录警告。 */
async function invalidateHotkeyProbeCache() {
  try {
    const { clearHotkeyProbeCache } = await import('@utils/hotkeyProbe');
    clearHotkeyProbeCache();
  } catch (error) {
    console.warn('[useConfigStore] Failed to clear hotkey probe cache:', error);
  }
}

/**
 * 统一读写用户偏好并持久化到 mokidown-config。
 * 单项设置、快捷键修改和批量导入使用各自的校验与时间戳规则。
 */
const useConfigStore = create(
  persist(
    (set) => ({
      language: initialLanguage,
      fontSize: 14,
      previewFontSize: 14,
      fontFamily: 'JetBrains Mono',
      lineHeight: 24,
      previewLineHeight: 24,
      previewZoomSync: true,
      htmlPreviewPort: 0,
      htmlPreviewLiveReload: true,
      openLinksInEditor: false,
      markdownTaskCascade: true,
      markdownFolding: true,
      mermaid: DEFAULT_MERMAID_PREFERENCES,
      ...normalizeMarkdownPairSettings(),
      indentRainbowEnabled: true,
      renderWhitespaceEnabled: true,
      insertSpaces: true,
      indentRainbowStyle: 'surface',
      tabSize: 2,
      wordWrap: true,
      lineNumbers: true,
      minimap: { enabled: false },
      backgroundImage: '',
      backgroundImageName: '',
      backgroundEnabled: false,
      defaultBackgroundEnabled: false,
      defaultBackgroundTransparency: DEFAULT_BACKGROUND_TRANSPARENCY,
      backgroundTransparency: { dark: 80, light: 80 },
      componentBorders: false,
      mokiDisplay: 'welcome',
      // 自动保存开关，实际写入时机由文件管理逻辑决定。
      autoSave: true,
      // 启动时是否恢复上次打开的标签与视图状态。
      restoreLastSession: true,
      startupAnimation: true,
      workspacePath: '',
      gitExecutablePath: '',
      settingsDocumentDirectory: '',
      imageDefaultDir: '',
      imageUploadRule: '',
      // 变动列表默认只显示 Markdown；面板上的按钮是临时状态。
      gitChangesMarkdownOnly: true,
      associatedOpenMode: 'editor',
      externalFileDrag: 'explorer',
      useMokiFileDialog: true,
      noteMarks: DEFAULT_NOTE_MARKS.map((mark) => ({ ...mark })),

      hotkeys: { ...DEFAULT_HOTKEYS },
      configUpdatedAt: 0,
      settingsUpdatedAt: 0,

      /**
       * 更新单个配置项。写入 Mermaid 偏好时会先归一化，快捷键应通过 setHotkey 校验。
       * @param {string} key 配置字段名。
       * @param {unknown} value 与字段类型相符的新值。
       * @param {{updatedAt?:number}} [meta] 可指定来源的毫秒时间戳，默认使用当前时间。
       */
      setConfig: (key, value, meta = {}) =>
        set((state) => ({
          ...state,
          [key]: key === 'mermaid' ? normalizeMermaidPreferences(value) : value,
          configUpdatedAt: meta.updatedAt ?? Date.now(),
          settingsUpdatedAt: DEVICE_LOCAL_CONFIG_KEYS.has(key)
            ? state.settingsUpdatedAt
            : (meta.updatedAt ?? Date.now()),
        })),
      /**
       * 修改单个本机快捷键。动作未知、键位非法或存在冲突时保持原配置。
       * @param {string} actionId 快捷键动作标识。
       * @param {string} keybinding 规范化键位，空字符串表示禁用。
       * @param {{updatedAt?:number}} [meta] 可指定本机配置变更的毫秒时间戳。
       * @returns {{ok:boolean,reason?:string,conflictWith?:string}} 是否成功，失败时附原因，冲突时附对方动作标识。
       */
      setHotkey: (actionId, keybinding, meta = {}) => {
        let result = { ok: true };
        set((state) => {
          const current = resolveHotkeys(state.hotkeys);
          if (!(actionId in current)) {
            result = { ok: false, reason: 'unknownAction' };
            return state;
          }
          if (keybinding !== '') {
            const validation = validateKeybinding(keybinding, HOTKEY_ACTION_MAP.get(actionId));
            if (!validation.ok) {
              result = { ok: false, reason: validation.reason };
              return state;
            }
          }
          const next = { ...current, [actionId]: keybinding };
          if (keybinding !== '') {
            const clash = conflictingHotkey(next, actionId, keybinding);
            if (clash) {
              result = { ok: false, reason: 'conflict', conflictWith: clash };
              return state;
            }
          }
          return {
            ...state,
            hotkeys: next,
            configUpdatedAt: meta.updatedAt ?? Date.now(),
            settingsUpdatedAt: state.settingsUpdatedAt,
          };
        });
        return result;
      },
      /** 恢复所有默认快捷键并清空占用检测缓存，保留跨设备设置的更新时间。 */
      resetHotkeys: () => {
        // 键位全部回退后，之前问到的系统占用结论同样不再适用。
        void invalidateHotkeyProbeCache();
        set((state) => ({
          ...state,
          hotkeys: { ...DEFAULT_HOTKEYS },
          configUpdatedAt: Date.now(),
          settingsUpdatedAt: state.settingsUpdatedAt,
        }));
      },

      /**
       * 将配置快照合并到当前状态。导入的薄涂标记、Mermaid 偏好和快捷键分别归一化。
       * 仅当快照包含非本机字段时才更新设置同步时间。
       * @param {Object} config 待覆盖的配置字段，未提供的字段沿用现有值。
       * @param {{updatedAt?:number}} [meta] 可指定来源的毫秒时间戳，省略时保留已有的 configUpdatedAt。
       */
      loadConfig: (config, meta = {}) => {
        // 即使快捷键表为空，也需要刷新系统占用检测结果。
        const hasHotkeys = Boolean(config && 'hotkeys' in config);
        if (hasHotkeys) void invalidateHotkeyProbeCache();
        set((state) => ({
          ...state,
          ...config,
          ...(config && 'noteMarks' in config
            ? { noteMarks: normalizeNoteMarks(config.noteMarks) }
            : {}),
          ...(config && 'mermaid' in config
            ? { mermaid: normalizeMermaidPreferences(config.mermaid) }
            : {}),
          ...(hasHotkeys
            ? { hotkeys: migrateLegacyHotkeys(resolveHotkeys(config.hotkeys)) }
            : {}),
          configUpdatedAt: meta.updatedAt ?? state.configUpdatedAt ?? Date.now(),
          settingsUpdatedAt: Object.keys(config || {}).some(
            (key) => !DEVICE_LOCAL_CONFIG_KEYS.has(key),
          )
            ? (meta.updatedAt ?? Date.now())
            : state.settingsUpdatedAt,
        }));
      },
    }),
    {
      name: 'mokidown-config',
      /**
       * 从本地存储恢复配置时过滤旧字段，迁移已下线的外观选项并补齐默认值。
       * @param {Object} persisted 旧版或当前版本的持久化数据。
       * @param {Object} current 包含默认配置和操作方法的当前状态。
       * @returns {Object} 本次启动使用的合并结果。
       */
      merge: (persisted, current) => {
        const merged = {
          ...current,
          ...Object.fromEntries(Object.entries(persisted || {}).filter(([key]) => key in current)),
        };

        if (merged.mokiDisplay === 'companion') merged.mokiDisplay = 'welcome';
        delete merged.mokiSize;
        delete merged.mokiCollapsed;
        // 周边轻动效开关已下线：飘散动画改为常驻并遵从系统偏好，旧配置里的键直接清掉。
        delete merged.mokiMotion;
        // 键位表补齐缺失动作、剔除已下线的动作 id：旧版本遗留的数据不该让
        // “未绑定”或幽灵动作进入设置界面。
        merged.hotkeys = resolveHotkeys(persisted?.hotkeys);
        merged.defaultBackgroundTransparency = normalizeDefaultBackgroundTransparency(
          persisted?.defaultBackgroundTransparency,
        );
        merged.associatedOpenMode = merged.associatedOpenMode === 'reader' ? 'reader' : 'editor';
        merged.mermaid = normalizeMermaidPreferences(merged.mermaid);
        Object.assign(merged, normalizeMarkdownPairSettings(persisted || {}, current));
        return merged;
      },
    },
  ),
);

export default useConfigStore;
