import { test, expect } from '@playwright/test';

/** 浏览器里没有 Tauri：装一份最小实现，让本地历史按真实路径列出记录。 */
function installHistory() {
  const now = Date.now();
  const entries = Array.from({ length: 12 }, (_, i) => ({
    timestamp: now - i * 3600_000,
    bytes: 1024 * (i + 1),
  }));
  let callbackId = 0;
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    /** 为桌面桥模拟事件回调的注册与编号。 */
    transformCallback: () => ++callbackId,
    /** 模拟桌面桥释放回调，避免依赖原生运行时。 */
    unregisterCallback() {},
    /** 处理该用例的宿主命令，以测试数据替代真实桌面服务。 */
    invoke: async (command) => {
      if (command === 'history_list') return entries;
      if (command === 'history_read') return 'older';
      if (command.startsWith('plugin:event|')) return 1;
      if (['list_language_plugins', 'get_cli_args', 'get_directory_contents'].includes(command))
        return [];
      if (command === 'get_refresh_credential') return null;
      if (command.includes('is_')) return false;
      return true;
    },
  };
}

/** 抽屉当前高度：收起时应当是 0。 */
const drawerHeight = (page) => page.evaluate(
  () => Math.round(document.querySelector('.timeline__body')?.getBoundingClientRect().height ?? -1),
);

test('local history docks at the sidebar bottom, starts collapsed, and pages at six rows', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(installHistory);
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    store.getState().openFile({ path: '/timeline.md', name: 'timeline.md', content: '# Hi\n' });
  });

  const timeline = page.locator('.timeline');
  await expect(timeline).toBeVisible({ timeout: 15000 });

  // 默认收起：抽屉高度为 0，内容对辅助技术隐藏（内容仍挂载，才能做高度过渡）。
  await expect(page.locator('.timeline__toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.timeline__body')).toHaveAttribute('aria-hidden', 'true');
  expect(await drawerHeight(page)).toBe(0);

  // 贴在侧边栏视图底部，宽度与视图一致（不随文件树内容变化）。
  const [timelineBox, viewBox] = await Promise.all([
    timeline.boundingBox(),
    page.locator('.sidebar__view').boundingBox(),
  ]);
  expect(Math.round(timelineBox.y + timelineBox.height)).toBe(Math.round(viewBox.y + viewBox.height));
  expect(Math.round(timelineBox.width)).toBe(Math.round(viewBox.width));

  // 展开：抽屉拉到 6 行高，第 7 条起滚动。
  await page.locator('.timeline__toggle').click();
  await expect(page.locator('.timeline__body')).toHaveAttribute('aria-hidden', 'false');
  await expect(page.locator('.timeline__item')).toHaveCount(12);
  await page.waitForTimeout(400);   // 等高度过渡走完
  const metrics = await page.evaluate(() => {
    const list = document.querySelector('.timeline__list');
    const item = document.querySelector('.timeline__item');
    return {
      listHeight: Math.round(list.getBoundingClientRect().height),
      rowHeight: Math.round(item.getBoundingClientRect().height),
      scrollable: list.scrollHeight > list.clientHeight,
    };
  });
  expect(metrics.listHeight).toBe(metrics.rowHeight * 6);
  expect(metrics.scrollable).toBe(true);

  // 收起后重新贴底。
  await page.locator('.timeline__toggle').click();
  const collapsedBox = await timeline.boundingBox();
  expect(Math.round(collapsedBox.y + collapsedBox.height)).toBe(Math.round(viewBox.y + viewBox.height));
});

test('the Changes tab and slider stay mounted while a different folder is checked', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible();
  await page.evaluate(installHistory);
  await page.evaluate(async () => {
    const { default: files } = await import('/src/store/useFileStore.js');
    const { default: editor } = await import('/src/store/useEditorStore.js');
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.pendingGit = {};
    /** 拦截当前场景涉及的原生命令，对未接管的请求沿用已有模拟。 */
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === 'git_workspace_available') {
        if (args.directory === '/repo') return true;
        return new Promise((resolve) => { window.pendingGit[args.directory] = resolve; });
      }
      if (command === 'git_workspace_status') return { repository: null };
      return invoke(command, args);
    };
    /** 模拟切换工作区根目录。 */
    window.switchFolder = (directory) => {
      files.getState().setCurrentDir(directory);
      editor.getState().openFile({ path: `${directory}/file.txt`, name: 'file.txt', content: 'file' });
    };
    window.switchFolder('/repo');
  });
  const changes = page.getByRole('tab', { name: /^(Changes|变动)$/ });
  await changes.click();
  await expect(changes).toHaveAttribute('aria-selected', 'true');
  await changes.evaluate((element) => {
    window.changesTab = element;
    window.changesSlider = document.querySelector('.sidebar__tab-slider');
  });
  await page.evaluate(() => window.switchFolder('/repo/child'));
  await page.waitForFunction(() => window.pendingGit['/repo/child']);
  await expect(changes).toHaveAttribute('aria-selected', 'true');
  expect(await changes.evaluate((element) =>
    window.changesTab === element && window.changesSlider === document.querySelector('.sidebar__tab-slider'),
  )).toBe(true);
  await page.evaluate(() => {
    window.switchFolder('/repo/second');
    window.pendingGit['/repo/child'](false);
  });
  await page.waitForFunction(() => window.pendingGit['/repo/second']);
  await expect(changes).toHaveAttribute('aria-selected', 'true');
  await page.evaluate(() => window.pendingGit['/repo/second'](true));
  await expect(changes).toHaveAttribute('aria-selected', 'true');
  await page.evaluate(() => window.switchFolder('/elsewhere'));
  await page.waitForFunction(() => window.pendingGit['/elsewhere']);
  await expect(changes).toHaveAttribute('aria-selected', 'true');
  await page.evaluate(() => window.pendingGit['/elsewhere'](false));
  await expect(changes).toHaveCount(0);
});

test('Git, local history and plugin lists animate into view and expand to their actual height', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible();
  await page.evaluate(installHistory);
  await page.evaluate(async () => {
    const { default: editor } = await import('/src/store/useEditorStore.js');
    const { default: plugins } = await import('/src/store/usePluginContributions.js');
    const invoke = window.__TAURI_INTERNALS__.invoke;
    /** 拦截当前场景涉及的原生命令，对未接管的请求沿用已有模拟。 */
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === 'git_file_history') {
        return { revisions: [{ hash: '123456789', subject: 'Test revision', time: new Date().toISOString() }] };
      }
      return invoke(command, args);
    };
    window.timelineEntrances = [];
    document.addEventListener('animationstart', (event) => {
      if (event.animationName === 'timeline-appear') {
        window.timelineEntrances.push(event.target.querySelector('.timeline__label').textContent);
      }
    });
    const path = '/repo/history.txt';
    editor.getState().openFile({ path, name: 'history.txt', content: 'sample' });
    /** 注入指定数量的本地历史版本记录。 */
    window.injectVersions = (count) => plugins.getState().setVersionSource('demo', {
      path, title: 'Plugin versions',
      items: Array.from({ length: count }, (_, id) => ({ id: String(id), label: `Version ${id}` })),
    });
    window.injectVersions(1);
  });
  const git = page.locator('.timeline--git');
  const local = page.locator('.timeline:not([aria-label], .timeline--git)');
  const plugin = page.getByRole('region', { name: 'Plugin versions' });
  /** 测量侧栏历史区域的可见高度。 */
  const height = (panel) => panel.locator('.timeline__body').evaluate((element) => element.offsetHeight);
  await expect.poll(() => page.evaluate(() => window.timelineEntrances.length)).toBe(3);
  for (const [panel, rows] of [[git, 1], [local, 6], [plugin, 1]]) {
    expect(await height(panel)).toBe(0);
    const arrow = panel.locator('.timeline__toggle svg');
    await expect(arrow).toHaveAttribute('data-moki-expanded', 'false');
    await panel.locator('.timeline__toggle').click();
    await expect(arrow).toHaveAttribute('data-moki-expanded', 'true');
    await expect(arrow).toHaveCSS('transition-duration', '0.16s');
    await expect(panel.locator('.timeline__body')).toHaveCSS('transition-property', 'height');
    await expect.poll(() => height(panel)).toBe(rows * 27);
  }
  await page.evaluate(() => window.injectVersions(3));
  await expect.poll(() => height(plugin)).toBe(3 * 27);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(plugin.locator('.timeline__body')).toHaveCSS('transition-duration', '0s');
  await expect(plugin.locator('.timeline__toggle svg')).toHaveCSS('transition-duration', '0s');
});
