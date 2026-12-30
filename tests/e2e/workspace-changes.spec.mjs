import { expect, test } from '@playwright/test';

test('Git rows retain their layout, tooltip and context menu in both themes', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('i18nextLng', 'zh'));
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    const { default: files } = await import('/src/store/useFileStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    const { default: editor } = await import('/src/store/useEditorStore.js');
    const repository = {
      root: 'C:/mokidown', branch: 'main', branches: ['main'],
      changes: [
        { layer: 'index', code: 'M', path: 'src/i18n/locales/zh_cn.json' },
        { layer: 'worktree', code: 'A', path: 'tests/e2e/image-preview.spec.mjs' },
        { layer: 'worktree', code: 'M', path: 'src/components/ui/ImageViewer.jsx' },
      ],
    };
    let callback = 0;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      /** 接收原生事件解绑请求，避免测试访问真实窗口。 */
      unregisterListener() {},
    };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      /** 为桌面桥模拟事件回调的注册与编号。 */
      transformCallback: () => ++callback,
      /** 模拟桌面桥释放回调，避免依赖原生运行时。 */
      unregisterCallback() {},
      /** 处理该用例的宿主命令，以测试数据替代真实桌面服务。 */
      invoke: async (command) => {
        if (command === 'git_workspace_available') return true;
        if (command === 'git_workspace_status') return { repository };
        if (command.startsWith('plugin:event|')) return 1;
        return [];
      },
    };
    config.getState().setConfig('gitChangesMarkdownOnly', false);
    editor.getState().setSidebarVisible(true);
    files.getState().setCurrentDir(repository.root);
  });
  await page.locator('.sidebar__tab').filter({ hasText: /变动|Changes/ }).click();
  const rows = page.locator('.workspace-changes__list button[data-selected]');
  await expect(rows).toHaveCount(3);
  await page.mouse.move(800, 400);
  await expect(rows.locator('> img')).toHaveCount(3);
  await rows.locator('> img').evaluateAll((icons) => Promise.all(icons.map((icon) => icon.decode())));
  for (const theme of ['light', 'dark']) {
    await page.evaluate(async (theme) => {
      const { default: store } = await import('/src/store/useThemeStore.js');
      if (document.documentElement.dataset.theme !== theme) store.getState().toggleTheme();
    }, theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    for (const row of await rows.all()) {
      await expect(row).toHaveCSS('display', 'flex');
      await expect(row).toHaveCSS('border-top-width', '0px');
      await expect(row).toHaveCSS('padding-inline-start', '16px');
      await expect(row).toHaveCSS('align-items', 'center');
      const name = await row.locator('.workspace-changes__name').boundingBox();
      const status = await row.locator('.workspace-changes__status').boundingBox();
      expect(status.x).toBeGreaterThan(name.x + name.width);
      expect(Math.abs(name.y + name.height / 2 - status.y - status.height / 2)).toBeLessThan(1);
    }
    await page.locator('.sidebar').screenshot({ path: 'test-results/changes-' + theme + '.png', animations: 'disabled' });
  }
  const row = rows.filter({ hasText: 'image-preview.spec.mjs' });
  await row.hover();
  await expect(page.locator('.moki-ui-tooltip-inner').filter({ hasText: 'tests/e2e/image-preview.spec.mjs' })).toBeVisible();
  await row.click({ button: 'right' });
  await expect(page.getByRole('menuitem')).toHaveCount(2);
  await expect(row).toHaveCSS('display', 'flex');
});
