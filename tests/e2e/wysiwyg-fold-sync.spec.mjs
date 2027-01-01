import { expect, test } from '@playwright/test';

const markdown = '# 起点\n\n第一段\n\n# 目标\n\n第二段\n\n# 终点\n\n第三段';
const rich = '.editor-content__editable-preview:not([data-inactive]) .milkdown-editor';
const split = '.editor-content__preview--half';

/** 只在台前编辑器定位折叠按钮，避免命中切换动画中保留的旧预览。 */
function button(page, root, title) {
  return page.locator(root).locator('h1').filter({ hasText: title }).locator('.md-preview__fold');
}

/** 用实际编辑器仓库打开、切换或更新文档，保留组件挂载和状态采集的完整流程。 */
function action(page, command, ...args) {
  return page.evaluate(async ([name, ...params]) => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    store.getState()[name](...params);
  }, [command, ...args]);
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await action(page, 'setViewMode', 'preview');
  await action(page, 'openFile', { name: 'fold.md', path: '/fold.md', content: markdown });
  await expect(button(page, rich, '目标')).toBeVisible({ timeout: 20000 });
});

test('源码旧光标位于折叠正文时回到首行，两个标签的折叠相互独立', async ({ page }) => {
  await action(page, 'setViewMode', 'edit');
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('第二段', { timeout: 20000 });
  await page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    monaco.editor.getEditors()[0].setPosition({ lineNumber: 7, column: 2 });
  });
  await action(page, 'setViewMode', 'preview');
  await button(page, rich, '目标').click();
  await expect(button(page, rich, '目标')).toHaveAttribute('aria-expanded', 'false');
  await action(page, 'openFile', { name: 'other.md', path: '/other.md', content: markdown });
  await expect(button(page, rich, '目标')).toHaveAttribute('aria-expanded', 'true');
  await button(page, rich, '终点').click();
  await action(page, 'setActiveTab', '/fold.md');
  await expect(button(page, rich, '终点')).toHaveAttribute('aria-expanded', 'true');
  await action(page, 'setViewMode', 'split');
  await expect(button(page, split, '目标')).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    return monaco.editor.getEditors()[0].getPosition()?.lineNumber;
  })).toBe(5);
  await action(page, 'setActiveTab', '/other.md');
  await expect(button(page, split, '目标')).toHaveAttribute('aria-expanded', 'true');
  await expect(button(page, split, '终点')).toHaveAttribute('aria-expanded', 'false');
  await button(page, split, '终点').click();
  await action(page, 'setViewMode', 'preview');
  await expect(page.locator(rich)).toContainText('第三段');
  await expect(button(page, rich, '终点')).toHaveAttribute('aria-expanded', 'true');
});

test('整篇更新后折叠跟随目标章节，旧行号上的新章节仍可见', async ({ page }) => {
  await button(page, rich, '目标').click();
  const inserted = '# 前言\n\n新增段\n\n' + markdown;
  await action(page, 'replaceTabContent', '/fold.md', { content: inserted });
  await expect(page.locator(rich)).toContainText('新增段');
  await expect(button(page, rich, '目标')).toHaveAttribute('aria-expanded', 'false');
  await expect(button(page, rich, '起点')).toHaveAttribute('aria-expanded', 'true');
  await action(page, 'setViewMode', 'split');
  await expect(button(page, split, '目标')).toHaveAttribute('aria-expanded', 'false', { timeout: 20000 });
  const source = page.locator('.editor-content__editor--half .monaco-editor .view-lines').first();
  await expect(source).toContainText('新增段');
  const changed = '导语\n\n' + inserted.replace('第二段', '原文修改\n\n新增内容');
  await action(page, 'replaceTabContent', '/fold.md', { content: changed });
  await expect(source).toContainText('导语');
  await expect(button(page, split, '目标')).toHaveAttribute('data-md-fold-line', '11');
  await expect(button(page, split, '目标')).toHaveAttribute('aria-expanded', 'false');
  await expect(source).not.toContainText('原文修改');
  await expect(source).toContainText('第三段');
  await action(page, 'setViewMode', 'preview');
  await expect(button(page, rich, '目标')).toHaveAttribute('aria-expanded', 'false');
  await button(page, rich, '目标').click();
  await expect(page.locator(rich).getByText('新增内容')).toBeVisible();
});

test('会话恢复后遇到无法区分的同名章节时不沿用旧行号', async ({ page }) => {
  await button(page, rich, '目标').click();
  const snapshot = await page.evaluate(async () => {
    const { snapshotDocumentViewStates } = await import('/src/utils/documentViewState.js');
    return snapshotDocumentViewStates(['/fold.md']);
  });
  await page.reload();
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async (views) => {
    const { restoreDocumentViewStates } = await import('/src/utils/documentViewState.js');
    restoreDocumentViewStates(views);
  }, snapshot);
  await action(page, 'setViewMode', 'preview');
  await action(page, 'openFile', { name: 'fold.md', path: '/fold.md', content: markdown });
  await expect(button(page, rich, '目标')).toHaveAttribute('aria-expanded', 'false', { timeout: 20000 });
  await action(page, 'replaceTabContent', '/fold.md', { content: markdown + '\n\n# 目标\n\n第二段' });
  const duplicate = button(page, rich, '目标');
  await expect(duplicate).toHaveCount(2);
  await expect(duplicate.first()).toHaveAttribute('aria-expanded', 'true');
  await expect(duplicate.last()).toHaveAttribute('aria-expanded', 'true');
});
