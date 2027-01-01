import { expect, test } from '@playwright/test';

const illustration =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI4MCIgaGVpZ2h0PSI0MCI+PHJlY3Qgd2lkdGg9IjgwIiBoZWlnaHQ9IjQwIiBmaWxsPSJza3libHVlIi8+PC9zdmc+';

/** 通过真实的媒体入口展开文内属性栏，使后续折叠按钮下移到用户实际看到的位置。 */
async function openMedia(page, image) {
  const media = image ? '![示例]()' : '[示例](./before.md)';
  const content = media + '\n\n## 第一节\n\n折叠范围\n\n## 第二节\n\n保留正文';
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(content));
  const editor = page.locator('.milkdown-editor');
  await expect(editor).toBeVisible({ timeout: 20000 });
  if (image) await editor.locator('.moki-image-empty').click();
  else await editor.locator('a').click({ button: 'right' });
  await expect(page.locator('#milkdown-media-address')).toBeFocused();
  return editor;
}

for (const image of [false, true]) {
  for (const dirty of [false, true]) {
    test(`${image ? '图片' : '链接'}属性栏${dirty ? '修改后' : '未修改时'}首次点击下方折叠按钮即生效`, async ({
      page,
    }) => {
      const editor = await openMedia(page, image);
      const address = image ? illustration : './after.md';
      if (dirty) {
        await page.locator('#milkdown-media-text').fill('新说明');
        await page.locator('#milkdown-media-address').fill(address);
      }
      const first = editor.locator('h2').first();
      await first.hover();
      const fold = first.getByRole('button');
      await expect(fold).toHaveAttribute('aria-expanded', 'true');
      // 按下和松开间跨过浏览器绘制帧，确保失焦时收起属性栏不会吞掉这次原生点击。
      await fold.click({ delay: 60 });
      await expect(fold).toHaveAttribute('aria-expanded', 'false');
      await expect(editor.getByText('折叠范围')).toBeHidden();
      await expect(editor.getByText('保留正文')).toBeVisible();
      await expect(page.locator('.milkdown-media-form')).toHaveCount(0);
      if (dirty) {
        const markdown = await page.evaluate(() => window.trial.markdown());
        expect(markdown).toContain(`${image ? '!' : ''}[新说明](${address})`);
      }
    });
  }
}

test('链接文字变长后直接编辑后方图片，补源不会误改链接', async ({ page }) => {
  const content = '[原文](./test.md)\n\n![配图]()\n\n后续正文';
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(content));
  const editor = page.locator('.milkdown-editor');
  const address = page.locator('#milkdown-media-address');
  const text = page.locator('#milkdown-media-text');
  await editor.locator('a').click({ button: 'right' });
  await text.fill('扩展后的链接名称');
  await editor.locator('.moki-image-empty').click({ delay: 60 });
  await expect(text).toHaveValue('配图');
  await address.fill(illustration);
  await address.press('Enter');
  await expect(editor.locator('img[alt="配图"]')).toHaveJSProperty('naturalWidth', 80);
  const markdown = await page.evaluate(() => window.trial.markdown());
  expect(markdown.trim()).toBe(
    `[扩展后的链接名称](./test.md)\n\n![配图](${illustration})\n\n后续正文`,
  );
});

test('公式源码收起时下方链接首次点击可正常打开一次', async ({ page }) => {
  const content = '$$\nx^2 + a\n$$\n\n[示例](https://handoff.invalid/guide)';
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(content));
  const editor = page.locator('.milkdown-editor');
  await editor.locator('[data-type="math_block"]').dblclick();
  await expect(editor.locator('[data-type="math_source_block"]')).toBeVisible();
  await page.evaluate(async () => {
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('openLinksInEditor', false);
    window.openedLinks = [];
    /** 仅记录浏览器实际收到的打开请求，避免真实导航到外部网站。 */
    window.open = (url) => window.openedLinks.push(url);
  });
  await editor.locator('a').click({ delay: 60 });
  await expect(editor.locator('[data-type="math_source_block"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.openedLinks)).toEqual(['https://handoff.invalid/guide']);
});

test('第一块公式展开时可在原位置直接双击编辑下一块', async ({ page }) => {
  const content = '$$\nx^2 + a\n$$\n\n$$\nb\n$$\n\n后续正文';
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(content));
  const editor = page.locator('.milkdown-editor');
  const rendered = editor.locator('[data-type="math_block"]');
  const source = editor.locator('[data-type="math_source_block"]');
  await expect(rendered).toHaveCount(2, { timeout: 20000 });
  await rendered.first().dblclick();
  await expect(source).toHaveText('x^2 + a');
  // 同一次原生双击的两次按下都落在初始坐标，不能在中途重新查找上移后的公式。
  await rendered.dblclick({ delay: 60 });
  await expect(source).toHaveText('b');
  await expect(rendered).toHaveCount(1);
  await page.keyboard.insertText('+c');
  await expect(source).toHaveText('b+c');
  expect(await page.evaluate(() => window.trial.markdown())).toContain('x^2 + a');
});
