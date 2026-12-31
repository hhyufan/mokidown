import { test, expect } from '@playwright/test';

/** 在真实文件标签里通过本地拦截的模型响应验证补全，不将用例内容发往外部。 */
async function start(page, mode, text, content = 'Hello') {
  await page.route('https://completion.invalid/**', (route) =>
    route.fulfill({ json: { choices: [{ message: { content: text } }] } }),
  );
  await page.goto('/');
  await page.locator('.editor-content__welcome').waitFor();
  await page.evaluate(
    async ({ mode, content }) => {
      const { default: store } = await import('/src/store/useEditorStore.js');
      const { saveInlineAi } = await import('/src/services/inlineCompletion.js');
      await saveInlineAi({
        enabled: true,
        model: 'test',
        automatic: false,
        endpoint: 'https://completion.invalid/v1',
      });
      store.getState().setViewMode(mode);
      store.getState().openFile({ path: '/inline/demo.md', name: 'demo.md', content });
    },
    { mode, content },
  );
}

test('Markdown 表格仅在接受时写入，取消保留原文', async ({ page }) => {
  await start(page, 'preview', '| A | B |\n| --- | --- |\n| 1 | 2 |');
  const editor = page
    .locator('.editor-content__editable-preview:not([data-inactive]) .ProseMirror')
    .first();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Alt+Backslash');
  await expect(editor.locator('.moki-ai-ghost table')).toBeVisible();
  await expect(page.locator('.moki-completion-toolbar')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor.locator('table')).toHaveCount(0);
  await page.keyboard.press('Alt+Backslash');
  await expect(editor.locator('.moki-ai-ghost table')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(editor.locator('.moki-ai-ghost')).toHaveCount(0);
  await expect(editor.locator('table')).toContainText('2');
  await page.keyboard.press('Control+z');
  await expect(editor.locator('table')).toHaveCount(0);
});

test('Markdown 幽灵补全预览 Mermaid 图，取消不留源码，接受后继续渲染', async ({ page }) => {
  await start(
    page,
    'preview',
    '- **步骤**\n\n```mermaid\nflowchart LR\n  A[Start] --> B[Finish]\n```',
  );
  const editor = page
    .locator('.editor-content__editable-preview:not([data-inactive]) .ProseMirror')
    .first();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  const ghost = editor.locator('.moki-ai-ghost');
  const diagram = ghost.locator('.md-preview__mermaid svg').first();
  await page.keyboard.press('Alt+Backslash');
  await expect(diagram).toBeVisible({ timeout: 12000 });
  await expect(ghost.locator('pre')).toHaveCount(0);
  await expect(ghost.locator('strong')).toHaveText('步骤');
  await page.keyboard.press('Escape');
  await expect(ghost).toHaveCount(0);
  await expect(editor.locator('.md-preview__mermaid')).toHaveCount(0);
  await expect(editor).not.toContainText('flowchart');
  await page.keyboard.press('Alt+Backslash');
  await expect(diagram).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(ghost).toHaveCount(0);
  await expect(editor.locator('.milkdown-code-block .md-preview__mermaid svg').first()).toBeVisible(
    { timeout: 10000 },
  );
  await page.keyboard.press('Control+z');
  await expect(editor.locator('.milkdown-code-block')).toHaveCount(0);
});

test('Monaco 内联候选可用 Tab 接受', async ({ page }) => {
  await start(page, 'edit', ' world');
  const editor = page.locator('.monaco-editor').first();
  await editor.locator('.view-lines').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Alt+Backslash');
  await expect(editor.locator('.ghost-text,.ghost-text-decoration').first()).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(editor.locator('.view-lines')).toContainText(/Hello\s+world/);
  await expect(editor.locator('.ghost-text,.ghost-text-decoration')).toHaveCount(0);
});
