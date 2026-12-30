import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/settings-harness.html');
  await page.waitForFunction(() => window.trial);
});

test('paths and their directory buttons share a compact center line', async ({ page }) => {
  const paths = page.locator('.settings-path-input.moki-ui-input-affix-wrapper');
  await expect(paths).toHaveCount(2);
  await paths.first().locator('input').fill('C:/Code/React/mokidown');
  await paths.first().screenshot({ path: 'test-results/directory-field.png' });
  for (const path of await paths.all()) {
    const field = await path.boundingBox();
    const input = await path.locator('input').boundingBox();
    const icon = await path.locator('button svg').boundingBox();
    expect(field.height).toBeLessThanOrEqual(32);
    expect(Math.abs(icon.y + icon.height / 2 - input.y - input.height / 2)).toBeLessThan(0.6);
    expect(input.x + input.width).toBeLessThan(icon.x);
  }
});

/** 拖动设置滑块并等待受控值更新。 */
async function drag(page, source, endX) {
  const box = await source.boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(endX, y, { steps: 10 });
  await page.mouse.up();
}

test('quick snapshot value sliders follow a handle drag in both directions', async ({ page }) => {
  await page.getByRole('button', { name: '快速截图', exact: true }).click();
  const rails = page.locator('.snapshot-quick-settings .moki-ui-slider');
  await expect(rails).toHaveCount(2);
  for (const rail of await rails.all()) {
    await rail.scrollIntoViewIfNeeded();
    const handle = rail.getByRole('slider');
    const box = await rail.boundingBox();
    const min = Number(await handle.getAttribute('aria-valuemin'));
    const max = Number(await handle.getAttribute('aria-valuemax'));
    expect(max).toBeGreaterThan(min);
    /** 取得设置控件实际显示的取值。 */
    const value = async () => (Number(await handle.getAttribute('aria-valuenow')) - min) / (max - min);
    await drag(page, handle, box.x + box.width * 0.8);
    await expect.poll(value).toBeGreaterThan(0.65);
    await drag(page, handle, box.x + box.width * 0.2);
    await expect.poll(value).toBeLessThan(0.35);
  }
});

test('every quick snapshot segmented switch supports dragging, clicking and arrow keys', async ({ page }) => {
  await page.getByRole('button', { name: '快速截图', exact: true }).click();
  const groups = page.locator('.snapshot-quick-settings .moki-ui-segmented');
  await expect(groups).toHaveCount(5);
  for (const group of await groups.all()) {
    await group.scrollIntoViewIfNeeded();
    const buttons = group.locator('.moki-ui-segmented-item');
    const from = buttons.first();
    const to = buttons.last();
    await from.click();
    const box = await to.boundingBox();
    await drag(page, from, box.x + box.width / 2);
    await expect(to).toHaveClass(/item-selected/);
    await from.click();
    await expect(from).toHaveClass(/item-selected/);
    await page.keyboard.press('ArrowRight');
    await expect(buttons.nth(1)).toHaveClass(/item-selected/);
  }
});
