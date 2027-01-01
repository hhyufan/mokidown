import { expect, test } from '@playwright/test';

const modes = /legacy-modes(?:_mode_|\/mode\/)(sql|clike|css)\.js(?:\?|$)/;

/** 打开真实的代码节点，等待输入视图而不是语言高亮完成。 */
async function open(page, markdown) {
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(markdown));
  await expect(page.locator('.milkdown-editor')).toBeVisible();
  return page.locator('.cm-content');
}

test('普通正文无需三组语法表，SQL、C++ 和 CSS 围栏在需要时才加载高亮', async ({ page }) => {
  const loaded = [];
  page.on('request', (request) => {
    const language = modes.exec(request.url())?.[1];
    if (language) loaded.push(language);
  });
  await open(page, '# 没有代码\n\n普通段落');
  expect(loaded).toEqual([]);
  const code = await open(page, [
    '```sql\nSELECT title FROM books\nWHERE status = \'reading\';\n```',
    '```cpp\nint pages = 64;\n```',
    '```css\n.title { color: blue; }\n```',
  ].join('\n\n'));
  await expect(code.nth(0).locator('.cm-line span').first()).toHaveText('SELECT');
  await expect(code.nth(1).locator('.cm-line span').first()).toHaveText('int');
  await expect(code.nth(2).locator('.cm-line span')).not.toHaveCount(0);
  expect(loaded.sort()).toEqual(['clike', 'css', 'sql']);
  expect(await page.evaluate(() => window.trial.dirty())).toBeFalsy();
});

test('SQL 加载中切到 Python，迟到的结果不能改写已经换好的语言', async ({ page }) => {
  const pending = Promise.withResolvers();
  let moduleUrl;
  await page.route(/legacy-modes(?:_mode_|\/mode\/)sql\.js/, async (route) => {
    moduleUrl = route.request().url();
    await pending.promise;
    await route.continue();
  });
  const code = await open(page, '```sql\ndef total():\n    return 4\n```');
  try {
    await expect.poll(() => moduleUrl).toBeTruthy();
    await page.locator('.language-button').click();
    await page.locator('.language-picker .search-input').fill('python');
    await page.keyboard.press('Enter');
    await expect(page.locator('.language-button')).toHaveText(/python/i);
    await expect(code.locator('.cm-line span').first()).toHaveText('def');
  } finally {
    pending.resolve();
  }
  // 用相同的模块请求作为完成信号，等浏览器先处理代码块原先注册的回调。
  await page.evaluate(async (url) => {
    await import(/* @vite-ignore */ url);
    await new Promise(requestAnimationFrame);
  }, moduleUrl);
  await expect(code.locator('.cm-line span').first()).toHaveText('def');
  expect(await page.evaluate(() => window.trial.markdown())).toMatch(/^```python\n/i);
});
