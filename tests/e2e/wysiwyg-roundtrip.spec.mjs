import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const fixture = readFileSync(new URL('../fixtures/wysiwyg/roundtrip.md', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n');

/** 直接加载用户将要打开的 Markdown，在编辑区真正可交互后再读取状态。 */
async function open(page, markdown, query = '') {
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(markdown) + query);
  const editor = page.locator('.milkdown-editor');
  await expect(editor).toBeVisible();
  return editor;
}

/** 仅修改文末，确认保存缓冲区和再次解析的内容都来自真实输入。 */
async function appendAndReload(page) {
  await page.evaluate(() => window.trial.selectTextblock(window.trial.state().doc.content.length - 1, 'end'));
  await page.keyboard.insertText('。');
  const { md, doc } = await page.evaluate(() => ({
    md: window.trial.markdown(),
    doc: window.trial.state().doc,
  }));
  expect(md.trimEnd()).toMatch(/。$/);
  await expect.poll(() => page.evaluate(() => window.trial.buffer())).toBe(md);
  await open(page, md);
  expect(await page.evaluate(() => window.trial.state().doc)).toEqual(doc);
  return md;
}

test('带标题的链接在引用块和正文同时出现时仍能悬停、输入与重载', async ({ page }) => {
  const editor = await open(page, fixture);
  const first = editor.locator('blockquote a').first();
  await expect(first).toHaveAttribute('data-moki-tooltip', '说明书');
  await first.hover();
  await expect(first).toHaveAttribute('aria-describedby', /.+/);
  await expect(page.getByRole('tooltip').filter({ hasText: '说明书' })).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(first).not.toHaveAttribute('aria-describedby');
  expect(await page.evaluate(() => window.trial.dirty())).toBeFalsy();
  const md = await appendAndReload(page);
  expect(md).toContain('[发布说明][manual]');
  expect(md).toContain('[manual]: ./docs/发布.md "说明书"\n[回退步骤]: ./rollback.md');
  expect(md).toContain('(<./notes/周 四.md> "周四")');
  expect(md).toContain('[^proof]: 第一条记录。');
  expect(md).toContain('    第二条有 *强调* 和 `code`。');
  expect(md).toContain('第一行\\\n第二行\n第三行');
});

test('注册引用定义后普通回车仍创建正文，可继续粘贴和输入', async ({ page }) => {
  await open(page, '待插图\n\n留作校验');
  await page.evaluate(() => window.trial.selectTextblock(0, 'end'));
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.trial.state().parent)).toBe('paragraph');
  await page.evaluate(() => window.trial.paste('**新段落**'));
  await expect(page.locator('.milkdown-editor > p strong')).toHaveText('新段落');
});

test('退出代码块思考后再续写，单次撤销不留额外空行，重做可找回段落', async ({ page }) => {
  const source = '# 交接记录\n\n```js\nconst status = "ready"\n```\n\n## 审核意见\n\n已经确认。\n';
  await open(page, source);
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.evaluate(() => window.trial.selectCode());
  await page.keyboard.press('Control+Enter');
  // 特意跨过历史分组的 500ms，模拟停下思考之后再继续输入。
  await page.waitForTimeout(650);
  await page.keyboard.insertText('此处附加一段说明。');
  const updated = source.replace('## 审核意见', '此处附加一段说明。\n\n## 审核意见');
  /** 等待异步回写，避免拿视图里的临时段落当作文件内容。 */
  const buffer = () => page.evaluate(() => window.trial.buffer());
  await expect.poll(buffer).toBe(updated);
  await page.keyboard.press('Control+z');
  await expect.poll(buffer).toBe(source);
  await expect(page.locator('.milkdown-editor > p')).toHaveCount(1);
  await page.keyboard.press('Control+y');
  await expect.poll(buffer).toBe(updated);
});

test('在 HTML 上方落点按回车只写入一个空行，撤销和重做准确恢复行数', async ({ page }) => {
  const source = '<div>保留</div>\n\n## 标题\n';
  await open(page, source);
  await page.evaluate(() => window.trial.selectBlock(0));
  await page.keyboard.press('Control+Shift+Enter');
  for (const [key, text] of [['Enter', '\n' + source], ['Control+z', source], ['Control+y', '\n' + source]]) {
    await page.keyboard.press(key);
    expect(await page.evaluate(() => window.trial.markdown())).toBe(text);
  }
});

test('共享定义能同步多个引用，包含图片、简写和备用定义，更新可撤销', async ({ page }) => {
  const source = [
    '> [手册][Guide]，再看 [guide][] 和 [guide]。',
    '![封面][guide]',
    '[guide]: ./v1\n[备用]: ./unused',
    '收尾',
  ].join('\n\n');
  const editor = await open(page, source);
  await expect(editor.locator('a[href="./v1"]')).toHaveCount(3);
  await page.evaluate(() => window.trial.selectTextblock(2, 'end'));
  await page.keyboard.insertText('.png "第二版"');
  await expect(editor.locator('a[href="./v1.png"][data-moki-tooltip="第二版"]')).toHaveCount(3);
  expect(await page.evaluate(() => window.trial.state().doc.content[1].content[0].attrs.src)).toBe('./v1.png');
  await page.keyboard.press('Control+z');
  await expect(editor.locator('a[href="./v1"]')).toHaveCount(3);
  await page.keyboard.press('Control+y');
  const md = await appendAndReload(page);
  expect(md).toBe(source.replace('./v1', './v1.png "第二版"') + '。\n');
});

test('嵌套引用块中的跨行定义不会在重载时叠加引用符号', async ({ page }) => {
  const source = '> [手册][abc]\n>\n> [abc]: ./path\n>   "说明"\n\n收尾';
  await open(page, source);
  expect(await appendAndReload(page)).toBe(source + '。\n');
});

test('右键单独改一处链接地址，其他引用继续跟随原定义', async ({ page }) => {
  const editor = await open(page, '[手册][a] 与 [手册][a]\n\n[a]: ./one\n\n收尾');
  await editor.locator('a').first().click({ button: 'right' });
  const address = page.locator('#milkdown-media-address');
  await address.fill('./two');
  await address.press('Enter');
  await expect(editor.locator('a[href="./two"]')).toHaveCount(1);
  await page.evaluate(() => window.trial.selectTextblock(1, 'end'));
  await page.keyboard.insertText('.md');
  await expect(editor.locator('a[href="./one.md"]')).toHaveCount(1);
  expect(await page.evaluate(() => window.trial.markdown())).toContain('[手册](./two) 与 [手册][a]');
});

test('只读面板上的带标题链接不会改动文档或触发保存', async ({ page }) => {
  const editor = await open(page, fixture, '&readonly');
  await expect(editor).toHaveAttribute('contenteditable', 'false');
  const link = editor.locator('a[href="./docs/发布.md"]').first();
  await link.hover();
  await expect(link).toHaveAttribute('aria-describedby', /.+/);
  await page.mouse.move(0, 0);
  expect(await page.evaluate(() => window.trial.saves())).toBe(0);
});

test('切换行内格式不拆开链接，紧凑列表和松散列表保持各自的行距', async ({ page }) => {
  const source = [
    '# 交接目录',
    '[**接口** 与 *部署步骤*][doc]，*请仔细 **核对** 版本*。',
    '* 校准打包脚本\n* 检查工件\n  1. 本地\n  2. 远端',
    '## [**核对** 与 `review`](./manual)',
    '* 第一项\n\n* 第二项',
    '| 分组 |\n| --- |\n| [**入口** 和 *出口*][doc] |',
    '[doc]: ./release.md "发布说明"',
    '交接确认',
  ];
  await open(page, source.join('\n\n'));
  const md = await appendAndReload(page);
  for (const line of source.slice(1, 5)) expect(md).toContain(line);
  expect(md).toContain('[**入口** 和 *出口*][doc]');
});

test('实体在标题、强调、链接和单元格中仍是字面量，保留代码与反斜杠', async ({ page }) => {
  const source = [
    '# **A &amp; B**',
    '保留 &lt;em&gt;、&#42;内容&#42;、&#36;12、&lt;&lt; 和 &#x1F984;。',
    '[标题 &amp; 备注](./demo) 和 **\\*星号\\***',
    '| 甲 | 乙 |\n| -- | -- |\n| &#124; | **A &amp; B** |',
    '行内代码 `&#42;` 和 $a &lt; b$',
    '结束',
  ].join('\n\n');
  await open(page, source);
  const md = await appendAndReload(page);
  expect(md).toContain('保留 &lt;em&gt;、&#42;内容&#42;、&#36;12、&lt;&lt; 和 &#x1F984;。');
  expect(md).toContain('[标题 &amp; 备注](./demo) 和 **\\*星号\\***');
  expect(md).toContain('&#124;');
  expect(md.match(/\*\*A &amp; B\*\*/g)).toHaveLength(2);
});

for (const [language, fence, body] of [
  ['yaml', '---', '# 备注\ntitle: 示例\ntags:\n  - 例会\n  - 测试'],
  ['toml', '+++', '[meta]\ntitle = "例会"\nupdated = true'],
]) {
  test(language + ' 文档属性在编辑正文和编辑属性后仍保留原分隔符', async ({ page }) => {
    const metadata = fence + '\n' + body + '\n' + fence;
    const editor = await open(page, metadata + '\n\n# 周记\n\n收尾');
    await expect(editor.locator('.cm-editor')).toBeVisible();
    const md = await appendAndReload(page);
    expect(md).toBe(metadata + '\n\n# 周记\n\n收尾。\n');
    await page.evaluate(() => window.trial.selectCode());
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('# 已核对');
    await expect.poll(() => page.evaluate(() => window.trial.buffer())).toContain('# 已核对\n' + fence);
    await page.keyboard.press('Control+z');
    await expect.poll(() => page.evaluate(() => window.trial.buffer())).not.toContain('已核对');
  });
}
