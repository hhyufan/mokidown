import { test, expect } from '@playwright/test';

test('a refreshed editor module shares the mounted tab bar, live drafts and outline', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    store.getState().openFile({ path: '/draft.md', name: 'draft.md', content: '# Disk' });
    store.getState().setSidebarView('outline');
  });
  // 开发模式下 Monaco 首次加载要转换源码，首次挂载和后续热更新分开计时。
  await expect(page.locator('.view-lines')).toContainText('Disk', { timeout: 15000 });
  await page.locator('.monaco-editor textarea').first().focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' unsaved');
  await expect(page.locator('.outline__jump')).toHaveText('Disk unsaved');
  const snapshot = await page.evaluate(async () => {
    // Vite 通过带时间戳的 URL 重新加载失效模块。
    const stamp = Date.now();
    const { default: fresh } = await import(/* @vite-ignore */ `/src/store/useEditorStore.js?t=${stamp}`);
    const { getBuffer } = await import(/* @vite-ignore */ `/src/utils/editorBuffer.js?t=${stamp}`);
    const active = fresh.getState().activeTabId;
    fresh.getState().openFile({ path: '/second.md', name: 'second.md', content: '# Next' });
    return { active, text: getBuffer('/draft.md') };
  });
  expect(snapshot).toEqual({ active: '/draft.md', text: '# Disk unsaved' });
  await expect(page.locator('.tabbar__tab--active')).toContainText('second.md');
  await expect(page.locator('.editor-content__welcome')).toHaveCount(0);
  await expect(page.locator('.view-lines')).toContainText('Next');
  await expect(page.locator('.outline__jump')).toHaveText('Next');
});
