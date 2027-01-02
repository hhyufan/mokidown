import { expect, test } from '@playwright/test';
import { expectLinkLine } from './linkLine.mjs';

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/settings-harness.html');
  await page.waitForFunction(() => window.trial);
});

test('关于页的外部链接和 Star 只在文字下方展开底线', async ({ page }) => {
  await page.locator('.settings-nav').getByRole('button', { name: '关于', exact: true }).click();
  const labels = page.locator('.settings-about__link-label');
  await expect(labels).toHaveCount(5);
  const releases = page.getByRole('link', { name: /更新说明/ });
  await expect(releases).toHaveAttribute('href', 'https://github.com/hhyufan/mokidown/releases');
  await releases.hover();
  await expect(releases).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  for (const label of await labels.all()) {
    await label.hover();
    await expectLinkLine(label, true);
    await page.mouse.move(0, 0);
    await expectLinkLine(label, false);
  }
  await releases.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(releases).toBeFocused();
  await expectLinkLine(releases.locator('.settings-about__link-label'), true);
});

test('切换设置在原位淡出旧页并淡入新页，快速连点以最后一次选择为准', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const nav = page.locator('.settings-nav');
  const surface = page.locator('.settings-modal__body');
  const frames = await nav.getByRole('button', { name: '外观', exact: true }).evaluate(async (button) => {
    const area = document.querySelector('.settings-modal__body');
    const start = area.startViewTransition?.bind(area);
    if (!start) return null;
    let transition;
    /** 记录真实过渡就绪时的淡入和淡出关键帧。 */
    area.startViewTransition = (callback) => (transition = start(callback));
    button.click();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await transition.ready;
    return document.getAnimations().filter((animation) =>
      animation.animationName === 'settings-page-opacity'
    ).map(({ effect }) => {
      const { direction, duration, delay, fill } = effect.getTiming();
      return { direction, duration, delay, fill, keys: effect.getKeyframes().map((frame) => ({
        opacity: Number(frame.opacity), transform: frame.transform,
      })) };
    });
  });
  if (frames) {
    expect(frames).toHaveLength(2);
    for (const { keys, fill } of frames) {
      expect(keys.every((frame) => !frame.transform)).toBe(true);
      expect(keys.map((key) => key.opacity)).toEqual([0, 1]);
      expect(fill).toBe('both');
    }
    const out = frames.find((frame) => frame.direction === 'reverse');
    const incoming = frames.find((frame) => frame.direction === 'normal');
    expect(incoming.delay).toBeGreaterThanOrEqual(out.delay + out.duration);
  }
  await surface.evaluate((area) => { area.startViewTransition = undefined; });
  await nav.getByRole('button', { name: '编辑器', exact: true }).click();
  await nav.getByRole('button', { name: '快捷键', exact: true }).click();
  await expect(surface.locator('.settings-hero')).toContainText('快捷键');
  await expect(surface.locator('.settings-modal__pane')).toHaveCSS('transform', 'none');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await nav.getByRole('button', { name: '外观', exact: true }).click();
  await expect(surface.locator('.settings-hero')).toContainText('外观');
  await expect(surface).toHaveCSS('opacity', '1');
});

test('设置在胶囊内检索并定位正文，退出后滑块回到命中分类', async ({ page }) => {
  const nav = page.locator('.settings-nav');
  const slider = nav.locator('.settings-nav__indicator');
  await nav.getByRole('button', { name: '搜索设置' }).click();
  const search = nav.getByRole('textbox');
  await expect(search).toBeFocused();
  await search.fill('预览字号');
  await expect(nav.getByRole('status')).toHaveText('1/1');
  await expect(nav.getByRole('listbox')).toHaveCount(0);
  await expect(slider).toHaveCSS('opacity', '0');
  await expect(page.locator('[data-settings-highlight]')).toBeInViewport();
  await search.press('Escape');
  const active = nav.getByRole('button', { name: '渲染器', exact: true });
  await expect(active).toHaveAttribute('aria-pressed', 'true');
  await expect(slider).toHaveCSS('opacity', '1');
  await expect
    .poll(async () => {
      const [marker, button] = await Promise.all([slider.boundingBox(), active.boundingBox()]);
      return Math.abs(marker.x + marker.width / 2 - button.x - button.width / 2);
    })
    .toBeLessThan(0.6);
});

test('窄屏下设置导航和各分类均不产生横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.evaluate(() => window.trial.setTheme('dark'));
  const nav = page.locator('.settings-nav');
  const sections = nav.locator('.settings-nav__button[aria-pressed]');
  await expect(sections).toHaveCount(10);
  const content = page.locator('.settings-modal__content');
  for (const section of await sections.all()) {
    await section.click();
    await expect(section).toHaveAttribute('aria-pressed', 'true');
    const label = await section.getAttribute('aria-label');
    const card = content.locator('.settings-hero');
    await expect(card).toHaveCount(1);
    await expect(card.getByRole('heading')).toBeVisible();
    await expect(card.locator('.settings-feature__art, .settings-about__art')).toBeVisible();
    for (const area of [nav, content]) {
      expect(await area.evaluate((el) => el.scrollWidth - el.clientWidth), label).toBe(0);
    }
  }
});

test('插件和快捷键卡片内的检索只筛选当前列表', async ({ page }) => {
  const nav = page.locator('.settings-nav');
  const card = page.locator('.settings-hero');
  await nav.getByRole('button', { name: '插件', exact: true }).click();
  await expect(card.getByRole('switch', { name: '启用语言服务' })).toBeChecked();
  await expect
    .poll(() => card.locator('img').evaluate((image) => image.naturalWidth))
    .toBeGreaterThan(0);
  await card.getByRole('textbox').fill('rust');
  await expect(page.locator('.language-services__list')).toContainText('rust-analyzer');
  await expect(page.locator('.language-services__list')).not.toContainText('TypeScript');
  await nav.getByRole('button', { name: '快捷键', exact: true }).click();
  await expect(card.getByRole('textbox')).toHaveValue('');
  await card.getByRole('textbox').fill('切换侧边栏');
  await expect(page.locator('.shortcut-input__field')).toHaveCount(1);
  await expect(page.locator('.setting-row__label').last()).toHaveText('切换侧边栏');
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

test('常用窗口下 AI 和快速截图没有空白滚动区，切换导出动作时滑块连续移动', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 733 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const content = page.locator('.settings-modal__content');
  for (const name of ['AI', '快速截图']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect.poll(() => content.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
  }
  const actions = page.locator('.snapshot-quick-settings__top-actions');
  const rail = actions.locator('.moki-ui-segmented');
  const reset = await actions.getByRole('button').boundingBox();
  expect(reset.width).toBe(reset.height);
  expect(reset.height).toBe((await rail.boundingBox()).height);
  const moving = await rail.evaluate(async (el) => {
    const thumb = el.querySelector('.moki-ui-segmented-thumb');
    const start = thumb.getBoundingClientRect().left;
    el.querySelector('[aria-checked="false"]').click();
    await new Promise(requestAnimationFrame);
    const slide = thumb.getAnimations().find((item) => item.transitionProperty === 'left');
    if (!slide) return false;
    await slide.finished;
    const target = el.querySelector('[aria-checked="true"]').getBoundingClientRect().left;
    return start !== target && Math.abs(thumb.getBoundingClientRect().left - target) < 1;
  });
  expect(moving).toBe(true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(rail.locator('.moki-ui-segmented-thumb')).toHaveCSS('transition-duration', '0s');
});

test('Mermaid 背板按钮的图标居中，切换语言和调整宽度后文字仍留有间距', async ({ page }) => {
  await page.getByRole('button', { name: '笔记', exact: true }).click();
  const chips = page.locator('.mermaid-backdrop-chip');
  await expect(chips).toHaveCount(3);
  for (const width of [1024, 800, 390]) {
    if (width === 800) {
      await page.evaluate(async () => (await import('/src/i18n/index.js')).default.changeLanguage('en'));
    }
    await page.setViewportSize({ width, height: 733 });
    for (const chip of await chips.all()) {
      const spacing = await chip.evaluate((el) => {
        const sample = el.querySelector('.mermaid-backdrop-chip__sample');
        const svg = sample.querySelector('svg').getBoundingClientRect();
        const box = sample.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el.querySelector('.mermaid-backdrop-chip__label'));
        const text = range.getBoundingClientRect();
        return {
          offset: Math.abs(svg.x + svg.width / 2 - box.x - sample.clientWidth / 2),
          gap: Math.min(text.left - box.right, el.getBoundingClientRect().right - text.right),
        };
      });
      expect(spacing.offset).toBeLessThan(1);
      expect(spacing.gap).toBeGreaterThanOrEqual(5);
    }
  }
});

test('quick snapshot value sliders follow a handle drag in both directions', async ({ page }) => {
  await page.getByRole('button', { name: '快速截图', exact: true }).click();
  const rails = page.locator('.snapshot-quick-settings .moki-ui-slider');
  await expect(rails).toHaveCount(2);
  for (const rail of await rails.all()) {
    await rail.scrollIntoViewIfNeeded();
    const handle = rail.getByRole('slider');
    // 淡入期间滑块已有尺寸，但指针仍会命中过渡层。等把手实际可交互后再按坐标拖动。
    await handle.click({ trial: true });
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
