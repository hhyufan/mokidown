import { expect, test } from '@playwright/test';

/** 准备恢复快照并打开恢复差异视图。 */
async function openRecovery(page, query = '') {
  await page.goto('/tests/fixtures/recovery-diff.html' + query);
  const review = page.locator('.editor-content__history-diff');
  await expect(review.locator('.monaco-diff-editor')).toBeVisible({ timeout: 45000 });
  return review;
}

test('恢复比较完整显示源码，切换标签后分别恢复或丢弃草稿并释放模型', async ({ page }) => {
  test.setTimeout(60000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const review = await openRecovery(page);
  const tabs = page.locator('[data-recovery-tab]');
  /** 读取差异编辑器左右两侧的模型正文。 */
  const modelContents = () => page.evaluate(() =>
    window.recoveryFixture.monaco.editor.getModels().map((model) => model.getValue()));
  await expect(tabs).toHaveCount(3);
  await expect(review.locator('.editor.original')).toBeVisible();
  await expect(review.locator('.editor.modified')).toBeVisible();
  await expect.poll(async () => {
    const label = await review.locator('.history-diff__file').last().boundingBox();
    const pane = await review.locator('.editor.modified').boundingBox();
    return Math.abs(label.x - pane.x);
  }).toBeLessThan(2);
  await expect(review.locator('pre')).toHaveCount(0);
  await expect.poll(modelContents).toContainEqual(expect.stringContaining('complete draft ending'));
  await expect(review.locator('.history-diff__editor')).toHaveCSS('min-height', '0px');
  await tabs.filter({ hasText: 'untitled.md' }).click();
  await expect(review.locator('.history-markdown-draft')).toContainText('Unsaved new document');
  await page.locator('.footer__mode-toggle').click();
  await expect.poll(modelContents).toContain('# Unsaved new document\n');
  await tabs.filter({ hasText: 'missing.txt' }).click();
  await expect.poll(modelContents).toContain('Recovered missing file\n');
  expect(await modelContents()).toHaveLength(2);
  await expect(review.locator('.history-diff__file').first()).toContainText('No disk content');

  // 当前恢复流程按标签独立处理，丢弃第一项不应影响另两项。
  await tabs.filter({ hasText: 'main.ts' }).click();
  await review.getByRole('button', { name: 'Discard draft' }).click();
  await expect(tabs).toHaveCount(2);
  for (const name of ['untitled.md', 'missing.txt']) {
    const tab = tabs.filter({ hasText: name });
    await tab.click();
    await expect(review.locator('.history-diff__filename').first()).toHaveText(name);
    await review.getByRole('button', { name: 'Restore draft' }).click();
    await expect(tab).toHaveCount(0);
  }
  await expect(review).toBeHidden();
  expect(await page.evaluate(() => window.recoveryFixture.restored)).toEqual(['new', 'missing']);
  expect(await page.evaluate(() => window.recoveryFixture.discarded)).toEqual(['code']);
  await expect.poll(modelContents).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('恢复比较的折叠行、标签和操作栏在明暗主题下保留壁纸透底', async ({ page }) => {
  test.setTimeout(60000);
  const review = await openRecovery(page, '?glass');
  const fold = review.locator('.diff-hidden-lines .center').first();
  for (const theme of ['light', 'dark']) {
    await page.evaluate((mode) => window.recoveryFixture.theme.getState().setTheme(mode), theme);
    await expect(fold).toBeVisible();
    const backgrounds = await review.evaluate((element) => {
      const context = document.createElement('canvas').getContext('2d');
      /** 解析对比背景的透明度分量。 */
      const alpha = (selector) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = getComputedStyle(element.querySelector(selector)).backgroundColor;
        context.fillRect(0, 0, 1, 1);
        return context.getImageData(0, 0, 1, 1).data[3];
      };
      return {
        pane: alpha('.editor.original'),
        editor: alpha('.monaco-editor-background'),
        fold: alpha('.diff-hidden-lines .center'),
        labels: alpha('.history-diff__files'),
        actions: alpha('.history-diff__bar'),
      };
    });
    expect(backgrounds).toEqual({ pane: 0, editor: 0, fold: 0, labels: 0, actions: 0 });
    await expect(fold).not.toHaveCSS('box-shadow', 'none');
  }
});

for (const viewport of [{ width: 1280, height: 800 }, { width: 1024, height: 600 }, { width: 390, height: 780 }]) {
  test(`恢复标签和比较正文独立滚动，操作栏保持可见 ${viewport.width}x${viewport.height}`, async ({ page }) => {
    test.setTimeout(60000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize(viewport);
    const review = await openRecovery(page, '?many=1');
    await expect(page.locator('[data-recovery-tab]')).toHaveCount(63);
    await expect.poll(() => page.evaluate(() => window.recoveryFixture.monaco.editor.getDiffEditors().length)).toBe(1);
    const workspace = page.locator('.editor-content');
    const outer = await workspace.evaluate((element) => {
      const content = element.querySelector('.history-diff');
      const rect = content.getBoundingClientRect();
      return {
        bodyOverflow: getComputedStyle(element).overflowY,
        bodyHeight: element.clientHeight,
        bodyScroll: element.scrollHeight,
        contentHeight: content.clientHeight,
        contentScroll: content.scrollHeight,
        top: rect.top,
        bottom: rect.bottom,
      };
    });
    expect(outer.bodyOverflow).toBe('hidden');
    expect(outer.bodyScroll).toBeLessThanOrEqual(outer.bodyHeight + 1);
    expect(outer.contentScroll).toBeLessThanOrEqual(outer.contentHeight + 1);
    expect(outer.top).toBeGreaterThanOrEqual(0);
    expect(outer.bottom).toBeLessThanOrEqual(viewport.height);
    const actions = review.locator('.history-diff__bar');
    const before = await actions.boundingBox();
    const list = page.locator('.tabbar__tabs');
    await list.hover();
    await page.mouse.wheel(0, 500);
    await expect.poll(() => list.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    const editor = review.locator('.editor.modified .monaco-scrollable-element');
    await editor.hover();
    await page.mouse.wheel(0, 500);
    await expect.poll(() => page.evaluate(() => window.recoveryFixture.monaco.editor.getDiffEditors()[0].getModifiedEditor().getScrollTop())).toBeGreaterThan(0);
    await expect(review.getByRole('button', { name: 'Restore draft' })).toBeInViewport();
    expect((await actions.boundingBox()).y).toBe(before.y);
    expect(await workspace.evaluate((element) => element.scrollTop)).toBe(0);
    expect(errors).toEqual([]);
  });
}
