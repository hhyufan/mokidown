import { expect, test } from '@playwright/test';

test('编辑长文后立即点击旧大纲时，按更新后的同名标题位置跳转', async ({ page }) => {
  test.setTimeout(90000);
  await page.goto('/');
  await page.locator('.editor-content__welcome').waitFor();
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('autoSave', false);
    store.getState().setViewMode('edit');
    store.getState().setSidebarVisible(true);
    const content = '# 同名标题\n\n' + '长文的正文与注释\n'.repeat(30000) + '\n# 同名标题\n\n末尾';
    store.getState().openFile({ path: '/large.md', name: 'large.md', content });
    store.getState().setSidebarView('outline');
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    /** 取得大纲首次加载时的编辑器实例。 */
    window.currentEditor = () => monaco.editor.getEditors()[0];
    window.outlineLines = [];
    window.addEventListener('outline:jump', ({ detail }) => window.outlineLines.push(detail.line));
  });
  const titles = page.locator('.outline__jump', { hasText: '同名标题' });
  await expect(titles).toHaveCount(2, { timeout: 30000 });
  await page.waitForFunction(() => window.currentEditor()?.getModel()?.getLineCount() > 30000);
  // 在同一个任务内触发输入与点击，保证防抖期间的旧行号确实可见。
  await titles.last().evaluate((title) => {
    window.currentEditor().executeEdits('outline-test', [{
      range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 },
      text: '新增正文\n'.repeat(50),
    }]);
    title.click();
  });
  await expect.poll(() => page.evaluate(() => {
    const editor = window.currentEditor();
    const { lineNumber } = editor.getPosition();
    return [window.outlineLines, lineNumber, editor.getModel().getLineContent(lineNumber)];
  }), { timeout: 10000 }).toEqual([[30054], 30054, '# 同名标题']);
});

test('长大纲按视口渲染，折叠和滚动保留源行号、任务状态与列表序号', async ({ page }) => {
  test.setTimeout(90000);
  await page.goto('/');
  await page.locator('.editor-content__welcome').waitFor();
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('autoSave', false);
    store.getState().setViewMode('edit');
    store.getState().setSidebarVisible(true);
    const content = Array.from({ length: 900 }, (_, index) =>
      '# 章节 ' + index + '\n\n## 主题 ' + index + '\n\n- [x] 完成 ' + index + '\n\n3. 条目 ' + index + '\n\n',
    ).join('');
    store.getState().openFile({ path: '/outline.md', name: 'outline.md', content });
    store.getState().setSidebarView('outline');
    window.addEventListener('outline:jump', ({ detail }) => { window.lastJump = detail; });
  });
  const outline = page.locator('.outline');
  const rows = outline.locator('.outline__item');
  await expect(rows.first()).toContainText('章节 0', { timeout: 30000 });
  expect(await rows.count()).toBeLessThan(80);
  const heights = await rows.evaluateAll((items) =>
    items.map((element) => element.getBoundingClientRect().height),
  );
  expect(new Set(heights).size).toBe(1);
  const total = await outline.evaluate((element) => element.scrollHeight);
  expect(total).toBeCloseTo(3600 * heights[0] + 12, 0);
  const toggle = rows.first().locator('.outline__toggle');
  await toggle.click();
  await expect(rows.nth(1)).toContainText('章节 1');
  await toggle.click();
  await expect(rows.nth(1)).toContainText('主题 0');
  await outline.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(rows.last()).toContainText('条目 899');
  await expect(rows.last()).toHaveAttribute('value', '3');
  await expect(rows.filter({ hasText: '完成 899' })).toHaveAttribute('data-task-state', 'true');
  await rows.last().locator('button.outline__jump').click();
  await expect.poll(() => page.evaluate(() => window.lastJump?.line)).toBe(899 * 8 + 7);
  expect(await rows.count()).toBeLessThan(80);
  await page.evaluate(() => window.dispatchEvent(new Event('outline:collapseAll')));
  await expect(rows.last()).toContainText('章节 899');
  await expect(outline.locator('li')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('outline:expandAll')));
  await expect.poll(() => outline.evaluate((el) => el.scrollHeight)).toBe(total);
  await outline.evaluate((el) => { el.scrollTop = 0; });
  await expect(rows.first()).toContainText('章节 0');

  // 在文首增删一个完整章节，让原来折叠的章节在虚拟窗口中的索引前后移动。
  await page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    /** 读取切换后绑定活动文档的编辑器。 */
    window.currentEditor = () => monaco.editor.getEditors()[0];
  });
  await page.waitForFunction(() => window.currentEditor()?.getModel()?.getLineContent(1) === '# 章节 0');
  await toggle.click();
  await expect(rows.nth(1)).toContainText('章节 1');
  /** 修改文档开头以测量大纲增量刷新。 */
  const editStart = (text, endLineNumber) => page.evaluate(([text, endLineNumber]) => {
    window.currentEditor().executeEdits('outline-test', [{
      range: { startLineNumber: 1, startColumn: 1, endLineNumber, endColumn: 1 },
      text,
    }]);
  }, [text, endLineNumber]);
  await editStart('# 新增章节\n\n## 新增主题\n\n', 1);
  await expect(rows.first()).toContainText('新增章节', { timeout: 10000 });
  await expect(rows.nth(1)).toContainText('新增主题');
  await expect(rows.nth(2)).toContainText('章节 0');
  await expect(rows.nth(2).locator('.outline__toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(rows.nth(3)).toContainText('章节 1');
  await outline.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(rows.last()).toContainText('条目 899');
  await outline.evaluate((el) => { el.scrollTop = 0; });
  await expect(rows.first()).toContainText('新增章节');
  await expect(rows.nth(3)).toContainText('章节 1');
  await editStart('', 5);
  await expect(rows.first()).toContainText('章节 0', { timeout: 10000 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(rows.nth(1)).toContainText('章节 1');
  expect(await rows.count()).toBeLessThan(80);
});
