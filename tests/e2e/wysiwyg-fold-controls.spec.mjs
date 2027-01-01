import { expect, test } from '@playwright/test';

/** 用真实的 Milkdown 解析器加载折叠样例，等待字体就绪后再按像素检查箭头。 */
async function openEditor(page, blocks, fontSize = 14) {
  await page.goto(
    '/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(blocks.join('\n\n')),
  );
  const editor = page.locator('.milkdown-editor');
  await expect(editor).toBeVisible();
  await page.evaluate(async (size) => {
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.setState({
      fontSize: size,
      lineHeight: Math.round((size * 24) / 14),
      previewZoomSync: true,
    });
    await document.fonts.ready;
  }, fontSize);
  return editor;
}

test('折叠包含 HTML 图片、公式及长表格的章节时只保留标题，不留空白或残影', async ({ page }) => {
  const pixel = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
  const editor = await openEditor(page, [
    '## 第一节',
    '<p align="center"><img src="' + pixel + '" style="width:96px;height:84px" alt="封面"></p>',
    '### 子节',
    '$$\nx+1=2\n$$',
    '~~~js\nconst n = 0;\n~~~',
    [
      '| 栏目 | 文字 |',
      '| --- | --- |',
      ...Array.from({ length: 16 }, (_, i) => '| 第' + i + '行 | 长表格 |'),
    ].join('\n'),
    '## 第二节',
    '结束',
  ]);
  const first = editor.locator('h2').first();
  const second = editor.locator('h2').last();
  const fold = first.locator('.md-preview__fold');
  const media = editor.locator(
    '.md-preview__html-block img, .md-preview__math--block, .milkdown-code-block, table',
  );
  await expect(media).toHaveCount(4);
  for (const item of await media.all()) await expect(item).toBeVisible();
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(editor.locator('.moki-folded-under-heading:visible')).toHaveCount(0);
  await expect(editor.locator('.moki-code-fold button')).toBeHidden();
  const heading = await first.boundingBox();
  expect((await second.boundingBox()).y - heading.y).toBeLessThan(heading.height * 3);
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  for (const item of await media.all()) await expect(item).toBeVisible();
  expect(await page.evaluate(() => window.trial.dirty())).toBe(false);
});

for (const kind of ['标题', '代码块']) {
  test('从' + kind + '移向折叠箭头时，经过左侧留白仍能看到箭头', async ({ page }) => {
    const editor = await openEditor(page, ['## 章节', '~~~ts\nconst n = 1;\n~~~', '下一段']);
    const code = kind === '代码块';
    const button = editor.locator(code ? '.moki-code-fold button' : 'h2 .md-preview__fold');
    const content = await editor.locator(code ? '.milkdown-code-block' : 'h2').boundingBox();
    const arrow = await button.boundingBox();
    const gap = content.x - (arrow.x + arrow.width);
    const y = arrow.y + arrow.height / 2;
    expect(gap).toBeGreaterThan(1);
    await page.mouse.move(content.x + 10, y);
    await expect(button).toHaveCSS('opacity', '1');
    await page.mouse.move(content.x - gap / 2, y);
    await expect(button).toHaveCSS('opacity', '1');
    await page.mouse.click(arrow.x + arrow.width / 2, y);
    await expect(button).toHaveAttribute('aria-expanded', 'false');
  });
}

test('经过列表标记时箭头保持可见，勾选子任务和折叠分支互不干扰', async ({ page }) => {
  const editor = await openEditor(page, [
    '1. 第一项\n   1. 下级条目',
    '- [ ] 父任务\n  - [ ] 子任务\n    - [ ] 末级任务',
  ]);
  const labels = editor.locator('li > p:has(> .md-preview__fold)');
  await expect(labels).toHaveCount(3);
  for (const label of await labels.all()) {
    const arrow = label.locator('.md-preview__fold');
    const { x, y, height } = await label.boundingBox();
    await page.mouse.move(x + 8, y + height / 2);
    await page.mouse.move(x - 3, y + height / 2);
    await expect(arrow).toHaveCSS('opacity', '1');
  }
  const task = labels.last();
  const checkbox = task.getByRole('checkbox');
  const arrow = task.locator('.md-preview__fold');
  await checkbox.click();
  await expect(checkbox).toBeChecked();
  await expect(arrow).toHaveAttribute('aria-expanded', 'true');
  await arrow.click();
  await expect(editor.getByText('末级任务', { exact: true })).toBeHidden();
  await expect(checkbox).toBeChecked();
});

test('窄窗口大字号下引用内的代码折叠箭头保持原位，原坐标再次点击即可展开', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 750 });
  const editor = await openEditor(
    page,
    ['## 章节', '> ~~~ts\n> const answer = 42\n> ~~~', '下文'],
    24,
  );
  const button = editor.locator('blockquote .moki-code-fold button');
  const code = editor.locator('blockquote .milkdown-code-block');
  const before = await button.boundingBox();
  const x = before.x + before.width / 2;
  const y = before.y + before.height / 2;
  await page.mouse.click(x, y);
  await expect(code).toBeHidden();
  const after = await button.boundingBox();
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  await page.mouse.click(x, y);
  await expect(code).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
});
