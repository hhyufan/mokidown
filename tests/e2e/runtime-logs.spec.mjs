import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('本机服务反复离线后可以恢复，手动请求失败和不同来源的网络警告仍可排查', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  const result = await page.evaluate(async () => {
    const { requestService } = await import('/src/services/extension/serviceEndpoint.js');
    const { readDevelopmentPackage } = await import('/src/services/pluginDevelopment.js');
    const { useRuntimeLogStore } = await import('/src/services/runtimeLogs.js');
    const pkg = { id: 'test.sync', configuration: { localAccess: 'auto' } };
    const settings = { endpoint: '4320' };
    const request = { url: 'http://127.0.0.1:4320/capabilities', method: 'GET' };
    const disconnected = 'SERVICE_CONNECT [127.0.0.1:3141]: unavailable';
    const previous = window.__TAURI_INTERNALS__;
    const ipc = window.ipc;
    let attempts = 0;
    try {
      window.__TAURI_INTERNALS__ = {
        /** 以同一份本机配置连续探测，直到第三次收到服务的正常回执。 */
        async invoke(command, args) {
          if (command !== 'extension_http_request') throw new Error(command);
          if (!args.localAccess) throw new Error(disconnected);
          return ++attempts < 3 ? { offline: 'offline' } : { status: 200, body: '{}' };
        },
      };
      window.ipc = {
        /** 模拟存在可用的 WebView 备用消息通道。 */
        postMessage() {},
      };
      const probes = [];
      for (let i = 0; i < 3; i++) {
        probes.push(await requestService(pkg, settings, request).then(r => r.status, e => e.message));
      }
      const url = 'http://127.0.0.1:3141/package';
      await readDevelopmentPackage(url, undefined, { backgroundRead: true }).catch(() => {});
      console.warn('IPC custom protocol failed, Tauri will now use the postMessage interface instead',
        new TypeError('Failed to fetch'));
      await Promise.resolve();
      const prior = useRuntimeLogStore.getState().entries.filter(
        item => item.message === disconnected || item.message === 'Failed to fetch' || item.message === 'offline',
      );
      await readDevelopmentPackage(url).catch(() => {});
      for (const source of ['[catalog]', '[catalog]', '[media]']) {
        console.warn(source, new TypeError('Failed to fetch'));
      }
      await Promise.resolve();
      return { probes, prior, entries: useRuntimeLogStore.getState().entries, disconnected };
    } finally {
      window.__TAURI_INTERNALS__ = previous;
      window.ipc = ipc;
    }
  });
  expect(result.probes).toEqual(['offline', 'offline', 200]);
  expect(result.prior).toEqual([]);
  expect(result.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ message: result.disconnected, source: 'Tauri', count: 1 }),
    expect.objectContaining({ detail: '[catalog]', source: 'WebView', count: 2 }),
    expect.objectContaining({ detail: '[media]', source: 'WebView', count: 1 }),
  ]));
});

test('runtime errors use the notification and task list, with filtered JSON export', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    await (await import('/src/i18n/index.js')).default.changeLanguage('en');
    console.warn('Warning: runtime log fixture warning');
    const error = new Error('runtime log fixture error');
    window.dispatchEvent(new ErrorEvent('error', { error, message: error.message }));
    window.dispatchEvent(new ErrorEvent('error', { error, message: error.message }));
  });
  const toast = page.locator('.notif--error');
  await expect(toast).toHaveCount(1);
  await expect(page.locator('#moki-startup-recovery')).toHaveCount(0);
  await toast.getByRole('button', { name: 'View error log' }).click();
  const dialog = page.getByRole('dialog', { name: 'Error log' });
  await expect(dialog.locator('summary').filter({ hasText: 'runtime log fixture error' })).toContainText('×2');
  await expect(dialog.locator('summary')).toContainText(['runtime log fixture error', 'runtime log fixture warning']);
  // 先验证关闭和从任务列表重开。导出成功后，弹窗会自动关闭并清除日志。
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.locator('.footer__right .task-status-indicator').click();
  await page.locator('.task-panel').getByRole('button', { name: /^Error log/ }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('combobox', { name: 'Log level' }).click();
  await page.getByRole('option', { name: 'Warning', exact: true }).click();
  await expect(dialog.locator('summary')).toHaveCount(1);
  const file = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export and clear' }).click();
  const exported = JSON.parse(await readFile(await (await file).path(), 'utf8'));
  expect(exported.entries).toEqual([expect.objectContaining({
    level: 'warning', source: 'React', message: 'Warning: runtime log fixture warning',
  })]);
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(async () => {
    const { useRuntimeLogStore } = await import('/src/services/runtimeLogs.js');
    return useRuntimeLogStore.getState().entries.length;
  })).toBe(0);
});

test('a failed startup script leaves an exportable recovery card', async ({ page }) => {
  await page.route('**/src/main.jsx*', (route) => route.abort());
  await page.goto('/');
  const card = page.locator('#moki-startup-recovery');
  await expect(card).toBeVisible();
  const download = page.waitForEvent('download');
  await card.getByRole('button', { name: /Export error log|导出错误日志/ }).click();
  const exported = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(exported.entries).toContainEqual(expect.objectContaining({
    level: 'error', source: 'Startup', message: 'Could not load application script.',
  }));
});
