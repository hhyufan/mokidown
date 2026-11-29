import { test, expect } from '@playwright/test';

for (const viewMode of ['split', 'preview']) {
  const startupAnimation = viewMode === 'split';
  test(`native handover includes restored Markdown in ${viewMode} mode with startup animation ${startupAnimation ? 'on' : 'off'}`, async ({ page }) => {
    await page.addInitScript(({ mode, startupAnimation }) => {
      const paths = ['/inactive.md', '/startup.md'];
      localStorage.setItem('mokidown-config', JSON.stringify({ state: { autoSave: false, startupAnimation }, version: 0 }));
      localStorage.setItem('mokidown-editor', JSON.stringify({ state: {
        viewMode: mode, sidebarVisible: false,
      }, version: 0 }));
      localStorage.setItem('mokidown-session', JSON.stringify({
        version: 1, activeTabId: paths[1],
        tabs: paths.map((id) => ({ id, path: id, name: id.slice(1), ext: 'md' })),
      }));
      const reads = [];
      let splashRequested = false;
      let callbackId = 0;
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => ++callbackId,
        unregisterCallback() {},
        invoke: async (command, args = {}) => {
          if (command === 'request_startup_splash') splashRequested = true;
          if (command === 'read_file_content') {
            reads.push(args.path);
            if (!paths.includes(args.path)) return { success: false };
            return { success: true, content: '# Startup note\n\n- [x] restored\n\n```js\nconst ready = true;\n```' };
          }
          if (command === 'main_window_ready') {
            const preview = document.querySelector('.md-preview');
            const task = preview?.querySelector('[role="checkbox"], input[type="checkbox"], [data-checked]');
            window.workspaceAtHandover = {
              firstRead: reads[0],
              splashRequested,
              heading: preview?.querySelector('h1')?.textContent,
              rendered: Boolean(preview?.getBoundingClientRect().height),
              codeHighlighted: Boolean(preview?.querySelector('pre .token.keyword, .cm-line span')),
              checked: task?.checked === true || task?.getAttribute('aria-checked') === 'true' ||
                task?.getAttribute('data-checked') === 'true',
              sourceHighlighted: Boolean(document.querySelector('.monaco-editor .view-lines span[class^="mtk"]')),
              fontsReady: document.fonts.status === 'loaded',
            };
          }
          if (command.startsWith('plugin:event|')) return ++callbackId;
          if (command.startsWith('is_')) return false;
          if (['reader_bootstrap', 'read_recovery_snapshot', 'git_file_history', 'git_repository', 'git_status'].includes(command)) return null;
          if (['get_cli_args', 'history_list', 'list_language_plugins', 'read_runtime_logs', 'reader_editor_handover'].includes(command)) return [];
          return true;
        },
      };
    }, { mode: viewMode, startupAnimation });
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.workspaceAtHandover), { timeout: 15000 })
      .toEqual({
        firstRead: '/startup.md', splashRequested: startupAnimation, heading: 'Startup note', rendered: true, codeHighlighted: true,
        checked: true, sourceHighlighted: viewMode === 'split', fontsReady: true,
      });
  });
}

test('packaged application resumes a saved document and keeps its viewport across reload', async ({ page }) => {
  await page.addInitScript(() => {
    const content = '# Resumed document\n\n' + 'Paragraph\n\n'.repeat(120);
    const saved = JSON.parse(localStorage.getItem('mokidown-session') || 'null');
    if (saved) {
      saved.tabs[0].content = content;
      localStorage.setItem('mokidown-session', JSON.stringify(saved));
      return;
    }
    localStorage.setItem('mokidown-session', JSON.stringify({ version: 1, activeTabId: 'a',
      tabs: [{ id: 'a', name: 'a.md', path: '', content, ext: 'md' }] }));
    localStorage.setItem('mokidown-editor', JSON.stringify({ state: { viewMode: 'split', sidebarVisible: false, splitRatio: 0.6 }, version: 0 }));
    localStorage.setItem('mokidown-config', JSON.stringify({ state: { autoSave: false }, version: 0 }));
  });
  const vendor = page.waitForResponse((response) => /\/assets\/monaco-vendor-.*\.js$/.test(response.url()));
  await page.goto('/');
  const vendorUrl = (await vendor).url();
  await expect(page.locator('.md-preview h1')).toHaveText('Resumed document');
  await expect(page.locator('.monaco-editor .view-lines')).toBeVisible();
  const saved = await page.evaluate(async (url) => {
    const exports = await import(url);
    const monaco = Object.values(exports).find((value) => value?.editor && value?.languages);
    const editor = monaco.editor.getEditors()[0];
    editor.setPosition({ lineNumber: 40, column: 5 });
    editor.setScrollTop(500);
    // pagehide captures the current editor on reload; no test-only flush API.
    return { cursor: editor.getPosition(), scroll: editor.getScrollTop() };
  }, vendorUrl);
  await page.reload();
  await expect(page.locator('.md-preview h1')).toHaveText('Resumed document');
  await expect.poll(() => page.evaluate(async (url) => {
    const exports = await import(url);
    const monaco = Object.values(exports).find((value) => value?.editor && value?.languages);
    const editor = monaco.editor.getEditors()[0];
    return { cursor: editor.getPosition(), scroll: editor.getScrollTop() };
  }, vendorUrl)).toEqual(saved);
  await expect(page.locator('.editor-content__welcome')).toHaveCount(0);
});

test('restores image tabs and decodes the active image before native handover', async ({ page }) => {
  await page.addInitScript(() => {
    const tabs = ['inactive.png', 'startup.png'].map((name) => ({
      id: `/${name}`, path: `/${name}`, name, ext: 'png', image: true,
    }));
    localStorage.setItem('mokidown-session', JSON.stringify({ version: 1, tabs, activeTabId: '/startup.png' }));
    localStorage.setItem('mokidown-config', JSON.stringify({ state: { startupAnimation: false }, version: 0 }));
    const reads = [];
    let id = 0;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: () => ++id,
      unregisterCallback() {},
      invoke: async (command, args = {}) => {
        if (command === 'read_file_content') reads.push(`text:${args.path}`);
        if (command === 'read_binary_file') {
          reads.push(args.path);
          return { content_base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZs0AAAAASUVORK5CYII=' };
        }
        if (command === 'main_window_ready') {
          const image = document.querySelector('.media-file-preview img');
          window.imageAtHandover = { reads: [...reads], width: image?.naturalWidth };
        }
        if (command.startsWith('plugin:event|')) return ++id;
        if (command.startsWith('is_')) return false;
        if (['reader_bootstrap', 'read_recovery_snapshot', 'git_file_history', 'git_repository', 'git_status'].includes(command)) return null;
        if (['get_cli_args', 'history_list', 'list_language_plugins', 'read_runtime_logs', 'reader_editor_handover'].includes(command)) return [];
        return true;
      },
    };
  });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.imageAtHandover), { timeout: 15000 })
    .toEqual({ reads: ['/startup.png'], width: 1 });
  await page.locator('[data-tab-id="/inactive.png"]').click();
  await expect(page.getByRole('img', { name: 'inactive.png' })).toHaveJSProperty('naturalWidth', 1);
});
