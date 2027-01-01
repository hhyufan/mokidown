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
  // 用虚拟时钟播放每幕，避免只验证静态首帧而遗漏动画或翻页失效。
  const animated = await browser.newPage({
    locale: 'zh-CN',
    reducedMotion: 'no-preference',
    viewport: { width: 960, height: 660 },
  });
  const issues = [];
  animated.on('pageerror', (error) => issues.push(error.message));
  await animated.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await animated.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await animated.goto('http://127.0.0.1:1498/', { waitUntil: 'networkidle' });
  const body = animated.locator('.card-motion.is-visible .wf-body');
  assert.equal(await animated.locator('.card-motion .scene-workflow').count(), 15);
  for (let i = 0; i < 15; i++) {
    await animated
      .locator('.dot')
      .nth(i)
      .evaluate((button) => button.click());
    await animated.clock.runFor(600);
    const frames = new Set();
    for (const step of [0, 1, 2]) {
      if (step) await animated.clock.runFor(2150);
      assert.equal(await body.getAttribute('data-step'), String(step));
      frames.add(await body.innerHTML());
      if (await body.locator('.wf-history').count()) {
        assert.equal(await body.locator('.removed').count(), step === 1 ? 2 : 1);
        assert.equal(await body.locator('.added').count(), step === 1 ? 2 : 1);
        assert.equal(await body.locator('.wf-edited').count(), step === 2 ? 1 : 0);
      }
      if (await body.locator('.wf-git').count()) {
        const labels = await body.locator('.wf-version > span:last-child').allTextContents();
        assert.deepEqual(labels, step === 2 ? ['已暂存', '工作区'] : ['HEAD', '已暂存']);
        assert.equal(
          await body.locator('.wf-file.on').getAttribute('data-layer'),
          step === 2 ? 'worktree' : 'index',
        );
      }
      if (await body.locator('.wf-picker').count()) {
        assert.equal(
          await body.locator('.wp-combo input').inputValue(),
          step === 2 ? 'guide.md' : '',
        );
        assert.equal(
          await body.locator('.wp-trail button').last().textContent(),
          step ? 'docs' : 'Notes',
        );
      }
    }
    assert.equal(frames.size, 3, 'Expected three distinct steps in scene ' + i);
  }
  await animated.clock.runFor(2350);
  assert.equal(await animated.locator('.dot').nth(15).getAttribute('aria-pressed'), 'true');
  assert.deepEqual(issues, []);
  await animated.close();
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
      const count = await dots.count();
      assert.equal(count, 20);
      for (let i = 0; i < count; i++) {
        await dots.nth(i).click();
        await page.mouse.move(0, 0);
        await page.waitForTimeout(350);
        const overlap = await page.evaluate(() => {
          const copy = document.querySelector('.copy.is-visible').getBoundingClientRect();
          const mascot = document.querySelector('.mascot.is-visible').getBoundingClientRect();
          return Math.round(copy.bottom - mascot.top);
        });
        console.log(locale, colorScheme, i, overlap);
        assert.equal(await dots.nth(i).getAttribute('aria-pressed'), 'true');
        if (locale === 'zh-CN' && colorScheme === 'light')
          await card.screenshot({ path: '.cache/poster-' + i + '.png' });
        if (locale === 'zh-CN' && i === (colorScheme === 'light' ? 0 : 3)) {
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
