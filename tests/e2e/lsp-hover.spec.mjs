import { expect, test } from '@playwright/test';
import { openSource, hoverWord, expectHover } from './lsp-hover.fixture.mjs';

test('对比右栏使用草稿提供悬停、补全和诊断，左侧快照按需独立解析', async ({ page }) => {
  const label = 'function increment(n: number): number';
  const docs = '计算下一个编号。';
  await openSource(page, {
    name: 'main.ts', language: 'typescript', word: 'increment', mode: 'diff',
    content: 'increment(1);', label, docs,
  });
  const right = page.locator('.history-diff .editor.modified');
  const left = page.locator('.history-diff .editor.original');
  await page.waitForFunction(() => window.hoverTrial.document?.text === 'increment(3);');
  expect(await page.evaluate(() => window.hoverTrial.filePath)).toBe('C:/hover/main.ts');
  await right.getByText('increment', { exact: true }).first().hover();
  await expectHover(page, label, docs);
  await page.keyboard.press('Escape');
  await page.mouse.move(0, 0);
  await right.locator('.view-lines').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+Space');
  await expect(right.locator('.suggest-widget')).toContainText('incrementFromLsp');
  await page.keyboard.press('Escape');
  await page.keyboard.type('increment(');
  await expect(right.locator('.parameter-hints-widget')).toContainText('count: number');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.hoverTrial.changed?.includes('\nincrement('));
  await page.evaluate(async () => {
    const trial = window.hoverTrial;
    await trial.send({ method: 'textDocument/publishDiagnostics', params: {
      uri: trial.uri,
      diagnostics: [{ message: 'draft only', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 9 } } }],
    } });
  });
  await expect(right.locator('.squiggly-error').first()).toBeVisible();
  await expect(left.locator('.squiggly-error')).toHaveCount(0);
  expect(await page.evaluate(async () => {
    const { default: problems, collectProblems } = await import('/src/store/useProblemsStore.js');
    return collectProblems(problems.getState()).some((item) => item.message === 'draft only');
  })).toBe(false);
  await left.getByText('increment', { exact: true }).first().hover();
  await page.waitForFunction(() => window.hoverTrial.document?.text === 'increment(2);');
  expect(await page.evaluate(() => window.hoverTrial.filePath)).toBe('C:/hover/before.ts');
  await expectHover(page, label, docs);
  await left.getByText('increment', { exact: true }).first().click();
  await page.keyboard.press('F12');
  await expect.poll(() => page.evaluate(() => {
    const editor = window.hoverTrial.monaco.editor.getEditors().find((e) => e.hasTextFocus());
    if (!editor?.getModel()?.uri.path.endsWith('/other.ts')) return null;
    return editor.getPosition();
  })).toEqual({ lineNumber: 1, column: 2 });
});

test('服务只给出定义位置时，从未打开的项目文件补充声明和注释', async ({ page }) => {
  await openSource(page, {
    name: 'main.js',
    language: 'javascript',
    word: 'increment',
    mode: 'reference',
    content: "import { increment } from './number.js';\nincrement(4);",
  });
  await hoverWord(page, 2, 'increment');
  await expectHover(page, 'function increment(n)', '计算下一个编号。');
  expect(await page.evaluate(() => window.hoverTrial.excerpt)).toMatchObject({
    uri: 'file:///C:/hover/number.js',
    line: 1,
  });
});

test('未标注类型的 JS 成员仅显示参考签名，语言切换后重新协商区域设置', async ({ page }) => {
  await openSource(page, {
    name: 'vite.config.js',
    language: 'javascript',
    word: 'includes',
    mode: 'builtin',
    content: "function load(id) { return id.includes('x'); }",
    label: 'any',
    docs: '',
  });
  await page.evaluate(async () =>
    (await import('/src/i18n/index.js')).default.changeLanguage('zh'),
  );
  await page.waitForFunction(() => window.hoverTrial.locale === 'zh-CN');
  await hoverWord(page, 1, 'includes');
  await expectHover(page, 'String.includes', '从指定位置开始查找子串');
  await expect(page.locator('.monaco-hover:visible')).toContainText('Array.includes');
  await page.mouse.move(0, 0);
  await page.evaluate(async () =>
    (await import('/src/i18n/index.js')).default.changeLanguage('en'),
  );
  await page.waitForFunction(() => window.hoverTrial.locale === 'en-US');
  await hoverWord(page, 1, 'includes');
  await expectHover(page, 'String.includes', 'JavaScript');
  await expect(page.locator('.monaco-hover:visible')).not.toContainText('查找子串');
});

test('JS 冷启动时先悬停，语言服务完成索引后同一位置显示具体类型', async ({ page }) => {
  const label = "(property) 'browser': GlobalsBrowser";
  await openSource(page, {
    name: 'eslint.config.js',
    language: 'javascript',
    word: 'browser',
    mode: 'cold',
    content: "import globals from 'globals';\nexport const options = { ...globals.browser };",
    label,
    docs: 'Browser global variables.',
  });
  await hoverWord(page, 2, 'browser');
  await page.evaluate(() => window.hoverTrial.initialize());
  await page.waitForFunction(() => window.hoverTrial.requests.length > 0);
  await page.evaluate(() => {
    const trial = window.hoverTrial;
    trial.indexed = true;
    return trial.send({
      method: 'textDocument/publishDiagnostics',
      params: { uri: trial.uri, version: 1, diagnostics: [] },
    });
  });
  await expectHover(page, label, 'Browser global variables.');
});

test('TS 在光标上下方分别悬停，视口内显示签名和文档，光标不移动', async ({ page }) => {
  const label = 'function sum(n: number): number';
  const docs = 'Add the current number.';
  const content = ['sum(1);', ...Array(44).fill('// spacer'), 'sum(2);'].join('\n');
  await openSource(page, {
    name: 'example.ts',
    language: 'typescript',
    word: 'sum',
    content,
    label,
    docs,
  });
  await page.evaluate(() => {
    const editor = window.hoverTrial.monaco.editor.getEditors()[0];
    editor.focus();
    editor.setPosition({ lineNumber: 10, column: 1 });
  });
  for (const line of [1, 46]) {
    await page.mouse.move(20, 20);
    await hoverWord(page, line, 'sum');
    await expectHover(page, label, docs);
    expect(
      await page.evaluate(
        () => window.hoverTrial.monaco.editor.getEditors()[0].getPosition().lineNumber,
      ),
    ).toBe(10);
  }
  expect(await page.evaluate(() => window.hoverTrial.requests.map(({ line }) => line))).toEqual([
    0, 45,
  ]);
});

test('Python 服务延迟注册悬停能力，指针停留时仍能显示函数签名和说明', async ({ page }) => {
  const label = 'def increment(n: int) -> int';
  const docs = 'Increment number by one.';
  await openSource(page, {
    name: 'example.py',
    language: 'python',
    word: 'increment',
    mode: 'dynamic',
    content: 'value = increment(4)',
    label,
    docs,
  });
  await hoverWord(page, 1, 'increment');
  await page.evaluate(() =>
    window.hoverTrial.send({
      id: 'server-register',
      method: 'client/registerCapability',
      params: {
        registrations: [{ id: 'hover', method: 'textDocument/hover', registerOptions: {} }],
      },
    }),
  );
  await expectHover(page, label, docs);
});

test('光标在单词尾列时允许向左校正一个字符，停在相邻属性时不跨越句点', async ({ page }) => {
  const label = 'const project: Project';
  const docs = 'Project configuration.';
  await openSource(page, {
    name: 'project.ts',
    language: 'typescript',
    word: 'project',
    content: 'project.name;\nproject.missing;',
    label,
    docs,
  });
  // 先验证未定义属性。直接等待 Monaco 聚合完成，避免用定时等待猜测空结果何时返回。
  const adjacent = await page.evaluate(async () => {
    const trial = window.hoverTrial;
    const editor = trial.monaco.editor.getEditors()[0];
    const result = await editor._commandService.executeCommand(
      '_executeHoverProvider',
      editor.getModel().uri,
      { lineNumber: 2, column: 9 },
    );
    return { count: result.length, requests: trial.requests.map(({ character }) => character) };
  });
  expect(adjacent.count).toBe(0);
  expect(adjacent.requests).toContain(8);
  expect(adjacent.requests.every((character) => character >= 8)).toBe(true);
  await page.evaluate(() => {
    const editor = window.hoverTrial.monaco.editor.getEditors()[0];
    editor.focus();
    // Monaco 的列从 1 起算，第 8 列位于 project 后、句点前。
    editor.setPosition({ lineNumber: 1, column: 8 });
    editor.trigger('test', 'editor.action.showHover', {});
  });
  await expectHover(page, label, docs);
  const offsets = await page.evaluate(() =>
    window.hoverTrial.requests.filter(({ line }) => line === 0).map(({ character }) => character),
  );
  expect(offsets.slice(0, 2)).toEqual([7, 6]);
});

const documentLink = {
  mode: 'document',
  name: 'README.md',
  language: 'markdown',
  word: 'guide',
  content: '[语言服务](guide.md)',
  docs: [
    '# 语言服务',
    '',
    '桌面端在 `设置` 中启用语言服务，选择插件后即可查看安装和运行状态。',
    '',
    '## 运行环境',
    '',
    '| 插件 | 运行环境 |',
    '| --- | --- |',
    '| Markdown | 独立程序 |',
    '| Python | Node.js |',
    '',
    '> 语言服务说明',
    '',
    '- [查看说明](https://example.org/guide)',
    '',
    '```text',
    'example',
    '```',
  ].join('\n'),
};

/** 从实际渲染结果比较正文样式，避免在断言中复制主题的颜色和字号计算。 */
async function documentStyles(container, theme) {
  return container.evaluate((root, theme) => {
    document.documentElement.dataset.theme = theme;
    /** 读取指定正文元素或装饰符号的样式。 */
    const style = (tag, pseudo) => getComputedStyle(root.querySelector(tag), pseudo);
    return {
      h1: style('h1').textAlign,
      notebook: style('h1', '::before').maskImage,
      hash: style('h2', '::before').content,
      heading: style('h2').fontSize,
      text: style('p').color,
      font: style('p').fontFamily,
      size: style('p').fontSize,
      line: style('p').lineHeight,
      inline: style('code').backgroundColor,
      quote: style('blockquote').backgroundColor,
      marker: style('li', '::marker').color,
      link: style('li a').color,
      head: style('th').backgroundColor,
      stripe: style('tbody tr:nth-child(2) td').backgroundColor,
      codeBlock: style('pre, div[data-code]').backgroundColor,
    };
  }, theme);
}

test('Markdown 悬停文档采用预览的标题、表格和正文样式', async ({ page }) => {
  /** 使用与源码不同的预览字号和行高。 */
  const setTypography = () =>
    page.evaluate(async () => {
      const { default: config } = await import('/src/store/useConfigStore.js');
      config.setState({ previewZoomSync: false, previewFontSize: 17, previewLineHeight: 29 });
    });
  await page.goto('/tests/preview-harness.html?content=' + encodeURIComponent(documentLink.docs));
  const preview = page.locator('.md-preview');
  await expect(preview.locator('th').first()).toBeVisible();
  await setTypography();
  await expect(preview.locator('p').first()).toHaveCSS('font-size', '17px');
  const light = await documentStyles(preview, 'light');
  const dark = await documentStyles(preview, 'dark');
  await openSource(page, documentLink);
  await setTypography();
  await expect(page.locator('.monaco-editor .detected-link').first()).toBeVisible();
  await hoverWord(page, 1, documentLink.word);
  const content = page
    .locator('.monaco-hover:visible .rendered-markdown')
    .filter({ hasText: '运行环境' });
  await expect(content.locator('div[data-code] > span')).toContainText('example');
  expect(await documentStyles(content, 'light')).toEqual(light);
  expect(await documentStyles(content, 'dark')).toEqual(dark);
  await page.evaluate(async () => {
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.setState({ previewZoomSync: true, fontSize: 16, lineHeight: 28 });
  });
  await expect(content.locator('p').first()).toHaveCSS('font-size', '16px');
  await expect(content.locator('p').first()).toHaveCSS('line-height', '28px');
});

test('Ctrl 悬停未打开的跨文件定义仍可跳转，不产生 Model not found', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => {
    if (e.name !== 'Canceled') errors.push(e.stack || e.message);
  });
  await openSource(page, documentLink);
  await expect(page.locator('.monaco-editor .detected-link').first()).toBeVisible();
  await page.evaluate(() => {
    const trial = window.hoverTrial;
    trial.errors = [];
    window.addEventListener('unhandledrejection', (event) => {
      if (event.reason?.name !== 'Canceled')
        trial.errors.push(event.reason?.stack ?? String(event.reason));
    });
    trial.monaco.editor.getEditors()[0].focus();
  });
  await page.keyboard.down('Control');
  await hoverWord(page, 1, documentLink.word);
  await page.waitForFunction(() => window.hoverTrial.definitions > 0);
  await expect(page.locator('.monaco-editor .detected-link-active').first()).toBeVisible();
  await expect(page.locator('.monaco-hover:visible h1')).toHaveText('语言服务');
  expect(
    await page.evaluate(() =>
      window.hoverTrial.monaco.editor
        .getModels()
        .some((model) => model.uri.path.endsWith('/guide.md')),
    ),
  ).toBe(false);
  expect(await page.evaluate(() => window.hoverTrial.errors)).toEqual([]);
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.up('Control');
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('运行环境');
  expect(await page.evaluate(() => window.hoverTrial.errors)).toEqual([]);
  expect(errors).toEqual([]);
});

test('已加载的定义仍有 Ctrl 源码预览，Windows 路径大小写差异不影响命中', async ({ page }) => {
  await openSource(page, documentLink);
  await expect(page.locator('.monaco-editor .detected-link').first()).toBeVisible();
  await page.evaluate(() => {
    const { monaco } = window.hoverTrial;
    monaco.editor.createModel('# 预览源文', 'markdown', monaco.Uri.file('c:/hover/GUIDE.md'));
    monaco.editor.getEditors()[0].focus();
  });
  await page.keyboard.down('Control');
  await hoverWord(page, 1, documentLink.word);
  await expect(page.locator('.monaco-editor .goto-definition-link').first()).toBeVisible();
  await expect(page.locator('.monaco-hover:visible')).toContainText('预览源文');
  await page.keyboard.up('Control');
});

test('F12 可直接打开未加载的定义文档', async ({ page }) => {
  await openSource(page, documentLink);
  await page.evaluate(() => {
    const editor = window.hoverTrial.monaco.editor.getEditors()[0];
    editor.setPosition({ lineNumber: 1, column: 9 });
    editor.focus();
  });
  await page.keyboard.press('F12');
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('运行环境');
});
