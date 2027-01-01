import { expect, test } from '@playwright/test';

/** 在 Tauri 边界模拟初始化、索引和动态注册，保留实际 Monaco 悬停控制器及编辑器绑定。 */
async function openSource(page, fixture) {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async ({ name, content, language, word, label, docs, mode }) => {
    const { preloadMonacoEditor } = await import('/src/utils/monacoRuntimeBoot.js');
    await preloadMonacoEditor();
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    const { default: lsp, LANGUAGE_PLUGIN_CATALOG } = await import('/src/store/useLspStore.js');
    const { mockIPC } = await import('/node_modules/@tauri-apps/api/mocks.js');
    const { emit } = await import('/node_modules/@tauri-apps/api/event.js');
    const path = 'C:/hover/' + name;
    const uri = 'file:///' + path;
    const pluginId =
      { python: 'mde.pyright', markdown: 'mde.marksman' }[language] || 'mde.typescript';
    const trial = { monaco, uri, observed: [], requests: [], indexed: mode !== 'cold' };
    window.hoverTrial = trial;
    /** 通过正常事件订阅发送响应和服务端请求，方便按真实鼠标命中时间控制服务时序。 */
    trial.send = (message) =>
      emit('lsp-message', {
        sessionId: trial.sessionId,
        kind: 'message',
        message: { jsonrpc: '2.0', ...message },
      });
    /** 在测试放行后返回初始化结果，动态注册场景暂不声明悬停能力。 */
    trial.initialize = () =>
      trial.send({
        id: trial.initializeId,
        result: {
          capabilities: {
            textDocumentSync: 1,
            ...(mode === 'diff' && {
              completionProvider: { triggerCharacters: ['.'] },
              signatureHelpProvider: { triggerCharacters: ['('] },
            }),
            definitionProvider: mode === 'document' || mode === 'reference' || mode === 'diff',
            ...(mode === 'dynamic' ? {} : { hoverProvider: true }),
          },
        },
      });
    // 旁路观察 Monaco 向提供器分发鼠标悬停，不返回任何悬停内容。
    monaco.languages.registerHoverProvider(language, {
      /** 记录真实分发位置，让测试不必猜测浏览器鼠标防抖的时间。 */
      provideHover(_model, position) {
        trial.observed.push(position.lineNumber);
        return null;
      },
    });
    mockIPC(
      async (command, args) => {
        if (command === 'read_file_content')
          return {
            success: true,
            content: args.path.toLowerCase().endsWith('guide.md') ? docs : content,
            encoding: 'UTF-8',
          };
        if (command === 'lsp_definition_source') {
          trial.excerpt = args;
          return ['/** 计算下一个编号。 */', 'export function increment(n) { return n + 1; }'];
        }
        if (command === 'start_lsp') {
          trial.sessionId = args.request.sessionId;
          trial.filePath = args.request.filePath;
          return {
            rootUri: 'file:///C:/hover',
            uri: 'file:///' + args.request.filePath.replaceAll('\\', '/'),
          };
        }
        if (command !== 'send_lsp') return [];
        const { method, params, id } = args.message;
        if (method === 'initialize') {
          trial.locale = params.locale;
          trial.initializeId = id;
          if (mode !== 'cold') await trial.initialize();
        } else if (method === 'textDocument/didOpen') {
          trial.opened = true;
          trial.document = params.textDocument;
        } else if (method === 'textDocument/didChange') {
          trial.changed = params.contentChanges.at(-1).text;
        } else if (method === 'textDocument/completion') {
          return trial.send({ id, result: [{ label: 'incrementFromLsp', kind: 3 }] });
        } else if (method === 'textDocument/signatureHelp') {
          return trial.send({ id, result: {
            signatures: [{ label: 'increment(count: number): number', parameters: [{ label: 'count: number' }] }],
          } });
        } else if (method === 'textDocument/definition') {
          trial.definitions = (trial.definitions || 0) + 1;
          if (mode === 'diff') return trial.send({
            id,
            result: {
              uri: 'file:///C:/hover/other.ts',
              range: { start: { line: 0, character: 1 }, end: { line: 0, character: 5 } },
            },
          });
          if (mode === 'reference')
            return trial.send({
              id,
              result: [
                {
                  targetUri: 'file:///C:/hover/number.js',
                  targetSelectionRange: {
                    start: { line: 1, character: 16 },
                    end: { line: 1, character: 25 },
                  },
                },
              ],
            });
          await trial.send({
            id,
            result: {
              uri: 'file:///C:/hover/guide.md',
              range: { start: { line: 0, character: 0 }, end: { line: 0, character: 6 } },
            },
          });
        } else if (method === 'textDocument/hover') {
          if (mode === 'reference') return trial.send({ id, result: null });
          const { line, character } = params.position;
          trial.requests.push({ line, character });
          const start = content.split('\n')[line].indexOf(word);
          if (start < 0 || character < start || character >= start + word.length)
            return trial.send({ id, result: null });
          const signature = trial.indexed ? label : 'any';
          // TypeScript Language Server 在 JS 文件中也使用 typescript 代码围栏。
          const fence = language === 'javascript' ? 'typescript' : language;
          const value =
            '\n```' + fence + '\n' + signature + '\n```\n' + (trial.indexed ? docs : '');
          await trial.send({
            id,
            result: {
              contents: { kind: 'markdown', value: mode === 'document' ? docs : value },
              range: {
                start: { line, character: start },
                end: { line, character: start + word.length },
              },
            },
          });
        } else if (method && id != null) await trial.send({ id, result: null });
      },
      { shouldMockEvents: true },
    );
    config.getState().setConfig('autoSave', false);
    lsp.setState({
      installed: LANGUAGE_PLUGIN_CATALOG.filter(({ id }) => id === pluginId).map((manifest) => ({
        manifest,
        enabled: true,
      })),
      revision: lsp.getState().revision + 1,
    });
    store.getState().setViewMode('edit');
    if (mode === 'diff') {
      const { default: history } = await import('/src/store/useHistoryStore.js');
      history.getState().openFileComparison(path, 'increment(2);', {
        recoveryId: 'ts-draft', originalPath: 'C:/hover/before.ts', modifiedPath: path,
        originalName: 'before.ts', modifiedName: name, modified: 'increment(3);',
      }, 'Recovery');
      return;
    }
    store.getState().openFile({ path, name, content });
  }, fixture);
  const lines = fixture.mode === 'diff' ? '.history-diff .editor.modified .view-lines' : '.monaco-editor .view-lines';
  await expect(page.locator(lines)).toContainText(fixture.word, {
    timeout: 20000,
  });
  await page.waitForFunction(
    (cold) => (cold ? window.hoverTrial.initializeId != null : window.hoverTrial.opened),
    fixture.mode === 'cold',
  );
  // 避免切换文档的快照层接收首次鼠标移动。语言服务的初始化和索引仍由用例控制。
  await page.waitForFunction(
    () =>
      !CSS.supports('selector(:active-view-transition)') ||
      !document.querySelector('.editor-content:active-view-transition'),
  );
}

/** 依据 Monaco 字符坐标移动真实鼠标，在不改变光标的情况下触发悬停。 */
async function hoverWord(page, lineNumber, word) {
  const point = await page.evaluate(
    async ({ lineNumber, word }) => {
      // 初次加载字体后 Monaco 会重新测量字符宽度。
      await document.fonts.ready;
      const editor = window.hoverTrial.monaco.editor.getEditors()[0];
      editor.revealLine(lineNumber, 1);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const index = editor.getModel().getLineContent(lineNumber).indexOf(word);
      const pos = editor.getScrolledVisiblePosition({
        lineNumber,
        column: index + 1 + Math.floor(word.length / 2),
      });
      return { x: pos.left, y: pos.top + pos.height / 2 };
    },
    { lineNumber, word },
  );
  await page.locator('.monaco-editor-container').hover({ position: point });
  await page.waitForFunction((line) => window.hoverTrial.observed.includes(line), lineNumber);
}

/** 同时核对实际显示的类型、文档及浮层位置，隐藏的旧悬停实例不能使断言通过。 */
async function expectHover(page, label, docs) {
  const hover = page.locator('.monaco-hover:visible').filter({ hasText: label });
  await expect(hover).toBeVisible({ timeout: 10000 });
  await expect(hover).toContainText(docs);
  await expect(hover).toBeInViewport({ ratio: 0.99 });
  await expect
    .poll(() =>
      hover.evaluate((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }),
    )
    .toBe(true);
}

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
