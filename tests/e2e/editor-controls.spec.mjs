import { expect, test } from '@playwright/test';

/** 在给定编辑模式中打开测试文件。 */
async function open(page, content, toolbar = false) {
  await page.goto(
    `/tests/milkdown-flow-harness.html?${toolbar ? 'toolbar&' : ''}content=${encodeURIComponent(content)}`,
  );
  await expect(page.locator('.milkdown-editor')).toBeVisible();
}

test('colour picker tracks leave room for the endpoint knobs', async ({ page }) => {
  await open(page, '正文\n', true);
  // 单击会应用上一次的文字颜色，双击才展开选择面板。
  await page.locator('.ft__color-wrap > button').dblclick();
  const panel = page.locator('.ft__color-panel');
  await expect(panel).toBeVisible();
  const hue = panel.locator('.moki-color-picker__hue');
  await hue.click({ position: { x: 0, y: 5 } });
  const gaps = await panel.evaluate((element) => {
    /** 读取控件的屏幕边界用于定位操作。 */
    const bounds = (name) => element.querySelector(`.moki-color-picker__${name}`).getBoundingClientRect();
    return {
      beforeHue: bounds('hue > .moki-color-picker__slider').left - bounds('eyedropper').right,
      afterAlpha: bounds('controls').right - bounds('alpha > .moki-color-picker__slider').right,
    };
  });
  expect(gaps.beforeHue).toBeGreaterThanOrEqual(7);
  expect(gaps.afterAlpha).toBeGreaterThanOrEqual(-0.5);
});

for (const theme of ['light', 'dark']) {
  test(`table insertion panel fits its fields and translucent button in ${theme} theme`, async ({
    page,
  }) => {
    await open(page, '正文\n', true);
    await page.locator('html').evaluate((element, theme) => {
      element.dataset.theme = theme;
    }, theme);
    await page.locator('.ft__table-wrap > button').click();
    const panel = page.locator('.ft__table-panel');
    await expect(panel).toBeVisible();
    const result = await panel.evaluate((panel) => {
      const bounds = panel.getBoundingClientRect();
      const fields = [...panel.querySelectorAll('form > *, .moki-ui-input-number')].map((el) =>
        el.getBoundingClientRect(),
      );
      return {
        fits: fields.every((box) => box.left >= bounds.left && box.right <= bounds.right),
        background: getComputedStyle(panel.querySelector('form > button')).backgroundColor,
        scroll: panel.scrollWidth <= panel.clientWidth,
      };
    });
    expect(result.fits).toBe(true);
    expect(result.scroll).toBe(true);
    expect(result.background).toMatch(/(?:0\.14|14%)/);
    await page.screenshot({ path: `test-results/table-controls-${theme}.png` });
  });
}

test('native table and HTML node controls use shared tooltips for hover and keyboard focus', async ({
  page,
}) => {
  await open(page, '| A | B |\n| --- | --- |\n| one | two |\n\n<div>HTML preview</div>\n');
  const table = page.locator('.moki-table');
  await table.hover();
  const edit = page.locator('.moki-table__edit');
  await edit.hover();
  await expect(page.getByRole('tooltip')).toHaveText(await edit.getAttribute('aria-label'));
  await expect(edit).not.toHaveAttribute('title');
  await edit.click();
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(page.locator('.ft__table-panel')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('.md-preview__html-block').hover();
  const html = page.locator('.md-preview__html-edit');
  await html.focus();
  await expect(page.getByRole('tooltip')).toHaveText(await html.getAttribute('aria-label'));
  const tooltipId = await page.getByRole('tooltip').getAttribute('id');
  await expect(html).toHaveAttribute('aria-describedby', tooltipId);
  expect(await page.evaluate(() => window.trial.markdown())).toContain('<div>HTML preview</div>');
});

test('code language controls and custom math rendering expose tooltips without changing Markdown', async ({
  page,
}) => {
  await open(page, '```text\nhello\n```\n\n$x+y$\n\n$$\na+b\n$$\n');
  await page.locator('.milkdown-code-block').hover();
  await page.locator('.language-button').hover();
  await expect(page.getByRole('tooltip')).toHaveText('Choose code language');
  await expect(page.locator('[data-moki-math-mark] .katex-html')).toBeVisible();
  // 提示挂在块级公式上：行内公式是一段挂了 mark 的正文，退格吃掉的是它旁边的字。
  await page.locator('[data-type="math_block"]').hover();
  await expect(page.getByRole('tooltip')).toContainText('Backspace');
  expect(await page.evaluate(() => window.trial.markdown())).toContain('$x+y$');
});

test('clicking a block formula rings it with the shared accent colour', async ({ page }) => {
  await open(page, '正文在上\n\n$$\na+b\n$$\n\n正文在下\n');
  const math = page.locator('[data-type="math_block"]');
  // 单击块级公式落下的是整块 NodeSelection，屏幕上没有别的提示，这一圈蓝框就是「选中了它」本身。
  await math.click();
  await expect(math).toHaveClass(/ProseMirror-selectednode/);
  await expect(math).toHaveCSS('outline-style', 'solid');
  await expect(math).toHaveCSS('outline-width', '2px');
  const accent = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--accent)';
    document.body.append(probe);
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  });
  await expect(math).toHaveCSS('outline-color', accent);
  // 光标一走开选区就散了：蓝框得跟着没，不然屏幕上留着两个「选中」。
  await page.locator('.milkdown-editor p').last().click();
  await expect(math).toHaveCSS('outline-style', 'none');
});
