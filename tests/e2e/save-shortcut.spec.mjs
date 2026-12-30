import { test, expect } from '@playwright/test';

test('Monaco 每次按下保存快捷键只保存一次，成功后不弹通知', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    const { default: editor } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    const { default: notices } = await import('/src/store/useNotificationStore.js');
    const { default: i18n } = await import('/src/i18n/index.js');
    await i18n.changeLanguage('en');
    config.getState().setConfig('autoSave', false);
    config.getState().setConfig('hotkeys', {});
    notices.setState({ notifications: [] });
    // 先激活标签，再挂接磁盘，避免把切换标签时的外部变更核对算成保存操作。
    let content = 'saved content';
    editor.getState().openFile({ path: '/save.md', name: 'save.md', content });
    editor.getState().setViewMode('edit');
    window.saveReads = [];
    window.saveWrites = [];
    window.__TAURI_INTERNALS__ = {
      /** 处理该用例的宿主命令，以测试数据替代真实桌面服务。 */
      invoke: async (command, args) => {
        if (command === 'history_list') return [];
        if (command === 'read_file_content') {
          if (args.path !== '/save.md') return { success: false };
          window.saveReads.push(content);
          return { success: true, content, encoding: 'UTF-8' };
        }
        if (command === 'save_file') {
          content = args.content;
          window.saveWrites.push({ path: args.filePath, content });
        }
        return { success: true };
      },
      /** 为桌面桥模拟事件回调的注册与编号。 */
      transformCallback: () => 1,
      /** 模拟桌面桥释放回调，避免依赖原生运行时。 */
      unregisterCallback: () => {},
    };
  });
  const input = page.locator('.monaco-editor textarea').first();
  await expect(input).toBeVisible();
  await input.focus();
  await page.keyboard.press('Control+End');
  const expected = [];
  let content = 'saved content';
  for (const suffix of ['1', '2']) {
    await page.keyboard.insertText(suffix);
    await page.keyboard.press('Control+s');
    content += suffix;
    expected.push({ path: '/save.md', content });
    await expect.poll(() => page.evaluate(() => window.saveWrites)).toEqual(expected);
    await expect(page.locator('.tabbar__tab-dot')).toHaveCount(0);
    expect(await page.evaluate(() => window.saveReads)).toEqual(['saved content', ...expected.slice(0, -1).map(item => item.content)]);
    await expect(page.locator('.notif--success .notif__title', { hasText: 'File saved' })).toHaveCount(0);
  }
});
