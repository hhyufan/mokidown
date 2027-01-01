import { expect, test } from '@playwright/test';

test.setTimeout(60000);
test.use({ deviceScaleFactor: 2 });

/** 设置诊断场景的背景与主题。 */
async function setAppearance(page, theme, backdrop) {
  await page.evaluate(async ({ theme, backdrop }) => {
    const { default: store } = await import('/src/store/useThemeStore.js');
    store.getState().setTheme(theme);
    document.documentElement.dataset.theme = theme;
    if (backdrop) {
      const { default: config } = await import('/src/store/useConfigStore.js');
      const { setConfig, mermaid } = config.getState();
      setConfig('mermaid', { ...mermaid, backdrop });
    }
  }, { theme, backdrop });
}

/** 等待图表错误提示出现。 */
async function failure(page, code, readOnly = false) {
  await page.addInitScript(() => localStorage.setItem('i18nextLng', 'zh'));
  const fence = '\x60\x60\x60';
  const content = [fence + 'mermaid', code, fence].join('\n');
  await page.goto('/tests/milkdown-flow-harness.html?' + (readOnly ? 'readonly&' : '') +
    'content=' + encodeURIComponent(content));
  const panel = page.locator('.mermaid-diagnostic');
  await expect(panel).toBeVisible({ timeout: 20000 });
  await expect(panel.locator('details')).toHaveCount(0);
  await expect(panel).toHaveCSS('border-radius', '0px');
  await expect(panel).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  return panel;
}

test('Mermaid highlights a missing bracket, locates its source and recovers on edit', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 950, height: 560 });
  const panel = await failure(page, 'flowchart LR\n  Are2[3443244\n  A[打开文档] --> B{有未保存修改?}');
  const block = page.locator('.milkdown-code-block');
  await expect(panel.locator('[role="alert"]')).toContainText('节点标签未闭合');
  const literal = panel.locator('.mermaid-diagnostic__reason code');
  await expect(literal).toHaveText(']');
  await expect(panel.locator('.mermaid-diagnostic__mark')).toHaveText('[');
  await expect(panel.locator('.mermaid-token-keyword')).toHaveText('flowchart');
  const position = panel.getByRole('button', { name: '第 2 行，第 7 列' });
  await expect(position).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(panel.locator('[data-error-line] .mermaid-diagnostic__number')).toHaveText('2');
  for (const theme of ['light', 'dark']) {
    await setAppearance(page, theme, theme === 'dark' ? 'dots' : 'blueprint');
    await expect(panel).toHaveAttribute('data-tone', theme);
    await expect(literal).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(literal).toHaveCSS('padding-inline-start', '4px');
    /** 定位指向错误位置的下划线标记。 */
    const underline = () => position.evaluate(el => Number.parseFloat(getComputedStyle(el, '::before').width));
    await expect.poll(underline).toBe(0);
    await expect(position).toHaveCSS('position', 'relative');
    expect(await position.evaluate(el => getComputedStyle(el, '::before').transitionProperty)).toBe('width');
    await position.hover();
    await expect.poll(underline).toBeCloseTo((await position.boundingBox()).width, 0);
    await page.mouse.move(0, 0);
    await expect.poll(underline).toBe(0);
    await page.keyboard.press('Tab');
    await position.focus();
    await expect.poll(underline).toBeCloseTo((await position.boundingBox()).width, 0);
    await block.screenshot({ path: testInfo.outputPath(theme + '.png') });
    await position.blur();
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await position.evaluate(el => getComputedStyle(el, '::before').transitionDuration)).toBe('0s');
  await position.click();
  const input = block.locator('.cm-content');
  await expect(input).toBeFocused();
  await expect.poll(() => page.evaluate(() => getSelection().toString())).toBe('[');
  const keyword = input.locator('.mermaid-token-keyword').first();
  await expect(keyword).toHaveText('flowchart');
  await expect(panel.locator('.mermaid-token-keyword')).toHaveCSS('color', await keyword.evaluate(el => getComputedStyle(el).color));
  await page.keyboard.press('End');
  await page.keyboard.type(']');
  await expect(block.locator('.md-preview__mermaid > svg')).toBeVisible({ timeout: 15000 });
  await expect(panel).toHaveCount(0);
});

test('invalid diagram headers show a focused fix without an extra frame', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 420, height: 560 });
  const panel = await failure(page, 'info3');
  await expect(panel.locator('.mermaid-diagnostic__mark')).toHaveText('info3');
  await expect(panel.locator('.mermaid-token-keyword')).toHaveText('info');
  await expect(panel.locator('.mermaid-token-number')).toHaveText('3');
  await expect(panel.locator('.mermaid-diagnostic__reason')).toContainText('改为 info');
  await expect(panel.locator('.mermaid-diagnostic__reason code')).toHaveText('info');
  await page.locator('.milkdown-code-block').screenshot({ path: testInfo.outputPath('narrow.png') });
});

test('read-only diagram errors show text only and keep the code frame local', async ({ page }) => {
  const panel = await failure(page, 'info3', true);
  await expect(panel.getByRole('button')).toHaveCount(0);
  await expect(panel.locator('.mermaid-diagnostic__position')).toHaveText('第 1 行，第 1 列');
});

/** 读取报错时图表背板的计算样式。 */
async function backdropStyle(block) {
  return block.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.backgroundImage, style.backgroundSize, style.backgroundColor, style.backgroundPosition];
  });
}

test('an invalid direction keeps the same surface while editing, fixing and breaking the diagram', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 950, height: 720 });
  const panel = await failure(page, 'flowchart LRr\n  A[打开文档] --> B{有未保存修改?}\n  B -->|有| C[保存]\n  B -->|无| D[关闭]\n  C --> D');
  const block = page.locator('.milkdown-code-block');
  const preview = block.locator('.md-preview__mermaid');
  await expect(panel.locator('.mermaid-diagnostic__reason code').first()).toHaveText('LRr');
  await panel.getByRole('button', { name: '第 1 行，第 11 列' }).click();
  const editor = block.locator('.cm-content');
  await expect(editor).toBeFocused();
  await page.mouse.move(0, 0);
  for (const [theme, pattern] of [['dark', 'dots'], ['dark', 'blueprint'], ['light', 'blueprint'], ['light', 'dots']]) {
    await setAppearance(page, theme, pattern);
    await expect(block).toHaveAttribute('data-mermaid-backdrop', pattern);
    await expect(block).toHaveCSS('background-image', pattern === 'dots' ? /^radial-gradient/ : /^linear-gradient/);
    await expect(preview).toHaveCSS('background-image', 'none');
    await expect(panel).toHaveAttribute('data-tone', theme);
    await editor.press('End');
    await editor.press('Backspace');
    await expect(block.locator('.md-preview__mermaid > svg')).toBeVisible({ timeout: 15000 });
    const valid = await backdropStyle(block);
    await editor.press('r');
    await editor.press('Home');
    await expect(panel).toBeVisible();
    await expect.poll(() => backdropStyle(block)).toEqual(valid);
    await block.screenshot({ path: testInfo.outputPath(pattern + '-' + theme + '.png') });
  }
  await setAppearance(page, 'light', 'none');
  await expect(block).toHaveCSS('background-image', 'none');
});

test('standalone previews retain the configured pattern when the first render fails', async ({ page }) => {
  const content = '\x60\x60\x60mermaid\nflowchart LRr\n  A --> B\n\x60\x60\x60';
  await page.goto('/tests/preview-harness.html?content=' + encodeURIComponent(content));
  const preview = page.locator('.md-preview__mermaid');
  await expect(preview.locator('.mermaid-diagnostic')).toBeVisible({ timeout: 15000 });
  await setAppearance(page, 'dark', 'blueprint');
  await expect(preview).toHaveCSS('background-image', /^linear-gradient/);
  await setAppearance(page, 'dark', 'dots');
  await expect(preview).toHaveCSS('background-image', /^radial-gradient/);
});

test('从宽窗缩到窄栏后，摘录跟随错误列，外层文档不横滚', async ({ page }) => {
  await page.setViewportSize({ width: 1140, height: 425 });
  const panel = await failure(page, 'flowchart LR\n  ' + 'LongName'.repeat(10) + '[打开文档');
  const excerpt = panel.locator('.mermaid-diagnostic__excerpt');
  await expect(excerpt.locator('.mermaid-diagnostic__mark')).toHaveText('[');
  await expect.poll(() => excerpt.evaluate(el => el.scrollLeft)).toBe(0);
  await page.setViewportSize({ width: 470, height: 356 });
  await expect.poll(() => excerpt.evaluate(el => {
    const region = el.getBoundingClientRect();
    const mark = el.querySelector('.mermaid-diagnostic__mark').getBoundingClientRect();
    return el.scrollLeft > 0 && region.left <= mark.left && mark.right <= region.right
      && el.closest('.md-preview').scrollLeft === 0;
  })).toBe(true);
  await page.setViewportSize({ width: 1140, height: 425 });
  await expect.poll(() => excerpt.evaluate(el => el.scrollLeft)).toBe(0);
});

test('the column stays visible inside a long line without scrolling the page', async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 560 });
  const panel = await failure(page, 'flowchart LR\n  ' + 'LongName'.repeat(24) + '[打开文档');
  const excerpt = panel.locator('.mermaid-diagnostic__excerpt');
  await expect(excerpt.locator('.mermaid-diagnostic__mark')).toHaveText('[');
  await expect.poll(() => excerpt.evaluate(el => {
    const region = el.getBoundingClientRect();
    const mark = el.querySelector('.mermaid-diagnostic__mark').getBoundingClientRect();
    return el.scrollLeft > 0 && region.left <= mark.left && mark.right <= region.right
      && el.closest('.md-preview').scrollLeft === 0;
  })).toBe(true);
});
