import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const sample = readFileSync(new URL('../fixtures/wysiwyg/clipboard.md', import.meta.url), 'utf8');
const withHtml =
  '## 按键提示\n\n按 <kbd>Ctrl</kbd> 和 <mark>标注</mark>。\n\n<!-- 内部备注 -->\n\n请看 **发布说明**。\n';

/** 在独立的编辑页聚焦第一个文本段，使用编辑器自己的复制与粘贴事件。 */
async function openEditor(page, source = '') {
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(source));
  await page.waitForFunction(() => window.trial?.state()?.doc);
  await page.evaluate(() => window.trial.selectTextblock(0));
  const editor = page.locator('.milkdown-editor');
  await expect(editor).toBeFocused();
  return editor;
}

/** 通过 ProseMirror 的文字位置指定半开选区，允许跨越段落或只放置光标。 */
async function select(page, from, to = from) {
  await page.evaluate(
    ([start, end]) => {
      window.trial.dispatch((state) =>
        state.tr.setSelection(state.selection.constructor.create(state.doc, start, end)),
      );
    },
    [from, to],
  );
}

/** 使用内存剪贴板捕获编辑器实际写出的两种格式，避免覆盖系统剪贴板。 */
async function copy(page) {
  return page.evaluate(() => {
    const data = new DataTransfer();
    document
      .querySelector('.milkdown-editor')
      .dispatchEvent(
        new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    return [data.getData('text/plain'), data.getData('text/html')];
  });
}

/** 读取编辑器将写入 Markdown 文件的文本，检测视觉检查无法发现的标记和注释丢失。 */
async function markdown(page) {
  return page.evaluate(() => window.trial.markdown());
}

/** 发送与浏览器粘贴相同的数据，纯文本和网页格式可同时存在。 */
async function paste(page, text, html = '') {
  await page.evaluate(([plain, rich]) => window.trial.paste(plain, rich), [text, html]);
}

for (const [label, source] of [
  ['引用、任务、列表、链接、公式和路径', sample],
  ['行内排版和块级注释', withHtml],
  ['行内注释', '之前<!-- 内部备注 -->之后'],
  ['只包含嵌套任务的文档', '- [x] 整理材料\n  - [ ] 复核附录\n- [ ] 发布'],
]) {
  test('全选复制到空白页并再次序列化，保留' + label, async ({ page }) => {
    await openEditor(page, source);
    const saved = await markdown(page);
    await page.keyboard.press('Control+a');
    const [text, html] = await copy(page);
    expect(text).toBe(saved);
    expect(html).toContain('data-pm-slice');
    await openEditor(page);
    await paste(page, text, html);
    expect(await markdown(page)).toBe(saved);
    await page.keyboard.press('Control+z');
    expect(await markdown(page)).toBe('');
    await page.keyboard.press('Control+y');
    expect(await markdown(page)).toBe(saved);
  });
}

test('网页预览内的局部拖选仍只复制实际选中的可见文字', async ({ page }) => {
  const editor = await openEditor(page, '开头\n\n<div>网页<b>加重文本</b>结尾</div>\n\n收尾');
  await page.keyboard.press('Control+a');
  await editor.locator('.md-preview__html-block-preview').evaluate((element) => {
    element.focus();
    const text = element.querySelector('b').firstChild;
    document.getSelection().setBaseAndExtent(text, 1, text, 3);
  });
  expect(await copy(page)).toEqual(['重文', '']);
});

test('鼠标在网页预览内拖选两个字时保留精确端点', async ({ page }) => {
  const editor = await openEditor(
    page,
    '开头\n\n<div>这行网页中只需要<b>复制这两个字</b>。</div>\n\n结尾',
  );
  const box = await editor.locator('.md-preview__html-block-preview b').boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 1, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 3, y, { steps: 15 });
  await page.mouse.up();
  expect(await copy(page)).toEqual(['复制', '']);
});

test('网页有序列表在纯文本中也有编号时，保留富文本中的加粗和起始序号', async ({ page }) => {
  await openEditor(page, '开头结尾');
  await select(page, 3);
  await paste(
    page,
    '7. 编辑\n8. 预览',
    '<ol start="7"><li><strong>编辑</strong></li><li>预览</li></ol>',
  );
  expect(await markdown(page)).toBe('开头\n\n7. **编辑**\n8. 预览\n\n结尾\n');
});

test('源码高亮附带的网页代码外壳不会把 Markdown 注释改成围栏代码', async ({ page }) => {
  await openEditor(page);
  await paste(
    page,
    '<!-- 内部注释 -->\n\n手册',
    '<pre><code>&lt;!-- 内部注释 --&gt;\n\n手册</code></pre>',
  );
  expect(await markdown(page)).toBe('<!-- 内部注释 -->\n\n手册\n');
});

test('选区替换保留开头的三级标题及后续标记，一次撤销还原选区', async ({ page }) => {
  const original = '今日记录：待替换。\n\n保留原文。\n';
  await openEditor(page, original);
  await select(page, 6, 10);
  await paste(page, '### 操作步骤\n\n打开 **设置**。');
  expect(await markdown(page)).toBe(
    '今日记录：\n\n### 操作步骤\n\n打开 **设置**。\n\n保留原文。\n',
  );
  await page.keyboard.press('Control+z');
  expect(await markdown(page)).toBe(original);
  expect(await page.evaluate(() => window.trial.state().selection)).toMatchObject({
    anchor: 6,
    head: 10,
  });
});

test('富文本替换跨段选区后，标题、链接和列表独立于左右正文', async ({ page }) => {
  const original = '需要保留的开头内容\n\n中间段\n\n收尾需要保留的结尾\n';
  const editor = await openEditor(page, original);
  await select(page, 8, 19);
  await paste(
    page,
    '发布小结\n更新功能说明\n下载链接',
    '<h2>发布小结</h2>\n<p><strong>更新内容</strong>详见 <a href="https://example.org">功能说明</a></p>\n<ul><li>下载链接</li></ul>',
  );
  await expect(editor.locator('h2')).toHaveText('发布小结');
  await expect(editor.locator('li')).toHaveText('下载链接');
  const saved =
    '需要保留的开头\n\n## 发布小结\n\n**更新内容**详见 [功能说明](https://example.org)\n\n* 下载链接\n\n需要保留的结尾\n';
  expect(await markdown(page)).toBe(saved);
  await page.keyboard.press('Control+z');
  expect(await markdown(page)).toBe(original);
  await page.keyboard.press('Control+y');
  expect(await markdown(page)).toBe(saved);
});

for (const [name, source] of [
  ['引用', '> 第一行\n> 第二行'],
  ['有序列表', '7. 第一项\n8. 第二项'],
  ['代码块', '```js\nconst limit = 10\n```'],
  ['表格', '| A | B |\n| - | - |\n| 甲 | 乙 |'],
  ['注释', '<!-- 内部备注 -->'],
]) {
  test('在段落中间粘贴独立的' + name + '，左右正文均保留在块外', async ({ page }) => {
    await openEditor(page, '开头结尾');
    await select(page, 3);
    await paste(page, source);
    expect(await markdown(page)).toBe('开头\n\n' + source + '\n\n结尾\n');
    await page.keyboard.press('Control+z');
    expect(await markdown(page)).toBe('开头结尾\n');
  });
}

test('普通文字与加粗内容仍可拼接到左右段落', async ({ page }) => {
  await openEditor(page, '开头结尾');
  await select(page, 3);
  await paste(page, '**重点**\n\n说明');
  expect(await markdown(page)).toBe('开头**重点**\n\n说明结尾\n');
});

test('网页仅有 HTML 格式也能保留标题和换行', async ({ page }) => {
  const editor = await openEditor(page, '开头结尾');
  await select(page, 3);
  await paste(page, '', '<h2>网页标题</h2><blockquote>甲<br>乙</blockquote>');
  await expect(editor.locator('blockquote br')).toHaveCount(1);
  expect(await markdown(page)).toMatch(/^开头\n\n## 网页标题\n\n> 甲\\?\n> 乙\n\n结尾\n$/);
});

test('CRLF、独立回车、显式换行与段落边界都可重新载入', async ({ page }) => {
  await openEditor(page);
  await paste(page, '首行\r\n次行\r\n\r\n第三行  \n显式换行\r末尾');
  const saved = '首行\n次行\n\n第三行\\\n显式换行\n末尾\n';
  expect(await markdown(page)).toBe(saved);
  await openEditor(page, saved);
  expect(await markdown(page)).toBe(saved);
});

for (const type of ['text/markdown', 'text/x-markdown']) {
  test(type + ' 能单独粘贴并优先于省略源码的渲染结果', async ({ page }) => {
    await openEditor(page);
    for (const mixed of [false, true]) {
      await page.evaluate(
        ([format, source, extra]) => {
          const data = new DataTransfer();
          if (extra) {
            data.setData('text/plain', '默认渲染结果');
            data.setData('text/html', '<p><em>默认渲染结果</em></p>');
          }
          data.setData(format, source);
          document
            .querySelector('.milkdown-editor')
            .dispatchEvent(
              new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
            );
        },
        [type, withHtml, mixed],
      );
      expect(await markdown(page)).toBe(withHtml);
      await page.keyboard.press('Control+z');
      expect(await markdown(page)).toBe('');
    }
  });
}
