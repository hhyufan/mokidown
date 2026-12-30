import { expect, test } from '@playwright/test';

test.setTimeout(60000);
const image = '![logo](data:image/png;base64,' + 'ABCD'.repeat(90) + ')';

for (const bulk of [false, true]) {
  test(`源码${bulk ? '超量' : '常规'}替换跳过折叠的图片令牌，撤销和重做保留原文`, async ({
    page,
  }) => {
    const extra = bulk ? ('\n' + 'Moki '.repeat(50)).repeat(410) : '';
    const source = 'MokiDown ' + image + ' MokiDown' + extra;
    const expected = source.replaceAll('Moki', 'Test');
    await page.addInitScript(() => localStorage.setItem('i18nextLng', 'en'));
    await page.goto('/');
    await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
    await page.evaluate(async (content) => {
      const { default: store } = await import('/src/store/useEditorStore.js');
      const { getBuffer } = await import('/src/utils/editorBuffer.js');
      store.getState().openFile({ path: '/logo.md', name: 'logo.md', content });
      store.getState().setViewMode('edit');
      /** 返回还原完整内嵌图片数据的源文。 */
      window.readSource = () => getBuffer(store.getState().activeTabId);
    }, source);
    const editor = page.locator('.monaco-editor-container .monaco-editor').first();
    const input = editor.locator('textarea.inputarea').first();
    await expect(editor.locator('.moki-base64-collapsed').first()).toBeVisible({ timeout: 15000 });
    await input.focus();
    await page.keyboard.press('Control+Home');
    await page.keyboard.press('Shift+End');
    await page.keyboard.press('Control+f');
    const panel = editor.locator('.find-widget.visible');
    const query = panel.locator('.find-part .input');
    const count = panel.locator('.matchesCount');
    await expect(query).toBeFocused();
    await expect(query).toHaveValue('');
    await query.fill('MokiBase64');
    await expect(count).toHaveText('No results');
    await query.fill('Moki');
    await expect(count).toContainText(bulk ? '19999+' : 'of 2');
    await panel.locator('.button.toggle').click();
    await panel.locator('.replace-part .input').fill('Test');
    await panel.locator('.codicon-find-replace-all').click();
    await expect(count).toHaveText('No results');
    /** 从页面读取当前查找与替换的结果。 */
    const read = () => page.evaluate(() => window.readSource());
    expect(await read()).toBe(expected);
    await panel.locator('.codicon-widget-close').click();
    await input.focus();
    await page.keyboard.press('Control+z');
    await expect.poll(read).toBe(source);
    await page.keyboard.press('Control+y');
    await expect.poll(read).toBe(expected);
  });
}
