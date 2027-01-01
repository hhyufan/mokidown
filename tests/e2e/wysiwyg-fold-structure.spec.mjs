import { expect, test } from '@playwright/test';

/** 直接打开真实所见即所得视图，关闭动画以便精确检查按键后的可见内容与选区。 */
async function open(page, source) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(source));
  const root = page.locator('.milkdown-editor .ProseMirror, .milkdown-editor.ProseMirror').first();
  await expect(root.locator('button.md-preview__fold').first()).toBeAttached();
  return root;
}

/** 读取编辑器逻辑选区，避免仅凭 DOM 仍存在就把隐藏光标判断为可见。 */
function selection(page) {
  return page.evaluate(() => window.trial.state().selection);
}

test('标题边界单次按键跨过整节，删除先展开且回车后的文字进入新段落', async ({ page }) => {
  const root = await open(page, '# Parent\n\nHidden\n\n# Peer\n\nAfter');
  const fold = root.locator('h1 button.md-preview__fold').first();
  const original = await page.evaluate(() => window.trial.markdown());
  await fold.click();
  await page.evaluate(() => window.trial.selectTextblock(0, 'end'));
  const before = await selection(page);
  for (const [next, previous] of [
    ['ArrowRight', 'ArrowLeft'],
    ['ArrowDown', 'ArrowUp'],
  ]) {
    await page.keyboard.press(next);
    expect(await selection(page)).toMatchObject({ anchor: 17, head: 17 });
    await page.keyboard.press(previous);
    expect(await selection(page)).toEqual(before);
  }
  await page.keyboard.press('Delete');
  await expect(root.getByText('Hidden')).toBeVisible();
  await fold.click();
  await page.evaluate(() => window.trial.selectTextblock(2));
  await page.keyboard.press('Backspace');
  await expect(root.getByText('Hidden')).toBeVisible();
  await fold.click();
  await page.evaluate(() => window.trial.selectTextblock(2));
  await page.keyboard.press('Control+Backspace');
  await expect(root.getByText('Hidden')).toBeVisible();
  await fold.click();
  await page.evaluate(() => window.trial.selectTextblock(0, 'end'));
  await page.keyboard.press('Control+Delete');
  await expect(root.getByText('Hidden')).toBeVisible();
  expect(await page.evaluate(() => window.trial.markdown())).toBe(original);
  await fold.click();
  await page.evaluate(() => window.trial.selectTextblock(0, 'end'));
  await page.keyboard.press('Enter');
  await page.keyboard.type('Inserted');
  await expect(root.getByText('Inserted', { exact: true })).toBeVisible();
  await expect(root.getByText('Hidden')).toBeVisible();
  expect(await page.evaluate(() => window.trial.markdown())).toContain(
    '# Parent\n\nInserted\n\nHidden',
  );
});

test('选区、显式跳转和嵌套标题只展开命中的层级，不删除隐藏正文', async ({ page }) => {
  const root = await open(
    page,
    '# Parent\n\n## Child\n\nHidden\n\n## Other\n\nOther body\n\n# Last',
  );
  const [parent, child, other] = await root.locator('button.md-preview__fold').all();
  await other.click();
  await child.click();
  await parent.click();
  await page.evaluate(() => window.trial.selectParagraph('Hidden'));
  await expect(root.getByText('Hidden')).toBeVisible();
  await expect(root.getByText('Other body')).toBeHidden();
  await expect(child).toHaveAttribute('aria-expanded', 'true');
  await parent.click();
  await page.evaluate(() => window.trial.selectTextblock(0, 'end'));
  await page.keyboard.press('Shift+ArrowRight');
  await expect(root.getByText('Hidden')).toBeVisible();
  const selected = await selection(page);
  expect(selected.head).toBeGreaterThan(selected.anchor);
  await parent.click();
  const collapsed = await selection(page);
  expect(collapsed.head).toBe(collapsed.anchor);
  expect(await page.evaluate(() => window.trial.dirty())).toBe(false);
});

test('父任务的多段说明、子任务及围栏一起折叠，重新展开时保留各自开关', async ({ page }) => {
  const root = await open(
    page,
    [
      '- [ ] Parent',
      '',
      '  Description',
      '',
      '  - [ ] Child',
      '    - [ ] Grandchild',
      '',
      '  ~~~js',
      '  let n = 1',
      '  ~~~',
      '',
      '  More text',
      '- [ ] Peer',
    ].join('\n'),
  );
  const buttons = root.locator('li > p > button.md-preview__fold');
  const parent = buttons.first();
  const child = buttons.nth(1);
  const code = root.locator('.moki-code-fold');
  await child.click();
  await code.locator('button').click();
  await parent.click();
  for (const text of ['Description', 'Child', 'Grandchild', 'More text']) {
    await expect(root.getByText(text, { exact: true })).toBeHidden();
  }
  await expect(code).toBeHidden();
  await expect(root.getByText('Peer', { exact: true })).toBeVisible();
  await root.locator('[role=checkbox]').first().click();
  await expect(parent).toHaveAttribute('aria-expanded', 'false');
  await parent.click();
  await expect(root.getByText('Description', { exact: true })).toBeVisible();
  await expect(root.getByText('More text', { exact: true })).toBeVisible();
  await expect(root.getByText('Grandchild', { exact: true })).toBeHidden();
  await expect(child).toHaveAttribute('aria-expanded', 'false');
  await expect(code.locator('button')).toHaveAttribute('aria-expanded', 'false');
  await expect(code).toBeVisible();
  await child.click();
  await expect(root.getByText('Grandchild', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.trial.markdown())).toContain('[x] Grandchild');
});

test('连续收起的代码块可以双向跳过，单独展开一个不会改写另一个', async ({ page }) => {
  const root = await open(page, 'Before\n\n~~~js\nx\n~~~\n\n~~~ts\ny\n~~~\n\nAfter');
  const folds = root.locator('.moki-code-fold button');
  await folds.first().click();
  await folds.nth(1).click();
  await page.evaluate(() => window.trial.selectTextblock(0, 'end'));
  const start = await selection(page);
  await page.keyboard.press('ArrowRight');
  expect(await selection(page)).toMatchObject({ anchor: 15, head: 15 });
  await page.keyboard.press('ArrowLeft');
  expect(await selection(page)).toEqual(start);
  await page.keyboard.press('Delete');
  await expect(folds.first()).toHaveAttribute('aria-expanded', 'true');
  await expect(folds.nth(1)).toHaveAttribute('aria-expanded', 'false');
  expect(await page.evaluate(() => window.trial.dirty())).toBe(false);
});

test('文档只有一个代码块时，收起后仍能用键盘重新展开', async ({ page }) => {
  const root = await open(page, '~~~js\nconst a = 1;\n~~~');
  const fold = root.locator('.moki-code-fold button');
  await page.evaluate(() => window.trial.selectCode());
  await fold.click();
  await expect(fold).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(root.locator('.milkdown-code-block')).toBeVisible();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => window.trial.dirty())).toBe(false);
});
