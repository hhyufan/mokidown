import { test, expect } from '@playwright/test';

test('background geometry ignores editor scroll and coalesces viewport scroll without observer feedback', async ({ page }) => {
  await page.goto('/tests/background-harness.html');
  await page.waitForFunction(() => window.trial);
  await page.evaluate(() => { window.trial.apply({ theme: 'dark', background: true }); window.trial.showContextMenu(); });
  await expect(page.locator('.monaco-context-menu')).toBeVisible();
  await expect.poll(() => page.locator('.monaco-context-menu').evaluate((el) => el.style.getPropertyValue('--moki-popup-x'))).not.toBe('');

  const wallpaper = page.locator('.app');
  for (const [width, height] of [[900, 620], [1280, 530], [800, 660]]) {
    await page.setViewportSize({ width, height });
    await expect(wallpaper).toHaveCSS('background-size', 'auto, cover');
    await expect.poll(() => wallpaper.evaluate((app) => {
      const { width, height } = app.getBoundingClientRect();
      const scale = Math.max(width / 600, height / 300);
      const size = document.documentElement.style.getPropertyValue('--moki-background-size');
      const [imageWidth, imageHeight] = size.split(' ').map(Number.parseFloat);
      return Math.abs(imageWidth - 600 * scale) < 0.01 && Math.abs(imageHeight - 300 * scale) < 0.01;
    })).toBe(true);
  }

  // The context menu closes on resize. Reopen it before measuring popup movement.
  await page.evaluate(() => window.trial.showContextMenu());
  const menu = page.locator('.monaco-context-menu');
  await expect(menu).toBeVisible();
  await expect.poll(() => menu.evaluate((el) => el.style.getPropertyValue('--moki-popup-x'))).not.toBe('');

  const measurements = await page.evaluate(async () => {
    const app = document.querySelector('.app');
    const popup = document.querySelector('.monaco-context-menu');
    const reads = { app: 0, popup: 0 };
    const appRect = app.getBoundingClientRect.bind(app);
    const popupRect = popup.getBoundingClientRect.bind(popup);
    /** 为主应用背景提供固定的采样区域。 */
    app.getBoundingClientRect = () => { reads.app += 1; return appRect(); };
    /** 模拟弹层在壁纸上的实际位置。 */
    popup.getBoundingClientRect = () => { reads.popup += 1; return popupRect(); };
    /** 等待下一帧以统计背景更新次数。 */
    const frame = () => new Promise(requestAnimationFrame);
    try {
      await frame(); await frame();
      reads.app = 0; reads.popup = 0;
      for (let i = 0; i < 20; i += 1) document.getElementById('editor').dispatchEvent(new Event('scroll'));
      await frame(); await frame();
      const editorScroll = { ...reads };
      reads.app = 0; reads.popup = 0;
      for (let i = 0; i < 20; i += 1) document.dispatchEvent(new Event('scroll'));
      await frame(); await frame();
      const viewportScroll = { ...reads };
      reads.app = 0; reads.popup = 0;
      popup.style.left = '410px';
      await frame(); await frame();
      return { editorScroll, viewportScroll, popupMove: { ...reads }, x: popup.style.getPropertyValue('--moki-popup-x') };
    } finally {
      delete app.getBoundingClientRect; delete popup.getBoundingClientRect;
    }
  });
  expect(measurements.editorScroll).toEqual({ app: 0, popup: 0 });
  expect(measurements.viewportScroll).toEqual({ app: 1, popup: 1 });
  expect(measurements.popupMove).toEqual({ app: 0, popup: 1 });
  expect(measurements.x).toBe('410px');
});
