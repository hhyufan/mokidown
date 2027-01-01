import { expect, test } from '@playwright/test';

/** 保留真实 Monaco 和语言服务连接，只在 Tauri 边界模拟两台返回不同结果的服务器。 */
async function openMarkdown(page) {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    const { preloadMonacoEditor } = await import('/src/utils/monacoRuntimeBoot.js');
    await preloadMonacoEditor();
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    const { default: lsp, LANGUAGE_PLUGIN_CATALOG } = await import('/src/store/useLspStore.js');
    const { mockIPC } = await import('/node_modules/@tauri-apps/api/mocks.js');
    const { emit } = await import('/node_modules/@tauri-apps/api/event.js');
    config.getState().setConfig('autoSave', false);
    store.getState().setViewMode('edit');
    const content = [
      '# README',
      '<p align="center"><img src="logo.png" /></p>',
      '正文 note',
      '示例 `<note>`',
      '🌟 组件 <moki-card ta></moki-card>',
      '',
    ].join('\n');
    store.getState().openFile({ path: 'C:/notes/README.md', name: 'README.md', content });
    const sessions = new Map();
    const requests = [];
    window.htmlTrial = { monaco, lsp, sessions, requests };
    mockIPC(
      async (command, args) => {
        if (command === 'start_lsp') {
          const { sessionId, language, filePath } = args.request;
          sessions.set(sessionId, language);
          return { rootUri: 'file:///C:/notes', uri: 'file:///' + filePath };
        }
        if (command === 'stop_lsp') sessions.delete(args.sessionId);
        if (command === 'read_file_content') return { success: true, content, encoding: 'UTF-8' };
        if (command !== 'send_lsp') return [];
        const {
          sessionId,
          message: { id, method, params },
        } = args;
        const language = sessions.get(sessionId);
        requests.push({ language, method, params });
        if (id == null) return;
        let result = null;
        if (method === 'initialize') {
          result = {
            capabilities: {
              textDocumentSync: 1,
              hoverProvider: true,
              completionProvider: { triggerCharacters: ['<', ' '] },
            },
          };
        } else if (method === 'textDocument/hover' && language === 'html') {
          result = { contents: 'HTML paragraph documentation' };
        } else if (method === 'textDocument/completion') {
          const htmlLabel = params.position.character === 1 ? 'article' : 'tabindex';
          const label = language === 'markdown' ? 'noteMarkdown' : htmlLabel;
          result = [{ label, kind: 10 }];
        }
        await emit('lsp-message', {
          sessionId,
          kind: 'message',
          message: { jsonrpc: '2.0', id, result },
        });
      },
      { shouldMockEvents: true },
    );
    lsp.setState({
      installed: LANGUAGE_PLUGIN_CATALOG.filter(({ id }) =>
        ['mde.marksman', 'mde.html'].includes(id),
      ).map((manifest) => ({ manifest, enabled: true })),
      revision: lsp.getState().revision + 1,
    });
  });
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('README');
  await expect
    .poll(() =>
      page.evaluate(() => window.htmlTrial.lsp.getState().statuses['mde.marksman']?.status),
    )
    .toBe('ready');
}

/** 将光标放在指定内容之后，使用编辑器命令触发真实的补全或悬停浮层。 */
async function trigger(page, lineNumber, prefix, action = 'editor.action.triggerSuggest') {
  await page.evaluate(
    ({ lineNumber, prefix, action }) => {
      const editor = window.htmlTrial.monaco.editor.getEditors()[0];
      const line = editor.getModel().getLineContent(lineNumber);
      const index = line.indexOf(prefix);
      if (index === -1) throw new Error('未找到光标锚点 ' + prefix);
      editor.focus();
      editor.setPosition({ lineNumber, column: index + prefix.length + 1 });
      editor.trigger('test', action, {});
    },
    { lineNumber, prefix, action },
  );
}

test('Markdown 源码按光标位置使用 HTML 语言服务并在停用时释放会话', async ({ page }, testInfo) => {
  test.setTimeout(60000);
  await openMarkdown(page);
  const list = page.locator('.suggest-widget.visible');
  for (const line of [3, 4]) {
    await trigger(page, line, 'no');
    await expect(list).toContainText('noteMarkdown');
    await page.keyboard.press('Escape');
  }
  expect(await page.evaluate(() => [...window.htmlTrial.sessions.values()])).toEqual(['markdown']);
  await trigger(page, 2, '<', 'editor.action.showHover');
  await expect(page.locator('.monaco-hover')).toContainText('HTML paragraph documentation');
  await page.keyboard.press('Escape');
  await trigger(page, 5, ' ta');
  await expect(list).toContainText('tabindex');
  await page.screenshot({ path: testInfo.outputPath('markdown-html-lsp.png') });
  await page.keyboard.press('Enter');
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('<moki-card tabindex>');
  const positions = await page.evaluate(() =>
    window.htmlTrial.requests
      .filter(({ language, method }) => language === 'html' && method === 'textDocument/completion')
      .map(({ params }) => params.position),
  );
  expect(positions).toEqual([{ line: 4, character: '🌟 组件 <moki-card ta'.length }]);
  await page.keyboard.press('Control+End');
  await page.keyboard.type('<');
  await expect(list).toContainText('article');
  await page.keyboard.press('Enter');
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('<article>');
  await page.evaluate(() => window.htmlTrial.lsp.getState().togglePlugin('mde.html', false));
  await expect
    .poll(() => page.evaluate(() => [...window.htmlTrial.sessions.values()]))
    .toEqual(['markdown']);
  await trigger(page, 3, 'no');
  await expect(list).toContainText('noteMarkdown');
});
