import { expect, test } from '@playwright/test';

const endpoint = 'https://completion.invalid/v1';
const initial = 'const port = 4320;';

/** 在普通 JS 标签或恢复比较的可编辑右栏打开同一份源码，禁用自动请求以便逐次核对响应。 */
async function openJavaScript(page, comparison) {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(
    async ({ comparison, endpoint, initial }) => {
      const { default: store } = await import('/src/store/useEditorStore.js');
      const { default: config } = await import('/src/store/useConfigStore.js');
      const { saveInlineAi } = await import('/src/services/inlineCompletion.js');
      const path = '/inline/config.js';
      const name = 'config.js';
      config.getState().setConfig('autoSave', false);
      await saveInlineAi({ enabled: true, model: 'test', automatic: false, endpoint });
      store.getState().setViewMode('edit');
      store.getState().openFile({ path, name, content: initial });
      if (comparison) {
        const { default: history } = await import('/src/store/useHistoryStore.js');
        history.getState().openFileComparison(
          path,
          'const port = 80;',
          {
            recoveryId: 'config-draft',
            originalPath: path,
            modifiedPath: path,
            originalName: name,
            modifiedName: name,
            modified: initial,
          },
          'Recovery',
        );
      }
    },
    { comparison, endpoint, initial },
  );
  const editor = page
    .locator(comparison ? '.history-diff .editor.modified .monaco-editor' : '.monaco-editor')
    .first();
  const lines = editor.locator('.view-lines');
  await expect(lines).toContainText(initial, { timeout: 20000 });
  await lines.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('//');
  return editor;
}

/** 等待 Monaco 真正完成显式请求，避免响应尚未返回时就断言候选不存在。 */
async function requestSuggestion(page) {
  return page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    const editor = monaco.editor.getEditors().find((editor) => editor.hasTextFocus());
    await editor.getAction('editor.action.inlineSuggest.trigger').run();
    return editor.getModel().getValue(monaco.editor.EndOfLinePreference.LF);
  });
}

for (const comparison of [false, true]) {
  test(
    (comparison ? '对比右栏' : '源码编辑器') + '中的 JS 行注释仅补充说明，普通行仍可补代码',
    async ({ page }) => {
      test.setTimeout(60000);
      let answer = 'const url = "http://localhost:" + port;\nconst client = connect(url);';
      const requests = [];
      await page.route(endpoint + '/**', (route) => {
        const { messages } = route.request().postDataJSON();
        const { language, prefix } = JSON.parse(messages[1].content);
        requests.push({ language, prefix: prefix.replaceAll('\r\n', '\n') });
        return route.fulfill({ json: { choices: [{ message: { content: answer } }] } });
      });
      const editor = await openJavaScript(page, comparison);
      const ghost = editor.locator('.ghost-text,.ghost-text-decoration');
      const toolbar = page.locator('.moki-completion-toolbar');
      const prefix = initial + '\n//';
      expect(await requestSuggestion(page)).toBe(prefix);
      expect(requests).toEqual([{ language: 'javascript', prefix }]);
      await expect(ghost).toHaveCount(0);
      await expect(toolbar).toHaveCount(0);

      answer = '// 连接本地服务';
      await page.keyboard.type(' ');
      await page.keyboard.press('Alt+Backslash');
      await expect(ghost.first()).toBeVisible();
      await page.keyboard.press('Tab');
      await expect(ghost).toHaveCount(0);
      await expect(editor.locator('.view-lines')).toContainText('// 连接本地服务');

      answer = 'const client = connect(port);';
      await page.keyboard.press('Enter');
      const comment = initial + '\n// 连接本地服务\n';
      expect(await requestSuggestion(page)).toBe(comment);
      await expect(ghost.first()).toBeVisible();
      await page.keyboard.press('Tab');
      await expect(ghost).toHaveCount(0);
      await expect(editor.locator('.view-lines')).toContainText(answer);
      if (comparison) {
        await expect(page.locator('.history-diff .editor.original .view-lines')).toHaveText(
          'const port = 80;',
        );
      }
    },
  );
}
