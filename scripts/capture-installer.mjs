/** 从构建产物验证安装向导。只运行浏览器预览，不写注册表或安装文件。 */
import assert from 'node:assert/strict';
import { checkGhost, checkWorkspaceSurface } from './check-poster-appearance.mjs';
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
  assert.equal(await animated.locator('.card-motion .scene-workflow').count(), 16);
  for (let i = 0; i < 16; i++) {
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
      if (await body.locator('.wf-flow').count()) {
        const svg = body.locator('.md-preview__mermaid[data-mermaid-engine="agentic"] svg');
        assert.equal(await svg.locator('.node').count(), step ? 3 : 2);
        assert.equal(await body.locator('.mermaid-token-keyword').textContent(), 'flowchart');
        const last = ['校对', '发布', '归档'][step];
        assert.ok((await svg.textContent()).includes(last));
        assert.ok((await body.locator('.wf-flow-code').textContent()).includes(last));
      }
      if (await body.locator('[data-ecosystem="true"]').count()) {
        const fits = await body.locator('.wf-preferences').evaluate((el) => {
          const hero = el.querySelector('.settings-feature');
          return (
            parseFloat(getComputedStyle(el).paddingTop) >= 20 &&
            hero.offsetHeight > 100 &&
            el.scrollHeight <= el.clientHeight + 1
          );
        });
        assert.ok(fits, 'Plugin settings should fit inside the card');
      }
      if (await body.locator('.wf-history').count()) {
        assert.equal(
          await body.locator('.history-markdown-word--removed').count(),
          step === 1 ? 2 : 1,
        );
        assert.equal(
          await body.locator('.history-markdown-word--added').count(),
          step === 1 ? 2 : 1,
        );
        assert.equal(await body.locator('.history-diff__pending').count(), step === 2 ? 1 : 0);
      }
      if (await body.locator('.wf-git').count()) {
        assert.equal(await body.locator('.workspace-changes__indicator').count(), 1);
        const labels = await body.locator('.history-diff__version').allTextContents();
        assert.deepEqual(labels, step === 2 ? ['已暂存', '工作区'] : ['HEAD', '已暂存']);
        assert.equal(
          await body
            .locator('.workspace-changes__file[data-selected="true"]')
            .getAttribute('data-layer'),
          step === 2 ? 'worktree' : 'index',
        );
      }
      if (await body.locator('.wf-suggest:not(.wf-selection)').count()) {
        assert.equal(await body.locator('.moki-completion-toolbar').count(), Number(step === 1));
        assert.equal(await body.locator('.wf-hint').count(), 0);
        if (step === 1) await checkGhost(body);
        else assert.equal(await body.locator('.wf-ghost').count(), 0);
      }
      if (await body.locator('.wf-run').count()) {
        assert.equal(await body.locator('.md-code-execution__toolbar').count(), 1);
        if (step === 2)
          assert.equal(await body.locator('.md-code-execution__stdout').textContent(), '25');
      }
      if (await body.locator('[data-ecosystem="false"]').count()) {
        assert.equal(
          await body.locator('.language-services__status.is-enabled:not([data-severity])').count(),
          Number(step === 2),
        );
      }
      if (await body.locator('.wf-timeline').count()) {
        assert.equal(await body.locator('.timeline__item .timeline__size').count(), 3);
      }
      if (await body.locator('.service-extensions__developer').count()) {
        assert.equal(
          await body.locator('.service-extensions__developer.is-open').count(),
          Number(step === 2),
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
  assert.equal(await animated.locator('.dot').nth(16).getAttribute('aria-pressed'), 'true');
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
      assert.equal(count, 21);
      const poses = await page.locator('.mascot').evaluateAll((els) =>
        els.map((el) => {
          const css = getComputedStyle(el);
          return [css.backgroundImage, css.backgroundPosition].join(' ');
        }),
      );
      assert.equal(new Set(poses).size, count);
      assert.ok(!poses.some((p) => p.includes('undefined')));
      await dots.first().hover();
      const tooltip = page.locator('.moki-ui-tooltip-inner:visible').first();
      await tooltip.waitFor();
      await checkWorkspaceSurface(tooltip, colorScheme);
      await page.mouse.move(0, 0);
      for (let i = 0; i < count; i++) {
        await dots.nth(i).click();
        await page.mouse.move(0, 0);
        await page.waitForTimeout(350);
        const surface = page.locator('.card-motion.is-visible .scene-surface').first();
        await checkWorkspaceSurface(
          surface,
          (await surface.getAttribute('data-theme')) || colorScheme,
        );
        if (await surface.locator('.wf-ghost').count()) await checkGhost(surface);
        if (i === count - 1) {
          const railAlpha = await page
            .locator('.card-motion.is-visible .scene-knowledge-nav .sidebar__tabs')
            .evaluate((el) => {
              const ctx = document.createElement('canvas').getContext('2d');
              ctx.fillStyle = getComputedStyle(el).backgroundColor;
              ctx.fillRect(0, 0, 1, 1);
              return ctx.getImageData(0, 0, 1, 1).data[3];
            });
          assert.ok(railAlpha > 0 && railAlpha < 80, 'Expected a translucent tab rail');
          const foreground = await page
            .locator('.card-motion.is-visible .scene-knowledge-code code')
            .first()
            .evaluate((el) => getComputedStyle(el).color);
          const rgb = foreground
            .match(/[0-9]+/g)
            .slice(0, 3)
            .map(Number);
          assert.ok(
            colorScheme === 'dark' ? Math.min(...rgb) > 150 : Math.max(...rgb) < 120,
            foreground,
          );
        }
        const preferences = page.locator(
          '.card-motion.is-visible .wf-preferences:has([data-ecosystem="true"])',
        );
        if (await preferences.count()) {
          assert.ok(
            await preferences.evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
            'Plugin panel overflow',
          );
        }
        const placement = await page.evaluate(() => {
          /** 读取当前海报元素的可见边界。 */
          const bounds = (selector) => document.querySelector(selector).getBoundingClientRect();
          const mascot = bounds('.mascot.is-visible');
          const card = bounds('.card-motion.is-visible .scene-surface');
          const dots = bounds('.dots');
          const stage = bounds('.feature');
          return {
            size: mascot.width,
            inset: stage.right - mascot.right,
            bottom: stage.bottom - mascot.bottom,
            overlap: card.right - mascot.left,
            dotGap: mascot.left - dots.right,
          };
        });
        console.log(locale, colorScheme, i, placement.overlap);
        assert.ok(
          placement.size >= 154 &&
            placement.inset >= 0 &&
            placement.inset < 35 &&
            placement.bottom >= 0 &&
            placement.bottom < 35,
          JSON.stringify(placement),
        );
        assert.ok(placement.overlap < 25 && placement.dotGap >= 0, JSON.stringify(placement));
        assert.equal(await dots.nth(i).getAttribute('aria-pressed'), 'true');
        if (locale === 'zh-CN' && colorScheme === 'light')
          await card.screenshot({ path: '.cache/poster-' + i + '.png' });
        if (locale === 'zh-CN' && i === (colorScheme === 'light' ? 0 : 3)) {
          await card.screenshot({ path: 'screenshots/installer-' + colorScheme + '.png' });
        }
        if (locale === 'en-US' && i === 2)
          await card.screenshot({ path: '.cache/installer-' + colorScheme + '.png' });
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
