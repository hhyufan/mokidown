import { expect, test } from '@playwright/test';

test('packaged Git comparison switches both ways and returns to the normal document', async ({ page }) => {
  await page.addInitScript(() => {
    const path = '/workspace/readme.md';
    const previous = '# Historical heading\n\nOriginal paragraph.';
    let current = '# Working heading\n\nCurrent paragraph.';
    window.historyWorkerResults = 0;
    window.Worker = class extends window.Worker {
      /** 启动真实工作线程并跟踪历史对比线程加载。 */
      constructor(url, options) {
        super(url, options);
        if (String(url).includes('markdownHistory.worker-')) {
          this.addEventListener('message', ({ data }) => {
            if (Array.isArray(data.rows)) window.historyWorkerResults++;
          });
        }
      }
    };
    localStorage.setItem('mokidown-config', JSON.stringify({
      state: { autoSave: false, startupAnimation: false }, version: 0,
    }));
    localStorage.setItem('mokidown-editor', JSON.stringify({
      state: { viewMode: 'preview', sidebarVisible: true }, version: 0,
    }));
    localStorage.setItem('mokidown-session', JSON.stringify({
      version: 1,
      activeTabId: path,
      tabs: [{ id: path, path, name: 'readme.md', ext: 'md' }],
    }));
    let callback = 0;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      /** 接收原生事件解绑请求，避免测试访问真实窗口。 */
      unregisterListener() {},
    };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      /** 为桌面桥模拟事件回调的注册与编号。 */
      transformCallback: () => ++callback,
      /** 模拟桌面桥释放回调，避免依赖原生运行时。 */
      unregisterCallback() {},
      /** 处理该用例的宿主命令，以测试数据替代真实桌面服务。 */
      invoke: async (command, args = {}) => {
        if (command === 'read_file_content') {
          return args.path === path ? { success: true, content: current } : { success: false };
        }
        if (command === 'git_file_history') return {
          root: '/workspace',
          path: 'readme.md',
          revisions: [{
            hash: 'a'.repeat(40), path: 'readme.md', subject: 'Fixture revision',
            author: 'Fixture', time: '2026-01-01T00:00:00Z',
          }],
        };
        if (command === 'git_compare_revisions') return { original: '', modified: previous };
        if (command === 'git_workspace_read_worktree') return current;
        if (command === 'git_workspace_apply') {
          if (args.expected !== current) throw new Error('stale working file');
          current = args.content;
          window.historyDiskContent = current;
          return current;
        }
        if (command.startsWith('plugin:event|')) return ++callback;
        if (command.startsWith('is_')) return false;
        if (['reader_bootstrap', 'read_recovery_snapshot', 'git_repository', 'git_status'].includes(command)) return null;
        if (['get_cli_args', 'history_list', 'list_language_plugins', 'read_runtime_logs', 'reader_editor_handover'].includes(command)) return [];
        return true;
      },
    };
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Working heading' })).toBeVisible();
  await page.locator('.timeline--git .timeline__toggle').click();
  await page.getByRole('button', { name: /Fixture revision/ }).click();
  const mode = page.locator('.footer__mode-toggle');
  const diff = page.locator('.history-diff');
  const rendered = diff.locator('.history-markdown-draft');
  const source = diff.locator('.history-diff__editor');
  await expect(rendered.getByRole('heading', { name: 'Historical heading' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.historyWorkerResults)).toBeGreaterThan(0);
  await expect(rendered.locator('[data-history-line]')).toHaveCount(2);
  await rendered.locator('[data-history-line="3"]').click();
  await expect.poll(() => page.evaluate(() => window.historyDiskContent))
    .toBe('# Working heading\n\nOriginal paragraph.');
  await expect(rendered.locator('[data-history-line]')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect.poll(() => page.evaluate(() => window.historyDiskContent))
    .toBe('# Working heading\n\nCurrent paragraph.');
  await expect(rendered.locator('[data-history-line]')).toHaveCount(2);
  await mode.click();
  await expect(source.locator('.editor.modified .view-line').filter({ hasText: 'Working heading' }))
    .toBeVisible({ timeout: 20000 });
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => page.evaluate(() => window.historyDiskContent))
    .toBe('# Working heading\n\nOriginal paragraph.');
  await mode.click();
  await expect(rendered.getByRole('heading', { name: 'Working heading' })).toBeVisible();
  await mode.click();
  const heading = source.locator('.editor.modified .view-line').filter({ hasText: 'Working heading' });
  await heading.click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' revised');
  await mode.click();
  await expect(rendered.getByRole('heading', { name: 'Working heading revised' })).toBeVisible();
  await diff.getByRole('button', { name: /Close diff|关闭对比/ }).click();
  await expect(diff).toBeHidden();
  const document = page.getByRole('textbox', { name: 'Markdown WYSIWYG editor' });
  await expect(document.locator('h1')).toHaveText('Working heading');
  await expect(document.getByText('Original paragraph.')).toBeVisible();
  await mode.click();
  await expect(page.locator('.editor-content__workspace .monaco-editor .view-line')
    .filter({ hasText: 'Working heading' })).toBeVisible();
  await mode.click();
  await expect(document.locator('h1')).toHaveText('Working heading');
});
