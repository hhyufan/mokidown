import { expect, test } from '@playwright/test';

/** 省略代演动画，保留每一步定位完成后的阅读时间。 */
async function openTour(page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('.moki-welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(() => new Promise((resolve) => requestIdleCallback(() => resolve())));
  await page.keyboard.press('Shift+F1');
  const tour = page.locator('.moki-tour');
  await expect(tour).toHaveAttribute('data-step', 'writing');
  await expect(tour).toHaveAttribute('data-positioned', 'true', { timeout: 15000 });
  await expect(tour.locator('.moki-tour__countdown')).toHaveText('5s');
  return tour;
}

/** 提示可能由独立浮层承载，比较两者在页面上的实际层级。 */
function layer(element) {
  let level = 0;
  for (let node = element; node; node = node.parentElement) {
    const { zIndex } = getComputedStyle(node);
    if (zIndex !== 'auto') level = Number(zIndex);
  }
  return level;
}

test('tour countdown pauses, resumes at five and advances after the last second', async ({
  page,
}) => {
  test.setTimeout(45000);
  const tour = await openTour(page);
  const countdown = tour.locator('.moki-tour__countdown');
  await countdown.click();
  await expect(countdown).toHaveAttribute('aria-pressed', 'true');
  await expect(countdown.locator('svg')).toBeVisible();
  const tip = page.locator('.moki-ui-tooltip:visible');
  for (const button of [countdown, tour.locator('.moki-tour__replay')]) {
    await button.hover();
    await expect(tip).toBeVisible();
    await expect(tip).toHaveText(await button.getAttribute('aria-label'));
    expect(await tip.evaluate(layer)).toBeGreaterThan(await tour.evaluate(layer));
    await page.mouse.move(0, 0);
    await expect(tip).toHaveCount(0);
  }
  await page.waitForTimeout(5200);
  await expect(tour).toHaveAttribute('data-step', 'writing');
  await countdown.click();
  await page.mouse.move(0, 0);
  await expect(countdown).toHaveAttribute('aria-pressed', 'false');
  for (const time of ['5s', '4s', '3s', '2s', '1s']) {
    await expect(countdown).toHaveText(time);
    await expect(tour).toHaveAttribute('data-step', 'writing');
  }
  await expect(tour).toHaveAttribute('data-step', 'toolbar');
  await expect(tour).toHaveAttribute('data-positioned', 'true');
  await expect(countdown).toHaveText('5s');
});

test('dragging the toolbar keeps the paused tour on the toolbar and the Wash button', async ({
  page,
}) => {
  test.setTimeout(45000);
  const tour = await openTour(page);
  const next = tour.locator('.moki-ui-btn-primary');
  const bar = page.locator('.ft--show[data-tour-toolbar]');
  const grip = bar.locator('.ft__grip');
  for (const step of ['toolbar', 'wash']) {
    if (step === 'wash') await page.emulateMedia({ reducedMotion: 'no-preference' });
    await next.click();
    await expect(tour).toHaveAttribute('data-step', step);
    await expect(tour.locator('.moki-tour__frame')).toBeVisible();
    await expect(grip).toBeVisible();
    const target = step === 'wash' ? bar.locator('.ft__color-wrap > button') : bar;
    const start = await grip.boundingBox();
    const x = start.x + start.width / 2;
    const y = start.y + start.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect(tour).toHaveAttribute('data-playing', 'false');
    await expect(tour.locator('.moki-tour__countdown')).toHaveAttribute('aria-pressed', 'true');

    // 既检查拖动中的首帧和中途，也检查松手后，避免只在过渡结束时才追上。
    for (const offset of [24, 94, 160, null]) {
      if (offset == null) await page.mouse.up();
      else await page.mouse.move(x + offset / 2, y + (y > 350 ? -offset : offset));
      const delta = await target.evaluate(async (node) => {
        await new Promise(requestAnimationFrame);
        const rect = node.getBoundingClientRect();
        const frame = document.querySelector('.moki-tour__frame').getBoundingClientRect();
        const bubble = document.querySelector('.moki-tour__bubble').getBoundingClientRect();
        return [
          frame.left + 5 - rect.left,
          frame.top + 5 - rect.top,
          Math.max(bubble.top - frame.bottom, frame.top - bubble.bottom) - 14,
        ];
      });
      for (const error of delta) expect(Math.abs(error)).toBeLessThan(1);
    }
    const end = await grip.boundingBox();
    expect(Math.abs(end.y - start.y)).toBeGreaterThan(140);
  }
});

test('replaying Wash explains the palette, then leaves the painted text unobstructed until Tasks', async ({
  page,
}) => {
  test.setTimeout(45000);
  const tour = await openTour(page);
  const next = tour.locator('.moki-ui-btn-primary');
  await next.click();
  await expect(tour).toHaveAttribute('data-step', 'toolbar');
  await next.click();
  await expect(tour).toHaveAttribute('data-step', 'wash');
  await tour.locator('.moki-tour__replay').click();
  await expect(page.locator('.ft__color-panel')).toBeVisible({ timeout: 10000 });
  await expect(tour.locator('.moki-tour__bubble')).toBeVisible();
  await expect(page.locator('.milkdown-editor .moki-text-color')).toBeVisible();
  await expect(page.locator('.ft--show')).toHaveCount(0);
  await expect(tour).toHaveAttribute('data-step', 'wash');
  expect(
    await tour.locator('.moki-tour__bubble, .moki-tour__frame, .moki-tour__resume').count(),
  ).toBe(0);
  await expect(tour).toHaveAttribute('data-playing', 'false');
  await expect(tour.locator('section, .moki-tour__frame')).toHaveCount(0);
  // 收起不会重新开始五秒倒计时。
  await expect(tour).toHaveAttribute('data-step', 'tasks', { timeout: 3000 });
  await expect(tour.locator('.moki-tour__bubble')).toBeVisible();
});

test('source and split count down during playback and manual navigation restarts autoplay', async ({
  page,
}) => {
  test.setTimeout(60000);
  const tour = await openTour(page);
  const next = tour.locator('.moki-ui-btn-primary');
  const countdown = tour.locator('.moki-tour__countdown');
  for (const step of ['toolbar', 'wash', 'tasks']) {
    await next.click();
    await expect(tour).toHaveAttribute('data-step', step);
    await expect(tour).toHaveAttribute('data-positioned', 'true');
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await next.click();
  await expect(tour).toHaveAttribute('data-step', 'mode');
  await expect(tour).toHaveAttribute('data-positioned', 'animating');
  await expect(countdown).toHaveText('5s');
  await expect(countdown).toHaveText('4s');
  await countdown.click();
  await expect(countdown).toHaveAttribute('aria-pressed', 'true');
  await expect(tour).toHaveAttribute('data-positioned', 'animating');

  // 在源码操作完成前手动翻页。新讲解应重新计时，不继承前一步的暂停状态。
  await next.click();
  await expect(tour).toHaveAttribute('data-step', 'split');
  await expect(tour).toHaveAttribute('data-positioned', 'animating');
  await expect(countdown).toHaveAttribute('aria-pressed', 'false');
  await expect(countdown).toHaveText('5s');
  await expect(countdown).toHaveText('4s');
  await expect(tour).toHaveAttribute('data-positioned', 'animating');
  await expect(page.locator('.editor-content__workspace--split')).toBeVisible();
  await expect(countdown).toHaveText('1s');
  await expect(tour).toHaveAttribute('data-step', 'split');
  await expect(tour).toHaveAttribute('data-step', 'console', { timeout: 15000 });
});

test('closing the first step cancels pending navigation and leaves the welcome page intact', async ({
  page,
}) => {
  const tour = await openTour(page);
  await tour.locator('.moki-tour__close').click();
  await expect(tour).toHaveCount(0);
  await expect(page.locator('.moki-welcome')).toBeVisible();
  // 越过原倒计时的截止时间，确认过期回调不会重新打开示例或工具栏。
  await page.waitForTimeout(5200);
  await expect(page.locator('.moki-tour, .tabbar__tab, .ft--show')).toHaveCount(0);
  await expect(page.locator('.moki-welcome')).toBeVisible();
});
