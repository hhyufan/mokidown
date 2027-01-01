import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const sample = readFileSync(new URL('../fixtures/wysiwyg/input.md', import.meta.url), 'utf8');

/** 挂载包含指定中日文段落的编辑器。 */
async function open(page, content = sample) {
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(content));
  await expect(page.locator('.milkdown-editor')).toBeVisible();
}

/** 以段落内的 UTF-16 偏移设置正向或反向文本选区。 */
async function select(page, anchor, head = anchor, block = 0) {
  await page.evaluate(([anchor, head, block]) => {
    window.trial.selectTextblock(block);
    window.trial.dispatch((state) => {
      const start = state.selection.from;
      return state.tr.setSelection(state.selection.constructor.create(state.doc, start + anchor, start + head));
    });
  }, [anchor, head, block]);
}

/** 让浏览器逐个更新真实组合文本，最后确认，或通过空候选取消。 */
async function compose(page, candidates, result) {
  const cdp = await page.context().newCDPSession(page);
  try {
    for (const text of candidates) {
      await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
    }
    if (result) await page.keyboard.insertText(result);
  } finally {
    await cdp.detach();
  }
}

/** 读取实际写回的 Markdown，忽略文档末尾的统一换行。 */
function markdown(page) {
  return page.evaluate(() => window.trial.markdown().trimEnd());
}

/** 通过真实的跨模式历史接口读取相邻快照，不推进历史游标。 */
function sharedStep(page, direction) {
  return page.evaluate(async (direction) => {
    const { markdownUndoStep } = await import('/src/utils/markdownUndo.js');
    return markdownUndoStep('flow.md', direction, window.trial.markdown())?.text ?? null;
  }, direction);
}

for (const label of ['**東京**', '_東京_', '~~東京~~', '`東京`', '[東京](https://example.org)']) {
  test('IME 替换 ' + label + ' 不残留多轮候选，单次撤销可恢复原文', async ({ page }) => {
    const source = '前 ' + label + ' 后';
    const expected = source.replace('東京', '北京');
    await open(page, source);
    await select(page, 2, 4);
    await compose(page, ['bei', 'beijing', '北京'], '北京');
    await expect.poll(() => markdown(page)).toBe(expected);
    await page.keyboard.press('Control+z');
    await expect.poll(() => markdown(page)).toBe(source);
    await page.keyboard.press('Control+y');
    await expect.poll(() => markdown(page)).toBe(expected);
  });
}

test('取消组词保留反向选择及两边的空格，随后可用日语候选替换', async ({ page }) => {
  await open(page);
  const initial = await markdown(page);
  await select(page, 5, 3, 1);
  const selection = await page.evaluate(() => window.trial.state().selection);
  await compose(page, ['bei', '']);
  await expect.poll(() => markdown(page)).toBe(initial);
  await expect.poll(() => page.evaluate(() => window.trial.state().selection)).toEqual(selection);
  await compose(page, ['きょ', 'きょうと', '京都'], '京都');
  await expect.poll(() => markdown(page)).toBe(initial.replace('東京', '京都'));
  await page.keyboard.press('Control+z');
  await expect.poll(() => markdown(page)).toBe(initial);
});

test('取消组词不占用撤销步，也不清空已有的重做分支', async ({ page }) => {
  const original = '会场 **東京** 站\r\n\r\n校对\r\n';
  const edited = original.replace('東京', '京都');
  await open(page, original);
  await select(page, 3, 5);
  await page.keyboard.insertText('京都');
  await expect.poll(() => page.evaluate(() => window.trial.buffer())).toBe(edited);
  // 跨过历史分组窗口，确保两次操作彼此独立。
  await page.waitForTimeout(550);
  await select(page, 3, 5);
  await compose(page, ['bei', '']);
  await expect.poll(() => page.evaluate(() => window.getSelection().toString())).toBe('京都');
  expect(await sharedStep(page, -1)).toBe(original);
  await page.keyboard.press('Control+z');
  await expect.poll(() => page.evaluate(() => window.trial.buffer())).toBe(original);
  await compose(page, ['jing', '']);
  await expect.poll(() => page.evaluate(() => window.getSelection().toString())).toBe('東京');
  expect(await sharedStep(page, 1)).toBe(edited);
  await page.keyboard.press('Control+y');
  await expect.poll(() => page.evaluate(() => window.trial.buffer())).toBe(edited);
});

test('退出代码块后的首轮组词不污染文件，确认后连同落点一起撤销和重做', async ({ page }) => {
  const source = '# 交接记录\n\n```js\nconst status = "ready"\n```\n\n## 审核意见\n\n已经确认。\n';
  const edited = source.replace('## 审核意见', '中文\n\n## 审核意见');
  await open(page, source);
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.evaluate(() => window.trial.selectCode());
  await page.keyboard.press('Control+Enter');
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 });
    await expect(page.locator('.milkdown-editor > p').first()).toHaveText('zhong');
    // 等待超过发布缓冲区和自动保存的两个窗口，避免只验证到防抖前的旧值。
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => window.trial.readWhileViewPending())).toBe(source);
    expect(await page.evaluate(() => window.trial.dirty())).toBeFalsy();
    expect(await page.evaluate(() => window.trial.saves())).toBe(0);
    await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
  } finally {
    await cdp.detach();
  }
  await expect(page.locator('.milkdown-editor > p').first()).toHaveText('');
  expect(await sharedStep(page, -1)).toBeNull();
  expect(await page.evaluate(() => window.trial.buffer())).toBe(source);
  expect(await page.evaluate(() => window.trial.dirty())).toBeFalsy();
  await compose(page, ['zhong', '中文'], '中文');
  await expect.poll(() => page.evaluate(() => window.trial.buffer())).toBe(edited);
  expect(await sharedStep(page, -1)).toBe(source);
  await page.keyboard.press('Control+z');
  await expect.poll(() => page.evaluate(() => window.trial.buffer())).toBe(source);
  await expect(page.locator('.milkdown-editor > p')).toHaveCount(1);
  expect(await sharedStep(page, 1)).toBe(edited);
  await page.keyboard.press('Control+y');
  await expect.poll(() => page.evaluate(() => window.trial.buffer())).toBe(edited);
});

test('确认候选后立即同步并关闭视图，缓冲区保留已确认的文字', async ({ page }) => {
  await open(page, '会场 **東京** 站\n');
  await select(page, 3, 5);
  await compose(page, ['bei', 'beijing', '北京'], '北京');
  const saved = await page.evaluate(() => {
    window.trial.readWhileViewPending();
    const text = window.trial.buffer();
    window.trial.close();
    return text;
  });
  expect(saved).toBe('会场 **北京** 站\n');
});

test('取消组词不得回滚其他事务插入的正文', async ({ page }) => {
  await open(page, '会场 **東京** 站\n');
  await select(page, 3, 5);
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.imeSetComposition', { text: 'bei', selectionStart: 3, selectionEnd: 3 });
    await page.evaluate(() => window.trial.dispatch((state) => state.tr.insertText('追加', state.doc.content.size - 1)));
    await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
  } finally {
    await cdp.detach();
  }
  await expect.poll(() => page.evaluate(() => window.trial.buffer())).toContain('站追加');
});

test('输入法的开括号自动配对，输入闭括号时越过已有符号', async ({ page }) => {
  await open(page, '下一站：');
  await select(page, 4);
  await compose(page, ['「'], '「');
  await expect.poll(() => markdown(page)).toBe('下一站：「」');
  await page.keyboard.press('Control+z');
  expect(await markdown(page)).toBe('下一站：');
  await page.keyboard.press('Control+y');
  await compose(page, ['きょうと', '京都'], '京都');
  await expect.poll(() => markdown(page)).toBe('下一站：「京都」');
  await compose(page, ['」'], '」');
  await expect.poll(() => markdown(page)).toBe('下一站：「京都」');
  await page.keyboard.insertText('。');
  expect(await markdown(page)).toBe('下一站：「京都」。');
});

test('选中含格式和 emoji 的文字输入开括号，保留选区方向和原有格式', async ({ page }) => {
  const source = '读 **书**👩🏻‍💻 记';
  const inner = '书👩🏻‍💻';
  await open(page, source);
  await select(page, 2 + inner.length, 2);
  await page.keyboard.type('(');
  expect(await markdown(page)).toBe('读 (**书**👩🏻‍💻) 记');
  expect(await page.evaluate(() => window.getSelection().toString())).toBe(inner);
  const { anchor, head } = await page.evaluate(() => window.trial.state().selection);
  expect(anchor).toBeGreaterThan(head);
  await page.keyboard.press('Control+z');
  expect(await markdown(page)).toBe(source);
  await compose(page, ['《'], '《');
  await expect.poll(() => markdown(page)).toBe('读 《**书**👩🏻‍💻》 记');
  await page.keyboard.press('Control+z');
  expect(await markdown(page)).toBe(source);
});

test('关闭配对后输入替换选区，输入法不会额外补齐括号', async ({ page }) => {
  await open(page, '备注：书');
  await page.evaluate(async () => {
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('markdownSmartPairsEnabled', false);
  });
  await select(page, 3, 4);
  await page.keyboard.insertText('《');
  expect(await markdown(page)).toBe('备注：《');
  await compose(page, ['（'], '（');
  await page.keyboard.insertText('完');
  expect(await markdown(page)).toBe('备注：《（完');
});

test('退格、向前删除和撤销以完整字符为单位，涵盖假名、扩展汉字和组合 emoji', async ({ page }) => {
  const samples = ['中', '𠮷', 'は\u3099', 'e\u0301', '👩🏻‍💻', '👨‍👩‍👧‍👦', '🇨🇳', '1️⃣', '🙇‍♀️'];
  await open(page, samples.map((item) => '左' + item + '右').join('\n\n'));
  const initial = await markdown(page);
  for (const [index, item] of samples.entries()) {
    for (const key of ['Backspace', 'Delete']) {
      await select(page, key === 'Backspace' ? 1 + item.length : 1, undefined, index);
      await page.keyboard.press(key);
      await expect(page.locator('.milkdown-editor > p').nth(index)).toHaveText('左右');
      await page.keyboard.press('Control+z');
      expect(await markdown(page)).toBe(initial);
    }
  }
});
