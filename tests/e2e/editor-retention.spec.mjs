import { test, expect } from '@playwright/test';

/** 初始化标签驻留与资源统计环境。 */
async function start(page, mode) {
  await page.goto('/');
  await page.locator('.editor-content__welcome').waitFor();
  await page.evaluate(async (mode) => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('autoSave', false);
    store.getState().setViewMode(mode);
    store.getState().setSidebarVisible(false);
    /** 取得当前活动文档的元数据。 */
    window.current = () => store.getState();
    /** 在工作区中打开指定的驻留测试文档。 */
    window.openTestFile = (i, text = '段落') =>
      window.current().openFile({
        path: '/retention/' + i + '.md',
        name: i + '.md',
        content: '# 文档' + i + '\n\n' + text,
      });
    if (mode !== 'preview') {
      await (await import('/src/utils/monacoRuntimeBoot.js')).preloadMonacoEditor();
      const { editor } = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
      /** 读取目标文档尚未持久化的正文。 */
      window.source = () => editor.getEditors()[0];
      /** 枚举仍在内存中的 Monaco 模型。 */
      window.openModels = () =>
        editor.getModels().filter((model) => model.uri.path.startsWith('/retention/'));
    }
  }, mode);
}

for (const mode of ['edit', 'preview']) {
  test(mode + ' 后台界面有上限，恢复被回收的标签不会丢正文或影响活动草稿撤销', async ({ page }) => {
    test.setTimeout(90000);
    await start(page, mode);
    const edit = mode === 'edit';
    const panel = page
      .locator(
        edit
          ? '.monaco-editor .view-lines'
          : '.editor-content__editable-preview:not([data-inactive]) .ProseMirror',
      )
      .first();
    /** 激活目标标签并等待编辑器可用。 */
    const open = async (i) => {
      await page.evaluate((i) => window.openTestFile(i), i);
      await expect(panel).toContainText('文档' + i, { timeout: 15000 });
    };
    await open(0);
    await panel.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText('草稿保留');
    await expect(panel).toContainText('草稿保留');
    await open(1);
    if (edit) {
      await page.evaluate(() => window.source().setPosition({ lineNumber: 3, column: 2 }));
    }
    for (let i = 2; i <= 10; i++) await open(i);
    const counts = await page.evaluate(() => {
      const models = window.openModels?.();
      return {
        mounted: models
          ? models.length
          : document.querySelectorAll('.editor-content__editable-preview').length,
        tabs: window.current().tabs.length,
        draft: window.current().getTabContent('/retention/0.md'),
        first: modelExists(models),
      };
      /** 检测指定文件的文本模型是否仍然存在。 */
      function modelExists(models) {
        return (
          models?.some((model) => model.uri.path === '/retention/1.md') ??
          Array.from(document.querySelectorAll('.editor-content__editable-preview h1')).some(
            (h) => h.textContent === '文档1',
          )
        );
      }
    });
    expect(counts.tabs).toBe(11);
    expect(counts.mounted).toBeLessThanOrEqual(edit ? 7 : 5);
    expect(counts.first).toBe(false);
    expect(counts.draft).toContain('草稿保留');
    console.log(mode, counts.tabs, '个标签，保留', counts.mounted, '个实例');
    await page.locator('[data-tab-id="/retention/1.md"]').click();
    await expect(panel).toContainText('文档1');
    await expect(panel).toContainText('段落');
    if (edit)
      await expect
        .poll(() => page.evaluate(() => window.source().getPosition()))
        .toMatchObject({ lineNumber: 3, column: 2 });
    await page.evaluate(() => window.current().setActiveTab('/retention/0.md'));
    await expect(panel).toContainText('草稿保留');
    await panel.click();
    await page.keyboard.press('Control+z');
    await expect(panel).not.toContainText('草稿保留');
    await expect(panel).toContainText('段落');
  });
}

test('切换标签时新旧正文同时淡入淡出，减少动态效果时直接切换', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await start(page, 'edit');
  const editor = page.locator('.monaco-editor .view-lines').first();
  for (const id of [1, 2]) {
    await page.evaluate((id) => window.openTestFile(id), id);
    await expect(editor).toContainText('文档' + id);
  }
  const firstTab = page.locator('[data-tab-id="/retention/1.md"]');
  const animations = await firstTab.evaluate(async (tab) => {
    const surface = document.querySelector('.editor-content');
    const start = surface.startViewTransition?.bind(surface);
    if (!start) return null;
    let transition;
    /** 记录标签切换请求的视图过渡。 */
    surface.startViewTransition = (callback) => (transition = start(callback));
    tab.click();
    await transition.ready;
    return document
      .getAnimations()
      .filter((a) => a.animationName?.startsWith('editor-content-fade-'))
      .map((a) => ({
        name: a.animationName,
        delay: a.effect.getTiming().delay,
        duration: a.effect.getTiming().duration,
      }));
  });
  if (animations)
    expect(animations).toEqual(
      expect.arrayContaining([
        { name: 'editor-content-fade-out', delay: 0, duration: 115 },
        { name: 'editor-content-fade-in', delay: 0, duration: 165 },
      ]),
    );
  await expect(editor).toContainText('文档1');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const active = await page.locator('[data-tab-id="/retention/2.md"]').evaluate((tab) => {
    tab.click();
    return window.current().activeTabId;
  });
  expect(active).toBe('/retention/2.md');
  await expect(editor).toContainText('文档2');
});

test('分栏跳过离屏段落排版，深处输入走增量路径，改变结构后重新计算大纲', async ({ page }) => {
  test.setTimeout(60000);
  await start(page, 'split');
  await page.evaluate(() => {
    const send = Worker.prototype.postMessage;
    window.analysisRequests = [];
    /** 跟踪工作线程收发的后台分析请求。 */
    Worker.prototype.postMessage = function (message, ...rest) {
      if (
        message?.edit?.line ||
        (message?.content?.startsWith?.('# 文档30') && 'indentOnly' in message)
      )
        window.analysisRequests.push(message.edit?.line ?? 0);
      return send.call(this, message, ...rest);
    };
    window.openTestFile(
      30,
      Array.from({ length: 1800 }, (_, i) => '普通文字 **重要内容' + i + '** 段落').join('\n\n'),
    );
  });
  const preview = page.locator('.md-preview[data-window-paragraphs]');
  await expect(preview.locator('strong')).toHaveCount(1800, { timeout: 20000 });
  /** 统计切换期间仍可见的内容视图。 */
  const visibleCount = () =>
    preview.evaluate(
      (p) =>
        Array.from(p.querySelectorAll('strong')).filter((t) =>
          t.checkVisibility({ contentVisibilityAuto: true }),
        ).length,
    );
  await expect.poll(visibleCount).toBeLessThan(300);
  const count = await visibleCount();
  expect(count).toBeGreaterThan(0);
  console.log('实际参与排版的行内元素', count, '/1800');
  await page.evaluate(() => {
    const editor = window.source();
    editor.focus();
    editor.setPosition({ lineNumber: 2603, column: 1 });
    editor.revealLineInCenter(2603, 1);
  });
  await expect(preview.locator('strong').nth(1300)).toBeInViewport({ timeout: 15000 });
  await page.keyboard.insertText('已更新');
  const row = preview.locator('[data-md-start="2603"]');
  await expect(row).toContainText('已更新');
  expect(await page.evaluate(() => window.analysisRequests)).toContain(2603);
  await page.evaluate(() => {
    const editor = window.source();
    editor.setPosition({ lineNumber: 2603, column: 1 });
    editor.focus();
  });
  await page.keyboard.insertText('## ');
  await expect
    .poll(() => page.evaluate(() => window.source().getModel().getLineContent(2603)))
    .toMatch(/^## 已更新/);
  await expect(row.locator('h2')).toContainText('已更新', { timeout: 15000 });
  await page.evaluate(() => window.source().revealLineInCenter(3601, 1));
  await expect(preview.locator('strong').last()).toBeInViewport({ timeout: 10000 });
  const selected = await preview.evaluate((root) => {
    const selection = window.getSelection();
    selection.selectAllChildren(root);
    return selection.toString();
  });
  expect(selected).toContain('重要内容0');
  expect(selected).toContain('重要内容1799');
  await page.evaluate(() => {
    window.getSelection().removeAllRanges();
    window.current().setViewMode('edit');
    window.openTestFile(31);
  });
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('文档31');
  await expect(page.locator('.editor-content__split-surfaces .md-preview')).toHaveCount(0);
});

test('富文本长文保留完整文档，离屏段落跳过排版，文末仍可编辑和撤销', async ({ page }) => {
  test.setTimeout(90000);
  await start(page, 'preview');
  await page.evaluate(() =>
    window.openTestFile(
      50,
      Array.from(
        { length: 1250 },
        (_, i) =>
          '段落' + i + ' **重点** ' + '这是用于检查换行和长文定位的一段普通文字。'.repeat(4),
      ).join('\n\n'),
    ),
  );
  const editor = page.locator('.md-preview--milkdown[data-window-paragraphs] .ProseMirror');
  await expect(editor.locator('strong')).toHaveCount(1250, { timeout: 40000 });
  await expect
    .poll(() =>
      editor.evaluate(
        (p) =>
          Array.from(p.querySelectorAll('strong')).filter((node) =>
            node.checkVisibility({ contentVisibilityAuto: true }),
          ).length,
      ),
    )
    .toBeLessThan(300);
  const heights = await editor.evaluate((p) => {
    const root = p.closest('.md-preview');
    const windowed = p.scrollHeight;
    root.removeAttribute('data-paragraphs-ready');
    const full = p.scrollHeight;
    root.setAttribute('data-paragraphs-ready', '');
    return { windowed, full };
  });
  expect(heights.windowed).toBe(heights.full);
  await editor.locator('p').first().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText('标记文末');
  const last = editor.locator('p').last();
  await expect(last).toHaveText(/段落1249.*标记文末/);
  await expect(last).toBeInViewport();
  await page.keyboard.press('Control+z');
  await expect(last).not.toContainText('标记文末');
});
