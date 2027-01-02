import { test, expect } from '@playwright/test';

/** 在页面启动前安装桌面会话恢复所需的宿主替身。 */
async function installDesktopMocks(page, readerDenied = false, recoverySnapshot = null, firstLaunch = false) {
  await page.addInitScript(({ readerDenied, recoverySnapshot, firstLaunch }) => {
    if (!firstLaunch) localStorage.setItem('mokidown:onboarding', 'completed');
    let next = 0;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      /** 接收原生事件解绑请求，避免测试访问真实窗口。 */
      unregisterListener() {},
    };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      /** 为桌面桥模拟事件回调的注册与编号。 */
      transformCallback: () => ++next,
      /** 模拟桌面桥释放回调，避免依赖原生运行时。 */
      unregisterCallback() {},
      /** 处理该用例的宿主命令，以测试数据替代真实桌面服务。 */
      invoke: async (command, args = {}) => {
        if (command === 'read_file_content') {
          const content = localStorage.getItem(`session-file:${args.path}`);
          return { success: content != null, content };
        }
        if (command.startsWith('plugin:event|')) return ++next;
        if (command.startsWith('is_')) return false;
        if (readerDenied && command === 'reader_bootstrap') throw 'Access is denied. (os error 5)';
        if (command === 'read_recovery_snapshot') return recoverySnapshot;
        if (command === 'reader_bootstrap') return null;
        if (['get_cli_args', 'list_language_plugins', 'history_list', 'read_runtime_logs', 'reader_editor_handover'].includes(command)) return [];
        return true;
      },
    };
  }, { readerDenied, recoverySnapshot, firstLaunch });
}

/** 准备跨刷新保留的标签和布局。 */
async function prepare(page, mode = 'edit') {
  await installDesktopMocks(page);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 25000 });
  await page.evaluate(async (mode) => {
    const { preloadMonacoEditor } = await import('/src/utils/monacoRuntimeBoot.js');
    await preloadMonacoEditor();
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('autoSave', false);
    config.getState().setConfig('previewZoomSync', false);
    const text = '# Document A\n\n' + Array.from({ length: 120 }, (_, i) => `Paragraph ${i} with some text.\n\n`).join('');
    localStorage.setItem('session-file:/a.md', text);
    localStorage.setItem('session-file:/b.md', '# Document B');
    store.getState().openFile({ path: '/a.md', name: 'a.md', content: text });
    store.getState().openFile({ path: '/b.md', name: 'b.md', content: '# Document B' });
    store.getState().setActiveTab('/a.md');
    store.getState().setViewMode(mode);
    store.getState().setSidebarView('outline');
    store.getState().setToolbarVisible(true);
  }, mode);
}

test('source editing keeps the last line visible across repeated Enter and wrapped input', async ({ page }) => {
  await prepare(page, 'edit');
  await expect(page.locator('.monaco-editor .view-lines')).toBeVisible();
  await page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    const editor = monaco.editor.getEditors()[0];
    const end = editor.getModel().getFullModelRange().getEndPosition();
    editor.setPosition(end);
    editor.revealPosition(end);
    editor.focus();
  });
  for (let i = 0; i < 8; i++) await page.keyboard.press('Enter');
  await page.keyboard.insertText('继续输入'.repeat(80));
  await expect.poll(() => page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    const editor = monaco.editor.getEditors()[0];
    const caret = editor.getScrolledVisiblePosition(editor.getPosition());
    return editor.getValue().endsWith('继续输入') && caret && caret.top >= 0 &&
      caret.top + caret.height <= editor.getLayoutInfo().height;
  })).toBe(true);
});

test('returning to the window refreshes active and background documents without switching tabs', async ({ page }) => {
  await prepare(page, 'preview');
  const heading = page.locator('.editor-content__editable-preview:not([data-inactive]) h1');
  await expect(heading).toHaveText('Document A');
  await page.evaluate(() => {
    localStorage.setItem('session-file:/a.md', '# Changed A');
    localStorage.setItem('session-file:/b.md', '# Changed B');
    window.dispatchEvent(new Event('focus'));
  });
  await expect(heading).toHaveText('Changed A');
  await expect.poll(() => page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    return [store.getState().activeTabId, store.getState().getTabContent('/b.md')];
  })).toEqual(['/a.md', '# Changed B']);
});

test('startup opens the editor when the reader preference cannot be read or written', async ({ page }) => {
  test.setTimeout(60000);
  await installDesktopMocks(page, true);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 45000 });
  await expect(page.locator('#moki-startup-recovery')).toHaveCount(0);
});

test('a new preset document opens in source and reopens in the plugin preview', async ({ page }) => {
  test.setTimeout(60000);
  await installDesktopMocks(page);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 25000 });
  const path = '/notes/Sample.demo';
  await page.evaluate(async (path) => {
    const { default: editor } = await import('/src/store/useEditorStore.js');
    const { default: files } = await import('/src/store/useFileStore.js');
    const { default: plugins } = await import('/src/store/usePluginContributions.js');
    plugins.getState().registerCustomEditor('example.editor', {
      id: 'prompts', title: 'Prompt preview', kind: 'ui',
      extensions: ['demo'], newFileMode: 'edit', defaultMode: 'preview',
    });
    const invoke = window.__TAURI_INTERNALS__.invoke;
    /** 拦截当前场景涉及的原生命令，对未接管的请求沿用已有模拟。 */
    window.__TAURI_INTERNALS__.invoke = (command, args) => {
      if (command === 'check_file_exists') {
        return Promise.resolve(localStorage.getItem(`session-file:${args.path}`) !== null);
      }
      if (command === 'write_file_content') {
        localStorage.setItem(`session-file:${args.path}`, args.content);
        return Promise.resolve();
      }
      return invoke(command, args);
    };
    files.setState({ currentDir: '/notes' });
    files.getState().setFolderFileDefaults('/notes', { stem: 'Sample', extension: 'demo' });
    editor.getState().setViewMode('split');
    editor.getState().openFile({ path, name: 'Sample.demo', content: 'Deleted document' });
  }, path);
  const preview = page.locator('.plugin-custom-editor[aria-label="Prompt preview"]');
  const source = page.locator('.editor-content__monaco-surface');
  await expect(preview).toBeVisible();

  await page.locator('.tabbar__new-tab').click();
  await expect(source).toBeVisible();
  await expect(preview).toBeHidden();
  await expect.poll(() => page.evaluate(async (path) => {
    const { default: editor } = await import('/src/store/useEditorStore.js');
    return [editor.getState().getTabContent(path), localStorage.getItem(`session-file:${path}`)];
  }, path)).toEqual(['', '']);
  await expect(source.locator('.view-lines')).not.toContainText('Deleted document');

  await page.locator('[data-tab-id="/notes/Sample.demo"] .tabbar__tab-close').click();
  await expect(page.locator('.editor-content__welcome')).toBeVisible();
  await page.evaluate(async (path) => {
    const { default: editor } = await import('/src/store/useEditorStore.js');
    editor.getState().openFile({
      path, name: 'Sample.demo', content: localStorage.getItem(`session-file:${path}`),
    });
  }, path);
  await expect(preview).toBeVisible();
  await expect(source).toBeHidden();

  expect(await page.evaluate(async () => {
    const { default: editor } = await import('/src/store/useEditorStore.js');
    return editor.getState().viewMode;
  })).toBe('split');
});

test('startup opens every draft as a comparison and resolves them independently', async ({ page }) => {
  test.setTimeout(60000);
  const draft = {
    recoveryId: 'draft-at-startup', tabId: '/draft.md', name: 'draft.md', path: '/draft.md',
    content: 'unsaved draft content', encoding: 'UTF-8', lineEnding: 'LF',
  };
  const second = { recoveryId: 'second-draft', tabId: '/other.txt', name: 'other.txt', content: 'second draft' };
  await installDesktopMocks(page, false, { schemaVersion: 1, tabs: [draft, second] });
  await page.addInitScript(() => localStorage.setItem('session-file:/draft.md', 'disk version'));
  await page.goto('/');

  const recoveryTabs = page.locator('[data-recovery-tab]');
  const reviewTab = recoveryTabs.filter({ hasText: draft.name });
  const secondTab = recoveryTabs.filter({ hasText: second.name });
  const review = page.locator('.editor-content__history-diff');
  await expect(recoveryTabs).toHaveCount(2, { timeout: 45000 });
  await expect(reviewTab).toHaveClass(/tabbar__tab--active/);
  await expect(review.locator('.history-diff__bar')).toHaveCount(1);
  await expect(page.locator('.editor-content__history-diff .history-diff__files--preview')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await review.getByRole('button', { name: /Restore draft|恢复草稿/ }).click();
  await expect(reviewTab).toHaveCount(0);
  await expect(secondTab).toBeVisible();
  const restored = await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { activeTabId, tabs, getTabContent } = store.getState();
    const tab = tabs.find(({ id }) => id === activeTabId);
    return { content: getTabContent(activeTabId), path: tab.path, modified: tab.modified };
  });
  expect(restored).toEqual({ content: draft.content, path: draft.path, modified: true });

  await secondTab.click();
  await review.getByRole('button', { name: /Discard draft|丢弃草稿/ }).click();
  await expect(recoveryTabs).toHaveCount(0);
});

test('reload restores ordered tabs, active document, layout and Monaco cursor/scroll', async ({ page }) => {
  test.setTimeout(60000);
  await prepare(page, 'split');
  await expect(page.locator('.md-preview h1')).toHaveText('Document A');
  await expect(page.locator('.editor-content__editor .monaco-editor')).toBeVisible();
  await page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    const editor = monaco.editor.getEditors()[0];
    editor.setPosition({ lineNumber: 40, column: 5 });
  });
  // 分栏恢复后以源码视口为同步起点，先确认预览的滚动已传到源码栏。
  await page.locator('.md-preview').hover();
  await page.mouse.wheel(0, 600);
  /** 读取分栏中的可见内容和布局状态。 */
  const readPanes = () => page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    const editor = monaco.editor.getEditors()[0];
    return { cursor: editor.getPosition(), scroll: editor.getScrollTop(), preview: document.querySelector('.md-preview').scrollTop };
  });
  await expect.poll(async () => (await readPanes()).scroll).toBeGreaterThan(0);
  const before = await readPanes();
  expect(Math.abs(before.preview - 600)).toBeLessThan(2);
  await page.evaluate(async () => {
    const { flushEditorSession } = await import('/src/services/editorSession.js');
    flushEditorSession();
  });
  await page.reload();
  await expect(page.locator('.md-preview h1')).toHaveText('Document A');
  await expect.poll(() => page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const state = store.getState();
    return { tabs: state.tabRenderList.map((tab) => tab.id), active: state.activeTabId,
      mode: state.viewMode, sidebar: state.sidebarView, toolbar: state.toolbarVisible };
  })).toEqual({ tabs: ['/a.md', '/b.md'], active: '/a.md', mode: 'split', sidebar: 'outline', toolbar: true });
  await expect(page.locator('.editor-content__editor .monaco-editor')).toBeVisible();
  await expect.poll(readPanes).toMatchObject({ cursor: before.cursor, scroll: before.scroll });
  await expect.poll(async () => Math.abs(before.preview - await page.locator('.md-preview').evaluate((element) => element.scrollTop)))
    .toBeLessThan(2);
  // Closing a tab is persisted immediately; it must never reappear on reload.
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    store.getState().closeTab('/b.md');
  });
  await page.reload();
  await expect(page.locator('.md-preview h1')).toHaveText('Document A');
  expect(await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    return store.getState().tabRenderList.map((tab) => tab.id);
  })).toEqual(['/a.md']);
});

test('reload restores Milkdown selection and viewport', async ({ page }) => {
  test.setTimeout(60000);
  await prepare(page, 'preview');
  await expect(page.locator('.milkdown-editor > p').first()).toBeVisible();
  await page.locator('.milkdown-editor > p').first().click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  const before = await page.evaluate(async () => {
    const selection = window.getSelection();
    const scroll = document.querySelector('.md-preview--milkdown');
    scroll.scrollTop = 600;
    const { flushEditorSession } = await import('/src/services/editorSession.js');
    flushEditorSession();
    return { text: selection.toString(), anchor: selection.anchorOffset, head: selection.focusOffset, top: scroll.scrollTop };
  });
  await page.reload();
  await expect(page.locator('.md-preview--milkdown')).not.toHaveClass(/md-preview--stale/);
  await page.locator('.milkdown-editor').evaluate((element) => element.focus({ preventScroll: true }));
  await expect.poll(() => page.evaluate(() => {
    const selection = window.getSelection();
    return { text: selection.toString(), anchor: selection.anchorOffset, head: selection.focusOffset,
      top: document.querySelector('.md-preview--milkdown').scrollTop };
  })).toEqual(before);
});

test('saving on blur before selectionchange preserves a backward Milkdown selection', async ({ page }) => {
  test.setTimeout(60000);
  await prepare(page, 'preview');
  const paragraph = page.locator('.milkdown-editor > p').first();
  await paragraph.click();
  const snapshot = await paragraph.evaluate(async (element) => {
    const { flushEditorSession } = await import('/src/services/editorSession.js');
    const text = element.firstChild;
    // 浏览器已更新选区，失焦触发的会话保存可能先于异步 selectionchange 事件。
    const selection = window.getSelection();
    selection.setBaseAndExtent(text, 8, text, 2);
    element.closest('.milkdown-editor').blur();
    flushEditorSession();
    const { anchor, head } = JSON.parse(localStorage.getItem('mokidown-session')).views['/a.md'].milkdown;
    return { text: selection.toString(), distance: head - anchor };
  });
  expect(snapshot).toEqual({ text: 'ragrap', distance: -6 });
  await page.reload();
  const editor = page.locator('.milkdown-editor');
  await expect(editor).toBeVisible();
  await editor.evaluate((element) => element.focus({ preventScroll: true }));
  await expect.poll(() => page.evaluate(() => {
    const selection = window.getSelection();
    return [selection.toString(), selection.anchorOffset, selection.focusOffset];
  })).toEqual(['ragrap', 8, 2]);
});

test('first launch opens the configured tour once and removes an untouched demo', async ({ page }) => {
  await installDesktopMocks(page, false, null, true);
  await page.goto('/');
  const tour = page.locator('.moki-tour');
  const setup = page.locator('.moki-setup');
  for (const step of ['language', 'appearance', 'preferences', 'launch']) {
    await expect(setup).toHaveAttribute('data-step', step, { timeout: 25000 });
    await expect(tour).toHaveCount(0);
    await setup.locator('.moki-setup__next').click();
  }
  await expect(tour).toHaveAttribute('data-step', 'writing', { timeout: 25000 });
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.locator('.milkdown-editor > h1')).toBeVisible({ timeout: 15000 });
  await tour.locator('.moki-tour__close').click();
  await expect(tour).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('mokidown:onboarding'))).toBe('skipped');
  await page.reload();
  await expect(page.locator('.moki-welcome')).toBeVisible();
  await expect(tour).toHaveCount(0);
  await page.getByRole('button', { name: /功能导览|Feature tour/ }).click();
  await expect(tour).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tour).toHaveCount(0);
  expect(await page.evaluate(async () =>
    (await import('/src/store/useEditorStore.js')).default.getState().tabs.length,
  )).toBe(0);
});

test('replaying the tour from About leaves the current workspace intact', async ({ page }) => {
  await installDesktopMocks(page);
  await page.addInitScript(() => {
    localStorage.setItem('mokidown-theme', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
  });
  await page.goto('/');
  const tour = page.locator('.moki-tour');
  await expect(page.locator('.moki-welcome')).toBeVisible({ timeout: 25000 });
  await expect(tour).toHaveCount(0);
  await page.keyboard.press('Control+Comma');
  await page.locator('.settings-nav').getByRole('button', { name: /^(关于|About)$/ }).click();
  await page.locator('.settings-about__meta .moki-ui-btn').click();
  await expect(tour).toBeVisible();
  await expect(tour.locator('.moki-sprite--dark')).toBeVisible({timeout: 15000});
  await page.keyboard.press('Escape');
  await expect(tour).toHaveCount(0);
  await expect(page.locator('.settings-about')).toBeVisible();
  await expect(page.locator('.settings-about__meta .moki-ui-btn')).toBeFocused();
});
