import { test, expect } from '@playwright/test';

test('Markdown 源码中的 HTML 在块、行内及表格中使用相同配色，切换主题后保持一致', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  const lines = [
    '<p align="center">',
    '  <img src="logo.png" width="200" />',
    '</p>',
    '',
    '# MokiDown',
    '',
    '段落 <moki-card data-kind="tip">提示</moki-card> 继续',
    '',
    '| 示例 |',
    '| --- |',
    '| <kbd title="run">F5</kbd> |',
    '',
    '<details open>',
    '  <summary id="section">展开</summary>',
    '</details>',
  ];
  await page.evaluate(async (content) => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('autoSave', false);
    store.getState().openFile({ path: '/example.md', name: 'example.md', content });
    store.getState().setViewMode('edit');
    /** 切换整个工作区的配色，让源码主题走真实的订阅。 */
    window.switchSourceTheme = async (theme) =>
      (await import('/src/store/useThemeStore.js')).default.getState().setTheme(theme);
  }, lines.join('\n'));
  const rendered = page
    .locator('.monaco-editor-container .monaco-editor')
    .first()
    .locator('.view-lines .view-line');
  /** 读取标签名、属性名和属性值实际呈现的颜色，不依赖主题分配的类名。 */
  async function colors(tag, attr, value) {
    return rendered
      .filter({ hasText: tag })
      .first()
      .evaluate(
        (row, tokens) => {
          const spans = [...row.querySelectorAll('[class^="mtk"]')];
          return tokens.map((text) => {
            const match = spans.find((span) => span.textContent.includes(text));
            return match && getComputedStyle(match).color;
          });
        },
        [tag, attr, value],
      );
  }
  const checks = [
    ['img', 'src', 'logo.png'],
    ['moki-card', 'data-kind', 'tip'],
    ['kbd', 'title', 'run'],
    ['summary', 'id', 'section'],
  ];
  let previous;
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => window.switchSourceTheme(value), theme);
    await expect
      .poll(
        async () => {
          const result = await Promise.all(checks.map((words) => colors(...words)));
          return (
            result.every(
              (row) =>
                row.every(Boolean) && new Set(row).size === 3 && row.join() === result[0].join(),
            ) && result[0].join() !== previous
          );
        },
        { timeout: 15000 },
      )
      .toBe(true);
    previous = (await colors(...checks[0])).join();
  }
  expect(errors).toEqual([]);
});
