/** 使用真实站点检查海报、语言图标及嵌入编辑器。可传入本地或已部署的首页地址。 */
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const browser = await chromium.launch({ channel: process.env.MDE_BROWSER_CHANNEL || 'msedge' });
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      locale: 'zh-CN',
      colorScheme: 'light',
      reducedMotion: 'no-preference',
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(60000);
    await page.goto(process.argv[2] || 'http://127.0.0.1:3300/', { waitUntil: 'domcontentloaded' });
    const player = page.locator('.poster-player');
    await player.locator('.wf-graph').waitFor();
    assert.equal(await page.locator('[data-image],.gallery-image').count(), 0);
    assert.equal(
      await player.locator('.wf-flow-code code').evaluate((el) => getComputedStyle(el).textAlign),
      'left',
    );
    await player.locator('.wf-nodes strong').nth(2).waitFor();
    await player.locator('.wf-suggest').waitFor();
    await player.getByLabel('上一幕', { exact: true }).click();
    assert.equal(await player.getAttribute('data-scene'), 'diagram');
    await player.getByLabel('下一幕', { exact: true }).click();
    await player.locator('.wf-ghost').first().waitFor();
    await player.locator('.wf-hint .moki-ui-icon-check-circle').waitFor();

    const language = page.locator('#language-toggle');
    const glyph = language.locator('.language-icon__glyph--zh');
    const before = await glyph.evaluate((el) => getComputedStyle(el).transform);
    const started = glyph.evaluate(
      (el) =>
        new Promise((resolve) => {
          const names = new Set();
          el.addEventListener('transitionrun', (e) => names.add(e.propertyName));
          el.addEventListener('animationstart', (e) => names.add(e.animationName));
          el.closest('button').addEventListener(
            'click',
            () => setTimeout(() => resolve([...names]), 640),
            { once: true },
          );
        }),
    );
    await language.click();
    const pulse = await started;
    assert.ok(
      pulse.includes('languageGlyphPulse') && pulse.includes('transform'),
      JSON.stringify(pulse),
    );
    assert.notEqual(await glyph.evaluate((el) => getComputedStyle(el).transform), before);
    assert.equal(await player.locator('strong').last().textContent(), 'AI completion');
    await page.locator('#theme-toggle').click();
    await page.locator('html[data-theme=dark]').waitFor();

    const tabs = page.locator('button[data-demo]');
    const ids = await tabs.evaluateAll((els) => els.map((el) => el.dataset.demo));
    assert.equal(new Set(ids).size, 20);
    for (const tab of await tabs.all()) {
      const group = tab.locator('xpath=ancestor::article');
      await group.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await tab.click();
      await group.locator('.scene-surface').first().waitFor();
      assert.equal(await tab.getAttribute('aria-pressed'), 'true');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      assert.ok(await group.locator('h2').innerText());
    }
    await page.locator('#demo').evaluate((el) => el.scrollIntoView({ behavior: 'instant' }));
    const app = page.frameLocator('.demo-app-frame');
    await app.locator('html[lang^=en][data-theme=dark]').waitFor();
    await language.click();
    await page.locator('#theme-toggle').click();
    await app.locator('html[lang^=zh][data-theme=light]').waitFor();
    await page.waitForTimeout(570);
    assert.equal(await glyph.evaluate((el) => getComputedStyle(el).transform), before);
    assert.deepEqual(errors, []);
    console.log(
      width,
      '20 scenes, auto/manual navigation, language animation and embedded editor passed',
    );
    await page.close();
  }
} finally {
  await browser.close();
}
