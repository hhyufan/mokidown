import assert from 'node:assert/strict';

// 全程通过真实界面录入，不提前填充或替换正文，以便展示用户实际触发的输入规则。
/** 在演示页中按脚本编写示例笔记。 */
export async function authorHeroNote(page, { click, doubleClick, typeText, hold, chapter, snapshot }) {
  await chapter('新建灵感笔记');
  await click(page.locator('.moki-action--primary'));
  const preview = page.getByRole('button', { name: /预览 \(Ctrl/ });
  if (await preview.isVisible()) await click(preview);
  const editor = page.locator('.milkdown-editor');
  await editor.waitFor();
  assert.equal((await editor.innerText()).trim(), '');
  await doubleClick(page.locator('.tabbar__tab--active .tabbar__tab-name'));
  await page.locator('.tabbar__tab-rename').waitFor();
  await page.keyboard.press('Control+a');
  await typeText('灵感笔记.md');
  await page.keyboard.press('Enter');
  await hold(450);
  await snapshot('00-new-note');
  await click(editor.locator('p').first());

  /** 模拟逐字输入前缀。 */
  const prefix = text => page.keyboard.type(text, { delay: 65 });
  /** 模拟回车换行。 */
  const enter = () => page.keyboard.press('Enter');
  /** 插入演示章节标题。 */
  const heading = async text => { await prefix('## '); await typeText(text); await enter(); };
  // 前两次星号在光标两侧补出斜体标记，第三次升级为加粗，再跨过右侧的两个星号。
  /** 在编辑器中输入加粗内容。 */
  const bold = async text => { await prefix('***'); await typeText(text); await prefix('**'); };
  /** 插入带语言标识的代码块。 */
  const codeBlock = async lines => {
    await prefix('```javascript ');
    const input = editor.locator('.cm-content').last();
    await input.waitFor();
    await click(input);
    for (let index = 0; index < lines.length; index++) {
      if (index) await enter();
      await typeText(lines[index], { pace: 'code' });
    }
    await page.keyboard.press('Control+Enter');
  };

  await chapter('从零书写 · 标题、强调与引用');
  await prefix('# '); await typeText('灵感笔记'); await enter();
  await typeText('让 '); await bold('灵感'); await prefix(' ');
  await typeText('自然成形。'); await enter();
  await prefix('> '); await typeText('写文档，跑代码，连接知识。');
  await enter(); await enter();

  await chapter('Markdown 基础 · 任务列表');
  await heading('今天的灵感');
  await prefix('- [ ] '); await typeText('记录灵感'); await enter();
  const next = editor.locator('li').last();
  if (await next.getAttribute('data-item-type') !== 'task') await prefix('[ ] ');
  await typeText('验证想法'); await enter(); await enter();
  assert.equal(await editor.locator('li[data-item-type="task"]').count(), 2);
  // 复选框位于正文左侧的缩进区，列表项自身的坐标只覆盖正文。
  const firstTask = editor.locator('li[data-item-type="task"]').first();
  await click(firstTask.getByRole('checkbox'));
  assert.equal(await firstTask.getAttribute('data-checked'), 'true');
  // 列表末尾的空段落没有可用的文本点击位置，用文末快捷键继续输入。
  await page.keyboard.press('Control+End');
  await hold(500); await snapshot('01-tasks');

  await chapter('Markdown 基础 · 代码块');
  await heading('在笔记里验证想法');
  await codeBlock([
    'const ideas = ["记录", "尝试", "连接"];',
    'console.log(ideas.join(" → "));',
  ]);
  assert.equal(await editor.locator('.milkdown-code-block').count(), 1);
  await hold(600); await snapshot('02-authored-code');

  await chapter('Markdown 基础 · 表格');
  await heading('从想法到作品');
  await typeText('| 步骤 | 行动 |'); await enter();
  const table = editor.locator('table');
  await table.waitFor();
  await click(table.locator('td').first());
  for (const [index, value] of ['记录', '写下灵感', '实践', '运行代码'].entries()) {
    if (index) await page.keyboard.press('Tab');
    await typeText(value);
  }
  assert.equal(await table.locator('td').count(), 4);
  assert.match(await table.innerText(), /写下灵感/);
  await page.keyboard.press('Control+Enter');
  await hold(600); await snapshot('03-authored-table');

  await heading('连接自己的知识');
  await codeBlock(['const notebook = "我的知识工作台";', 'console.log(notebook);']);
  await bold('本地优先');
  await typeText('，每一页笔记都属于你。');
  await hold(700); await snapshot('04-authored-note');
  assert.equal(await editor.locator('.milkdown-code-block').count(), 2);
  assert.equal(await editor.locator('table').count(), 1);
}
