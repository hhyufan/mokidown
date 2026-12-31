import { expect, test } from '@playwright/test';

const portrait = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="680" height="1000"><rect width="100%" height="100%"/></svg>',
);

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/settings-harness.html');
  await page.waitForFunction(() => window.trial);
});

test('图库标题与评级同字号，优先撑宽卡片，窄窗换行且不溢出', async ({ page }) => {
  await page.evaluate((src) => {
    const items = ['2-01-晴空下的白色风车和远山', '短标题'].map((caption, index) => ({
      id: String(index), caption, src, rating: 'B',
      ratingOptions: [{ label: '归档', value: 'B', color: '#5982f6' }],
    }));
    return window.trial.renderGallery(items);
  }, portrait);
  const grid = page.locator('.plugin-ui-view__table-grid');
  await expect(grid.locator('table[style*="ratio"]')).toHaveCount(2);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [880, 196]) {
    const size = await grid.evaluate((element, width) => {
      element.style.width = width + 'px';
      const [card, other] = element.querySelectorAll('table');
      const title = card.querySelector('.plugin-ui-view__table-title');
      const rating = card.querySelector('.moki-colored-option-trigger');
      return {
        font: getComputedStyle(title).fontSize,
        rating: getComputedStyle(rating).fontSize,
        lines: Math.round(title.offsetHeight / parseFloat(getComputedStyle(title).lineHeight)),
        fits: element.scrollWidth === width && title.scrollWidth <= title.clientWidth,
        expanded: card.offsetWidth > other.offsetWidth,
      };
    }, width);
    expect(size.font).toBe(size.rating);
    expect(size.fits).toBe(true);
    if (width === 880) {
      expect(size.expanded).toBe(true);
      expect(size.lines).toBe(1);
    } else expect(size.lines).toBeGreaterThan(1);
  }
});

test('空标题的过滤蒙版与同尺寸原图保持等大，窄窗整张换行', async ({ page }) => {
  await page.evaluate((src) => {
    const ratingOptions = [{ label: '公开', value: 'A' }, { label: '受限', value: 'B' }];
    return window.trial.renderGallery([
      { id: 'visible', caption: '2-01-湖面上的云朵和风车.png', src, rating: 'A', ratingOptions },
      { id: 'filtered', caption: '', redactedLabel: '已过滤', redactedColorSource: src, rating: 'B', ratingOptions },
    ]);
  }, portrait);
  const grid = page.locator('.plugin-ui-view__table-grid');
  const mask = grid.locator('.plugin-ui-view__redacted-media');
  await expect(mask).toHaveAttribute('data-has-preview', 'true');
  await expect(mask).toHaveText('已过滤');
  await expect(grid.locator('img')).toHaveCount(1);
  await expect(grid.locator('table[style*="ratio"]')).toHaveCount(2);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [790, 500, 192]) {
    const size = await grid.evaluate((element, width) => {
      element.style.width = width + 'px';
      const image = element.querySelector('img');
      const cover = element.querySelector('.plugin-ui-view__redacted-media');
      return {
        image: [image.offsetWidth, image.offsetHeight],
        cover: [cover.offsetWidth, cover.offsetHeight],
        sameRow: image.closest('table').offsetTop === cover.closest('table').offsetTop,
        fits: element.scrollWidth === width,
      };
    }, width);
    expect(size.cover).toEqual(size.image);
    expect(size.image[1]).toBeGreaterThanOrEqual(width === 192 ? 240 : 350);
    expect(size.sameRow).toBe(width === 790);
    expect(size.fits).toBe(true);
  }
});
