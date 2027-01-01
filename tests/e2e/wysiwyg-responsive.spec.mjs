import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const article = readFileSync(new URL('../fixtures/wysiwyg/responsive.md', import.meta.url), 'utf8');
const adjacent = [
  '```javascript', 'const message = 123;', '```', '',
  '```extremelylongprogramminglanguagethatcouldbeapath', 'const value = 123;', '```', '',
  '```css', 'article { color: red }', '```',
].join('\n');

/** 载入真实编辑器，通过应用配置切换字号和行高，确保测量包含折叠栏和工具区。 */
async function open(page, theme = 'light', size = 24, content = article) {
  await page.emulateMedia({ colorScheme: theme });
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(content));
  await expect(page.locator('.milkdown-editor')).toBeVisible();
  await page.evaluate(async ({ theme, size }) => {
    document.documentElement.dataset.theme = theme;
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.setState({ fontSize: size, lineHeight: Math.round(size * 24 / 14), previewZoomSync: true });
    await document.fonts.ready;
  }, { theme, size });
  await expect(page.locator('.milkdown-editor')).toHaveCSS('font-size', size + 'px');
}

/** 确认控件的边界与实际点击命中对象，避免按钮有布局框却被滚动区或相邻工具条裁掉。 */
async function reachable(locator) {
  await expect(locator).toBeVisible();
  await expect.poll(() => locator.evaluate((element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    // Chromium 在非整数行高滚动后可能出现不足半个 CSS 像素的舍入偏差。
    return left >= -0.5 && top >= -0.5 && right <= innerWidth + 0.5
      && bottom <= innerHeight + 0.5 && element.contains(hit);
  })).toBe(true);
}

/** 检查整篇文档和编辑器都没有横向滚动，允许表格拥有独立滚动区。 */
async function expectPageFits(page) {
  expect(await page.locator('html,body,.md-preview,.milkdown-editor').evaluateAll((nodes) =>
    nodes.every((node) => node.scrollLeft === 0 && node.scrollWidth <= node.clientWidth + 1),
  )).toBe(true);
}

test('大字号下表头不被尺寸按钮遮住，横滚后只操作可见列并同步列宽', async ({ page }) => {
  await page.setViewportSize({ width: 340, height: 570 });
  await open(page);
  const header = page.locator('th');
  const scroll = page.locator('.moki-table__scroll');
  const edit = page.locator('.moki-table__edit');
  const insert = page.locator('.moki-table__insert--column');
  await header.first().hover();
  await reachable(edit);
  const first = await header.first().boundingBox();
  const button = await edit.boundingBox();
  expect(first.width).toBeGreaterThanOrEqual(3 * 24 + 26);
  expect(first.height).toBeLessThan(60);
  expect(button.x + button.width).toBeLessThanOrEqual(first.x);
  await edit.click();
  await reachable(page.locator('.ft__table-panel'));
  await page.keyboard.press('Escape');
  await expect(page.locator('.ft__table-panel')).toHaveCount(0);
  await header.nth(1).hover();
  await expect(insert).toBeVisible();
  await scroll.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
  await expect(insert).toBeHidden();
  await header.last().hover();
  await reachable(insert);
  await insert.click();
  await expect(header).toHaveCount(5);
  await expect(header.nth(3)).toHaveText('默认值');
  await expect(header.last()).toHaveText('');
  expect(await scroll.evaluate((element) => element.scrollWidth)).toBeGreaterThanOrEqual(5 * (3 * 24 + 26));
  await expectPageFits(page);
  await page.keyboard.press('Control+z');
  await expect(header).toHaveCount(4);
  await page.setViewportSize({ width: 920, height: 570 });
  await expect.poll(() => scroll.evaluate((element) => element.scrollWidth === element.clientWidth)).toBe(true);
});

test('跨行的 Tab 与 Shift+Tab 显示完整目标列，末格续行也回到首列', async ({ page }) => {
  await page.setViewportSize({ width: 340, height: 570 });
  await open(page);
  const scroll = page.locator('.moki-table__scroll');
  const header = page.locator('th');
  await header.first().click();
  for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
  await expect.poll(() => scroll.evaluate((node) => node.scrollLeft)).toBe(0);
  expect(await page.evaluate(() => window.getSelection().toString())).toContain('very_long_table');
  await page.keyboard.press('Shift+Tab');
  await expect.poll(() => scroll.evaluate((node) => node.scrollWidth - node.clientWidth - node.scrollLeft)).toBeLessThan(1);
  expect(await page.evaluate(() => window.getSelection().toString())).toBe('默认值');
  await page.locator('td').last().click();
  await page.keyboard.press('Tab');
  await expect(page.locator('tr')).toHaveCount(4);
  await expect.poll(() => scroll.evaluate((node) => node.scrollLeft)).toBe(0);
  await page.keyboard.insertText('新行');
  await expect(page.locator('tr').last().locator('td').first()).toHaveText('新行');
  await expectPageFits(page);
});

test('代码语言下拉向上翻转，缩小窗口后可滚动，Esc 保持原始语言', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 410 });
  await open(page, 'dark', 20, adjacent);
  const buttons = page.locator('.language-button');
  const menu = page.locator('.language-picker .list-wrapper');
  const longLanguage = buttons.nth(1);
  await expect(longLanguage).toHaveCSS('text-overflow', 'ellipsis');
  await buttons.last().click();
  await reachable(menu);
  const box = await menu.boundingBox();
  expect(box.y + box.height).toBeLessThan((await buttons.last().boundingBox()).y);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(buttons.last()).toBeFocused();
  await expect(buttons.last()).toHaveText('css');
  await buttons.first().click();
  await page.setViewportSize({ width: 276, height: 240 });
  await reachable(menu);
  expect(await menu.locator('.language-list').evaluate((list) => list.scrollHeight > list.clientHeight)).toBe(true);
  await menu.locator('.search-input').fill('python');
  await page.keyboard.press('Enter');
  await expect(buttons.first()).toHaveText(/python/i);
  await expect(menu).toHaveCount(0);
  await expectPageFits(page);
});

test.describe('720×960 设备像素，200% 缩放的等效 CSS 视口', () => {
  test.use({ viewport: { width: 360, height: 480 }, deviceScaleFactor: 2 });

  for (const theme of ['light', 'dark']) {
    test(theme + ' 长标题可折叠、表格独立横滚，语言菜单和图片操作均可点击', async ({ page }) => {
      await open(page, theme);
      expect(await page.evaluate(() => devicePixelRatio)).toBe(2);
      const heading = page.locator('h1');
      await expectPageFits(page);
      await heading.hover({ position: { x: 20, y: 30 } });
      const fold = heading.locator('.md-preview__fold');
      await reachable(fold);
      await fold.click();
      await expect(page.locator('table')).toBeHidden();
      await fold.click();
      await expect(page.locator('table')).toBeVisible();

      const last = page.locator('th').last();
      await last.hover();
      await reachable(last);
      expect(await page.locator('.moki-table__scroll').evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
      await expectPageFits(page);

      // 首先滚到占位块，等离屏代码块真正挂载后才能操作语言下拉。
      const code = page.locator('.milkdown-code-block').first();
      await code.scrollIntoViewIfNeeded();
      const language = code.locator('.language-button');
      await expect(language).toBeVisible();
      await language.evaluate((node) => node.scrollIntoView({ block: 'center' }));
      await reachable(language);
      await reachable(code.locator('.md-code-execution__toolbar button').first());
      await language.click();
      const selector = page.locator('.language-picker .list-wrapper');
      await reachable(selector);
      await page.locator('.md-preview').evaluate((element) => { element.scrollTop += 60; });
      await reachable(selector);
      await page.keyboard.press('Escape');
      await expect(selector).toHaveCount(0);

      const picture = page.locator('img[alt="MokiDown"]');
      await picture.scrollIntoViewIfNeeded();
      await reachable(picture);
      expect((await picture.boundingBox()).width).toBeLessThanOrEqual((await heading.boundingBox()).width);
      await picture.click();
      const toolbar = page.locator('.moki-ui-image-preview-operations');
      await expect(toolbar).toBeVisible();
      for (const button of await toolbar.locator('button:visible').all()) await reachable(button);
      await toolbar.locator('button[aria-haspopup="menu"]').click();
      await reachable(page.locator('.moki-ui-image-preview-menu [role="menu"]'));
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(toolbar).toHaveCount(0);
      await expectPageFits(page);
    });
  }
});
