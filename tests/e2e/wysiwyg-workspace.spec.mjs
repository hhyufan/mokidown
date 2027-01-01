import { readFile, writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const sample = (
  await readFile(new URL('../fixtures/wysiwyg/workspace.md', import.meta.url), 'utf8')
).replaceAll('\r\n', '\n');
const first = '/observations/夜间观测站.md';
const activePreview = '.editor-content__editable-preview:not([data-inactive]) .milkdown-editor';
const splitPreview = '.editor-content__preview--half';

/** 只放行用例创建的虚拟路径，原生文件命令读写 Playwright 当前用例的独立目录。 */
async function startWorkspace(page, info, entries, beforeWrite) {
  const files = new Map();
  for (const [path, text] of entries) {
    const target = info.outputPath(`sample-${files.size}.md`);
    await writeFile(target, text, 'utf8');
    files.set(path, target);
  }
  await page.exposeFunction('workspaceFile', async (path, content) => {
    const target = files.get(path);
    if (!target) return { success: false, message: '未知测试文件' };
    if (content !== undefined) {
      await beforeWrite?.(path);
      await writeFile(target, content, 'utf8');
      return { success: true, file_path: path };
    }
    const text = await readFile(target, 'utf8');
    return {
      success: true,
      content: text,
      encoding: 'UTF-8',
      line_ending: text.includes('\r\n') ? 'CRLF' : 'LF',
    };
  });
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    await (await import('/src/i18n/index.js')).default.changeLanguage('zh');
    config.getState().setConfig('autoSave', false);
    store.getState().setSidebarVisible(false);
    store.getState().setViewMode('preview');
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      /** 浏览器环境没有原生事件监听资源。 */
      unregisterListener() {},
    };
    let callback = 0;
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      /** 为桌面桥调用分配当前页面内唯一的回调编号。 */
      transformCallback: () => ++callback,
      /** 原生事件未实际注册，无需释放。 */
      unregisterCallback() {},
      /** 保留宿主打开和保存文档的路径，仅替代桌面文件选择器和原生服务。 */
      async invoke(command, args = {}) {
        if (command === 'plugin:dialog|open') return window.chosenFile;
        if (command === 'read_file_content') return window.workspaceFile(args.path);
        if (command === 'save_file') return window.workspaceFile(args.filePath, args.content);
        if (command === 'history_list' || command === 'get_directory_contents') return [];
        if (command.startsWith('plugin:event|')) return 1;
        return null;
      },
    };
  });
  return files;
}

/** 用与桌面端相同的打开快捷键读取样稿，等候新标签就绪。 */
async function openFile(page, path) {
  await page.evaluate((value) => {
    window.chosenFile = value;
  }, path);
  await page.keyboard.press('Control+o');
  await expect(page.locator(`[data-tab-id="${path}"]`)).toBeVisible({ timeout: 15000 });
}

/** 将后续操作所需的视图保存在当前测试报告目录，录制时避免工具提示挡住正文。 */
async function capture(page, name) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: test.info().outputPath(name + '.png'),
    animations: 'disabled',
    caret: 'initial',
  });
}

/** 从应用的编辑缓冲区直接读取指定路径，避免只和可见 DOM 做比较。 */
async function currentText(page, path) {
  return page.evaluate(async (key) => {
    const { getBuffer } = await import('/src/utils/editorBuffer.js');
    return getBuffer(key);
  }, path);
}

/** 对照实际 Markdown 全文长度检查活动标签的页脚，不读取休眠标签的统计。 */
async function expectCount(page, text) {
  await expect(
    page.locator('footer').getByText(`${text.length} 字符`, { exact: true }),
  ).toBeVisible();
}

/** 页脚与源码编辑器都从 1 开始计数，包含 Markdown 标记，不计 CRLF 中额外的回车。 */
async function expectCaret(page, line, column) {
  await expect(
    page.locator('.footer--workspace').getByText(`行 ${line}, 列 ${column}`, { exact: true }),
  ).toBeVisible();
}

test('CRLF 多行代码的行尾输入应落在可见光标位置，保存和重开也一致', async ({ page }, info) => {
  await page.setViewportSize({ width: 970, height: 508 });
  const initial = [
    '# 夜间观测站',
    '',
    '```javascript title="offset.js"',
    'const offset = 0.3;',
    '',
    'const temperature = 21.5;',
    '```',
    '',
  ].join('\r\n');
  const files = await startWorkspace(page, info, [[first, initial]]);
  await openFile(page, first);
  const last = page.locator(activePreview).locator('.cm-line').last();
  await last.click();
  await page.keyboard.press('End');
  await expectCaret(page, 6, initial.split('\r\n')[5].length + 1);
  await capture(page, 'code-0');
  await page.keyboard.insertText(' // 已校准');
  const edited = initial.replace('21.5;', '21.5; // 已校准');
  await expectCaret(page, 6, edited.split('\r\n')[5].length + 1);
  await expect.poll(() => currentText(page, first)).toBe(edited);
  await expectCount(page, edited);
  await capture(page, 'code-1');
  await page.keyboard.press('Control+s');
  await expect.poll(() => readFile(files.get(first), 'utf8')).toBe(edited);
  await page.keyboard.press('Control+F4');
  await expect(page.locator('.editor-content__welcome')).toBeVisible();
  await openFile(page, first);
  await expect(last).toHaveText('const temperature = 21.5; // 已校准');
  await last.click();
  await page.keyboard.press('Home');
  await expectCaret(page, 6, 1);
  await capture(page, 'code-2');
});

test('富文本页脚跟随源码行列，识别标题、虚拟定界符、表格、任务和折行', async ({ page }, info) => {
  await page.setViewportSize({ width: 950, height: 650 });
  const lines = [
    '# 夜间观测站',
    '',
    '校准 **加粗** 和 [手册](https://example.org) 🌠。',
    '第二行。',
    '',
    '- [x] 任务',
    '',
    '| 时间 | 温度 |',
    '| --- | --- |',
    '| 清晨 | 21℃ |',
    '',
    '> 手册',
    '',
  ];
  const initial = lines.join('\r\n');
  await startWorkspace(page, info, [[first, initial]]);
  await openFile(page, first);
  const editor = page.locator(activePreview);
  await editor.locator('h1').click();
  await page.keyboard.press('End');
  await expectCaret(page, 1, lines[0].length + 1);
  await capture(page, 'caret-0');
  await editor.locator('strong').click();
  await page.keyboard.press('Home');
  await expectCaret(page, 3, 1);
  for (let column = 2; column <= 10; column++) {
    await page.keyboard.press('ArrowRight');
    await expectCaret(page, 3, column);
    if (column === 7) await capture(page, 'caret-1');
  }
  await page.keyboard.press('End');
  await expectCaret(page, 3, lines[2].length + 1);
  await page.keyboard.press('ArrowRight');
  await expectCaret(page, 4, 1);
  await editor.locator('li p').click();
  await page.keyboard.press('End');
  await expectCaret(page, 6, lines[5].length + 1);
  await capture(page, 'caret-2');
  await editor.locator('td').last().click();
  await page.keyboard.press('End');
  await expectCaret(page, 10, lines[9].indexOf('21℃') + 4);
  await capture(page, 'caret-3');
  await editor.locator('blockquote').click();
  await page.keyboard.press('End');
  await expectCaret(page, 12, lines[11].length + 1);
  await capture(page, 'caret-4');
  expect(await currentText(page, first)).toBe(initial);
});

test('公式源码按正文计列，空行有真实位置，无法还原的实体保留行号', async ({ page }, info) => {
  const text = '# 校准\n\n$$\nx^2 + y^2\n$$\n\n盐 &amp; 水\n\n复核。\n';
  await startWorkspace(page, info, [[first, text]]);
  await openFile(page, first);
  const editor = page.locator(activePreview);
  await editor.locator('.md-preview__math--block').dblclick();
  await expect(editor.locator('.md-preview__math-source--block')).toBeVisible();
  await expectCaret(page, 4, 10);
  await capture(page, 'math-0');
  await editor.getByText('盐 & 水').click();
  await page.keyboard.press('End');
  await expectCaret(page, 7, '—');
  await capture(page, 'math-1');
  await editor.getByText('复核。').click();
  await page.keyboard.press('End');
  await expectCaret(page, 9, 4);
  await page.keyboard.press('Enter');
  await expectCaret(page, 11, 1);
  await expectCount(page, text + '\n');
  await capture(page, 'math-2');
});

test('长文沿用轻量预览行号，连续移动光标不重复请求全文分析', async ({ page }, info) => {
  test.setTimeout(70000);
  const readings = Array.from(
    { length: 1600 },
    (_, index) =>
      `读数 ${index + 1}。气象站早晚各校准一次。每次开机前复查温度计，核对仪表上一次记录的昼夜温差。保存温度、湿度和记录时间，复核完成后将测量情况归档到值班记录。`,
  );
  const text = ['# 夜间观测站', ...readings].join('\n\n') + '\n';
  await startWorkspace(page, info, [[first, text]]);
  await page.evaluate(async () => {
    const { markdownAnalysis } = await import('/src/services/markdownAnalysis.js');
    const analyze = markdownAnalysis.analyze;
    window.cursorRequests = [];
    /** 仅记录活动富文本发出的请求，仍由实际后台线程解析数据。 */
    markdownAnalysis.analyze = async (...args) => {
      const result = await analyze(...args);
      if (args[4] && result) window.cursorRequests.push(result.preview?.length);
      return result;
    };
  });
  await openFile(page, first);
  const editor = page.locator(activePreview);
  await editor.locator('h1').click({ timeout: 30000 });
  await page.keyboard.press('Control+End');
  const lastColumn = readings.at(-1).length + 1;
  await expectCaret(page, 3201, lastColumn);
  await capture(page, 'long-0');
  for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowLeft');
  await expectCaret(page, 3201, lastColumn - 30);
  await capture(page, 'long-move');
  expect(await page.evaluate(() => window.cursorRequests)).toEqual([1601]);
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText('已交班。');
  await expectCaret(page, 3201, lastColumn + 4);
  expect(await page.evaluate(() => window.cursorRequests)).toEqual([1601, 1601]);
  await expect.poll(() => currentText(page, first)).toBe(text.trimEnd() + '已交班。\n');
  await expectCount(page, text.trimEnd() + '已交班。\n');
  await capture(page, 'long-1');
});

test('旧标签的行列分析延迟返回，不得覆盖当前标签', async ({ page }, info) => {
  const second = '/observations/白天观测站.md';
  const text = '# 白天观测站\n\n第一段\n\n第二段。\n';
  await startWorkspace(page, info, [
    [first, '# 夜间观测站\n'],
    [second, text],
  ]);
  await page.evaluate(async (delayed) => {
    const { markdownAnalysis } = await import('/src/services/markdownAnalysis.js');
    const analyze = markdownAnalysis.analyze;
    const hold = Promise.withResolvers();
    window.resumeCursor = hold.resolve;
    /** 先取到有效坐标，再让调用方延后收到，用来重现旧标签结果晚到。 */
    markdownAnalysis.analyze = async (...args) => {
      const result = await analyze(...args);
      if (args[4] && args[0] === delayed && result) {
        window.cursorHeld = true;
        await hold.promise;
        window.cursorReleased = true;
      }
      return result;
    };
  }, first);
  await openFile(page, first);
  await page.waitForFunction(() => window.cursorHeld);
  await openFile(page, second);
  await page.locator(activePreview).getByText('第二段。').click();
  await page.keyboard.press('End');
  await expectCaret(page, 5, 5);
  await page.evaluate(() => window.resumeCursor());
  await page.waitForFunction(() => window.cursorReleased);
  await expectCaret(page, 5, 5);
  await expectCount(page, text);
  await capture(page, 'late');
});

test('所见即所得、分屏和源码交替编辑后，关闭再打开仍保留三次修改', async ({ page }, info) => {
  test.setTimeout(60000);
  const files = await startWorkspace(page, info, [[first, sample]]);
  const editor = page.locator(activePreview);
  const split = page.locator(splitPreview);
  const switchSplit = page.getByRole('button', { name: /^(分屏|Split view)$/i });
  await openFile(page, first);
  await expect(editor.locator('.md-preview__mermaid > svg')).toBeVisible({ timeout: 15000 });
  await expectCount(page, sample);
  await capture(page, 'modes-0');
  await editor.getByText('录入值为 21.5 摄氏度。', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('晴。');
  await switchSplit.click();
  await expect(split).toContainText('晴。', { timeout: 15000 });
  const input = page.locator('.monaco-editor textarea').first();
  await input.focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('End');
  await page.keyboard.insertText(' · 甲组');
  await expect(split.locator('h1')).toContainText('甲组');
  await capture(page, 'modes-1');
  await switchSplit.click();
  await expect(split).toBeHidden();
  await input.focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await page.keyboard.insertText('复核通过。');
  await capture(page, 'modes-2');
  await page.locator('.footer__mode-toggle').click();
  await expect(editor).toContainText('复核通过。');
  const edited = sample
    .replace('摄氏度。', '摄氏度。晴。')
    .replace('夜间观测站', '夜间观测站 · 甲组')
    .replace('等待交班。', '等待交班。复核通过。');
  await expect.poll(() => currentText(page, first)).toBe(edited);
  await page.keyboard.press('Control+s');
  await expect.poll(() => readFile(files.get(first), 'utf8')).toBe(edited);
  await page.keyboard.press('Control+F4');
  await expect(page.locator('.editor-content__welcome')).toBeVisible();
  await openFile(page, first);
  await expect(editor.locator('.md-preview__mermaid > svg')).toBeVisible();
  expect(await currentText(page, first)).toBe(edited);
  await expectCount(page, edited);
  await capture(page, 'modes-3');
});

test('长文折叠后跨模式查看，保存正文不会丢掉隐藏的章节', async ({ page }, info) => {
  test.setTimeout(70000);
  const readings = Array.from(
    { length: 640 },
    (_, index) =>
      `读数 ${index + 1}。传感器已校准，重复测量确认偏差。保存当前温度、湿度和记录时间，复核通过后归档到值班记录。`,
  ).join('\n\n');
  const full = sample.replace('## 值班记录', readings + '\n\n## 值班记录');
  const files = await startWorkspace(page, info, [[first, full]]);
  await openFile(page, first);
  const editor = page.locator(activePreview);
  const fold = editor.locator('h2').first().getByRole('button');
  const split = page.locator(splitPreview);
  const switchSplit = page.getByRole('button', { name: '分屏' });
  await expect(editor).toContainText('读数 640。', { timeout: 20000 });
  await capture(page, 'fold-0');
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(editor.getByText('读数 1。')).toBeHidden();
  await expect(editor.getByText('等待交班。')).toBeVisible();
  await capture(page, 'fold-1');
  await editor.getByText('录入值为 21.5 摄氏度。').click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('已核对。');
  await switchSplit.click();
  const otherFold = split.locator('h2').first().getByRole('button');
  await expect(otherFold).toHaveAttribute('aria-expanded', 'false', { timeout: 20000 });
  const lines = page.locator('.editor-content__editor--half .monaco-editor .view-lines').first();
  await expect(lines).toContainText('等待交班。', { timeout: 20000 });
  await expect(lines).not.toContainText('offset.js');
  await capture(page, 'fold-2');
  await page.keyboard.press('Control+s');
  const edited = full.replace('摄氏度。', '摄氏度。已核对。');
  await expect.poll(() => readFile(files.get(first), 'utf8')).toBe(edited);
  await otherFold.click();
  await expect(lines).toContainText('offset.js');
  await expect(split.getByText('读数 1。')).toBeVisible();
  await capture(page, 'fold-3');
  await switchSplit.click();
  await page.locator('.footer__mode-toggle').click();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await expect(editor.getByText('读数 1。')).toBeVisible();
  expect(await currentText(page, first)).toBe(edited);
});

test('八个标签交替输入，首份写入延迟时其他标签的草稿仍独立', async ({ page }, info) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1440, height: 380 });
  const entries = Array.from({ length: 8 }, (_, index) => {
    const name = `观测点${index + 1}`;
    return [`/observations/${name}.md`, `# ${name}\n\n原始温度 ${index + 15}。\n`];
  });
  const [initial] = entries[0];
  const hold = Promise.withResolvers();
  let started = false;
  const files = await startWorkspace(page, info, entries, async (path) => {
    if (path === initial) {
      started = true;
      await hold.promise;
    }
  });
  const expected = new Map();
  const editor = page.locator(activePreview);
  for (const [index, [path, text]] of entries.entries()) {
    await openFile(page, path);
    await expect(editor.locator('h1')).toContainText(`观测点${index + 1}`);
    await editor.locator('p').click();
    await page.keyboard.press('End');
    const suffix = `第${index + 1}站完成。`;
    await page.keyboard.insertText(suffix);
    expected.set(path, text.trimEnd() + suffix + '\n');
  }
  for (const [path, value] of expected) {
    await expect.poll(() => currentText(page, path)).toBe(value);
  }
  await expectCount(page, expected.get(entries.at(-1)[0]));
  await capture(page, 'switch-0');
  try {
    await page.locator(`[data-tab-id="${initial}"]`).click();
    await expect(editor.locator('p')).toContainText('第1站完成。');
    await page.keyboard.press('Control+s');
    await expect.poll(() => started).toBe(true);
    const [another] = entries[3];
    await page.locator(`[data-tab-id="${another}"]`).click();
    await expect(editor.locator('p')).toContainText('第4站完成。');
    await editor.locator('p').click();
    await page.keyboard.press('End');
    await page.keyboard.insertText('重新校准。');
    expected.set(another, expected.get(another).trimEnd() + '重新校准。\n');
    await expectCount(page, expected.get(another));
    await capture(page, 'switch-1');
    expect(await readFile(files.get(initial), 'utf8')).toBe(entries[0][1]);
  } finally {
    hold.resolve();
  }
  await expect.poll(() => readFile(files.get(initial), 'utf8')).toBe(expected.get(initial));
  for (const [index, [path]] of [...entries.entries()].reverse()) {
    await page.locator(`[data-tab-id="${path}"]`).click();
    await expect(editor.locator('h1')).toContainText(`观测点${index + 1}`);
    expect(await currentText(page, path)).toBe(expected.get(path));
    await expectCount(page, expected.get(path));
    if (path !== initial) await page.keyboard.press('Control+s');
    await expect.poll(() => readFile(files.get(path), 'utf8')).toBe(expected.get(path));
  }
  await capture(page, 'switch-2');
});

test('只编辑一个段落时保持 Windows 文件原有 CRLF 换行', async ({ page }, info) => {
  test.setTimeout(60000);
  const original = sample.replaceAll('\n', '\r\n');
  const files = await startWorkspace(page, info, [[first, original]]);
  await openFile(page, first);
  const editor = page.locator(activePreview);
  await editor.getByText('录入值为 21.5 摄氏度。').click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('晴。');
  await page.keyboard.press('Control+s');
  await expect.poll(() => readFile(files.get(first), 'utf8')).toContain('晴。');
  await capture(page, 'eol-0');
  await page.keyboard.press('Control+F4');
  await expect(page.locator('.editor-content__welcome')).toBeVisible();
  await openFile(page, first);
  await expect(editor).toContainText('晴。');
  await capture(page, 'eol-1');
  const expected = original.replace('摄氏度。', '摄氏度。晴。');
  expect(await readFile(files.get(first), 'utf8')).toBe(expected);
  expect(await currentText(page, first)).toBe(expected);
  const split = page.getByRole('button', { name: '分屏' });
  await split.click();
  const input = page.locator('.monaco-editor textarea').first();
  await input.focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('End');
  await page.keyboard.insertText(' · 二组');
  await split.click();
  await expect(page.locator(splitPreview)).toBeHidden();
  await input.focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('End');
  await page.keyboard.insertText('复测');
  await page.keyboard.press('Control+s');
  const fromSource = expected.replace('夜间观测站', '夜间观测站 · 二组复测');
  await expect.poll(() => readFile(files.get(first), 'utf8')).toBe(fromSource);
  await page.locator('.footer__mode-toggle').click();
  await expect(editor.locator('h1')).toContainText('二组复测');
  expect(await currentText(page, first)).toBe(fromSource);
  await editor.getByText('等待交班。').click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('已确认。');
  await page.locator('.footer__mode-toggle').click();
  await input.focus();
  const final = fromSource.replace('等待交班。', '等待交班。已确认。');
  await expect.poll(() => currentText(page, first)).toBe(final);
  await page.keyboard.press('Control+z');
  await expect.poll(() => currentText(page, first)).toBe(fromSource);
  await page.keyboard.press('Control+y');
  await expect.poll(() => currentText(page, first)).toBe(final);
});

for (const key of ['Home', 'End']) {
  test(`点击正文后立即按 ${key} 不能将光标拉回上次选中的标题`, async ({ page }) => {
    const source = '# 观测点2\n\n原始温度 16。\n';
    await page.goto(`/tests/milkdown-flow-harness.html?content=${encodeURIComponent(source)}`);
    await expect(page.locator('.milkdown-editor')).toBeVisible();
    await page.evaluate((key) => {
      window.trial.selectTextblock(0, 'start');
      const root = document.querySelector('.milkdown-editor');
      const body = root.querySelector('p').firstChild;
      // 在同一浏览器任务中发键，使原生选区已更新而 selectionchange 尚未分派。
      document.getSelection().collapse(body, key === 'End' ? body.length : 0);
      root.dispatchEvent(
        new KeyboardEvent('keydown', {
          key,
          code: key,
          keyCode: key === 'End' ? 35 : 36,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, key);
    await page.keyboard.insertText('第2站完成。');
    await expect(page.locator('.milkdown-editor h1')).toHaveText('观测点2');
    await expect(page.locator('.milkdown-editor p')).toHaveText(
      key === 'End' ? '原始温度 16。第2站完成。' : '第2站完成。原始温度 16。',
    );
  });
}
