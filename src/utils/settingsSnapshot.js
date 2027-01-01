import { completionPreferences, applyCompletionPreferences } from '@/services/inlineCompletion';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';
import useEditorStore from '@store/useEditorStore';
import { normalizeMarkdownPairSettings } from '@utils/markdownPairs';
import { normalizeDefaultBackgroundTransparency } from '@utils/workspaceBackground';

import i18n from '../i18n';

/**
 * 规范化 minimap 配置结构，避免同步快照里混入运行时噪声字段。
 */
function sanitizeMinimap(minimap) {
  return { enabled: !!minimap?.enabled };
}

/** 采集可迁移的设置项，默认排除设备专属配置。配置文件目录和图床规则由各自的文件单独管理。 */
export function getLocalSettingsSnapshot({ includeDeviceLocal = false } = {}) {
  const config = useConfigStore.getState();
  const theme = useThemeStore.getState();
  const editor = useEditorStore.getState();
  const updatedAt = Math.max(
    Number(config.settingsUpdatedAt || 0),
    Number(theme.themeUpdatedAt || 0),
    Number(editor.uiStateUpdatedAt || 0),
  );

  const snapshot = {
    theme: theme.theme,
    language: config.language,
    fontSize: config.fontSize,
    previewFontSize: config.previewFontSize,
    fontFamily: config.fontFamily,
    lineHeight: config.lineHeight,
    previewLineHeight: config.previewLineHeight,
    previewZoomSync: config.previewZoomSync,
    markdownTaskCascade: config.markdownTaskCascade !== false,
    markdownFolding: config.markdownFolding !== false,
    mermaid: { ...config.mermaid },
    openLinksInEditor: config.openLinksInEditor === true,
    ...normalizeMarkdownPairSettings(config),
    insertSpaces: config.insertSpaces !== false,
    renderWhitespaceEnabled: config.renderWhitespaceEnabled !== false,
    indentRainbowEnabled: config.indentRainbowEnabled !== false,
    indentRainbowStyle: config.indentRainbowStyle || 'surface',
    gitChangesMarkdownOnly: config.gitChangesMarkdownOnly !== false,
    tabSize: config.tabSize,
    wordWrap: config.wordWrap,
    lineNumbers: config.lineNumbers,
    minimap: sanitizeMinimap(config.minimap),
    autoSave: config.autoSave,
    mokiDisplay: config.mokiDisplay,
    editorState: {
      sidebarVisible: editor.sidebarVisible,
      sidebarView: editor.sidebarView,
      sidebarWidth: editor.sidebarWidth,
      sidebarMinWidth: editor.sidebarMinWidth,
      viewMode: editor.viewMode,
      splitRatio: editor.splitRatio,
      toolbarVisible: editor.toolbarVisible,
      imageToolbarVisible: editor.imageToolbarVisible,
    },

    updatedAt,
  };
  if (includeDeviceLocal) {
    snapshot.inlineCompletion = completionPreferences();
    snapshot.workspacePath = config.workspacePath;
    snapshot.gitExecutablePath = config.gitExecutablePath || '';
    snapshot.associatedOpenMode = config.associatedOpenMode;
    snapshot.externalFileDrag = config.externalFileDrag;
    snapshot.useMokiFileDialog = config.useMokiFileDialog !== false;
    snapshot.htmlPreviewPort = config.htmlPreviewPort ?? 0;
    snapshot.htmlPreviewLiveReload = config.htmlPreviewLiveReload !== false;
    snapshot.imageDefaultDir = config.imageDefaultDir || '';
    snapshot.backgroundImage = config.backgroundImage || '';
    snapshot.backgroundImageName = config.backgroundImageName || '';
    snapshot.backgroundEnabled = config.backgroundEnabled === true;
    snapshot.defaultBackgroundEnabled = config.defaultBackgroundEnabled === true;
    snapshot.defaultBackgroundTransparency = { ...config.defaultBackgroundTransparency };
    snapshot.backgroundTransparency = { ...config.backgroundTransparency };
    snapshot.hotkeys = { ...config.hotkeys };
    snapshot.restoreLastSession = config.restoreLastSession !== false;
    snapshot.startupAnimation = config.startupAnimation !== false;
    // settingsDocumentDirectory 与 imageUploadRule 分别由配置目录和
    // image-host.jsonc 管理，写入快照会自指或覆盖独立文件，因此不包含。
  }
  return snapshot;
}

/**
 * 把外部设置快照应用到本地各个 store。
 *
 * 仅回放允许同步的设置字段，不触碰标签页、文件列表等纯本地运行态。
 */
export function applySettingsSnapshot(snapshot = {}, { includeDeviceLocal = true } = {}) {
  if (includeDeviceLocal && snapshot.inlineCompletion) applyCompletionPreferences(snapshot.inlineCompletion);
  const updatedAt = Number(snapshot.updatedAt || Date.now());
  useThemeStore.getState().setTheme(snapshot.theme || 'light', { updatedAt });
  const language = snapshot.language ?? 'en';
  const fontSize = snapshot.fontSize ?? 14;
  const lineHeight = snapshot.lineHeight ?? 24;
  useConfigStore.getState().loadConfig(
    {
      language,
      fontSize,
      previewFontSize: snapshot.previewFontSize ?? fontSize,
      fontFamily: snapshot.fontFamily || 'JetBrains Mono',
      lineHeight,
      previewLineHeight: snapshot.previewLineHeight ?? lineHeight,
      previewZoomSync: snapshot.previewZoomSync ?? true,
      markdownTaskCascade:
        snapshot.markdownTaskCascade === undefined
          ? useConfigStore.getState().markdownTaskCascade !== false
          : snapshot.markdownTaskCascade !== false,
      markdownFolding:
        snapshot.markdownFolding ?? useConfigStore.getState().markdownFolding ?? true,
      ...(snapshot.mermaid === undefined ? {} : { mermaid: snapshot.mermaid }),
      openLinksInEditor:
        typeof snapshot.openLinksInEditor === 'boolean'
          ? snapshot.openLinksInEditor
          : useConfigStore.getState().openLinksInEditor === true,
      ...normalizeMarkdownPairSettings(snapshot, useConfigStore.getState()),
      insertSpaces:
        snapshot.insertSpaces !== undefined
          ? snapshot.insertSpaces !== false
          : useConfigStore.getState().insertSpaces !== false,
      renderWhitespaceEnabled:
        snapshot.renderWhitespaceEnabled !== undefined
          ? snapshot.renderWhitespaceEnabled !== false
          : useConfigStore.getState().renderWhitespaceEnabled !== false,
      indentRainbowEnabled:
        snapshot.indentRainbowEnabled !== undefined
          ? snapshot.indentRainbowEnabled !== false
          : useConfigStore.getState().indentRainbowEnabled !== false,
      indentRainbowStyle:
        snapshot.indentRainbowStyle || useConfigStore.getState().indentRainbowStyle || 'surface',
      gitChangesMarkdownOnly:
        snapshot.gitChangesMarkdownOnly !== undefined
          ? snapshot.gitChangesMarkdownOnly !== false
          : useConfigStore.getState().gitChangesMarkdownOnly !== false,
      tabSize: snapshot.tabSize ?? 2,
      wordWrap: snapshot.wordWrap ?? true,
      lineNumbers: snapshot.lineNumbers ?? true,
      minimap: sanitizeMinimap(snapshot.minimap),
      autoSave: snapshot.autoSave ?? true,
      mokiDisplay:
        snapshot.mokiDisplay === 'companion'
          ? 'welcome'
          : ['welcome', 'hidden'].includes(snapshot.mokiDisplay)
            ? snapshot.mokiDisplay
            : useConfigStore.getState().mokiDisplay,

      workspacePath: includeDeviceLocal
        ? (snapshot.workspacePath ?? useConfigStore.getState().workspacePath ?? '')
        : (useConfigStore.getState().workspacePath ?? ''),
      associatedOpenMode:
        includeDeviceLocal && snapshot.associatedOpenMode !== undefined
          ? snapshot.associatedOpenMode === 'reader'
            ? 'reader'
            : 'editor'
          : useConfigStore.getState().associatedOpenMode,
      externalFileDrag:
        includeDeviceLocal && ['reader', 'explorer'].includes(snapshot.externalFileDrag)
          ? snapshot.externalFileDrag
          : useConfigStore.getState().externalFileDrag,
      useMokiFileDialog:
        includeDeviceLocal && typeof snapshot.useMokiFileDialog === 'boolean'
          ? snapshot.useMokiFileDialog
          : useConfigStore.getState().useMokiFileDialog,
      htmlPreviewPort:
        includeDeviceLocal &&
        Number.isInteger(snapshot.htmlPreviewPort) &&
        snapshot.htmlPreviewPort >= 0 &&
        snapshot.htmlPreviewPort <= 65535
          ? snapshot.htmlPreviewPort
          : (useConfigStore.getState().htmlPreviewPort ?? 0),
      ...(includeDeviceLocal
        ? {
            ...(typeof snapshot.restoreLastSession === 'boolean'
              ? { restoreLastSession: snapshot.restoreLastSession }
              : {}),
            ...(typeof snapshot.startupAnimation === 'boolean'
              ? { startupAnimation: snapshot.startupAnimation }
              : {}),
            ...(snapshot.htmlPreviewLiveReload !== undefined
              ? { htmlPreviewLiveReload: snapshot.htmlPreviewLiveReload !== false }
              : {}),
            ...(typeof snapshot.gitExecutablePath === 'string'
              ? { gitExecutablePath: snapshot.gitExecutablePath }
              : {}),
            ...(typeof snapshot.imageDefaultDir === 'string'
              ? { imageDefaultDir: snapshot.imageDefaultDir }
              : {}),
            ...(typeof snapshot.backgroundImage === 'string'
              ? { backgroundImage: snapshot.backgroundImage }
              : {}),
            ...(typeof snapshot.backgroundImageName === 'string'
              ? { backgroundImageName: snapshot.backgroundImageName }
              : {}),
            ...(typeof snapshot.backgroundEnabled === 'boolean'
              ? { backgroundEnabled: snapshot.backgroundEnabled }
              : {}),
            ...(typeof snapshot.defaultBackgroundEnabled === 'boolean' ||
            typeof snapshot.backgroundImage === 'string'
              ? { defaultBackgroundEnabled: snapshot.defaultBackgroundEnabled === true }
              : {}),
            ...(Object.hasOwn(snapshot, 'defaultBackgroundTransparency')
              ? {
                  defaultBackgroundTransparency: normalizeDefaultBackgroundTransparency(
                    snapshot.defaultBackgroundTransparency,
                  ),
                }
              : {}),
            ...(snapshot.backgroundTransparency &&
            typeof snapshot.backgroundTransparency === 'object'
              ? {
                  backgroundTransparency: {
                    dark: Number(snapshot.backgroundTransparency.dark) || 0,
                    light: Number(snapshot.backgroundTransparency.light) || 0,
                  },
                }
              : {}),
            ...(snapshot.hotkeys && typeof snapshot.hotkeys === 'object'
              ? { hotkeys: snapshot.hotkeys }
              : {}),
          }
        : {}),
    },
    { updatedAt },
  );
  i18n.changeLanguage(language === 'zh' ? 'zh' : 'en');
  useEditorStore.getState().applyLayoutSnapshot(snapshot.editorState || {}, { updatedAt });
}

/**
 * 构造导出到文件时使用的设置载荷。
 */
export function buildSettingsExportPayload() {
  return {
    type: 'mokidown-settings',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: getLocalSettingsSnapshot({ includeDeviceLocal: true }),
  };
}

/**
 * 解析导入的设置文本，兼容“整包对象”与“纯 settings 对象”两种格式。
 */
export function parseSettingsImportPayload(rawText) {
  const parsed = JSON.parse(rawText);
  const settings =
    parsed?.settings && typeof parsed.settings === 'object' ? parsed.settings : parsed;
  if (!settings || typeof settings !== 'object') {
    throw new Error('Invalid settings payload');
  }
  return settings;
}
