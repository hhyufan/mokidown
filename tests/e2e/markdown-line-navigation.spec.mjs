import { expect, test } from '@playwright/test';

const source = [
  '[慢文件](./slow.txt#L12) [快文件 L3](./fast.txt#L8-10) [找不到](./missing.txt#L6)',
  '',
  '[查看 L7](./chapter.md)',
  '',
  '```js',
  'const original = 1;',
  '```',
].join('\n');

/** 打开 Markdown 源码并等待文本模型就绪。 */
async function openSource(page, mode = 'split') {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(
    async ({ source, mode }) => {
      const { default: store } = await import('/src/store/useEditorStore.js');
      const { default: config } = await import('/src/store/useConfigStore.js');
      const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
      const files = {
        '/notes/main.md': source,
        '/notes/slow.txt': 'slow\n'.repeat(20),
        '/notes/fast.txt': 'fast\n'.repeat(20),
        '/notes/chapter.md': '# Chapter\n\n' + 'line\n'.repeat(20),
      };
      const trial = (window.jumpTrial = {
        store,
        files,
        /** 取得当前活动编辑器实例。 */
        editor: () => monaco.editor.getEditors()[0],
      });
      window.__TAURI_INTERNALS__ = {
        /** 为桌面桥模拟事件回调的注册与编号。 */
        transformCallback: () => 1,
        /** 模拟桌面桥释放回调，避免依赖原生运行时。 */
        unregisterCallback() {},
        /** 处理该用例的宿主命令，以测试数据替代真实桌面服务。 */
        async invoke(command, args) {
          if (command === 'read_file_content') {
            if (args.path === '/notes/slow.txt') {
              await new Promise((resolve) => {
                trial.resume = resolve;
              });
            }
            if (!Object.hasOwn(files, args.path)) return { success: false, message: 'Missing' };
            return { success: true, content: files[args.path], encoding: 'UTF-8' };
          }
          if (command === 'save_file') {
            files[args.filePath] = args.content;
            return { success: true, file_path: args.filePath };
          }
          if (command === 'history_list') return [];
          return true;
        },
      };
      config.getState().setConfig('autoSave', true);
      store.getState().setViewMode(mode);
      store.getState().openFile({ path: '/notes/main.md', name: 'main.md', content: source });
    },
    { source, mode },
  );
  const view = page.locator(
    mode === 'preview' ? '.editor-content__editable-preview' : '.md-preview',
  );
  await expect(view.locator('a').first()).toBeVisible({ timeout: 20000 });
  return view;
}

/** 读取行跳转后的光标位置。 */
function cursor(page) {
  return page.evaluate(() => {
    const editor = window.jumpTrial.editor();
    return { file: editor?.getModel()?.uri.path, ...editor?.getPosition() };
  });
}

test('后点的链接优先，旧文件读完后不能切走或覆盖新文档的行号', async ({ page }) => {
  const view = await openSource(page);
  await view.locator('a', { hasText: '慢文件' }).click();
  await page.waitForFunction(() => Boolean(window.jumpTrial.resume));
  await view.locator('a', { hasText: '快文件' }).click();
  const target = { file: '/notes/fast.txt', lineNumber: 8, column: 1 };
  await expect.poll(() => cursor(page)).toEqual(target);
  await page.evaluate(() => window.jumpTrial.resume());
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('fast');
  expect(await cursor(page)).toEqual(target);
  expect(await page.evaluate(() => window.jumpTrial.store.getState().viewMode)).toBe('split');
});

test('代码块定位不打断自动保存，打开失败的链接不能改动原文档光标', async ({ page }) => {
  const view = await openSource(page);
  await expect(view.locator('pre[data-source-line="5"]')).toBeVisible();
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('original');
  await page.evaluate(() => {
    const { store, editor } = window.jumpTrial;
    editor().executeEdits('test', [
      {
        range: { startLineNumber: 6, startColumn: 1, endLineNumber: 6, endColumn: 1 },
        text: '// ',
      },
    ]);
    store.getState().requestKnowledgeJump('js', 1);
  });
  const target = { file: '/notes/main.md', lineNumber: 5, column: 1 };
  await expect.poll(() => cursor(page)).toEqual(target);
  await view.locator('a', { hasText: '找不到' }).click();
  await expect
    .poll(() => page.evaluate(() => window.jumpTrial.files['/notes/main.md']))
    .toBe(source.replace('const original', '// const original'));
  expect(await cursor(page)).toEqual(target);
});

test('可编辑预览中的文字行号等到目标 Markdown 源码模型就绪才定位', async ({ page }) => {
  const view = await openSource(page, 'preview');
  await view.locator('a', { hasText: '查看 L7' }).click();
  await expect
    .poll(() => cursor(page), { timeout: 15000 })
    .toEqual({
      file: '/notes/chapter.md',
      lineNumber: 7,
      column: 1,
    });
});
