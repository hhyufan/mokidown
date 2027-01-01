import { expect, test } from '@playwright/test';

/** 通过铅笔进入真实 HTML 块编辑面板，等待首次按需加载的语法就绪。 */
async function editHtml(page, html) {
  await page.goto(
    '/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(html + '\n\n正文'),
  );
  const block = page.locator('.md-preview__html-block');
  await block.hover();
  await block.locator('.md-preview__html-edit').click();
  const input = block.locator('textarea');
  const mirror = block.locator('.md-preview__html-highlight');
  await expect(input).toBeFocused();
  await expect(mirror.locator('span').first()).toBeVisible();
  return { block, input, mirror };
}

test('HTML 源码按主题高亮，实时编辑只绘制文本，退出后不保留高亮节点', async ({ page }) => {
  const { block, input, mirror } = await editHtml(page, '<p align="center">原文</p>');
  const source = '<img src="missing.png" onerror="window.mokiImageError=true" alt="插图" />';
  await input.fill(source);
  await expect(mirror).toHaveText(source);
  await expect(mirror).toHaveAttribute('aria-hidden', 'true');
  await expect(mirror.locator('img')).toHaveCount(0);
  await expect(mirror.locator('span').filter({ hasText: 'missing.png' })).toBeVisible();
  /** 不依赖主题的具体色值，只校验标签名、属性和字符串各自独立着色。 */
  const colors = () =>
    mirror
      .locator('span')
      .evaluateAll((spans) =>
        ['img', 'src', '"missing.png"'].map(
          (part) => getComputedStyle(spans.find((item) => item.textContent === part)).color,
        ),
      );
  const light = await colors();
  expect(new Set(light).size).toBe(3);
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  const dark = await colors();
  expect(new Set(dark).size).toBe(3);
  expect(dark).not.toEqual(light);
  await expect(input).toHaveValue(source);
  expect(await page.evaluate(() => window.mokiImageError)).toBeUndefined();
  await input.press('Escape');
  await expect(input).toBeHidden();
  await expect(mirror).toBeEmpty();
  await expect(block.locator('.md-preview__html-block-preview img')).not.toHaveAttribute('onerror');
  expect(await page.evaluate(() => window.trial.markdown())).toContain(source + '\n\n正文');
});

for (const fallback of [false, true]) {
  test('HTML 源码跟随内容、末尾空行和折行改变高度，禁止拖动' + (fallback ? '（兼容模式）' : ''), async ({ page }) => {
    if (fallback) {
      await page.addInitScript(() => {
        const supports = CSS.supports.bind(CSS);
        /** 仅模拟缺少自动尺寸支持的旧浏览器。 */
        CSS.supports = (...args) => args[0] !== 'field-sizing' && supports(...args);
      });
    }
    const { input, mirror } = await editHtml(page, '<div>短文本</div>');
    if (fallback) await page.addStyleTag({ content: 'textarea { field-sizing: fixed !important; }' });
    await page.evaluate(() => document.fonts.ready);
    await expect(input).toHaveCSS('resize', 'none');
    /** 读取输入框当前的实际占用高度。 */
    const height = async () => (await input.boundingBox()).height;
    const line = await input.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    const initial = await height();
    expect(initial).toBeLessThan(2 * line + 28);
    await input.fill('<div>短文本</div>\n\n');
    expect(Math.abs((await height()) - initial - 2 * line)).toBeLessThan(2);
    await input.fill('<div>' + '随宽度换行'.repeat(32) + '</div>');
    const wide = await height();
    await page.setViewportSize({ width: 440, height: 720 });
    await expect.poll(height).toBeGreaterThan(wide);
    expect(await input.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    expect((await mirror.boundingBox()).height).toBeCloseTo(await height());
    await input.fill('<b>短</b>');
    await expect.poll(height).toBe(initial);
  });
}

test('HTML 软换行、缩放和滚动后仍可按高亮位置拖选，替换后可撤销再提交', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 720 });
  const html = '<div title="' + '文档'.repeat(28) + '" id="example">标签</div>';
  const { block, input, mirror } = await editHtml(page, html);
  await page.evaluate(async () => {
    document.querySelector('.md-preview').style.fontSize = '21px';
    await document.fonts.ready;
  });
  await input.evaluate((element) => {
    element.style.height = '120px';
    element.scrollTop = element.scrollHeight;
  });
  const scroll = await input.evaluate((element) => element.scrollTop);
  expect(scroll).toBeGreaterThan(0);
  await expect.poll(() => mirror.evaluate((element) => element.scrollTop)).toBe(scroll);
  const box = await mirror.locator('span').filter({ hasText: '"example"' }).boundingBox();
  const y = box.y + box.height / 2;
  const step = box.width / '"example"'.length;
  await page.mouse.move(box.x + step, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - step, y, { steps: 8 });
  await page.mouse.up();
  expect(await input.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(
    'example',
  );
  await page.keyboard.insertText('replaced');
  const edited = html.replace('example', 'replaced');
  await expect(mirror).toHaveText(edited);
  await input.press('Control+z');
  await expect(input).toHaveValue(html);
  await expect(mirror).toHaveText(html);
  await input.press('Control+y');
  await expect(input).toHaveValue(edited);
  await block.locator('.md-preview__html-done').click();
  await expect(block.locator('.md-preview__html-block-preview #replaced')).toHaveText('标签');
  expect(await page.evaluate(() => window.trial.markdown())).toContain(edited + '\n\n正文');
});

test('输入法组词和系统强制配色期间用原生文字，候选确认后按最新源码着色', async ({ page }) => {
  const { input, mirror } = await editHtml(page, '<div>示例</div>');
  await input.evaluate((element) => element.setSelectionRange(5, 7));
  const session = await page.context().newCDPSession(page);
  await session.send('Input.imeSetComposition', {
    text: '输入',
    selectionStart: 2,
    selectionEnd: 2,
  });
  await expect(mirror).toBeHidden();
  await expect(input).not.toHaveCSS('color', 'rgba(0, 0, 0, 0)');
  await session.send('Input.insertText', { text: '输入法' });
  await expect(mirror).toBeVisible();
  await expect(mirror).toHaveText('<div>输入法</div>');
  await expect(mirror.locator('span').first()).toBeVisible();
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(mirror).toBeHidden();
  await expect(input).not.toHaveCSS('color', 'rgba(0, 0, 0, 0)');
  await expect(input).toHaveValue('<div>输入法</div>');
});
