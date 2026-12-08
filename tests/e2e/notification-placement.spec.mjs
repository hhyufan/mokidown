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
      const antPlacement = document.createElement('div');
      antPlacement.className = 'ant-notification ant-notification-topRight';
      antPlacement.style.top = '24px';
      document.body.append(antPlacement);
    });
    for (const width of [1100, 540]) {
      await page.setViewportSize({ width, height: 700 });
      await expect.poll(async () => {
        const bottom = await header.evaluate((el) => el.getBoundingClientRect().bottom);
        const notification = page.locator('.notif').filter({ hasText: 'Placement test' });
        const noticeTop = await notification.evaluate((el) => el.getBoundingClientRect().top);
        const antTop = await page.locator('.ant-notification-topRight').evaluate((el) =>
          parseFloat(getComputedStyle(el).top),
        );
        return [noticeTop - bottom, antTop - bottom];
      }).toEqual([16, 16]);
    }
  });
}
