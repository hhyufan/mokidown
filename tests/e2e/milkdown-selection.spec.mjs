import { test, expect } from '@playwright/test';

test('Milkdown code selection uses the shared colour when focused, blurred and after theme changes', async ({ page }, testInfo) => {
  await page.goto('/tests/preview-harness.html?renderer=milkdown');
  const content = page.locator('.milkdown-code-block .cm-content').first();
  await expect(content).toBeVisible();
  // Create a real CodeMirror selection spanning multiple lines and a blank line.
  await page.evaluate(() => window.trial.selectCode());
  const editor = page.locator('.milkdown-code-block .cm-editor').first();
  const selection = editor.locator('.cm-selectionBackground');
  await expect(selection.first()).toBeVisible();

  for (const options of [
    { theme: 'dark', background: true },
    { theme: 'light', background: true },
    { theme: 'light', background: false },
    { theme: 'dark', background: false },
  ]) {
    await page.evaluate((value) => window.trial.apply(value), options);
    for (const focused of [true, false]) {
      await content.evaluate((el, focus) => focus ? el.focus() : el.blur(), focused);
      await expect.poll(() => editor.evaluate((el) => el.classList.contains('cm-focused'))).toBe(focused);
      await expect.poll(() => editor.evaluate((el) => {
        const expected = getComputedStyle(document.body, '::selection').backgroundColor;
        const boxes = [...el.querySelectorAll('.cm-selectionBackground')];
        return expected.startsWith('rgba(') && boxes.length > 0 &&
          boxes.every((box) => getComputedStyle(box).backgroundColor === expected);
      })).toBe(true);
      if (options.theme === 'dark' && options.background && focused) {
        await page.screenshot({ path: testInfo.outputPath('dark-selection.png') });
      }
    }
  }
});

test('selection stays translucent across adjacent dye marks and inline code', async ({ page }) => {
  const content = '开头<span style="color: red">Tauri 2、</span><span style="color: blue">React</span>、`Monaco` 和正文\n';
  await page.goto(`/tests/preview-harness.html?renderer=milkdown&content=${encodeURIComponent(content)}`);
  const paragraph = page.locator('.milkdown-editor p').first();
  const marks = paragraph.locator('.moki-text-color');
  await expect(marks).toHaveCount(2);
  await page.evaluate(() => document.fonts.ready);

  const dragPoints = await paragraph.evaluate((p) => {
    const [first, second] = p.querySelectorAll('.moki-text-color');
    const wordRect = (node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect();
    };
    const before = wordRect(p.firstChild);
    const after = wordRect(p.lastChild);
    return {
      start: { x: before.left + 0.5, y: before.top + before.height / 2 },
      end: { x: after.right - 0.5, y: after.top + after.height / 2 },
      dyeGap: wordRect(second).left - wordRect(first).right,
    };
  });
  expect(Math.abs(dragPoints.dyeGap)).toBeLessThan(0.5);
  await page.mouse.move(dragPoints.start.x, dragPoints.start.y);
  await page.mouse.down();
  await page.mouse.move(dragPoints.end.x, dragPoints.end.y, { steps: 14 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => document.getSelection().toString()))
    .toBe('开头Tauri 2、React、Monaco 和正文');
  const edges = page.locator('.md-preview__selection-code-edge');
  await expect(edges).toHaveCount(2);

  for (const theme of ['light', 'dark']) {
    for (const background of [true, false]) {
      await page.evaluate((options) => window.trial.apply(options), { theme, background });
      const colors = await paragraph.evaluate((p) => [
        p,
        ...p.querySelectorAll('.moki-text-color, code'),
      ].map((node) => getComputedStyle(node, '::selection').backgroundColor));
      expect(colors).toHaveLength(4);
      expect(new Set(colors).size).toBe(1);
      expect(colors[0]).toMatch(/^rgba\(.*0\.\d+\)$/);
      await expect(edges.first()).toHaveCSS('background-color', colors[0]);
    }
  }
});
