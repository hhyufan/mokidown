import { test, expect } from '@playwright/test';

/** 在指定尺寸下挂载编辑器，把短文、长文和窄窗放在同一测试入口。 */
async function open(page, content, width = 720, height = 350) {
  await page.setViewportSize({ width, height });
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(content));
  await expect(page.locator('.milkdown-editor')).toBeVisible();
  return page.locator('.md-preview');
}

/** 记录真实 DOM 插入点的位置，失焦和零高选区都不能误报为可见。 */
function caretInPane(pane) {
  return pane.evaluate((element) => {
    const selection = getSelection();
    if (!element.contains(document.activeElement) || !selection.rangeCount) return null;
    const caret = selection.getRangeAt(0).getBoundingClientRect();
    if (!caret.height) return null;
    const rect = element.getBoundingClientRect();
    return { top: caret.top - rect.top, bottom: rect.bottom - caret.bottom };
  });
}

const note = ['# 复核随记', ...Array.from({ length: 14 }, (_, i) =>
  `第 ${i + 1} 组 · 表格和公式都已经校验。`), '这里继续输入'].join('\n\n');

test('长文末行能滚至中部，窗口变高后不再产生额外滚动条', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const pane = await open(page, note);
  const tail = pane.locator('.milkdown-editor > p').last();
  await expect.poll(() => tail.evaluate((node) => {
    const host = node.closest('.md-preview');
    host.scrollTop = host.scrollHeight;
    return Math.abs(node.getBoundingClientRect().bottom - host.getBoundingClientRect().top - host.clientHeight / 2);
  })).toBeLessThan(28);
  await page.setViewportSize({ width: 720, height: 710 });
  await expect.poll(() => pane.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
  expect(errors).toEqual([]);
});

test('缩小窗口后光标仍在视口，手动上滚后暂停跟随，再输入时回到原选区', async ({ page }) => {
  const pane = await open(page, note, 700, 450);
  await page.evaluate(() => window.trial.selectTextblock(15, 'end'));
  await page.keyboard.insertText('，记录复核结果。');
  await expect.poll(async () => (await caretInPane(pane))?.bottom).toBeGreaterThan(20);
  await page.setViewportSize({ width: 420, height: 215 });
  await expect.poll(async () => (await caretInPane(pane))?.bottom).toBeGreaterThan(20);
  await pane.hover();
  await page.mouse.wheel(0, -340);
  await expect.poll(async () => (await caretInPane(pane))?.bottom).toBeLessThan(-80);
  await page.keyboard.insertText('继续撰写。');
  await expect.poll(async () => (await caretInPane(pane))?.bottom).toBeGreaterThan(20);
  await expect(pane.locator('.milkdown-editor > p').last()).toHaveText('这里继续输入，记录复核结果。继续撰写。');
});

test('长代码块仅派发选区也能看见首尾两处光标，不必等到下一次打字', async ({ page }) => {
  const lines = Array.from({ length: 55 }, (_, i) => 'const item' + (i + 1) + ' = ' + i);
  const md = '# 月报导出\n\n输入数据\n\n```js\n' + lines.join('\n') + '\n```\n\n## 验收\n\n核对文件';
  const pane = await open(page, md, 735, 345);
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.evaluate(() => window.trial.selectCode('start'));
  await expect.poll(async () => (await caretInPane(pane))?.top).toBeGreaterThan(0);
  await page.evaluate(() => window.trial.selectCode('end'));
  await expect.poll(async () => (await caretInPane(pane))?.bottom).toBeGreaterThan(20);
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeGreaterThan(700);
  await page.evaluate(() => window.trial.selectCode('start'));
  await expect.poll(async () => (await caretInPane(pane))?.top).toBeGreaterThan(0);
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeLessThan(250);
  expect(await page.evaluate(() => window.trial.dirty())).toBeFalsy();
});
