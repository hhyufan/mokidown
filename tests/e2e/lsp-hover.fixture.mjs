import { expect } from '@playwright/test';

/** 在 Tauri 边界模拟初始化、索引和动态注册，保留实际 Monaco 悬停控制器及编辑器绑定。 */
export async function openSource(page, fixture, prepare) {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await prepare?.(page);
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
export async function hoverWord(page, lineNumber, word) {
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
export async function expectHover(page, label, docs) {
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
