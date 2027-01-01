/** 使用真实站点检查海报、语言图标及嵌入编辑器。可传入本地或已部署的首页地址。 */
import assert from 'node:assert/strict';
import { checkGhost, checkWorkspaceSurface } from '../scripts/check-poster-appearance.mjs';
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
    const mascot = page.locator(
      '.scene-welcome .moki-sprite--light.moki-sprite--bust .moki-sprite__art--light',
    );
    await mascot.waitFor();
    await checkWorkspaceSurface(page.locator('.scene-welcome .scene-surface'), 'light');
    const artwork = await mascot.evaluate((el) => getComputedStyle(el).backgroundImage);
    assert.ok(artwork.includes('/assets/moki-day-night-bust.png'), artwork);
    assert.equal(
      await page
        .locator('[data-image],.gallery-image,.poster-player__controls,.feature-block__tabs')
        .count(),
      0,
    );
    const articles = page.locator('article[data-demo]');
    const ids = await articles.evaluateAll((els) => els.map((el) => el.dataset.demo));
    assert.equal(ids.length, 21);
    assert.equal(new Set(ids).size, 21);
    assert.ok(ids.includes('plugins'));
    assert.ok(ids.includes('ecosystem'));
    const diagram = page.locator('#feature-diagram');
    await diagram.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await diagram.locator('.wf-graph svg .node').nth(2).waitFor();
    assert.equal(
      await diagram
        .locator('.wf-flow-code .wf-source')
        .evaluate((el) => getComputedStyle(el).textAlign),
      'left',
    );
    await diagram.locator('.wf-graph svg').getByText('归档', { exact: true }).first().waitFor();
    assert.equal(await page.locator('.scene-welcome').count(), 0);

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
    assert.match(await diagram.locator('h2').innerText(), /Edit a chart/i);
    await page.locator('#theme-toggle').click();
    await page.locator('html[data-theme=dark]').waitFor();
    await page
      .locator('.intro')
      .evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.locator('.scene-welcome .moki-sprite--dark.moki-sprite--bust').waitFor();

    await checkWorkspaceSurface(page.locator('.scene-welcome .scene-surface'), 'dark');
    for (const article of await articles.all()) {
      await article.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await article.locator('.scene-surface').first().waitFor();
      const id = await article.getAttribute('data-demo');
      assert.equal(await article.getAttribute('id'), 'feature-' + id);
      assert.equal(await article.locator('.feature-scene').count(), 1);
      assert.ok(await article.locator('h2').first().innerText());
      const navHeight = (await page.locator('.site-header').boundingBox()).height;
      assert.ok((await article.boundingBox()).height >= page.viewportSize().height - navHeight);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      if (id === 'suggest') {
        await article.locator('.wf-ghost').first().waitFor();
        await checkGhost(article);
        await article.locator('.wf-body[data-step="2"]').waitFor();
        assert.equal(await article.locator('.wf-ghost').count(), 0);
      }
      if (id === 'plugins') {
        await article.locator('.language-services__status.is-enabled').waitFor();
      }
      if (id === 'ecosystem') {
        await article
          .locator('.service-extensions__developer.is-open .plugin-dev__connect')
          .waitFor();
        assert.ok(
          await article
            .locator('.wf-preferences')
            .evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
          'Expanded plugin settings overflow',
        );
      }
      if (id === 'picker') {
        await article.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
        assert.ok(Math.abs((await article.boundingBox()).y - navHeight) < 1);
        await article.locator('.wp-rows [aria-selected=true]').getByText('guide.md').waitFor();
        assert.equal(await article.locator('.wp-combo input').inputValue(), 'guide.md');
      }
      if (id === 'diff') {
        await article.locator('.wf-revert').waitFor();
        assert.equal(await article.locator('.history-markdown-word--added').count(), 2);
        await article.locator('.history-diff__pending').first().waitFor();
        assert.equal(await article.locator('.history-markdown-word--added').count(), 1);
      }
      if (id === 'git') {
        await article.getByText('HEAD', { exact: true }).waitFor();
        await article.locator('.workspace-changes__search--open').waitFor();
        await article.getByText('HEAD', { exact: true }).waitFor({ state: 'hidden' });
        assert.equal(await article.locator('.workspace-changes__file').count(), 2);
      }
    }
    await page.locator('#demo').evaluate((el) => el.scrollIntoView({ behavior: 'instant' }));
    const app = page.frameLocator('.demo-app-frame');
    await app.locator('html[lang^=en][data-theme=dark]').waitFor();
    await language.click();
    await page.locator('#theme-toggle').click();
    await app.locator('html[lang^=zh][data-theme=light]').waitFor();
    await page.waitForTimeout(570);
    assert.equal(await glyph.evaluate((el) => getComputedStyle(el).transform), before);

    // 复现高 DPI 笔记本的可用视口，检查从导航进入后无需再滚动就能看见底栏。
    await page.setViewportSize({ width, height: width === 1440 ? 771 : 844 });
    await page
      .locator('#demo')
      .evaluate((el) => el.scrollIntoView({ behavior: 'instant', block: 'start' }));
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    const demo = await page.locator('.demo-app-frame').boundingBox();
    const heading = await page.locator('.demo-intro h2').boundingBox();
    assert.ok(heading.y >= (await page.locator('.site-header').boundingBox()).height - 1);
    assert.ok(demo.y + demo.height <= page.viewportSize().height + 1, JSON.stringify(demo));
    if (width === 1440) {
      assert.ok(Math.abs(demo.width / demo.height - 1.5) < 0.002);
      assert.ok(Math.abs((await app.locator('html').evaluate((el) => el.clientWidth)) - 1200) <= 1);
    }
    await app.locator('.moki-welcome__row').filter({ hasText: '示例笔记' }).click();
    await app.locator('.tabbar__tab-name').filter({ hasText: '示例笔记.md' }).first().waitFor();
    assert.deepEqual(errors, []);
    console.log(
      width,
      '21 standalone scenes, picker, history and Git comparisons, language animation and scaled editor passed',
    );
    await page.close();
  }
} finally {
  await browser.close();
}
