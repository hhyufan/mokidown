import { expect, test } from '@playwright/test';

test('新建按钮带目录偏好菜单时也在相邻标签右侧垂直居中', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    const { default: files } = await import('/src/store/useFileStore.js');
    const { default: editor } = await import('/src/store/useEditorStore.js');
    files.setState({ currentDir: '/workspace' });
    editor.getState().createUntitledTab({ name: 'draft.md', content: '' });
  });
  const button = page.locator('.tabbar__tabs .folder-file-defaults-trigger .tabbar__new-tab');
  const tab = page.locator('.tabbar__tab--active');
  for (const width of [1440, 740]) {
    await page.setViewportSize({ width, height: 780 });
    await button.hover();
    await expect(button).toHaveCSS('opacity', '1');
    const box = await tab.boundingBox();
    for (const part of [button, button.locator('svg')]) {
      const bounds = await part.boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(box.x + box.width);
      expect(bounds.y + bounds.height / 2).toBeCloseTo(box.y + box.height / 2);
    }
  }
});

test('resizing a crowded tab strip keeps its active tab visible', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 800 });
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 40000 });
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    for (let i = 0; i < 12; i++) {
      const name = `Working document ${i + 1}.txt`;
      store.getState().openFile({ path: `/tmp/${name}`, name, content: String(i) });
    }
  });
  const active = page.locator('.tabbar__tab--active');
  /** 判断拖入目标是否显示在标签栏中。 */
  const visible = () =>
    active.evaluate((tab) => {
      const box = tab.getBoundingClientRect();
      const strip = tab.parentElement.getBoundingClientRect();
      return box.left >= strip.left - 1 && box.right <= strip.right + 1;
    });
  await expect.poll(visible).toBe(true);
  await page.setViewportSize({ width: 920, height: 700 });
  await expect.poll(visible).toBe(true);
});

test('menu, keyboard and close button use the same exit animation', async ({ page }) => {
  test.setTimeout(60000);
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    window.tabExits = [];
    /** 截获标签动画参数并沿用浏览器原生动画。 */
    Element.prototype.animate = function (frames, options) {
      if (this.classList.contains('tabbar__tab-exit')) {
        window.tabExits.push({ name: this.textContent, frames, options });
      }
      return animate.call(this, frames, options);
    };
  });
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    for (const name of ['menu.txt', 'button.md', 'key.txt']) {
      store.getState().openFile({ path: '/' + name, name, content: 'Text' });
    }
  });
  const tabs = page.locator('.tabbar [data-tab-id]');
  const buttonTab = tabs.filter({ hasText: 'button.md' });
  const keyTab = tabs.filter({ hasText: 'key.txt' });
  await expect(buttonTab).toBeVisible();
  await buttonTab.click();
  // Markdown 和纯文本的工具按钮及侧栏宽度不同，标签区应恰好占满左右按钮组之间的空间。
  const strip = page.locator('.tabbar__tabs');
  /** 获取拖入前后标签栏各元素的布局信息。 */
  const stripLayout = () =>
    strip.evaluate((el) => {
      const [left, right] = el.closest('.tabbar').querySelectorAll('.tabbar__actions');
      const box = el.getBoundingClientRect();
      return {
        start: box.left - left.getBoundingClientRect().right,
        end: right.getBoundingClientRect().left - box.right,
        widths: Array.from(
          el.querySelectorAll('[data-tab-id]'),
          (tab) => tab.getBoundingClientRect().width,
        ),
      };
    });
  const layout = await stripLayout();
  expect(layout).toMatchObject({ start: 0, end: 0 });
  await keyTab.click();
  expect(await stripLayout()).toEqual(layout);

  await tabs.filter({ hasText: 'menu.txt' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Close current|关闭当前/i }).click();
  await expect(tabs).toHaveCount(2);
  await buttonTab.locator('.tabbar__tab-close').click();
  await expect(tabs).toHaveCount(1);
  await page.keyboard.press('Control+F4');
  await expect(tabs).toHaveCount(0);

  const exits = await page.evaluate(() => window.tabExits);
  expect(exits.map(({ name }) => name)).toEqual(['menu.txt', 'button.md', 'key.txt']);
  expect(exits[0].frames).toEqual(exits[1].frames);
  expect(exits[1].frames).toEqual(exits[2].frames);
  expect(exits[0].options).toEqual(exits[2].options);
  await expect(page.locator('.tabbar__tab-exit')).toHaveCount(0);
});

test('the new-tab menu closes tabs and asks before discarding a dirty document', async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    store.getState().createUntitledTab({ name: 'draft.txt', content: 'Draft' });
    store.getState().openFile({ path: '/clean.txt', name: 'clean.txt', content: 'Clean' });
  });
  const sheet = page.locator('.tabbar__new-tab');
  const tabs = page.locator('.tabbar [data-tab-id]');
  await sheet.click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Close all|关闭所有/i }).click();
  const prompt = page.getByRole('dialog');
  await expect(prompt.getByText('draft.txt')).toBeVisible();
  await expect(tabs).toHaveCount(2);
  await prompt.getByRole('button', { name: /Don.t save|不保存/i }).click();
  await expect(tabs).toHaveCount(0);
});

test('browser file drop draws an editor outline and opens the text in a new tab', async ({
  page,
}) => {
  test.setTimeout(60000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  const editor = page.locator('.editor-content');
  await expect(editor.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['From drop'], 'example.txt', { type: 'text/plain' }));
    return transfer;
  });
  const bounds = await editor.boundingBox();
  const position = { clientX: bounds.x + 32, clientY: bounds.y + 40, dataTransfer };
  await editor.dispatchEvent('dragover', position);
  await expect(page.locator('.drag-overlay--editor')).toBeVisible();
  await editor.dispatchEvent('drop', position);
  await expect(page.locator('.drag-overlay')).toHaveCount(0);
  await expect(page.locator('.tabbar')).toContainText('example.txt');
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { default: store } = await import('/src/store/useEditorStore.js');
        return store.getState().getTabContent(store.getState().activeTabId);
      }),
    )
    .toBe('From drop');
  expect(errors.filter((message) => /isDragOver|FileDropConflict/.test(message))).toEqual([]);
});

test('Windows starts tracking an explorer row inside the app and routes local drops to the destination folder', async ({
  page,
}) => {
  test.setTimeout(60000);
  const source = 'C:/project/example.txt';
  const directory = 'C:/project/folder';
  await page.addInitScript(() => {
    let next = 0;
    const callbacks = new Map();
    const listeners = new Map();
    window.fileDragCalls = [];
    /** 模拟宿主向应用派发文件拖放事件。 */
    window.sendNativeDragEvent = (event, payload) => listeners.get(event)?.({ event, payload });
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      /** 接收原生事件解绑请求，避免测试访问真实窗口。 */
      unregisterListener() {},
    };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      /** 为桌面桥模拟事件回调的注册与编号。 */
      transformCallback: (callback) => {
        callbacks.set(++next, callback);
        return next;
      },
      /** 模拟桌面桥释放回调，避免依赖原生运行时。 */
      unregisterCallback: (id) => callbacks.delete(id),
      /** 处理该用例的宿主命令，以测试数据替代真实桌面服务。 */
      invoke: async (command, args = {}) => {
        if (command === 'plugin:event|listen') {
          listeners.set(args.event, callbacks.get(args.handler));
          return ++next;
        }
        if (command === 'transfer_dropped_entry') {
          window.fileDragCalls.push({ command, ...args });
          return args.name
            ? { status: 'unchanged' }
            : { status: 'conflict', path: args.directory + '/example.txt' };
        }
        if (command === 'begin_reader_tab_detach_watch') {
          window.fileDragCalls.push({ command, ...args });
          return false;
        }
        if (command.startsWith('is_')) return false;
        if (['reader_bootstrap', 'read_recovery_snapshot'].includes(command)) return null;
        if (
          ['get_cli_args', 'list_language_plugins', 'history_list', 'read_runtime_logs'].includes(
            command,
          )
        )
          return [];
        return true;
      },
    };
  });
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(
    ({ source, directory }) => {
      const fixture = document.createElement('section');
      fixture.className = 'file-tree';
      fixture.style.cssText = 'position:fixed;z-index:100;left:70px;top:160px;width:150px';
      fixture.innerHTML =
        '<div id="drag-test-source" style="height:32px">example.txt</div><div id="drag-test-target" style="height:32px">folder</div>';
      fixture.firstChild.dataset.readerPath = source;
      fixture.lastChild.dataset.dropDirectory = directory;
      document.body.append(fixture);
    },
    { source, directory },
  );
  const from = await page.locator('#drag-test-source').boundingBox();
  const to = await page.locator('#drag-test-target').boundingBox();
  await page.mouse.move(from.x + 25, from.y + 12);
  await page.mouse.down();
  await page.mouse.move(to.x + 25, to.y + 12, { steps: 6 });
  await expect
    .poll(() => page.evaluate(() => window.fileDragCalls[0]))
    .toMatchObject({
      command: 'begin_reader_tab_detach_watch',
      document: { path: source, keepSource: true },
      shellDrop: true,
      preview: {
        token: expect.any(String),
        name: 'example.txt',
        markup: expect.stringContaining('example.txt'),
      },
    });
  await expect(page.locator('.drag-overlay--explorer')).toBeVisible();
  await page.mouse.up();
  const conflict = page.getByRole('dialog');
  const name = conflict.getByRole('textbox');
  const keepBoth = conflict.getByRole('button', { name: /Keep Both|保留两份/ });
  await expect(name).toHaveValue('example (2).txt');
  await name.fill('bad/name.txt');
  await expect(keepBoth).toBeDisabled();
  await name.fill('example (2).txt');
  await expect(keepBoth).toBeEnabled();
  await keepBoth.click();
  await expect
    .poll(() => page.evaluate(() => window.fileDragCalls.slice(1)))
    .toEqual([
      { command: 'transfer_dropped_entry', source, directory, name: null, effect: null },
      {
        command: 'transfer_dropped_entry',
        source,
        directory,
        name: 'example (2).txt',
        effect: null,
      },
    ]);
  await expect(page.locator('.drag-overlay')).toHaveCount(0);

  await page.evaluate(
    ({ x, y }) => {
      const position = { x: x * devicePixelRatio, y: y * devicePixelRatio };
      window.sendNativeDragEvent('tauri://drag-enter', { position });
    },
    { x: to.x + 25, y: to.y + 12 },
  );
  await expect(page.locator('.drag-overlay--explorer')).toBeVisible();
  await page.evaluate(
    ({ x, y }) => {
      const position = { x: x * devicePixelRatio, y: y * devicePixelRatio };
      window.sendNativeDragEvent('tauri://drag-drop', { position, paths: ['D:/example.txt'] });
    },
    { x: to.x + 25, y: to.y + 12 },
  );
  await expect(name).toHaveValue('example (2).txt');
  await conflict.getByRole('button', { name: /Skip|跳过/ }).click();
  await expect(conflict).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.fileDragCalls.at(-1)))
    .toMatchObject({
      command: 'transfer_dropped_entry',
      source: 'D:/example.txt',
      directory,
    });
});
