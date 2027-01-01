import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

// 与 GitHub README 相同的空行会把一对 HTML 标签分隔成多个 Markdown 语法节点。
const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
const parts = readme.match(/<details>[\s\S]*?<\/details>/g);
const sample = ['前言', ...parts, '后文'].join('\n\n');

/** 直接读取当前编辑器的持久化缓冲区，检查视图开关是否改写源文件。 */
function buffer(page) {
  return page.evaluate(async () =>
    (await import('/src/utils/editorBuffer.js')).getBuffer('surface.md', ''),
  );
}

for (const renderer of ['split', 'milkdown']) {
  test(renderer + ' pairs README disclosures with their image and table', async ({ page }) => {
    await page.route('**/screenshots/*', (route) =>
      route.fulfill({
        path: fileURLToPath(
          new URL('../../screenshots/' + route.request().url().split('/').pop(), import.meta.url),
        ),
      }),
    );
    await page.goto(
      '/tests/preview-harness.html?renderer=' + renderer + '&content=' + encodeURIComponent(sample),
    );
    const groups = page.locator('.md-preview details');
    await expect(groups).toHaveCount(2);
    const movie = groups.first().locator('img[alt="从空白页开始书写、运行示例和定位代码"]');
    const table = groups.last().locator('table');
    await expect(movie).toHaveCount(1);
    await expect(table).toHaveCount(1);
    await expect(table).toBeHidden();
    await expect(movie).toBeHidden();
    await expect(page.locator('.md-preview__html-block-preview[data-empty=true]')).toHaveCount(0);
    if (renderer === 'milkdown') await expect(movie).not.toHaveAttribute('data-moki-original-src');
    await groups.first().locator('summary').click();
    if (renderer === 'milkdown')
      await expect(movie).toHaveAttribute('data-moki-original-src', /hero-demo/);
    await expect(movie).toBeVisible();
    await expect.poll(() => movie.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(table).toBeHidden();
    await groups.last().locator('summary').click();
    await expect(table).toBeVisible();
    await groups.first().locator('summary').click();
    await expect(movie).toBeHidden();
    await expect(table).toBeVisible();
    await expect(page.getByText('后文', { exact: true }).first()).toBeVisible();
    if (renderer === 'milkdown') {
      await expect.poll(() => buffer(page)).toBe(sample);
      const last = page.locator('.ProseMirror > p').last();
      await last.click();
      await page.keyboard.press('End');
      await page.keyboard.insertText('继续');
      await expect.poll(() => buffer(page)).toContain('后文继续');
      const value = await buffer(page);
      expect(value.match(/<details>/g)).toHaveLength(2);
      expect(value.match(/<\/details>/g)).toHaveLength(2);
      expect(value).toContain('screenshots/hero-demo.gif');
      expect(value).toContain('screenshots/shortcuts.png');
      expect(value).not.toContain('<details open');
      await expect(table).toBeVisible();
    }
  });
}

test('nested Markdown is editable and open attributes round-trip independently of toggling', async ({
  page,
}) => {
  const text =
    '之前\n\n<details open>\n<summary>外层</summary>\n\n<details>\n\n<summary>内层</summary>\n\n**正文**\n\n</details>\n\n</details>\n\n之后';
  await page.goto(
    '/tests/preview-harness.html?renderer=milkdown&content=' + encodeURIComponent(text),
  );
  const inner = page.locator('details details');
  await expect(inner.locator('summary')).toBeVisible();
  await expect(inner.locator('strong')).toBeHidden();
  await inner.locator('summary').click();
  await inner.locator('strong').click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('新增');
  await expect.poll(() => buffer(page)).toContain('新增');
  await page.locator('summary').first().click();
  await expect(inner.locator('summary')).toBeHidden();
  const value = await buffer(page);
  expect(value).toContain('<details open>\n<summary>外层</summary>');
  expect(value).toContain('<details>\n\n<summary>内层</summary>');
  expect(value.match(/<\/details>/g)).toHaveLength(2);
});
