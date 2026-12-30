import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import useConfigStore from '@store/useConfigStore';
import useEditorStore from '@store/useEditorStore';
import useThemeStore from '@store/useThemeStore';
import { normalizeMarkdownPairs } from './markdownPairs';
import { DEFAULT_MERMAID_PREFERENCES } from './mermaidPreferences';
import { applySettingsSnapshot, getLocalSettingsSnapshot } from './settingsSnapshot';

const DEVICE_LOCAL_STATE = {
  workspacePath: 'C:\\workspaces\\local-notes',
  restoreLastSession: true,
};

/** 恢复各设置仓库的默认状态以隔离快照用例。 */
function resetSettingsStores() {
  useConfigStore.setState({
    language: 'en',
    fontSize: 14,
    previewFontSize: 14,
    fontFamily: 'JetBrains Mono',
    lineHeight: 24,
    previewLineHeight: 24,
    previewZoomSync: true,
    mermaid: DEFAULT_MERMAID_PREFERENCES,
    markdownSmartPairsEnabled: true,
    markdownSmartPairs: normalizeMarkdownPairs(),
    tabSize: 2,
    wordWrap: true,
    lineNumbers: true,
    minimap: { enabled: false },
    autoSave: true,
    mokiDisplay: 'welcome',
    mokiMotion: true,
    ...DEVICE_LOCAL_STATE,
    configUpdatedAt: 100,
    settingsUpdatedAt: 100,
  });
  useThemeStore.setState({ theme: 'light', themeUpdatedAt: 0 });
  useEditorStore.setState({
    sidebarVisible: true,
    sidebarView: 'explorer',
    viewMode: 'edit',
    toolbarVisible: true,
    uiStateUpdatedAt: 0,
  });
}

describe('device-local settings isolation', () => {
  beforeEach(() => {
    resetSettingsStores();
  });

  afterAll(() => {
    resetSettingsStores();
  });

  it.each([
    ['workspacePath', 'D:\\private-workspace'],
  ])('does not advance the settings timestamp when %s changes', (key, value) => {
    useConfigStore.getState().setConfig(key, value, { updatedAt: 5_000 });

    const config = useConfigStore.getState();
    expect(config[key]).toBe(value);
    expect(config.configUpdatedAt).toBe(5_000);
    expect(config.settingsUpdatedAt).toBe(100);
    expect(getLocalSettingsSnapshot().updatedAt).toBe(100);
  });

  it('keeps the settings timestamp stable when a batch contains only device-local keys', () => {
    useConfigStore.getState().loadConfig(
      {
        workspacePath: 'E:\\batch-workspace',
      },
      { updatedAt: 8_000 },
    );

    const config = useConfigStore.getState();
    expect(config.configUpdatedAt).toBe(8_000);
    expect(config.settingsUpdatedAt).toBe(100);
    expect(getLocalSettingsSnapshot().updatedAt).toBe(100);
  });

  it('omits all device-local settings from the settings snapshot', () => {
    const snapshot = getLocalSettingsSnapshot();

    expect(snapshot).not.toHaveProperty('workspacePath');
    expect(snapshot).not.toHaveProperty('mokiCollapsed');
    expect(snapshot).toMatchObject({
      language: 'en',
      fontSize: 14,
      updatedAt: 100,
    });
  });

  it('includes startup animation in local settings only', () => {
    applySettingsSnapshot({ startupAnimation: false });
    expect(getLocalSettingsSnapshot({ includeDeviceLocal: true }).startupAnimation).toBe(false);
    expect(getLocalSettingsSnapshot()).not.toHaveProperty('startupAnimation');
    applySettingsSnapshot({ startupAnimation: true }, { includeDeviceLocal: false });
    expect(useConfigStore.getState().startupAnimation).toBe(false);
  });

  it('恢复上次会话只接受本机快照中的布尔开关，旧快照和跨设备设置不重置它', () => {
    applySettingsSnapshot({ restoreLastSession: false });
    expect(getLocalSettingsSnapshot({ includeDeviceLocal: true }).restoreLastSession).toBe(false);
    expect(getLocalSettingsSnapshot()).not.toHaveProperty('restoreLastSession');
    applySettingsSnapshot({ restoreLastSession: true }, { includeDeviceLocal: false });
    applySettingsSnapshot({});
    applySettingsSnapshot({ restoreLastSession: 'true' });
    expect(useConfigStore.getState().restoreLastSession).toBe(false);
    applySettingsSnapshot({ restoreLastSession: true });
    expect(useConfigStore.getState().restoreLastSession).toBe(true);
  });

  it('round-trips Mermaid settings and preserves them when importing an older snapshot', () => {
    const mermaid = { drawingStyle: 'risograph', palette: 'nord-light', fallbackTheme: 'dark', backdrop: 'dots' };
    applySettingsSnapshot({ mermaid });
    expect(getLocalSettingsSnapshot().mermaid).toEqual(mermaid);
    applySettingsSnapshot({ fontSize: 16 });
    expect(getLocalSettingsSnapshot().mermaid).toEqual(mermaid);
    applySettingsSnapshot({ mermaid: { palette: 'unknown' } });
    expect(getLocalSettingsSnapshot().mermaid).toEqual(DEFAULT_MERMAID_PREFERENCES);
  });

  it('migrates the former Blueprint drawing style to the independent backdrop', () => {
    applySettingsSnapshot({ mermaid: { drawingStyle: 'blueprint' } });
    expect(getLocalSettingsSnapshot().mermaid).toMatchObject({ drawingStyle: 'crisp', backdrop: 'blueprint' });
    applySettingsSnapshot({ mermaid: { drawingStyle: 'blueprint', backdrop: 'none' } });
    expect(getLocalSettingsSnapshot().mermaid).toMatchObject({ drawingStyle: 'crisp', backdrop: 'none' });
  });

  it('preserves welcome preferences and retires legacy companion settings', () => {
    applySettingsSnapshot({
      mokiDisplay: 'invalid',
      mokiSize: 'large',
      mokiMotion: 'false',
      mokiCollapsed: true,
    });
    expect(useConfigStore.getState()).toMatchObject({ mokiDisplay: 'welcome' });
    applySettingsSnapshot({ mokiDisplay: 'companion', mokiSize: 999, mokiMotion: false });
    expect(getLocalSettingsSnapshot()).toMatchObject({ mokiDisplay: 'welcome' });
    expect(getLocalSettingsSnapshot()).not.toHaveProperty('mokiSize');
    // 周边轻动效开关已下线：旧快照里的字段既不下发也不再进入新快照。
    expect(getLocalSettingsSnapshot()).not.toHaveProperty('mokiMotion');
    applySettingsSnapshot({});
    expect(useConfigStore.getState()).toMatchObject({ mokiDisplay: 'welcome' });
    expect(useConfigStore.getState()).not.toHaveProperty('mokiCollapsed');
  });

  it('does not overwrite device-local values when applying a settings snapshot', () => {
    applySettingsSnapshot(
      {
        language: 'en',
        fontSize: 18,
        workspacePath: '/remote/workspace',
        updatedAt: 9_000,
      },
      { includeDeviceLocal: false },
    );

    expect(useConfigStore.getState()).toMatchObject({
      fontSize: 18,
      ...DEVICE_LOCAL_STATE,
    });
  });

  it('round-trips the master switch and preserves individual Markdown pairs', () => {
    applySettingsSnapshot({ markdownSmartPairsEnabled: false, markdownSmartPairs: ['(', '`'] });
    expect(getLocalSettingsSnapshot()).toMatchObject({ markdownSmartPairsEnabled: false, markdownSmartPairs: ['(', '`'] });
    applySettingsSnapshot({ markdownSmartPairsEnabled: true });
    expect(getLocalSettingsSnapshot()).toMatchObject({ markdownSmartPairsEnabled: true, markdownSmartPairs: ['(', '`'] });
    applySettingsSnapshot({ markdownSmartPairs: false });
    expect(getLocalSettingsSnapshot()).toMatchObject({ markdownSmartPairsEnabled: false, markdownSmartPairs: normalizeMarkdownPairs() });
  });
});
