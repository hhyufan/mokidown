import { expect, test } from '@playwright/test';

/** 拦截模型请求，只接入真实编辑器的手动补全流程，不将测试内容发往外部。 */
async function openEditor(page, content, suggestion) {
  await page.route('https://completion.invalid/**', (route) =>
    route.fulfill({ json: { choices: [{ message: { content: suggestion } }] } }),
  );
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(content));
  await expect(page.locator('.milkdown-editor')).toBeVisible();
  await page.evaluate(async () => {
    const { saveInlineAi } = await import('/src/services/inlineCompletion.js');
    await saveInlineAi({
      enabled: true,
      model: 'test',
      automatic: false,
      endpoint: 'https://completion.invalid/v1',
    });
  });
}

for (const origin of ['Markdown', 'CodeMirror']) {
  for (const destination of ['HTML 铅笔', '代码语言列表']) {
    test(origin + ' 多行建议消失时仍能一次点开下方的' + destination, async ({ page }) => {
      const code = origin === 'CodeMirror';
      const html = destination === 'HTML 铅笔';
      const content = [
        '上文',
        code ? '~~~js\nconst n = 0;\n~~~' : 'Hello',
        '中间段落',
        html ? '<div>下一块</div>' : '~~~ts\nconst end = 3;\n~~~',
        '文末',
      ].join('\n\n');
      const suggestion = code
        ? '\nconst a = n + 1;\nconst b = a + 2;\nconsole.log(b);'
        : ' world\n\n第一段补全\n\n第二段补全\n\n最后一段';
      await openEditor(page, content, suggestion);
      const original = await page.evaluate(() => window.trial.markdown());
      const editor = code
        ? page.locator('.cm-content').first()
        : page.getByText('Hello', { exact: true });
      const target = html
        ? page.locator('.md-preview__html-edit')
        : page.locator('.language-button').last();
      await editor.click();
      await page.keyboard.press('End');
      const before = await target.boundingBox();
      await page.keyboard.press('Alt+Backslash');
      const ghost = page.locator('.moki-ai-ghost');
      const toolbar = page.locator('.moki-completion-toolbar');
      await expect(ghost.first()).toBeVisible();
      await expect(toolbar).toBeVisible();
      if (html) await page.locator('.md-preview__html-block').hover();
      await target.hover();
      const box = await target.boundingBox();
      expect(box.y - before.y).toBeGreaterThan(box.height);

      // CodeMirror 的焦点更新略晚于原生 blur。模拟稍长的按压，抬起时不重新定位按钮。
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { delay: 260 });
      if (html) {
        const input = page.locator('.md-preview__html-input');
        await expect(input).toBeFocused();
        await expect(input).toHaveValue('<div>下一块</div>');
      } else {
        await expect(page.locator('.language-picker .list-wrapper')).toBeVisible();
        await expect(target).toHaveAttribute('data-expanded', 'true');
      }
      await expect(ghost).toHaveCount(0);
      await expect(toolbar).toHaveCount(0);
      expect(await page.evaluate(() => window.trial.markdown())).toBe(original);
    });
  }
}
