import { expect, test } from '@playwright/test';

const html = `<style>body { color: rgb(20, 70, 130); }</style>
<h1>Live HTML</h1><button id="count" onclick="this.textContent='clicked'">click</button>`;

test('HTML files use edit, split and preview modes and refresh unsaved edits', async ({ page }) => {
  test.setTimeout(90_000);
  const failures = [];
  page.on('pageerror', (error) => failures.push(error.message));
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 40000 }).catch((error) => {
    throw new Error(`${error.message}\nPage errors: ${failures.join('\n')}`);
  });
  await page.evaluate(async (content) => {
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('autoSave', false);
    const { default: store } = await import('/src/store/useEditorStore.js');
    store.getState().openFile({ path: '/site/index.html', name: 'index.html', content });
    store.getState().setViewMode('edit');
  }, html);
  await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('.html-preview__frame')).toHaveCount(0);
  await page.getByRole('button', { name: /^(Split view|分屏)$/ }).click();
  const preview = page.frameLocator('.html-preview__frame');
  await expect(preview.locator('h1')).toHaveText('Live HTML');
  await expect(preview.locator('h1')).toHaveCSS('color', 'rgb(20, 70, 130)');
  const address = page.locator('.html-preview__bar');
  await expect(address.getByRole('textbox')).toHaveValue('about:srcdoc');
  await expect(address.getByRole('button')).toHaveCount(1);
  await preview.locator('body').evaluate((body) => { body.style.margin = '0'; body.style.minWidth = '1600px'; });
  await expect.poll(() => page.locator('.html-preview__frame').evaluate((frame) => ({
    width: parseFloat(frame.style.width),
    fits: Math.abs(frame.getBoundingClientRect().width - frame.parentElement.clientWidth) < 1,
  }))).toEqual({ width: 1600, fits: true });
  // 分栏切换时 iframe 内的按钮已可见，但外层过渡仍可能拦截鼠标。先确认宿主能接收点击。
  await page.locator('.html-preview__frame').click({ trial: true });
  await preview.locator('#count').click();
  await expect(preview.locator('#count')).toHaveText('clicked');
  await page.evaluate(async () => {
    (await import('/src/store/useConfigStore.js')).default.setState({ backgroundEnabled: false });
    (await import('/src/store/useThemeStore.js')).default.getState().setTheme('dark');
  });
  await expect(preview.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(preview.locator('html')).toHaveCSS('color-scheme', 'dark');
  await page.evaluate(async () => (await import('/src/store/useThemeStore.js')).default.getState().setTheme('light'));
  await expect(preview.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(preview.locator('#count')).toHaveText('clicked');
  await page.evaluate(async () => {
    const { setBuffer } = await import('/src/utils/editorBuffer.js');
    setBuffer('/site/index.html', '<h1>unsaved update</h1>');
  });
  await expect(preview.locator('h1')).toHaveText('unsaved update');
  await expect.poll(() => page.locator('.html-preview__frame').evaluate((node) =>
    parseFloat(node.style.width) === Math.max(1280, node.parentElement.clientWidth),
  )).toBe(true);
  await page.evaluate(async () => (await import('/src/store/useEditorStore.js')).default.getState().setViewMode('preview'));
  await expect(page.locator('.monaco-editor')).toHaveCount(0);
  await expect(preview.locator('h1')).toHaveText('unsaved update');
});

for (const renderer of ['preview', 'milkdown']) {
  test(`${renderer} 空 HTML 列表不占预览高度，动态内容随缩放展开和收起`, async ({ page }) => {
    const markdown = '```html\n<ul class="menu">\n    <!-- code -->\n</ul>\n```\n\n下一段';
    await page.goto(`/tests/preview-harness.html?renderer=${renderer}&content=${encodeURIComponent(markdown)}`);
    const panel = page.locator('.html-preview--compact');
    const iframe = panel.locator('iframe');
    const menu = page.frameLocator('.html-preview__frame').locator('ul.menu');
    await expect(menu).toHaveCount(1);
    await expect.poll(() => iframe.evaluate((node) => node.contentDocument.__mokiSizingInjected)).toBe(true);
    await expect(panel).toHaveCSS('height', '0px');
    await expect(panel).toHaveCSS('resize', 'none');
    await expect(page.getByText('下一段', { exact: true })).toBeVisible();
    await menu.evaluate((list) => {
      list.style.margin = '0';
      list.innerHTML = '<li style="height:80px">menu item</li>';
    });
    /** 验证片段高度已按代码块的实际缩放比例换算。 */
    const matchesContent = () => iframe.evaluate((node) => {
      const scale = node.getBoundingClientRect().width / node.offsetWidth;
      const expected = (node.contentDocument.querySelector('li').offsetHeight + 16) * scale;
      return Math.abs(node.parentElement.clientHeight - expected) <= 1;
    });
    await expect.poll(matchesContent).toBe(true);
    await page.setViewportSize({ width: 780, height: 780 });
    await expect.poll(matchesContent).toBe(true);
    await menu.locator('li').evaluate((item) => { item.style.height = '2400px'; });
    await expect(panel.locator('.html-preview__viewport')).toHaveCSS('height', '468px');
    await menu.locator('li').evaluate((item) => { item.style.height = '32px'; });
    await expect.poll(matchesContent).toBe(true);
    await menu.evaluate((list) => list.replaceChildren());
    await expect(panel).toHaveCSS('height', '0px');
  });

  test(`${renderer} HTML fenced code has an isolated live preview`, async ({ page }) => {
    const markdown = `\`\`\`html\n${html}\n\`\`\``;
    await page.goto(`/tests/preview-harness.html?renderer=${renderer}&content=${encodeURIComponent(markdown)}`);
    const preview = page.frameLocator('.html-preview__frame');
    await expect(preview.locator('h1')).toHaveText('Live HTML');
    await preview.locator('#count').click();
    await expect(preview.locator('#count')).toHaveText('clicked');
    if (renderer === 'milkdown') {
      await page.evaluate(() => window.trial.selectCode());
      await page.keyboard.insertText('<h1>Edited inside Milkdown</h1>');
      await expect(preview.locator('h1')).toHaveText('Edited inside Milkdown');
    }
  });
}
