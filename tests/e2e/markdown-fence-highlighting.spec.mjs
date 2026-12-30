import { test, expect } from '@playwright/test';

test('切换 Markdown 和粘贴新围栏会更新当前高亮，仍可撤销并保留原标签', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() =>
    localStorage.setItem(
      'mokidown-config',
      JSON.stringify({ state: { autoSave: false }, version: 0 }),
    ),
  );
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  const first = '# First\n\n~~~js\nconst start = 1;\n~~~';
  await page.evaluate(async (content) => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { getBuffer } = await import('/src/utils/editorBuffer.js');
    /** 读取当前笔记的完整源文。 */
    window.readNote = () => getBuffer(store.getState().activeTabId);
    /** 打开带指定代码围栏的测试笔记。 */
    window.openNote = (name, value) =>
      store.getState().openFile({ path: '/' + name, name, content: value });
    window.openNote('a.md', content);
    store.getState().setViewMode('edit');
  }, first);
  const editor = page.locator('.monaco-editor-container .monaco-editor').first();
  const lines = editor.locator('.view-lines .view-line');
  /** 核对围栏内的语法着色令牌。 */
  const checkTokens = async (text) => {
    const line = lines.filter({ hasText: text }).first();
    await expect(line).toBeVisible({ timeout: 15000 });
    await expect
      .poll(
        () =>
          line.evaluate(
            (el) =>
              new Set(
                [...el.querySelectorAll('[class^="mtk"]')].map((t) => getComputedStyle(t).color),
              ).size,
          ),
        { timeout: 10000 },
      )
      .toBeGreaterThan(1);
  };
  await checkTokens('start');
  const input = editor.locator('textarea.inputarea').first();
  await input.focus();
  await page.keyboard.press('Control+End');
  const paste = '\n\n~~~c++\nint total = 42;\n~~~';
  // 走实际的粘贴事件，逐字输入多行会被 Monaco 拆分为多组撤销。
  await input.evaluate((el, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, paste);
  /** 构造具有语言声明和代码内容的文档。 */
  const note = () => page.evaluate(() => window.readNote().replace(/\r\n/g, '\n'));
  await expect.poll(note).toBe(first + paste);
  await checkTokens('total');
  await checkTokens('start');
  await expect(input).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect.poll(note).toBe(first);
  await expect(lines.filter({ hasText: 'total' })).toHaveCount(0);
  await checkTokens('start');
  await page.evaluate(() =>
    window.openNote('b.md', '# Second\n\n~~~py\ndef greet(name):\n    pass\n~~~'),
  );
  await checkTokens('greet');
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    store.getState().setActiveTab(store.getState().tabs.find((t) => t.name === 'a.md').id);
  });
  await checkTokens('start');
  await expect(lines.filter({ hasText: 'total' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
