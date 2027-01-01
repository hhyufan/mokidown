import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const bookshelf = readFileSync(new URL('../fixtures/wysiwyg/tables.md', import.meta.url), 'utf8');

/** 打开真实编辑器，等待 Milkdown 挂载完成后再发送按键。 */
async function open(page, content = bookshelf) {
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(content));
  await expect(page.locator('.milkdown-editor')).toBeVisible();
}

/** 按表头为第零行的坐标定位单元格，避免把换行读成新增行。 */
function cell(page, row, column) {
  return page.locator('.moki-table tr').nth(row).locator('th,td').nth(column);
}

/** 通过编辑器对外提供的接口获取本次应保存的 Markdown。 */
function markdown(page) {
  return page.evaluate(() => window.trial.markdown());
}

/** 从编辑器菜单调用的同一个选区命令选择整行或整列，再由键盘真正删除。 */
async function deleteSelected(page, action) {
  await page.evaluate(async (command) => {
    const { editTable } = await import('/src/components/editor/milkdownTables.js');
    window.trial.dispatch((state) => {
      let transaction;
      editTable(state, (next) => { transaction = next; }, command);
      return transaction;
    });
  }, action);
  await page.keyboard.press('Delete');
}

test('重新打开表格后保留普通竖线、代码、换行与对齐，重复保存不会再次转义', async ({ page }) => {
  await open(page, bookshelf.replace('本周', '甲|乙 本周'));
  await cell(page, 2, 0).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('自编|录');
  await cell(page, 0, 3).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('甲\\|乙');
  const saved = await markdown(page);
  expect(saved).toContain('甲|乙 本周');
  expect(saved).toContain('旅行自编\\|录');
  expect(saved).toContain('上册<br>下册');
  await open(page, saved);
  await expect(page.locator('.moki-table th')).toHaveCount(4);
  await expect(page.locator('.moki-table td')).toHaveCount(12);
  await expect(cell(page, 0, 3)).toHaveText('备注甲\\|乙');
  await expect(cell(page, 1, 3).locator('code').first()).toHaveText('A|B');
  await expect(cell(page, 2, 0)).toHaveText('旅行自编|录');
  await expect(cell(page, 2, 1)).toHaveText('二层 | B');
  await expect(cell(page, 2, 1)).toHaveCSS('text-align', 'center');
  await expect(cell(page, 2, 2)).toHaveCSS('text-align', 'right');
  await expect(cell(page, 2, 3)).toHaveCSS('text-align', 'left');
  expect(await cell(page, 2, 3).innerText()).toBe('上册\n下册');
  await expect(cell(page, 3, 3).locator('a')).toHaveAttribute('href', 'https://example.org/book');
  expect(await markdown(page)).toBe(saved);
});

test('表头和正文格支持 Shift+Enter，连续换行和末尾换行均可往返', async ({ page }) => {
  await open(page);
  for (const row of [0, 2]) {
    await cell(page, row, 0).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.insertText('次行');
    await page.keyboard.press('Shift+Enter');
  }
  const saved = await markdown(page);
  expect(saved).toContain('分类<br><br>次行<br>');
  expect(saved).toContain('旅行<br><br>次行<br>');
  await open(page, saved);
  expect(await markdown(page)).toBe(saved);
  await expect(page.locator('.moki-table tr')).toHaveCount(4);
});

test('引用内表格的链接与粗体文字保留竖线和实体，不拆成多个链接', async ({ page }) => {
  await open(page, '> | 书架 | 说明 |\n> | --- | --- |\n> | **A\\|B** | [历史\\|科学 &amp; 技术](https://example.org) |\n');
  const saved = await markdown(page);
  expect(saved).toContain('**A\\|B**');
  expect(saved).toContain('[历史\\|科学 &amp; 技术](https://example.org)');
  await open(page, saved);
  await expect(page.locator('blockquote .moki-table')).toHaveCount(1);
  await expect(cell(page, 1, 1).locator('a')).toHaveText('历史|科学 & 技术');
  expect(await markdown(page)).toBe(saved);
});

test('格内粘贴普通多行文字不覆盖右侧单元格并保留原文字', async ({ page }) => {
  await open(page);
  const original = await markdown(page);
  await cell(page, 2, 0).click();
  await page.keyboard.press('End');
  await page.evaluate(() => window.trial.paste('甲\r\n乙'));
  const saved = await markdown(page);
  expect(saved).toContain('旅行甲<br>乙');
  await expect(cell(page, 2, 1)).toHaveText('二层 | B');
  await page.keyboard.press('Control+z');
  expect(await markdown(page)).toBe(original);
  await open(page, saved);
  expect(await cell(page, 2, 0).innerText()).toBe('旅行甲\n乙');
});

test('区分行内公式原有的双竖线命令与新输入的单竖线', async ({ page }) => {
  await open(page, '| 说明 | 位置 |\n| --- | --- |\n| $a\\|b$ | $xy$ |\n');
  await cell(page, 1, 1).click();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.insertText('|');
  const saved = await markdown(page);
  expect(saved).toContain('$a\\|b$');
  expect(saved).toContain('$x\\vert y$');
  await open(page, saved);
  await expect(page.locator('.moki-table td')).toHaveCount(2);
  expect(await markdown(page)).toBe(saved);
});

for (const [label, source] of [
  ['TSV', '甲\t乙\r\n丙\t丁\r\n'],
  ['Markdown', '| 甲 | 乙 |\n| --- | --- |\n| 丙 | 丁 |'],
]) {
  test(label + ' 表格粘贴从当前格开始，按需新增行列并保持原列对齐', async ({ page }) => {
    await open(page);
    const original = await markdown(page);
    await cell(page, 3, 3).click();
    await page.evaluate((text) => window.trial.paste(text), source);
    const saved = await markdown(page);
    await page.keyboard.press('Control+z');
    expect(await markdown(page)).toBe(original);
    await open(page, saved);
    await expect(page.locator('.moki-table tr')).toHaveCount(5);
    await expect(page.locator('.moki-table th')).toHaveCount(5);
    await expect(cell(page, 3, 3)).toHaveText('甲');
    await expect(cell(page, 3, 4)).toHaveText('乙');
    await expect(cell(page, 4, 3)).toHaveText('丙');
    await expect(cell(page, 4, 4)).toHaveText('丁');
    await expect(cell(page, 3, 1)).toHaveText('三层 | C');
    await expect(cell(page, 4, 2)).toHaveCSS('text-align', 'right');
    expect(await markdown(page)).toBe(saved);
  });
}

test('连续 Tab 越过有内容的末格，在新行第一格输入并用 Shift+Tab 返回', async ({ page }) => {
  await open(page);
  await cell(page, 3, 2).click();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.insertText('语言');
  await expect(cell(page, 4, 0)).toHaveText('语言');
  await expect(cell(page, 3, 3)).toHaveText('借阅说明');
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => window.getSelection().toString())).toBe('借阅说明');
  await open(page, await markdown(page));
  await expect(cell(page, 4, 0)).toHaveText('语言');
  await expect(cell(page, 4, 1)).toHaveCSS('text-align', 'center');
});

test('在表格选中图片后删除仅移除图片，可完整撤销', async ({ page }) => {
  await open(page, bookshelf.replace('手工', '![书签](/src-tauri/icons/32x32.png)'));
  const original = await markdown(page);
  await cell(page, 3, 0).locator('img[data-moki-original-src]').click();
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.trial.refocus());
  expect(await page.evaluate(() => window.trial.state().selection.type)).toBe('node');
  await page.keyboard.press('Delete');
  await expect(page.locator('.moki-table tr')).toHaveCount(4);
  await expect(cell(page, 3, 0)).toHaveText('');
  await expect(cell(page, 3, 1)).toHaveText('三层 | C');
  expect(await markdown(page)).not.toContain('![书签]');
  await page.keyboard.press('Control+z');
  expect(await markdown(page)).toBe(original);
});

test('Enter 快速建表保留富文本、已有转义与代码，两次解析保持四列', async ({ page }) => {
  await open(page, '| **书名** | 名称 \\| 分类 | `A\\|B` | [借阅说明](https://example.org/book) |');
  await page.locator('.milkdown-editor > p').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  const saved = await markdown(page);
  expect(saved).toContain('**书名**');
  expect(saved).toContain('名称 \\| 分类');
  expect(saved).toContain('`A\\|B`');
  expect(saved).toContain('[借阅说明](https://example.org/book)');
  await open(page, saved);
  await expect(page.locator('.moki-table th')).toHaveCount(4);
  await expect(cell(page, 0, 2).locator('code')).toHaveText('A|B');
  await expect(page.locator('.moki-table td')).toHaveCount(4);
  expect(await markdown(page)).toBe(saved);
});

test('表格边缘按钮在中间插入行列，选中后用 Delete 移除，恢复原始表格', async ({ page }) => {
  await open(page);
  const original = await markdown(page);
  await cell(page, 1, 1).hover();
  await page.locator('.moki-table__insert--column').click();
  await page.keyboard.insertText('2026');
  await expect(cell(page, 1, 2)).toHaveText('2026');
  await cell(page, 2, 1).hover();
  await page.locator('.moki-table__insert--row').click();
  await page.keyboard.insertText('四层');
  await expect(cell(page, 3, 1)).toHaveText('四层');
  await expect(page.locator('.moki-table tr')).toHaveCount(5);
  await expect(page.locator('.moki-table th')).toHaveCount(5);
  await cell(page, 3, 1).click();
  await deleteSelected(page, 'selectRow');
  await cell(page, 1, 2).click();
  await deleteSelected(page, 'selectColumn');
  expect(await markdown(page)).toBe(original);
});
