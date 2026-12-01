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

test('inline code selection edges align vertically and track live-syntax marker collapse', async ({ page }) => {
  const content = '桌面安装包输出到 `src-tauri/target/release/react/`。示例文档与代码见 [examples](examples/README.md)。\n';
  await page.goto(`/tests/preview-harness.html?renderer=milkdown&content=${encodeURIComponent(content)}`);
  const paragraph = page.locator('.milkdown-editor p').first();
  await expect(paragraph).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  // Click inside inline code first so live-syntax backtick markers expand and shift `code` right.
  const points = await paragraph.evaluate((p) => {
    const code = p.querySelector('code');
    const codeBox = code.getBoundingClientRect();
    const r1 = document.createRange();
    r1.selectNodeContents(p.firstChild);
    const r2 = document.createRange();
    r2.selectNodeContents(p.lastChild);
    const b1 = r1.getBoundingClientRect();
    const b2 = r2.getBoundingClientRect();
    return {
      codeClick: { x: codeBox.left + 10, y: codeBox.top + codeBox.height / 2 },
      start: { x: b1.left + 2, y: b1.top + b1.height / 2 },
      end: { x: b2.right - 2, y: b2.top + b2.height / 2 },
    };
  });
  await page.mouse.click(points.codeClick.x, points.codeClick.y);
  await expect(paragraph.locator('.moki-markdown-marker')).toHaveCount(2);

  // Drag across inline code; while the pointer is down, frozen backtick markers
  // must be covered by the selection edges so the selection is not cut at the backticks.
  await page.mouse.move(points.start.x, points.start.y);
  await page.mouse.down();
  await page.mouse.move(points.end.x, points.end.y, { steps: 12 });
  await expect(paragraph.locator('.moki-markdown-marker')).toHaveCount(2);
  await expect.poll(() => paragraph.evaluate((p) => {
    const code = p.querySelector('code');
    const textRange = document.createRange();
    textRange.selectNodeContents(code);
    const textBox = textRange.getBoundingClientRect();
    const markers = [...p.querySelectorAll('.moki-markdown-marker')].map((el) => el.getBoundingClientRect());
    const edges = [...document.querySelectorAll('.md-preview__selection-code-edge')]
      .map((el) => el.getBoundingClientRect());
    if (markers.length !== 2 || edges.length !== 2) return false;
    return (
      Math.abs(edges[0].left - markers[0].left) < 0.5 &&
      Math.abs(edges[0].right - textBox.left) < 0.5 &&
      Math.abs(edges[1].left - textBox.right) < 0.5 &&
      Math.abs(edges[1].right - markers[1].right) < 0.5
    );
  })).toBe(true);

  await page.mouse.up();
  await expect(paragraph.locator('.moki-markdown-marker')).toHaveCount(0);

  await expect.poll(() => paragraph.evaluate((p) => {
    const code = p.querySelector('code');
    const textRange = document.createRange();
    textRange.selectNodeContents(code);
    const textBox = textRange.getBoundingClientRect();
    const pBox = p.getBoundingClientRect();
    const edges = [...document.querySelectorAll('.md-preview__selection-code-edge')]
      .map((el) => el.getBoundingClientRect());
    if (edges.length !== 2) return false;
    return (
      Math.abs(edges[0].right - textBox.left) < 0.5 &&
      Math.abs(edges[1].left - textBox.right) < 0.5 &&
      Math.abs(edges[0].top - pBox.top) < 0.5 &&
      Math.abs(edges[0].bottom - pBox.bottom) < 0.5
    );
  })).toBe(true);
});

test('dyed text keeps inline code as a single capsule and bridges continuous washes', async ({ page }) => {
  const fullRun = '<span class="moki-text-color" data-moki-color="#ef4444" style="--moki-color:#ef4444">前文 `inline_code` 后文</span>';
  const rightHalf = '`inline`<span class="moki-text-color" data-moki-color="#ef4444" style="--moki-color:#ef4444">`_code`</span>';
  const content = `${fullRun}\n\n${rightHalf}\n`;

  for (const renderer of ['milkdown', 'markdown']) {
    await page.goto(`/tests/preview-harness.html?renderer=${renderer}&content=${encodeURIComponent(content)}`);
    const selector = renderer === 'milkdown' ? '.milkdown-editor p' : '.md-preview p';
    const paragraphs = page.locator(selector);
    await expect(paragraphs).toHaveCount(2);

    const summary = await paragraphs.evaluateAll((nodes) => {
      const [first, second] = nodes;
      return {
        firstCodes: first.querySelectorAll('code').length,
        firstBridges: first.querySelectorAll('code > .moki-code-dye-bridge').length,
        firstInnerColor: first.querySelector('code > .moki-text-color')?.textContent ?? null,
        secondCodes: second.querySelectorAll('code').length,
        secondCodeText: second.querySelector('code')?.textContent ?? null,
        secondInnerColor: second.querySelector('code > .moki-text-color')?.textContent ?? null,
        secondBridges: second.querySelectorAll('code > .moki-code-dye-bridge').length,
      };
    });

    expect(summary).toEqual({
      firstCodes: 1,
      firstBridges: 2,
      firstInnerColor: 'inline_code',
      secondCodes: 1,
      secondCodeText: 'inline_code',
      secondInnerColor: '_code',
      secondBridges: 0,
    });
  }

  // Clicking inside dyed inline code or dyed bold text in Milkdown must keep
  // the expanded virtual delimiters inside `.moki-text-color` without breaking the wash.
  const liveContent =
    '<span class="moki-text-color" data-moki-color="#ef4444" style="--moki-color:#ef4444">前文 **加粗** `代码` 后文</span>\n';
  await page.goto(
    `/tests/preview-harness.html?renderer=milkdown&content=${encodeURIComponent(liveContent)}`,
  );
  const liveParagraph = page.locator('.milkdown-editor p').first();
  await expect(liveParagraph).toBeVisible();

  await liveParagraph.locator('strong').click();
  await expect(liveParagraph.locator('.moki-markdown-marker')).toHaveCount(2);
  expect(
    await liveParagraph.evaluate((p) =>
      [...p.querySelectorAll('.moki-markdown-marker')].every((marker) =>
        Boolean(marker.closest('.moki-text-color')),
      ),
    ),
  ).toBe(true);

  await liveParagraph.locator('code').click();
  await expect(liveParagraph.locator('.moki-markdown-marker')).toHaveCount(2);
  expect(
    await liveParagraph.evaluate((p) =>
      [...p.querySelectorAll('.moki-markdown-marker')].every((marker) =>
        Boolean(marker.closest('.moki-text-color')),
      ),
    ),
  ).toBe(true);
});
