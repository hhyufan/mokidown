import { expect, test } from '@playwright/test';

test('plugin development docs open as an interactive HTML editor tab', async ({ page }) => {
  await page.goto('/tests/settings-harness.html?plugin-docs');
  const openDocs = async () => {
    await expect(page.locator('.settings-modal')).toBeVisible();
    await page
      .getByRole('navigation')
      .getByRole('button', { name: /^(Plugins|插件)$/ })
      .click();
    await page.getByRole('button', { name: /^(Plugin development|插件开发)$/ }).click();
    await page.getByRole('button', { name: /^(Plugin development docs|插件开发文档)$/ }).click();
  };
  await openDocs();
  await expect(page.locator('.settings-modal')).toBeHidden();
  const docs = page.frameLocator('.editor-content__builtin-html iframe');
  await expect(docs.locator('main h1')).toBeVisible();
  await docs.locator('#api-filter').fill('editor.getActiveDocument');
  await expect(docs.locator('.api-card:visible')).toHaveCount(1);
  const match = docs.locator('.api-member:visible');
  await expect(match).toHaveCount(1);
  await match.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(match.locator('.api-description')).toContainText('Promise<PluginDocument | null>');
  await expect(match.locator('.api-description')).toContainText('未保存内容');
  await docs.locator('#api-filter').fill('customEditors.postMessage');
  await expect(match).toHaveCount(2);
  await docs.locator('#api-filter').fill('expectedChecksum');
  await expect(match).toHaveCount(2);
  await docs.locator('#api-filter').fill('sdk.nonExistent');
  await expect(docs.locator('#api-empty')).toBeVisible();
  await docs.locator('#api-filter').clear();
  await expect(docs.locator('#api-empty')).toBeHidden();
  await page.getByRole('button', { name: 'Open settings' }).click();
  await openDocs();
  expect(await page.evaluate(() => window.trial.docsTabs())).toHaveLength(1);
});

test('插件文档跳至长章节中部和返回上方时，目录始终跟随当前章节', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 760 });
  await page.goto('/docs/plugins/index.html?theme=dark');
  const current = page.locator('nav [aria-current="location"]');
  await page.evaluate(() => document.fonts.ready);
  for (const id of ['manifest', 'api', 'editor', 'api', 'overview']) {
    await page.locator('#' + id).evaluate((section) => {
      const offset = section.id === 'api' ? section.offsetHeight / 2 : -128;
      window.scrollTo({
        top: section.getBoundingClientRect().top + window.scrollY + offset,
        behavior: 'instant',
      });
    });
    await expect(current).toHaveAttribute('href', '#' + id);
  }
  await page.setViewportSize({ width: 390, height: 800 });
  await page.locator('.api-member').evaluateAll((members) => {
    for (const member of members) member.open = true;
  });
  await expect
    .poll(() =>
      page
        .locator('.api-member')
        .evaluateAll((members) =>
          members
            .filter((member) => member.scrollWidth > member.clientWidth + 1)
            .map((member) => member.dataset.member),
        ),
    )
    .toEqual([]);
});
