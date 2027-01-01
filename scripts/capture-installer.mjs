/** 从构建产物验证安装向导。只运行浏览器预览，不写注册表或安装文件。 */
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium } from 'playwright';

const server = await preview({
  configFile: 'installer/vite.config.mjs',
  preview: { host: '127.0.0.1', port: 1498, strictPort: true, open: false },
});
const browser = await chromium.launch({ channel: process.env.MDE_BROWSER_CHANNEL || 'msedge' });
try {
  for (const locale of ['zh-CN', 'en-US']) {
    for (const colorScheme of ['light', 'dark']) {
      const page = await browser.newPage({
        locale,
        colorScheme,
        reducedMotion: 'reduce',
        viewport: { width: 960, height: 660 },
        deviceScaleFactor: 1.5,
      });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto('http://127.0.0.1:1498/', { waitUntil: 'networkidle' });
      const card = page.locator('.installer');
      await card.waitFor();
      await page.evaluate(() => document.fonts.ready);
      const dots = page.locator('.dot');
      assert.equal(await dots.count(), 5);
      for (let i = 0; i < 5; i++) {
        await dots.nth(i).click();
        await page.mouse.move(0, 0);
        await page.waitForTimeout(350);
        const overlap = await page.evaluate(() => {
          const copy = document.querySelector('.copy.is-visible').getBoundingClientRect();
          const mascot = document.querySelector('.mascot.is-visible').getBoundingClientRect();
          return Math.round(copy.bottom - mascot.top);
        });
        console.log(locale, colorScheme, i, overlap);
        if (locale === 'zh-CN' && i === (colorScheme === 'light' ? 0 : 4)) {
          await card.screenshot({ path: 'screenshots/installer-' + colorScheme + '.png' });
        }
        if (locale === 'en-US' && i === 2)
          await card.screenshot({ path: '.cache/installer-' + colorScheme + '.png' });
        assert.ok(overlap <= 0);
      }
      await page.locator('.primary').click();
      await page.locator('.is-installing').waitFor({ timeout: 3000 });
      await page.locator('.is-done').waitFor({ timeout: 12000 });
      assert.deepEqual(errors, []);
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.httpServer.close();
}
