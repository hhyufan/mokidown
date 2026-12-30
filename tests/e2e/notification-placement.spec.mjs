import { expect, test } from '@playwright/test';

for (const [name, path, selector] of [
  ['workspace', '/', '.titlebar'],
  ['reader', '/?reader&content=%23%20Document', '.reader__header'],
]) {
  test(`notifications stay below the ${name} header as it resizes`, async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 700 });
    await page.goto(path);
    const header = page.locator(selector);
    await expect(header).toBeVisible({ timeout: 20000 });
    if (name === 'workspace') await expect(header.locator('.titlebar__btn--close')).toBeVisible();
    await page.evaluate(async () => {
      const { default: store } = await import('/src/store/useNotificationStore.js');
      store.getState().notify('info', 'Placement test', '', 0);
      store.getState().notify('warning', 'Second placement test', '', 0);
    });
    for (const width of [1100, 540]) {
      await page.setViewportSize({ width, height: 700 });
      await expect.poll(async () => {
        const bottom = await header.evaluate((el) => el.getBoundingClientRect().bottom);
        const container = page.locator('.notif-container');
        const top = await container.evaluate((el) => el.getBoundingClientRect().top);
        const offsets = await container.locator('.notif').evaluateAll((notices) =>
          notices.map((el) => el.getBoundingClientRect().top).sort((a, b) => a - b),
        );
        return [top - bottom, offsets[0] - bottom, offsets.length, offsets[1] > offsets[0]];
      }).toEqual([16, 16, 2, true]);
    }
  });
}
