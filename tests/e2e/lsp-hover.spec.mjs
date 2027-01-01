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
    const pluginId = language === 'python' ? 'mde.pyright' : 'mde.typescript';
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
        if (command === 'read_file_content') return { success: true, content, encoding: 'UTF-8' };
        if (command === 'start_lsp') {
          trial.sessionId = args.request.sessionId;
          return { rootUri: 'file:///C:/hover', uri };
        }
        if (command !== 'send_lsp') return [];
        const { method, params, id } = args.message;
        if (method === 'initialize') {
          trial.initializeId = id;
          if (mode !== 'cold') await trial.initialize();
        } else if (method === 'textDocument/didOpen') {
          trial.opened = true;
        } else if (method === 'textDocument/hover') {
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
              contents: { kind: 'markdown', value },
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
    store.getState().openFile({ path, name, content });
  }, fixture);
  await expect(page.locator('.monaco-editor .view-lines')).toContainText(fixture.word, {
    timeout: 20000,
  });
  await page.waitForFunction(
    (cold) => (cold ? window.hoverTrial.initializeId != null : window.hoverTrial.opened),
    fixture.mode === 'cold',
  );
}

/** 依据 Monaco 字符坐标移动真实鼠标，在不改变光标的情况下触发悬停。 */
async function hoverWord(page, lineNumber, word) {
  const point = await page.evaluate(
    async ({ lineNumber, word }) => {
      const editor = window.hoverTrial.monaco.editor.getEditors()[0];
      editor.revealLine(lineNumber, 1);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const index = editor.getModel().getLineContent(lineNumber).indexOf(word);
      const pos = editor.getScrolledVisiblePosition({
        lineNumber,
        column: index + 1 + Math.floor(word.length / 2),
      });
      const box = editor.getDomNode().getBoundingClientRect();
      return { x: box.left + pos.left, y: box.top + pos.top + pos.height / 2 };
    },
    { lineNumber, word },
  );
  await page.mouse.move(point.x, point.y);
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
