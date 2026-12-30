import { expect, test } from '@playwright/test';

for (const restore of [false, true]) {
  test(`本地设置在本次启动决定是否恢复标签，restoreLastSession=${restore}`, async ({ page }) => {
    await page.addInitScript((enabled) => {
      localStorage.setItem(
        'mokidown-config',
        JSON.stringify({ version: 0, state: { autoSave: false, restoreLastSession: !enabled } }),
      );
      localStorage.setItem(
        'mokidown-document:localSettings',
        JSON.stringify({ restoreLastSession: enabled }),
      );
      const draft = { id: 'draft', name: 'session.md', content: '会话正文', modified: true };
      localStorage.setItem(
        'mokidown-session',
        JSON.stringify({ version: 1, activeTabId: draft.id, tabs: [draft] }),
      );
    }, restore);
    await page.goto('/');
    await expect(page.locator('.tabbar')).toBeVisible({ timeout: 30000 });
    const state = await page.evaluate(async () => {
      const { default: editor } = await import('/src/store/useEditorStore.js');
      const { default: config } = await import('/src/store/useConfigStore.js');
      return {
        ids: editor.getState().tabs.map((tab) => tab.id),
        restore: config.getState().restoreLastSession,
      };
    });
    expect(state).toEqual({ ids: restore ? ['draft'] : [], restore });
  });
}

test('重新启动时保留界面偏好，只采用外部实际改动的设置', async ({ page }) => {
  /** 读取重载后恢复的设置快照。 */
  const readSettings = async () => {
    await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
    return page.evaluate(async () => {
      const { loadSettingsDocuments } = await import('/src/services/settingsDocuments.js');
      const { getLocalSettingsSnapshot } = await import('/src/utils/settingsSnapshot.js');
      await loadSettingsDocuments();
      const snapshot = getLocalSettingsSnapshot({ includeDeviceLocal: true });
      return {
        theme: document.documentElement.dataset.theme,
        fontSize: snapshot.fontSize,
        previewPort: snapshot.htmlPreviewPort,
        width: snapshot.editorState.sidebarWidth,
      };
    });
  };

  await page.goto('/');
  await readSettings();
  await page.evaluate(async () => {
    const { default: config } = await import('/src/store/useConfigStore.js');
    const { default: editor } = await import('/src/store/useEditorStore.js');
    const { default: theme } = await import('/src/store/useThemeStore.js');
    config.getState().setConfig('fontSize', 20);
    config.getState().setConfig('htmlPreviewPort', 3929);
    theme.getState().setTheme('dark');
    editor.getState().setSidebarWidth(386);
  });
  const expected = { theme: 'dark', fontSize: 20, previewPort: 3929, width: 386 };
  await page.reload();
  expect(await readSettings()).toEqual(expected);

  await page.evaluate(() => {
    const key = 'mokidown-document:localSettings';
    const previous = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify({ ...previous, fontSize: 17 }));
  });
  await page.reload();
  expect(await readSettings()).toEqual({ ...expected, fontSize: 17 });
});
