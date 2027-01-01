import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const sample = readFileSync(new URL('../fixtures/wysiwyg/lists.md', import.meta.url), 'utf8');

/** 从原始 Markdown 加载真实编辑器，重新载入时同样经过解析器。 */
async function openEditor(page, source = sample) {
  await page.goto(`/tests/milkdown-flow-harness.html?content=${encodeURIComponent(source)}`);
  const editor = page.locator('.milkdown-editor');
  await expect(editor).toBeVisible();
  return editor;
}

/** 把光标放在指定列表项的段首，后续行为均通过浏览器按键触发。 */
async function focusItem(page, text) {
  await page.evaluate((value) => window.trial.selectParagraph(value), text);
}

/** 获取实际序列化结果，以便验证重新打开后的 Markdown 结构。 */
async function markdown(page) {
  return page.evaluate(() => window.trial.markdown());
}

/** 确认结构、编号和复选框的变更只需一次撤销，再重做并重开同一份文档。 */
async function checkHistoryAndReopen(page, before) {
  const changed = await markdown(page);
  expect(changed).not.toBe(before);
  await page.keyboard.press('Control+z');
  expect(await markdown(page)).toBe(before);
  await page.keyboard.press('Control+y');
  expect(await markdown(page)).toBe(changed);
  await openEditor(page, changed);
  expect(await markdown(page)).toBe(changed);
}

test('任务末尾按 Enter 后，保存重开仍保留空任务下的两个已完成子任务', async ({ page }) => {
  const editor = await openEditor(page);
  const before = await markdown(page);
  await focusItem(page, '设计走查');
  const start = await page.evaluate(() => window.trial.state().selection.anchor);
  await page.keyboard.press('End');
  // 浏览器先移动 DOM 光标，下一次 selectionchange 才会同步到 ProseMirror。
  await expect
    .poll(() => page.evaluate(() => window.trial.state().selection.anchor))
    .toBe(start + '设计走查'.length);
  await page.keyboard.press('Enter');
  const subitems = editor
    .locator(':scope > ul')
    .first()
    .locator(':scope > li:nth-child(2) > ul > li');
  await expect(subitems).toHaveText(['对齐图标', '检查边距']);
  expect(await markdown(page)).toContain('* [ ]\n  * [x] 对齐图标');
  await checkHistoryAndReopen(page, before);
  await expect(subitems).toHaveText(['对齐图标', '检查边距']);
  await expect(subitems.locator('[aria-checked="true"]')).toHaveCount(2);
});

test('提升首项并删空任务标题后，重开保留从 2 开始的有序子任务与勾选状态', async ({ page }) => {
  const editor = await openEditor(
    page,
    '- [ ] 设计走查\n  1. [x] 标题检查\n  2. [ ] 核对链接\n  3. [x] 检查截图\n- [ ] 发布说明',
  );
  await focusItem(page, '标题检查');
  await page.keyboard.press('Shift+Tab');
  const before = await markdown(page);
  const start = await page.evaluate(() => window.trial.state().selection.anchor);
  await page.keyboard.press('Shift+End');
  await expect
    .poll(() => page.evaluate(() => window.trial.state().selection.head))
    .toBe(start + '标题检查'.length);
  await page.keyboard.press('Backspace');
  expect(await markdown(page)).toContain('* [x]\n\n  2. [ ] 核对链接\n  3. [x] 检查截图');
  await checkHistoryAndReopen(page, before);
  const nested = editor.locator(':scope > ul > li:nth-child(2) > ol');
  await expect(nested).toHaveAttribute('start', '2');
  await expect(nested.locator('li')).toHaveText(['核对链接', '检查截图']);
  const checks = nested.getByRole('checkbox');
  await expect(checks.first()).toHaveAttribute('aria-checked', 'false');
  await expect(checks.last()).toHaveAttribute('aria-checked', 'true');
});

test('引用中带编号的空任务保留两种勾选状态，代码示例不转换成任务', async ({ page }) => {
  const editor = await openEditor(
    page,
    [
      '> 7. [x]',
      '>    - [x] 复核',
      '> 8. [ ]',
      '>    - [ ] 复查',
      '',
      '```md',
      '- [ ] 原文',
      '```',
    ].join('\n'),
  );
  const source = await markdown(page);
  expect(source).toContain('> 7. [x]\n>    * [x] 复核\n> 8. [ ]\n>    * [ ] 复查');
  await openEditor(page, source);
  await expect(editor.getByRole('checkbox')).toHaveCount(4);
  await expect(editor.locator('blockquote > ol > li > ul > li')).toHaveText(['复核', '复查']);
  expect(await markdown(page)).toBe(source);
});

test('引用内 Shift + Tab 只移出中间一项，前后的编号和子列表保持原样', async ({ page }) => {
  const editor = await openEditor(page);
  const before = await markdown(page);
  await focusItem(page, '发布说明');
  await page.keyboard.press('Shift+Tab');
  const lists = editor.locator('blockquote > ol');
  await expect(lists.first()).toHaveAttribute('start', '7');
  await expect(lists.last()).toHaveAttribute('start', '9');
  await expect(editor.locator('blockquote > p')).toHaveText(['会议纪要', '发布说明']);
  await checkHistoryAndReopen(page, before);
  await expect(lists.last()).toHaveAttribute('start', '9');
  await expect(lists.first().locator('ul > li')).toHaveText(['核对链接', '检查截图']);
});

test('跨两项取消缩进后，后半段从原第十项开始', async ({ page }) => {
  const editor = await openEditor(page, '7. 初稿\n8. 审校\n9. 签字\n10. 上线');
  const before = await markdown(page);
  await focusItem(page, '审校');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+End');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const { anchor, head } = window.trial.state().selection;
        return head - anchor;
      }),
    )
    .toBeGreaterThan('审校'.length);
  await page.keyboard.press('Shift+Tab');
  await expect(editor.locator(':scope > p')).toHaveText(['审校', '签字']);
  await checkHistoryAndReopen(page, before);
  await expect(editor.locator(':scope > ol').last()).toHaveAttribute('start', '10');
});

test('在嵌套编号项行首按 Enter，提升一层并保留下一个子项编号', async ({ page }) => {
  const editor = await openEditor(page, '1. 初稿\n\n   7. 审校\n   8. 签字\n   9. 上线');
  const before = await markdown(page);
  await focusItem(page, '签字');
  await page.keyboard.press('Enter');
  await checkHistoryAndReopen(page, before);
  await expect(editor.locator(':scope > ol > li > p')).toHaveText(['初稿', '签字']);
  await expect(editor.locator('li > ol').last()).toHaveAttribute('start', '9');
});

test('在引用里的空编号项按 Enter，前后两组列表重开后仍然分开', async ({ page }) => {
  const editor = await openEditor(page, '> 7. 初稿\n> 8.\n> 9. 上线');
  const before = await markdown(page);
  await focusItem(page, '');
  await page.keyboard.press('Enter');
  await checkHistoryAndReopen(page, before);
  await expect(editor.locator('blockquote > ol')).toHaveCount(2);
  await expect(editor.locator('blockquote > ol').last()).toHaveAttribute('start', '9');
});

test('含子列表的首项按退格可以移除编号，并保留子项、后续编号与引用', async ({ page }) => {
  const editor = await openEditor(page);
  const before = await markdown(page);
  await focusItem(page, '公开预览');
  await page.keyboard.press('Backspace');
  await expect(editor.locator('blockquote > p')).toHaveText(['会议纪要', '公开预览']);
  await checkHistoryAndReopen(page, before);
  await expect(editor.locator('blockquote > ul > li')).toHaveText(['核对链接', '检查截图']);
  await expect(editor.locator('blockquote > ol')).toHaveAttribute('start', '8');
});

test('Tab 接入已有子列表，Shift + Tab 返回原位置，两步可以分别撤销', async ({ page }) => {
  const editor = await openEditor(page);
  const before = await markdown(page);
  await focusItem(page, '通知用户');
  await page.keyboard.press('Tab');
  const nested = await markdown(page);
  await expect(editor.locator(':scope > ul').last().locator('li > ul > li')).toHaveText([
    '首次安装',
    '覆盖升级',
    '通知用户',
  ]);
  await page.keyboard.press('Shift+Tab');
  expect(await markdown(page)).toBe(before);
  await page.keyboard.press('Control+z');
  expect(await markdown(page)).toBe(nested);
  await page.keyboard.press('Control+z');
  expect(await markdown(page)).toBe(before);
});
