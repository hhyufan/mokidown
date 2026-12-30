import { expect, test } from '@playwright/test';
import { exportCodeCard } from './exportCodeCard.mjs';
import { compareCapture } from './report.mjs';

const content = [
  '# 编辑器测试',
  '',
  '一段正文 **加粗** 和 [链接](https://example.com)',
  '',
  '- [x] 已完成',
  '- [ ] 待办',
  '',
  '## 工作流',
  '',
  '```mermaid',
  'flowchart LR',
  '  A[打开文档] --> B{有未保存修改?}',
  '```',
  '',
].join('\n');

/** 只冻结光标和过渡，保留真实字体、图标、配色、滚动条、边框和布局。 */
async function capture(page, name, target = page) {
  await page.mouse.move(0, 0);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const style = '.monaco-editor .cursors-layer { visibility: hidden !important; }';
  let changed;
  try {
    await expect(target).toHaveScreenshot(name + '.png', { style });
  } finally {
    // 即使旧断言发现差异，也保留本轮截图。原断言的错误继续由 Playwright 报告。
    const info = test.info();
    if (info.config.metadata.visualReport)
      changed = await compareCapture(page, info, name, { style, subject: target });
  }
  if (changed !== undefined) expect(changed, name + ' 的 RGBA 差异像素数').toBe(0);
}

/** 为编辑器视觉回归场景设置主题。 */
async function theme(page, mode) {
  await page.evaluate(async (value) => {
    const { default: store } = await import('/src/store/useThemeStore.js');
    store.getState().setTheme(value);
  }, mode);
}

for (const mode of ['light', 'dark']) {
  test(`编辑器、分栏与大纲 · ${mode}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: mode });
    await page.goto('/');
    await page.locator('.editor-content__welcome').waitFor();
    await theme(page, mode);
    // 旧基准拍到了插件检查中的状态。等启动请求结束后用相同的任务固定两次截图，
    // 防止 500 ms 后任务自然消失，导致截图断言和报告采样使用不同的文字。
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const { default: extensions } = await import('/src/store/useExtensionStore.js');
          return extensions.getState().updateState;
        }),
      )
      .toBeNull();
    await page.evaluate(async () => {
      const { default: extensions } = await import('/src/store/useExtensionStore.js');
      extensions.setState({ updateState: { id: 'catalog', name: '', stage: 'checking' } });
    });
    await capture(page, 'welcome-' + mode);
    await page.evaluate(async (text) => {
      const { default: extensions } = await import('/src/store/useExtensionStore.js');
      extensions.getState().clearUpdateState();
      const { default: store } = await import('/src/store/useEditorStore.js');
      store.getState().setViewMode('split');
      store.getState().openFile({ name: 'Moki.md', path: '/notes/Moki.md', content: text });
      store.getState().setSidebarVisible(true);
      store.getState().setSidebarView('outline');
    }, content);
    await page.locator('.monaco-editor .view-lines').first().waitFor();
    await page.locator('.md-preview__mermaid svg').first().waitFor();
    await page.locator('.outline__text').first().waitFor();
    await capture(page, 'split-' + mode);
  });

  test(`富文本与图表 · ${mode}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: mode });
    await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(content));
    await theme(page, mode);
    await page.locator('.md-preview__mermaid svg').first().waitFor();
    await capture(page, 'milkdown-' + mode);
  });

  test(`设置与截图控件 · ${mode}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: mode });
    await page.goto('/tests/settings-harness.html');
    await page.locator('.settings-path-input').first().waitFor();
    await theme(page, mode);
    await capture(page, 'settings-' + mode);
    // 旧基准记录了代码编辑器挂载前的控件。让资源明确处于等待状态，避免把首帧控件
    // 与稍后已经排版的代码混在同一次对比中。释放请求后再验证实际代码排版和双倍分辨率整卡导出。
    const moduleUrl = /\/src\/utils\/snapshotMonaco\.js(?:\?.*)?$/;
    const { promise, resolve } = Promise.withResolvers();
    await page.route(moduleUrl, async (route) => {
      await promise;
      await route.continue();
    });
    const frame = page.locator('.snapshot-frame').first();
    try {
      await Promise.all([
        page.waitForRequest(moduleUrl),
        page.getByRole('button', { name: '快速截图', exact: true }).click(),
      ]);
      await page.locator('.snapshot-quick-settings .moki-ui-slider').first().waitFor();
      await expect(frame.locator('.monaco-editor')).toHaveCount(0);
      await capture(page, 'snapshot-' + mode);
    } finally {
      resolve();
    }
    await expect(frame.locator('.view-lines .view-line')).toHaveCount(6, { timeout: 45000 });
    await expect(frame.locator('.view-lines')).toContainText('Hello,');
    await capture(page, 'code-' + mode, frame.locator('.snapshot-card__code'));
    const png = Buffer.from(await page.evaluate(exportCodeCard, mode), 'base64');
    const name = 'export-' + mode;
    const info = test.info();
    if (info.config.metadata.visualReport) {
      expect(await compareCapture(page, info, name, { exportedPng: png })).toBe(0);
    }
    expect(png).toMatchSnapshot(name + '.png', { threshold: 0, maxDiffPixels: 0 });
  });
}
