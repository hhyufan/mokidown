import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';

/** 用本地存储模拟文件和崩溃恢复快照，供刷新前后共享。 */
function installDisk() {
  const key = 'trial-save-disk';
  let callbackId = 0;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    /** 接受测试窗口销毁时的事件解绑请求。 */
    unregisterListener() {},
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    /** 为浏览器模拟的桌面回调分配唯一编号。 */
    transformCallback: () => ++callbackId,
    /** 忽略浏览器测试中没有原生资源的回调释放请求。 */
    unregisterCallback() {},
    /** 将读写和恢复命令路由到测试磁盘，隔离真实文件。 */
    invoke: async (command, args = {}) => {
      if (command === 'read_file_content') return { success: true, content: localStorage.getItem(key) || '', encoding: 'UTF-8' };
      if (command === 'save_file') {
        if (args.filePath === '/locked.log') {
          localStorage.setItem('locked-write', 'attempted');
          return { success: false, message: 'Permission denied' };
        }
        localStorage.setItem(key, args.content);
        return { success: true, file_path: args.filePath };
      }
      if (command === 'read_recovery_snapshot') return JSON.parse(localStorage.getItem('trial-recovery') || 'null');
      if (command === 'write_recovery_snapshot') { localStorage.setItem('trial-recovery', JSON.stringify(args.snapshot)); return; }
      if (command === 'clear_recovery_snapshot') { localStorage.removeItem('trial-recovery'); return; }
      if (['history_list', 'list_language_plugins', 'get_cli_args', 'get_directory_contents', 'reader_editor_handover'].includes(command)) return [];
      if (command === 'get_refresh_credential' || command === 'reader_bootstrap') return null;
      if (command.startsWith('plugin:event|')) return 1;
      if (command.includes('is_')) return false;
      return true;
    },
  };
}

test('只查看混合换行的只读日志，收回缓冲和关闭都不应写入磁盘', async ({ page }) => {
  const content = '[INFO] start\r\n[DEBUG] progress\r42%\r\n[INFO] done\r\n';
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(installDisk);
  await page.evaluate(async (content) => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('autoSave', true);
    localStorage.setItem('trial-save-disk', content);
    store.getState().openFile({ path: '/locked.log', name: 'locked.log', content });
  }, content);
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('progress');
  const current = await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { flushEditorBuffers, getBuffer } = await import('/src/utils/editorBuffer.js');
    flushEditorBuffers();
    return { content: getBuffer('/locked.log'), modified: !!store.getState().getActiveTab().modified };
  });
  expect(current).toEqual({ content, modified: false });
  await page.keyboard.press('Control+F4');
  await expect(page.locator('.editor-content__welcome')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('locked-write'))).toBeNull();
});

test('编辑只读日志后可在保存失败的确认框中放弃并关闭', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(installDisk);
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('autoSave', true);
    localStorage.setItem('trial-save-disk', 'original');
    store.getState().openFile({ path: '/locked.log', name: 'locked.log', content: 'original' });
  });
  await page.locator('.monaco-editor textarea').first().focus();
  await page.keyboard.insertText('changed');
  await page.keyboard.press('Control+F4');
  await expect(page.locator('.unsaved-modal [role="alert"]')).toContainText('locked.log');
  await page.locator('.unsaved-modal__discard').click();
  await expect(page.locator('.editor-content__welcome')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('trial-save-disk'))).toBe('original');
});

for (const mode of ['edit', 'preview']) {
  test(`${mode} 自动保存尚未触发就关闭时，先写入刚输入的最后一段`, async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
    await page.evaluate(installDisk);
    await page.evaluate(async (viewMode) => {
      const { default: store } = await import('/src/store/useEditorStore.js');
      const { default: config } = await import('/src/store/useConfigStore.js');
      config.getState().setConfig('autoSave', true);
      localStorage.setItem('trial-save-disk', 'base\n');
      store.getState().openFile({ path: '/closing.md', name: 'closing.md', content: 'base\n' });
      store.getState().setViewMode(viewMode);
    }, mode);
    if (mode === 'edit') {
      const input = page.locator('.monaco-editor textarea').first();
      await expect(input).toBeVisible();
      await input.focus();
      await page.keyboard.press('Control+End');
    } else {
      await page.locator('.milkdown-editor > p').click();
      await page.keyboard.press('End');
    }
    await page.keyboard.insertText('关闭前最后一笔');
    await page.keyboard.press('Control+F4');
    await expect(page.locator('.editor-content__welcome')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('trial-save-disk'))).toContain('关闭前最后一笔');
  });

  test(`startup recovery replaces an already mounted ${mode} editor without writing to disk`, async ({ page }) => {
    test.setTimeout(60000);
    const path = '/startup-recovery.md';
    const name = 'startup-recovery.md';
    const disk = 'On disk\n';
    const draft = 'Recovered unsaved text\n';
    /** 按正文计算快照校验值，复现启动恢复时的磁盘核对。 */
    const hash = (text) => createHash('sha256').update(text).digest('hex');
    await page.goto('/');
    await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
    await page.addInitScript(({ path, name, disk, mode, snapshot }) => {
      localStorage.setItem('trial-save-disk', disk);
      localStorage.setItem('trial-recovery', JSON.stringify(snapshot));
      localStorage.setItem('mokidown-session', JSON.stringify({ version: 1, activeTabId: path,
        tabs: [{ id: path, name, path, ext: 'md' }] }));
      localStorage.setItem('mokidown-editor', JSON.stringify({ version: 0, state: { viewMode: mode } }));
    }, { path, name, disk, mode, snapshot: { activeTabId: path, tabs: [
      { recoveryId: path, tabId: path, path, name, content: draft, lastSavedHash: hash(disk), recoveryHash: hash(draft) },
    ] } });
    await page.addInitScript(installDisk);
    await page.reload();
    const recovery = page.locator('[data-recovery-tab]').filter({ hasText: name });
    const review = page.locator('.editor-content__history-diff');
    const text = page.locator(mode === 'preview'
      ? '.editor-content__workspace .milkdown-editor' : '.editor-content__workspace .monaco-editor .view-lines');
    // 启动恢复会选中独立比较标签，先切回源文件确认编辑器仍展示磁盘内容。
    await expect(recovery).toHaveClass(/tabbar__tab--active/, { timeout: 30000 });
    await expect(review.locator('.history-diff__title')).toHaveText(/恢复未保存内容|Restore unsaved content/);
    await page.locator('.tabbar__tab:not([data-recovery-tab])').filter({ hasText: name }).click();
    await expect(text).toContainText(disk.trim(), { timeout: 20000 });
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('trial-recovery'))?.tabs[0]?.content)).toBe(draft);
    await recovery.click();
    await review.getByRole('button', { name: /恢复草稿|Restore draft/ }).click();
    await expect(recovery).toHaveCount(0);
    await expect(review).toBeHidden();
    await expect(text).toContainText(draft.trim());
    await expect(text).not.toContainText(disk.trim());
    await expect(page.locator('.tabbar__tab')).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('trial-recovery'))?.tabs[0]?.content)).toBe(draft);
    expect(await page.evaluate(() => localStorage.getItem('trial-save-disk'))).toBe(disk);
  });
}

for (const mode of ['edit', 'preview']) {
  test(`${mode} saves the latest typed text, clears the dot, and reopens without recovery conflict`, async ({ page }) => {
    test.setTimeout(60000);
    await page.goto('/');
    await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
    await page.evaluate(installDisk);
    await page.evaluate(async (viewMode) => {
      const { default: store } = await import('/src/store/useEditorStore.js');
      const { default: config } = await import('/src/store/useConfigStore.js');
      const { default: i18n } = await import('/src/i18n/index.js');
      await i18n.changeLanguage('en');
      config.getState().setConfig('autoSave', false);
      localStorage.setItem('trial-save-disk', 'base\n');
      store.getState().openFile({ path: '/consistency.md', name: 'consistency.md', content: 'base\n' });
      store.getState().setViewMode(viewMode);
    }, mode);
    if (mode === 'edit') {
      const input = page.locator('.monaco-editor textarea').first();
      await expect(input).toBeVisible(); await input.focus();
      await page.keyboard.press('Control+End');
    } else {
      await page.locator('.milkdown-editor > p').click();
      await page.keyboard.press('End');
    }
    await page.keyboard.insertText('最后输入的中文');
    // Save immediately, before Milkdown's 200 ms publication timer can run.
    await page.keyboard.press('Control+s');
    await expect.poll(() => page.evaluate(() => localStorage.getItem('trial-save-disk'))).toContain('最后输入的中文');
    await expect(page.locator('.tabbar__tab-dot')).toHaveCount(0);
    await page.waitForTimeout(650);
    await expect(page.locator('.tabbar__tab-dot')).toHaveCount(0);
    await page.evaluate(async () => {
      const { default: store } = await import('/src/store/useEditorStore.js');
      const { getBuffer } = await import('/src/utils/editorBuffer.js');
      const tab = store.getState().tabs[0];
      if (tab.modified || tab.content !== getBuffer(tab.id) || tab.content !== localStorage.getItem('trial-save-disk')) throw new Error('Saved state disagrees with disk');
      const { flushRecoverySnapshot } = await import('/src/services/recoveryService.js');
      const { flushEditorSession } = await import('/src/services/editorSession.js');
      await flushRecoverySnapshot(); flushEditorSession();
    });
    expect(await page.evaluate(() => localStorage.getItem('trial-recovery'))).toBeNull();
    await page.addInitScript(installDisk);
    await page.reload();
    await expect(page.locator(mode === 'edit' ? '.monaco-editor .view-lines' : '.milkdown-editor')).toContainText('最后输入的中文');
    await expect(page.locator('.tabbar__tab-dot')).toHaveCount(0);
    await expect(page.getByText('恢复未保存内容', { exact: true })).toHaveCount(0);
    await expect(page.getByText('磁盘文件也已变化', { exact: true })).toHaveCount(0);
  });
}

for (const first of ['edit', 'preview']) {
  test(`undo and redo follow the document across modes starting in ${first}`, async ({ page }) => {
    await page.goto('/');
    test.setTimeout(60000);
    await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
    await page.evaluate(installDisk);
    await page.evaluate(async () => {
      const { default: store } = await import('/src/store/useEditorStore.js');
      const { default: config } = await import('/src/store/useConfigStore.js');
      config.getState().setConfig('autoSave', false);
      localStorage.setItem('trial-save-disk', 'base');
      store.getState().openFile({ path: '/history.md', name: 'history.md', content: 'base' });
    });
    /** 切换编辑模式并使输入落到当前编辑器。 */
    const focusMode = async (mode) => {
      await page.evaluate(async (mode) => {
        (await import('/src/store/useEditorStore.js')).default.getState().setViewMode(mode);
      }, mode);
      if (mode === 'edit') {
        const input = page.locator('.monaco-editor textarea').first();
        await expect(input).toBeVisible({ timeout: 15000 });
        await input.focus();
        await page.keyboard.press('Control+Home');
        await page.keyboard.press('End');
        return page.locator('.monaco-editor .view-lines');
      }
      const prose = page.locator('.milkdown-editor > p');
      await prose.click();
      await page.keyboard.press('End');
      return prose;
    };
    const second = first === 'edit' ? 'preview' : 'edit';
    await focusMode(first);
    await page.keyboard.type(' first');
    let body = await focusMode(second);
    await expect(body).toContainText('base first');
    await page.keyboard.type(' second');
    await expect(body).toContainText('base first second');
    await page.keyboard.press('Control+z');
    await expect(body).toContainText('base first');
    await expect(body).not.toContainText('second');
    await page.keyboard.press('Control+z');
    await expect(body).toContainText('base');
    await expect(body).not.toContainText('first');
    body = await focusMode(first);
    await page.keyboard.press('Control+y');
    await expect(body).toContainText('base first');
    await page.keyboard.press('Control+Shift+z');
    await expect(body).toContainText('base first second');
    await page.keyboard.press('Control+z');
    // 跨模式撤销会重新发布文档，等待内容和选区一起恢复后再移动光标。
    await expect(body).toContainText('base first');
    await expect(body).not.toContainText('second');
    await page.keyboard.press('End');
    await page.keyboard.type(' branch');
    body = await focusMode(second);
    await page.keyboard.press('Control+y');
    await expect(body).toContainText('base first branch');
    await expect(body).not.toContainText('second');
  });
}

test('focus catches a missed disk event and using disk content refreshes the live Markdown document', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(installDisk);
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    const { default: i18n } = await import('/src/i18n/index.js');
    await i18n.changeLanguage('en');
    config.getState().setConfig('autoSave', false);
    localStorage.setItem('trial-save-disk', 'base\n');
    store.getState().openFile({ path: '/conflict.md', name: 'conflict.md', content: 'base\n' });
    store.getState().setViewMode('preview');
  });
  const prose = page.locator('.milkdown-editor > p');
  await expect(prose).toHaveText('base');
  /** 修改模拟磁盘上的文件以触发外部变更检查。 */
  const changeOnDisk = (text, focus = true) => page.evaluate(({ text, focus }) => {
    localStorage.setItem('trial-save-disk', `${text}\n`);
    if (focus) window.dispatchEvent(new Event('focus'));
  }, { text, focus });
  await changeOnDisk('quiet reload');
  await expect(prose).toHaveText('quiet reload');
  await expect(page.locator('.external-file-notice')).toHaveCount(0);

  await prose.click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' with local edits');
  await changeOnDisk('reviewed version');
  await page.getByRole('button', { name: 'Review changes' }).click();
  const dialog = page.getByRole('dialog', { name: 'File changed outside the editor' });
  await expect(dialog.locator('.editor.modified .view-lines')).toContainText('reviewed version');
  await page.evaluate(() => document.body.classList.add('moki-has-background'));
  for (const selector of ['.conflict-dialog__pane-labels', '.monaco-editor-background', '.moki-ui-modal-footer', '.moki-ui-btn-default']) {
    const alpha = await dialog.locator(selector).first().evaluate((element) => {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      context.fillStyle = getComputedStyle(element).backgroundColor;
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[3];
    });
    expect(alpha).toBeLessThan(255);
  }
  await changeOnDisk('latest disk version', false);
  await dialog.getByRole('button', { name: 'Use disk content' }).click();
  await expect(prose).toHaveText('latest disk version');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.tabbar__tab-dot')).toHaveCount(0);
});

/** 只在第一次启动放入快照，后续刷新完全依赖应用实际写回的内容。 */
async function bootRecoveryWorkspace(page, tabs, sessionTabs = [], disk = 'base') {
  await page.addInitScript(installDisk);
  await page.addInitScript(({ tabs, sessionTabs, disk }) => {
    if (localStorage.getItem('recovery-seeded')) return;
    localStorage.setItem('recovery-seeded', '1');
    localStorage.setItem('trial-save-disk', disk);
    localStorage.setItem('trial-recovery', JSON.stringify({ schemaVersion: 1, tabs }));
    localStorage.setItem('mokidown-session', JSON.stringify({ version: 1, activeTabId: sessionTabs[0]?.id, tabs: sessionTabs }));
  }, { tabs, sessionTabs, disk });
  await page.goto('/');
}

test('点标签叉号只移除该恢复草稿，重启后只显示其余未处理的对比', async ({ page }) => {
  test.setTimeout(60000);
  await bootRecoveryWorkspace(page, ['one', 'two', 'three'].map((id) => ({
    recoveryId: id, tabId: id, name: id + '.md', path: '', content: 'draft ' + id,
  })));
  const reviews = page.locator('[data-recovery-tab]');
  await expect(reviews).toHaveCount(3, { timeout: 30000 });
  for (const name of ['three.md', 'one.md']) {
    const tab = reviews.filter({ hasText: name });
    await tab.hover();
    await tab.locator('.tabbar__tab-close').click();
    await expect(tab).toHaveCount(0);
  }
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('trial-recovery')).tabs.map((draft) => draft.recoveryId))).toEqual(['two']);
  await page.reload();
  await expect(reviews).toHaveCount(1, { timeout: 30000 });
  await expect(reviews).toContainText('two.md');
  await page.keyboard.press('Control+F4');
  await expect(reviews).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('trial-recovery'))).toBeNull();
  await page.reload();
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await expect(reviews).toHaveCount(0);
});

test('意外退出后同一会话接续自动保存，未命名稿回到原标签并且不另写文件', async ({ page }) => {
  test.setTimeout(60000);
  const path = '/pending.md';
  const files = [{ id: 'untitled-1', name: 'untitled.md', path: '' }, { id: path, name: 'pending.md', path }];
  const drafts = files.map(({ id, name, path }) => ({
    tabId: id, recoveryId: id, name, path, autoSave: true, content: '内容 ' + name,
    lastSavedHash: createHash('sha256').update(path ? 'base' : '').digest('hex'),
    recoveryHash: createHash('sha256').update('内容 ' + name).digest('hex'),
  }));
  await bootRecoveryWorkspace(page, drafts, files);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('trial-save-disk')), { timeout: 30000 }).toBe('内容 pending.md');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('trial-recovery'))?.tabs.map((draft) => draft.content))).toEqual(['内容 untitled.md']);
  await expect(page.locator('.tabbar__tab')).toHaveCount(2);
  await expect(page.locator('[data-recovery-tab]')).toHaveCount(0);
  const active = page.locator('.tabbar__tab--active');
  await expect(active).toContainText('untitled.md');
  await expect(page.locator('.editor-content__workspace')).toContainText('内容 untitled.md');
  await page.reload();
  await expect(page.locator('.editor-content__workspace')).toContainText('内容 untitled.md', { timeout: 30000 });
  await expect(page.locator('[data-recovery-tab]')).toHaveCount(0);
});

test('恢复页校订经过重启后仍保留，确认时移交最新文字，未确认不写磁盘', async ({ page }) => {
  test.setTimeout(60000);
  const path = '/review.md';
  await bootRecoveryWorkspace(page, [{
    tabId: path, recoveryId: path, name: 'review.md', path, content: 'Recovered',
    recoveryHash: createHash('sha256').update('Recovered').digest('hex'),
  }], [{ id: path, name: 'review.md', path }]);
  const pane = page.locator('.history-markdown-draft__pane[data-side="modified"] .ProseMirror');
  await expect(pane).toBeVisible({ timeout: 25000 });
  await pane.locator('p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' with revision');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('trial-recovery')).tabs[0].content.trim())).toBe('Recovered with revision');
  await page.reload();
  await expect(pane).toContainText('Recovered with revision', { timeout: 20000 });
  expect(await page.evaluate(() => localStorage.getItem('trial-save-disk'))).toBe('base');
  await pane.locator('p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('!');
  await page.getByRole('button', { name: /恢复草稿|Restore draft/ }).click();
  await expect(page.locator('[data-recovery-tab]')).toHaveCount(0);
  await expect(page.locator('.editor-content__workspace')).toContainText('Recovered with revision!');
});
