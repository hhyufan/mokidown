import { test, expect } from '@playwright/test';

const viewer = '.moki-ui-image-preview';
/** 定位当前预览图片。 */
const picture = (page) => page.locator(viewer + '-img');
/** 从预览工具栏执行指定操作。 */
const operation = (page, name) => page.locator(viewer + '-operations-operation-' + name);
/** 读取图片可见区域的中心点。 */
const center = async (locator) => {
  const { x, y, width, height } = await locator.boundingBox();
  return { x: x + width / 2, y: y + height / 2 };
};
/** 按位移模拟图片平移手势。 */
async function pan(page, dx, dy) {
  const { x, y } = await center(picture(page));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/image-preview-harness.html');
  const thumbnail = page.getByAltText('Photo 0');
  await thumbnail.hover();
  await expect(page.locator('.moki-ui-image-mask').first()).toHaveCSS('opacity', '1');
  await thumbnail.click();
  await expect(picture(page)).toBeVisible();
  await expect(page.locator(viewer + '-progress')).toHaveText('1 / 2');
});

test('release preserves pan at fit, at 70% and after rotation', async ({ page }) => {
  const img = picture(page);
  const initial = await img.boundingBox();
  const start = await center(img);
  await pan(page, 95, -40);
  await expect.poll(() => center(img)).toEqual({ x: start.x + 95, y: start.y - 40 });
  await operation(page, 'zoomOut').click();
  await expect(operation(page, 'zoomOut')).toBeDisabled();
  await expect.poll(async () => (await img.boundingBox()).width / initial.width).toBeCloseTo(0.7, 3);
  const small = await center(img);
  await pan(page, -46, 22);
  await operation(page, 'rotateRight').click();
  await expect.poll(async () => (await img.boundingBox()).height / initial.width).toBeCloseTo(0.7, 3);
  const rotated = await center(img);
  expect(rotated.x).toBeCloseTo(small.x - 46, 1);
  expect(rotated.y).toBeCloseTo(small.y + 22, 1);
  await pan(page, 28, 16);
  await page.mouse.wheel(0, 120);
  await expect.poll(async () => (await center(img)).x).toBeCloseTo(rotated.x + 28, 1);
  await page.keyboard.press('0');
  await expect.poll(() => center(img)).toEqual(start);
});

test('wheel and double click use pane coordinates and gallery navigation resets the transform', async ({ page }) => {
  const img = picture(page);
  const start = await center(img);
  const initial = await img.boundingBox();
  await page.mouse.move(start.x + 64, start.y - 16);
  await page.mouse.wheel(0, -120);
  await expect.poll(async () => (await img.boundingBox()).width / initial.width).toBeCloseTo(1.5, 3);
  expect((await center(img)).x).toBeCloseTo(start.x - 32, 1);
  expect((await center(img)).y).toBeCloseTo(start.y + 8, 1);
  await img.dblclick();
  await expect.poll(async () => (await img.boundingBox()).width / initial.width).toBeCloseTo(1, 3);
  await operation(page, 'flipX').click();
  await expect.poll(() => page.evaluate(() => window.transforms.at(-1).transform.flipX)).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect(img).toHaveAttribute('alt', 'Photo 1');
  await expect(page.locator(viewer + '-progress')).toHaveText('2 / 2');
  await expect(page.locator(viewer + '-switch-right')).toBeDisabled();
  await expect(img).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
  await page.locator(viewer + '-switch-left').click();
  await expect(img).toHaveAttribute('alt', 'Photo 0');
  await page.keyboard.press('Escape');
  await expect(img).toBeHidden();
});

test('dragging never crosses the pane edges, and the reset tool clears all changes', async ({ page }) => {
  const img = picture(page);
  const pane = await page.locator('#pane').boundingBox();
  const original = await img.boundingBox();
  const reset = operation(page, 'reset');
  await expect(reset).toHaveAccessibleName(/复原图片|Reset image/);
  await operation(page, 'zoomOut').click();
  await operation(page, 'flipY').click();
  await operation(page, 'rotateLeft').click();
  await expect.poll(async () => (await img.boundingBox()).height / original.width).toBeCloseTo(0.7, 3);
  const start = await center(img);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(5, 5, { steps: 8 });
  await expect.poll(async () => (await img.boundingBox()).x).toBeCloseTo(pane.x, 1);
  expect((await img.boundingBox()).y).toBeCloseTo(pane.y, 1);
  await page.mouse.move(1270, 715, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => {
    const box = await img.boundingBox();
    return box.x + box.width;
  }).toBeCloseTo(pane.x + pane.width, 1);
  const box = await img.boundingBox();
  expect(box.y + box.height).toBeCloseTo(pane.y + pane.height, 1);
  await reset.click();
  await expect(img).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
  await expect.poll(() => img.boundingBox()).toEqual(original);
  await operation(page, 'zoomIn').click();
  await operation(page, 'zoomIn').click();
  await expect.poll(async () => (await img.boundingBox()).width / original.width).toBeCloseTo(2.25, 3);
  await pan(page, -660, -335);
  const zoomed = await img.boundingBox();
  expect(zoomed.x + zoomed.width).toBeCloseTo(pane.x + pane.width, 1);
  expect(zoomed.y + zoomed.height).toBeCloseTo(pane.y + pane.height, 1);
});

test('pinching can shrink to 70%, then a one-finger drag keeps that scale', async ({ page }) => {
  const session = await page.context().newCDPSession(page);
  const img = picture(page);
  const original = await img.boundingBox();
  const { x, y } = await center(img);
  /** 合成触摸输入以验证移动端图片操作。 */
  const touch = (type, ...offsets) => session.send('Input.dispatchTouchEvent', {
    type, touchPoints: offsets.map((dx, id) => ({ id, x: x + dx, y })),
  });
  await touch('touchStart', -120, 120);
  await touch('touchMove', -40, 40);
  await touch('touchEnd');
  await expect(operation(page, 'zoomOut')).toBeDisabled();
  await expect.poll(async () => (await img.boundingBox()).width / original.width).toBeCloseTo(0.7, 3);
  const small = await center(img);
  await touch('touchStart', 0);
  await touch('touchMove', 72);
  await touch('touchEnd');
  await expect.poll(async () => (await center(img)).x).toBeCloseTo(small.x + 72, 1);
});
