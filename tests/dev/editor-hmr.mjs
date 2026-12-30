import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

// 通过独立服务器发出真实 HMR 消息。仅使用合成的未命名草稿，不改动工程源码或已有会话。
const port = 15495;
const server = await createServer({
  cacheDir: 'node_modules/.vite-editor-hmr',
  logLevel: 'error',
  server: { port, host: '127.0.0.1', strictPort: true, hmr: { port }, open: false },
  plugins: [
    {
      name: 'observe-editor-hmr',
      transformIndexHtml: {
        order: 'pre',
        /** 处理开发环境的热更新验证请求。 */
        handler() {
          return [
            {
              tag: 'script',
              attrs: { type: 'module' },
              children: `
              window.completedUpdates = 0;
              import.meta.hot.on('vite:afterUpdate', () => { window.completedUpdates++; });
            `,
            },
          ];
        },
      },
    },
  ],
});
const targets = [
  'src/components/layout/tab-bar/TabBar.jsx',
  'src/store/useEditorStore.js',
  'src/utils/editorBuffer.js',
  'src/utils/editorBufferCore.js',
  'src/store/useEditorStore.js',
];

let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'msedge' });
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1240, height: 860 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(60000);
  await page.goto('http://127.0.0.1:' + port);
  await page.locator('.editor-content__welcome').waitFor();
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('autoSave', false);
    store
      .getState()
      .openImageTab('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', 'first.svg');
    window.firstImageId = store.getState().activeTabId;
    window.previousEditorAction = store.getState().openImageTab;
    store.getState().createUntitledTab({ name: 'other.md', content: '# Background' });
    store.getState().createUntitledTab({ name: 'active.md', content: '# Active' });
    store.getState().setViewMode('edit');
    window.originalEditorStore = store;
  });

  const lines = page.locator('.editor-content__workspace .monaco-editor .view-lines').first();
  await lines.waitFor();
  const origin = await page.evaluate(() => performance.timeOrigin);
  let expected = '# Active';
  for (const [index, target] of targets.entries()) {
    const token = ' change' + index;
    expected += token;
    await page.locator('.monaco-editor textarea').first().focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(token);
    await page.waitForFunction(
      (value) => document.querySelector('.monaco-editor .view-lines')?.textContent.includes(value),
      token.trim(),
    );
    const count = await page.evaluate(() => window.completedUpdates);
    const module = await server.moduleGraph.getModuleByUrl('/' + target);
    assert(module, '没有加载待更新模块 ' + target);
    await server.reloadModule(module);
    await page.waitForFunction(
      ({ origin, count }) => performance.timeOrigin !== origin || window.completedUpdates > count,
      { origin, count },
    );
    assert.equal(
      await page.evaluate(() => performance.timeOrigin),
      origin,
      target + ' 触发了整页刷新',
    );

    await lines.waitFor();
    const active = page.locator('.tabbar__tab--active');
    await active.waitFor();
    assert.match(await active.innerText(), /active\.md/);
    assert.equal(await page.locator('.editor-content__welcome').count(), 0);
    const model = await page.evaluate(() => {
      const store = window.originalEditorStore;
      const state = store.getState();
      const changedAction = state.openImageTab !== window.previousEditorAction;
      window.previousEditorAction = state.openImageTab;
      return {
        changedAction,
        active: state.getActiveTab()?.name,
        texts: state.tabs.filter((tab) => !tab.image).map((tab) => state.getTabContent(tab.id)),
      };
    });
    assert.deepEqual(model, {
      changedAction: target === 'src/store/useEditorStore.js',
      active: 'active.md',
      texts: ['# Background', expected],
    });
    assert.equal((await lines.innerText()).replaceAll('\u00a0', ' ').trim(), expected);
    console.log('热更新后保留活动标签、后台草稿和实时正文', target);
  }
  const images = await page.evaluate(() => {
    const store = window.originalEditorStore;
    store
      .getState()
      .openImageTab(
        'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="2"/>',
        'second.svg',
      );
    const second = store.getState().activeTabId;
    const selected = store.getState().getActiveTab()?.name;
    store.getState().closeTab(second);
    return {
      distinct: window.firstImageId !== second,
      selected,
      remaining: store.getState().tabs.map((tab) => tab.name),
    };
  });
  assert.deepEqual(images, {
    distinct: true,
    selected: 'second.svg',
    remaining: ['first.svg', 'other.md', 'active.md'],
  });
  console.log('热更新前后打开的图片可以独立选中和关闭');
  // 对比入口可能位于未重新挂载的侧栏。模拟它持有的旧回调，验证热更新前后读写同一个 store。
  await page.evaluate(async () => {
    const { default: history } = await import('/src/store/useHistoryStore.js');
    const open = history.getState().openFileComparison;
    window.originalHistory = history;
    /** 从侧栏打开目标文档以核对热更新后的标签状态。 */
    window.openFromSidebar = (name) => {
      const file = new File(
        ['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'],
        name,
        { type: 'image/svg+xml' },
      );
      return open(null, '', {
        originalPath: 'base.svg',
        modifiedPath: name,
        originalName: 'base.svg',
        modifiedName: name,
        imageComparison: { left: null, right: { file } },
      });
    };
    window.firstComparison = window.openFromSidebar('first.svg');
  });
  const diffImage = page.locator('.image-diff img');
  await diffImage.waitFor();
  const count = await page.evaluate(() => window.completedUpdates);
  await server.reloadModule(
    await server.moduleGraph.getModuleByUrl('/src/store/useHistoryStore.js'),
  );
  await page.waitForFunction((n) => window.completedUpdates > n, count);
  assert.equal(await page.evaluate(() => performance.timeOrigin), origin);
  await page.evaluate(() => window.openFromSidebar('second.svg'));
  await page.locator('.image-diff img[alt="second.svg"]').waitFor({ timeout: 10000 });
  await page.evaluate(() =>
    window.originalEditorStore.getState().setActiveTab(window.firstComparison),
  );
  await page.locator('.image-diff img[alt="first.svg"]').waitFor({ timeout: 10000 });
  assert.equal(
    await page.evaluate(
      () => window.originalHistory.getState().diff.tabId === window.firstComparison,
    ),
    true,
  );
  console.log('对比状态热更新后，旧入口仍能打开新对比并切回原对比');
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await server.close();
}
