import { expect, test } from '@playwright/test';

const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZs0AAAAASUVORK5CYII=';

test('the Base64 hint can paint outside the Monaco split pane', async ({ page }) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 1120, height: 750 });
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async (address) => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: i18n } = await import('/src/i18n/index.js');
    await i18n.changeLanguage('en');
    store.getState().openFile({
      path: '/split-base64.md', name: 'split-base64.md',
      content: `![${'label'.repeat(6)}](${address})`,
    });
    store.getState().setViewMode('split');
  }, pixel);
  const split = page.locator('.editor-content__workspace--split');
  const toggle = split.locator('.moki-base64-collapsed');
  await expect(toggle).toBeVisible();
  await toggle.hover();
  const hover = split.locator('.monaco-hover').filter({ hasText: 'Click to expand the Base64 image source' });
  await expect(hover).toBeVisible();
  const divider = await split.locator('.editor-content__split-divider').boundingBox();
  expect(await hover.evaluate((element, boundary) => {
    const rect = element.getBoundingClientRect();
    const x = (Math.max(boundary, rect.left) + rect.right) / 2;
    const y = rect.top + rect.height / 2;
    return rect.right > boundary && element.contains(document.elementFromPoint(x, y));
  }, divider.x + divider.width)).toBe(true);
});

test('Monaco folds an embedded image on a single line and selects the real closing bracket', async ({ page, context }) => {
  test.setTimeout(60000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  const content = `![embedded](data:image/png;base64,${'ABCD'.repeat(4000)})`;
  await page.evaluate(async (content) => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    store.getState().openFile({ path: '/base64.md', name: 'base64.md', content });
    store.getState().setViewMode('edit');
    /** 读取包含完整内嵌图片的源文。 */
    window.readSource = async () => {
      const { getBuffer } = await import('/src/utils/editorBuffer.js');
      return getBuffer(store.getState().activeTabId, content);
    };
  }, content);
  const editor = page.locator('.monaco-editor').first();
  const toggle = editor.locator('.moki-base64-toggle').first();
  await expect(toggle).toHaveText('… Base64 …');
  const line = editor.locator('.view-line').first();
  const delimiter = line.locator('span').filter({ hasText: /^\)$/ }).last();
  await expect(delimiter).toHaveText(')');
  // Monaco 完成分词时会替换整行节点。在同一次页面读取中比较两端，避免拿到已脱离 DOM 的空颜色。
  await expect.poll(() => line.evaluate((element) => {
    const spans = [...element.querySelectorAll('span')];
    const opening = spans.findLast(node => node.textContent.endsWith('('));
    const closing = spans.findLast(node => node.textContent === ')');
    const color = opening && getComputedStyle(opening).color;
    return Boolean(color && closing && getComputedStyle(closing).color === color);
  })).toBe(true);
  await expect(editor.locator('.view-line')).toHaveCount(1);
  await editor.locator('textarea').focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Control+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(')');
  await toggle.click();
  await expect(toggle).not.toHaveClass(/moki-base64-collapsed/);
  await expect(editor.locator('.view-line').nth(1)).toBeVisible();
  await editor.locator('textarea').focus();
  await page.keyboard.press('Control+End');
  await editor.locator('.moki-base64-end-toggle').click();
  await expect(editor.locator('.view-line')).toHaveCount(1);
  // 折叠后可能还有一帧在重新分词。必须在同一行、同一帧取到两个可见边界，
  // 否则三个独立的 boundingBox 可能读到不同版本的节点，甚至已经卸载的右括号。
  let drag;
  await expect.poll(async () => {
    drag = await line.evaluate((element) => {
      const button = element.querySelector('.moki-base64-collapsed')?.getBoundingClientRect();
      const closing = [...element.querySelectorAll('span')]
        .findLast((node) => node.textContent === ')')?.getBoundingClientRect();
      const row = element.getBoundingClientRect();
      if (!row.height || !button?.width || !closing?.width || closing.right <= button.left) return null;
      return { start: button.left - 3, end: closing.right + 4, y: row.top + row.height / 2 };
    });
    return drag;
  }).not.toBeNull();
  await page.mouse.move(drag.start, drag.y);
  await page.mouse.down();
  await page.mouse.move(drag.end, drag.y, { steps: 8 });
  await page.mouse.up();
  await expect(toggle).toHaveClass(/moki-base64-collapsed/);
  await page.keyboard.press('Control+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`${'ABCD'.repeat(8)})`);
  expect(await page.evaluate(() => window.readSource())).toBe(content);
});

test('copying a selected Milkdown image writes a PNG and Monaco pastes image Markdown', async ({
  page, context,
}) => {
  test.setTimeout(60000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async (pixel) => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    store.getState().openFile({ path: '/clipboard-image.md', name: 'clipboard-image.md',
      content: `![pixel](${pixel})` });
    store.getState().setViewMode('preview');
  }, pixel);
  const image = page.locator('.milkdown-editor').getByRole('img', { name: 'pixel' });
  await image.click();
  const preview = page.locator('.editor-image-preview-host .moki-ui-image-preview-img');
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute('alt', 'pixel');
  await page.keyboard.press('Control+c');
  await expect.poll(() => page.evaluate(async () => {
    const items = await navigator.clipboard.read();
    return items.flatMap((item) => item.types);
  })).toEqual(['image/png']);
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    store.getState().openFile({ path: '/pasted-image.md', name: 'pasted-image.md', content: '' });
    store.getState().setViewMode('edit');
  });
  const editor = page.locator('.monaco-editor').first();
  await editor.locator('textarea').focus();
  await page.evaluate(() => {
    window.firstImagePaint = null;
    /** 测量粘贴图片前后的文档与视图状态。 */
    const measure = () => {
      const lines = document.querySelector('.monaco-editor .view-lines');
      if (!lines?.textContent.includes('![')) return requestAnimationFrame(measure);
      window.firstImagePaint = Boolean(lines.querySelector('.moki-base64-collapsed'));
    };
    requestAnimationFrame(measure);
  });
  await page.keyboard.press('Control+v');
  await expect(editor.locator('.moki-base64-toggle').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.firstImagePaint)).toBe(true);
});
