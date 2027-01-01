import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const fixture = readFileSync(
  new URL('../fixtures/wysiwyg/blocks.md', import.meta.url),
  'utf8',
).replaceAll('\r\n', '\n');
const [, math, code, mermaid] = fixture.split(/^(?=## )/m);

/** 在即时编辑器打开一节真实 Markdown，等待正文挂载后再操作。 */
async function open(page, content) {
  await page.goto(`/tests/milkdown-flow-harness.html?content=${encodeURIComponent(content)}`);
  await expect(page.locator('.milkdown-editor')).toBeVisible();
}

/** 读取实际回写到工作区的文本，避免只验证屏幕上的渲染结果。 */
async function buffer(page) {
  return page.evaluate(() => window.trial.buffer());
}

for (const [key, removed, replacement] of [
  ['Delete', ' + β = 𝑘', '𝑥 + β = 𝑘'],
  ['Backspace', '𝛼 + β = ', '𝛼 + β = 𝑥'],
]) {
  test(`公式预览用 ${key} 删除整个数学字母并在原位置续写、撤销和重做`, async ({ page }) => {
    await open(page, math);
    const rendered = page.locator('.md-preview__math--block');
    const source = page.locator('.md-preview__math-source--block');
    await rendered.click();
    await page.keyboard.press(key);
    expect(await source.textContent()).toBe(removed);
    await page.keyboard.insertText('𝑥');
    await page.keyboard.press('Control+Enter');
    await expect(rendered).toHaveAttribute('data-value', replacement);
    await expect.poll(() => buffer(page)).toBe(math.replace('𝛼 + β = 𝑘', replacement));
    await page.keyboard.press('Control+z');
    await expect(rendered).toHaveAttribute('data-value', '𝛼 + β = 𝑘');
    await page.keyboard.press('Control+y');
    await expect(rendered).toHaveAttribute('data-value', replacement);
  });
}

for (const prefix of ['', '\\a']) {
  test(`公式候选${prefix ? '更新' : '首次出现'}前按 Esc，当前命令保持关闭，下一条仍正常提示`, async ({
    page,
  }) => {
    await open(page, '');
    const root = page.locator('.milkdown-editor');
    const menu = page.locator('.moki-math-completion');
    await root.click();
    await page.keyboard.type('$$ ' + prefix);
    if (prefix) await expect(menu.getByRole('option', { name: /\\alpha/ })).toBeVisible();
    await root.evaluate((element, remaining) => {
      // 同一轮完成输入和按键，确保 ProseMirror 已更新而 React 还未显示新候选。
      window.trial.dispatch((state) => state.tr.insertText(remaining));
      element.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      );
    }, '\\al'.slice(prefix.length));
    await expect(menu).toHaveCount(0);
    await page.keyboard.type('p');
    await expect(menu).toHaveCount(0);
    await page.keyboard.type('ha \\b');
    await expect(menu.getByRole('option', { name: /\\beta/ })).toBeVisible();
    await page.keyboard.type('eta');
    await expect(menu).toHaveCount(0);
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => buffer(page)).toBe('$$\n\\alpha \\beta\n$$\n');
  });
}

test('公式源码删除组合音标时不残留单独的基字符或重音', async ({ page }) => {
  await open(page, '前文\n\n$$\ne\u0301 + e\u0301\n$$\n\n后文');
  await page.locator('.md-preview__math--block').dblclick();
  const source = page.locator('.md-preview__math-source--block');
  await page.keyboard.press('Backspace');
  expect(await source.textContent()).toBe('e\u0301 + ');
  await page.keyboard.press('Home');
  await page.keyboard.press('Delete');
  expect(await source.textContent()).toBe(' + ');
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  expect(await source.textContent()).toBe(' +');
});

for (const [first, next, remaining] of [
  ['Backspace', 'Delete', '𝛼 + β = '],
  ['Delete', 'Backspace', ' + β = 𝑘'],
]) {
  test(`公式原生选区刚移到${next === 'Delete' ? '开头' : '末尾'}时立即 ${next}，撤销恢复到真正的删除位置`, async ({
    page,
  }) => {
    await open(page, math);
    const source = page.locator('.md-preview__math-source--block');
    await page.locator('.md-preview__math--block').dblclick();
    if (first === 'Delete') await page.keyboard.press('Home');
    await page.keyboard.press(first);
    expect(await source.textContent()).toBe(remaining);
    const offset = await source.evaluate((element, key) => {
      // 固定原生 Home 或 End 已生效、selectionchange 还未来得及派发的时间窗口。
      const offset = key === 'Delete' ? 0 : element.firstChild.length;
      document.getSelection().collapse(element.firstChild, offset);
      element.dispatchEvent(
        new KeyboardEvent('keydown', {
          key,
          code: key,
          keyCode: key === 'Delete' ? 46 : 8,
          bubbles: true,
          cancelable: true,
        }),
      );
      return offset;
    }, next);
    expect(await source.textContent()).toBe(' + β = ');
    await page.keyboard.press('Control+z');
    await expect(source).toHaveText(remaining);
    expect(await page.evaluate(() => document.getSelection().focusOffset)).toBe(offset);
    await page.keyboard.press('Control+y');
    expect(await source.textContent()).toBe(' + β = ');
    await expect.poll(() => buffer(page)).toBe(math.replace('𝛼 + β = 𝑘', ' + β = '));
  });
}

test('公式刚反向选中一段文字时 Delete 只删除原生选区，撤销还原内容', async ({ page }) => {
  await open(page, math);
  const source = page.locator('.md-preview__math-source--block');
  await page.locator('.md-preview__math--block').dblclick();
  await source.evaluate((element) => {
    const text = element.firstChild;
    const end = text.textContent.indexOf(' = ');
    document.getSelection().setBaseAndExtent(text, end, text, 0);
    element.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Delete',
        code: 'Delete',
        keyCode: 46,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  expect(await source.textContent()).toBe(' = 𝑘');
  await page.keyboard.press('Control+z');
  await expect.poll(() => page.evaluate(() => window.trial.markdown())).toBe(math);
});

test('只改段落标题也保留代码块和 Mermaid 的围栏参数，重开后仍能编辑', async ({ page }) => {
  await open(page, code + mermaid);
  const diagram = page.locator('.md-preview__mermaid[role="button"] > svg');
  await expect(diagram).toBeVisible();
  await page.evaluate(() => window.trial.selectTextblock(0, 'end'));
  await page.keyboard.insertText('与归档');
  const edited = (code + mermaid).replace('数据校验', '数据校验与归档');
  await expect.poll(() => buffer(page)).toBe(edited);
  await open(page, await buffer(page));
  await expect(diagram).toBeVisible();
  await expect(page.locator('.milkdown-code-block .language-button')).toHaveText([
    'javascript',
    'mermaid',
  ]);
  await page.evaluate(() => window.trial.selectCode());
  await page.keyboard.insertText(' // 完成');
  await expect.poll(() => buffer(page)).toBe(edited.replace('limit);', 'limit); // 完成'));
});

for (const [label, fenced] of [
  ['JavaScript', code.slice(code.indexOf('```')).trimEnd()],
  ['Markdown', '```markdown title="sample.md"\n# 采集记录\n\n- 标定电压\n- 复核量程\n```'],
  ['TSV', '```tsv\n批次\t读数\n1\t2\n```'],
]) {
  test(`整块复制 ${label} 保留语言、参数与源码，避免把示例变成正文`, async ({ page }) => {
    const content = `引言\n\n${fenced}\n\n插入点\n`;
    await open(page, content);
    const copied = await page.evaluate(() => {
      window.trial.selectBlock(1);
      const clipboardData = new DataTransfer();
      const event = new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true });
      document.querySelector('.milkdown-editor').dispatchEvent(event);
      const text = clipboardData.getData('text/plain');
      window.trial.selectTextblock(2, 'end');
      window.trial.paste(text, clipboardData.getData('text/html'));
      return text;
    });
    expect(copied).toBe(fenced.split('\n').slice(1, -1).join('\n'));
    await expect.poll(() => buffer(page)).toBe(`${content}\n${fenced}\n`);
    await expect(page.locator('.milkdown-code-block')).toHaveCount(2);
  });
}

for (const [key, before] of [
  ['Control+Enter', false],
  ['Control+Shift+Enter', true],
]) {
  test(`${key} 在代码块和相邻标题之间续写，标题保持不变`, async ({ page }) => {
    const section = '## 记录流转\n\n已归档。\n';
    await open(page, code + section);
    await expect(page.locator('.cm-content')).toBeVisible();
    await page.evaluate(() => window.trial.selectCode());
    await page.keyboard.press(key);
    expect(await page.evaluate(() => window.trial.state().parent)).toBe('paragraph');
    expect(await page.evaluate(() => window.trial.markdown())).toBe(code + section);
    await page.keyboard.insertText('通过后再保存。');
    const note = '通过后再保存。\n\n';
    const edited = before
      ? code.replace('```javascript', note + '```javascript') + section
      : code + note + section;
    await expect.poll(() => buffer(page)).toBe(edited);
    await expect(page.locator('.milkdown-editor > h2')).toHaveText(['数据校验', '记录流转']);
  });
}

test('退出代码块仍可复用既有正文段落，方向键仍能直接进入相邻标题', async ({ page }) => {
  await open(page, code + '保存。\n');
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.evaluate(() => window.trial.selectCode());
  await page.keyboard.press('Control+Enter');
  await page.keyboard.insertText('通过后再');
  await expect.poll(() => buffer(page)).toBe(code + '通过后再保存。\n');
  await page.evaluate(() => window.trial.selectCode('start'));
  await page.keyboard.press('ArrowUp');
  expect(await page.evaluate(() => window.trial.state().parent)).toBe('heading');
  await expect(page.locator('.milkdown-editor > p')).toHaveCount(1);
});

for (const [undo, redo] of [
  ['Control+z', 'Control+y'],
  ['Meta+z', 'Meta+Shift+z'],
]) {
  test(`Mermaid 切回预览后可直接用 ${undo} 和 ${redo} 更新图表`, async ({ page }) => {
    await open(page, mermaid);
    const block = page.locator('.milkdown-code-block');
    const graph = block.locator('.md-preview__mermaid[role="button"] > svg');
    const toggle = block.locator('.preview-toggle-button');
    const editor = block.locator('.cm-content');
    await expect(graph).toBeVisible();
    await block.locator('.tools').hover({ position: { x: 6, y: 8 } });
    await toggle.click();
    await expect(editor).toBeVisible();
    await page.evaluate(() => window.trial.selectCode());
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('  C --> D[归档]');
    await expect(graph).toContainText('归档');
    await page.keyboard.press('Escape');
    await toggle.click();
    await expect(editor).toBeHidden();
    await expect(toggle).toBeFocused();
    await page.keyboard.press(undo);
    await expect(graph).toBeVisible();
    await expect(graph).not.toContainText('归档');
    await expect.poll(() => buffer(page)).toBe(mermaid);
    await page.keyboard.press(redo);
    await expect(graph).toContainText('归档');
    await expect
      .poll(() => buffer(page))
      .toBe(mermaid.replace('未通过| A', '未通过| A\n  C --> D[归档]'));
    await toggle.press('Enter');
    await expect(editor).toBeVisible();
    await expect(editor).toContainText('C --> D[归档]');
  });
}
