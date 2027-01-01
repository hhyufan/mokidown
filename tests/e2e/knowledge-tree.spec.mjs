import { expect, test } from '@playwright/test';
import { expectLinkLine } from './linkLine.mjs';

/** 验证树形文档模式切换器与相邻控件对齐。 */
async function expectAlignedSwitcher(tree) {
  const switcher = tree.locator('.moki-ui-tree-switcher:not(.moki-ui-tree-switcher-noop)').first();
  await switcher.hover();
  const geometry = await switcher.evaluate(async (element) => {
    const arrow = element.querySelector('.moki-ui-tree-switcher-line-icon');
    // A rotating square has a wider bounding box until it reaches its final angle.
    await Promise.all(arrow.getAnimations().map((animation) => animation.finished));
    const box = element.getBoundingClientRect();
    const icon = arrow.getBoundingClientRect();
    const background = getComputedStyle(element, '::before');
    const connector = getComputedStyle(element, '::after');
    return {
      iconCenter: icon.top - box.top + icon.height / 2,
      backgroundCenter: parseFloat(background.top) + parseFloat(background.height) / 2,
      connectorCenter: parseFloat(connector.top),
      connectorWidth: box.width - parseFloat(connector.insetInlineStart),
      iconWidth: icon.width,
    };
  });
  expect(Math.abs(geometry.iconCenter - geometry.backgroundCenter)).toBeLessThan(0.5);
  expect(Math.abs(geometry.iconCenter - geometry.connectorCenter - 0.5)).toBeLessThan(0.5);
  expect(Math.abs(geometry.connectorWidth - geometry.iconWidth / 2)).toBeLessThan(0.5);
}

/** 准备知识树文档并等待内容加载。 */
async function openDocument(page, mode = 'split') {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async ({ mode }) => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('autoSave', false);
    const disk = new Map([
      ['C:/notes/lesson.mgtree', 'Learning map\n  First example >js[1]\n  Second example >js++\n  Missing example >js[9]'],
    ]);
    // Switching tabs rechecks the disk, so seed it with each file's initial text.
    /** 通过文件入口打开指定测试文件。 */
    const openFile = (file) => {
      disk.set(file.path, file.content);
      store.getState().openFile(file);
    };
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
      invoke: async (command, args) => {
        if (command === 'read_file_content') {
          const path = args.path.replace(/\\/g, '/');
          return disk.has(path) ? { success: true, content: disk.get(path) } : { success: false };
        }
        if (command.startsWith('plugin:event|')) return 1;
        return [];
      },
    };
    const content = '# Lesson\n\n```tree\nInline map\n  Inline second >javascript[2]\n```\n\n```js\nconsole.log("first");\n```\n\n'
      + Array.from({ length: 50 }, (_, n) => `Paragraph ${n}: example text.\n\n`).join('')
      + '```javascript\nconsole.log("second");\n```';
    openFile({ path: 'C:/notes/lesson.md', name: 'lesson.md', content });
    store.getState().setViewMode(mode);
    store.getState().setSidebarVisible(true);
    window.treeTrial = { store, openFile };
  }, { mode });
}

test('companion and inline trees navigate language indexes, and sidebar resizing persists', async ({ page }) => {
  await openDocument(page);
  await expect(page.locator('.monaco-editor .view-lines').first()).toBeVisible({ timeout: 20000 });
  await expect(page.locator('.md-preview pre[data-code-language="javascript"]')).toHaveCount(2);
  await page.locator('.sidebar__tab').filter({ hasText: /知识树|Knowledge tree/ }).click();
  const sidebar = page.locator('.sidebar');
  await expect(sidebar).toContainText('Learning map');
  await expect(sidebar).toContainText('Inline map');
  await sidebar.evaluate(async (element) => {
    await document.fonts.ready;
    await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
  });
  await sidebar.getByText('Second example', { exact: false }).click();
  const target = page.locator('.md-preview pre.knowledge-tree-target');
  await expect(target).toContainText('console.log("second")');
  await expect.poll(() => target.evaluate((element) => {
    const panel = element.closest('.md-preview').getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return box.top >= panel.top && box.bottom <= panel.bottom;
  })).toBe(true);
  expect(await target.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe('none');
  expect(await target.evaluate((element) => getComputedStyle(element, '::after').boxShadow)).toMatch(/0px 0px 0px 1px inset/);
  await expect(sidebar.locator('.moki-tree__node--jumping')).toContainText('Second example');
  await page.mouse.move(0, 0);
  await expectLinkLine(sidebar.locator('.moki-tree__node--jumping .moki-tree__title'), true);
  await expect(sidebar.locator('.moki-tree__node--jumping')).toHaveCSS('box-shadow', 'none');
  await expect(sidebar.locator('.moki-ui-tree-node-selected')).toHaveCount(0);
  await sidebar.getByText('First example', { exact: false }).click();
  await expect(target).toContainText('console.log("first")');
  const initialWidth = await sidebar.evaluate((element) => element.getBoundingClientRect().width);
  const divider = page.getByRole('separator', { name: /调整侧栏|Resize sidebar/ });
  const rect = await divider.boundingBox();
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width / 2 + 110, rect.y + rect.height / 2, { steps: 8 });
  await page.mouse.up();
  const maximumWidth = Number(await divider.getAttribute('aria-valuemax'));
  await expect.poll(() => sidebar.evaluate((element) => element.getBoundingClientRect().width)).toBeCloseTo(Math.min(initialWidth + 110, maximumWidth), 0);
  await divider.focus();
  await page.keyboard.press('ArrowLeft');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('mokidown-editor')).state.sidebarWidth)).toBeGreaterThan(280);
  await divider.dblclick();
  const minimumWidth = Number(await divider.getAttribute('aria-valuemin'));
  await expect.poll(() => sidebar.evaluate((element) => element.getBoundingClientRect().width)).toBe(Math.max(280, minimumWidth));
  const companion = sidebar.locator('.knowledge-tree').filter({ hasText: 'Learning map' });
  await expect(companion.locator('.knowledge-tree__header').getByRole('button')).toHaveCount(3);
  expect(await companion.locator('.knowledge-tree__header').evaluate((element) => ({
    background: getComputedStyle(element).backgroundColor,
    blur: getComputedStyle(element).backdropFilter,
  }))).toEqual({ background: 'rgba(0, 0, 0, 0)', blur: 'none' });
  await expect(companion.locator('svg[data-moki-expanded="true"]')).toBeVisible();
  await expectAlignedSwitcher(companion);
  await expect(companion.locator('[data-icon="folder"], [data-icon="folder-open"], [data-icon="file-text"]')).toHaveCount(0);
  await companion.getByRole('button', { name: /Collapse all|全部折叠|折叠全部/ }).click();
  await expect(companion.locator('svg[data-moki-expanded="false"]')).toBeVisible();
  await expect(companion.getByRole('button', { name: 'Second example', exact: true })).toHaveCount(0);
  await companion.getByRole('button', { name: /Expand all|全部展开|展开全部/ }).click();
  await expect(companion.getByRole('button', { name: 'Second example', exact: true })).toBeVisible();
  await companion.getByRole('button', { name: /Open tree editor|打开树编辑器/ }).click();
  await expect(page.locator('.editor-content__preview.moki-tree')).toBeVisible();
  await page.locator('.editor-content__preview.moki-tree').getByRole('button', { name: /Expand all|全部展开|展开全部/ }).click();
  await expect(page.locator('.editor-content__preview .moki-tree__node--linked').first().locator('.moki-tree__reference')).toHaveText('js1');
  await expect(page.locator('.editor-content__preview svg[data-moki-expanded="true"]')).toBeVisible();
  await expectAlignedSwitcher(page.locator('.editor-content__preview.moki-tree'));
  await expect(page.locator('.editor-content__preview [data-icon="folder"], .editor-content__preview [data-icon="file-text"]')).toHaveCount(0);
});

test('collapsed root siblings retain their guides and tree icons scale with text', async ({ page }) => {
  await openDocument(page, 'preview');
  await page.evaluate(() => {
    window.treeTrial.openFile({ path: 'C:/notes/root-links.mgtree', name: 'root-links.mgtree',
      content: 'First\n  One >js[1]\nSecond\n  Two\nThird\n  Three' });
    window.treeTrial.store.getState().setViewMode('preview');
  });
  const tree = page.locator('.editor-content__preview.moki-tree');
  await expect(tree.locator('svg[data-moki-expanded="false"]')).toHaveCount(3);
  const arrow = tree.locator('.moki-ui-tree-switcher-line-icon').first();
  await expect(arrow).toHaveCSS('transition-property', 'transform');
  await expect(arrow).toHaveCSS('transition-duration', '0.16s');
  const sizes = await tree.locator('.moki-tree__root > .moki-ui-tree-switcher').evaluateAll((elements) => elements.map((element) => ({
    image: getComputedStyle(element).backgroundImage,
    size: getComputedStyle(element).backgroundSize,
  })));
  expect(sizes.every((item) => item.image.includes('linear-gradient'))).toBe(true);
  expect(sizes[0].size).toMatch(/^0px 0px, 1px/);
  expect(sizes[1].size).toMatch(/^1px .+, 1px/);
  expect(sizes[2].size).toMatch(/, 0px 0px$/);
  await expectAlignedSwitcher(tree);
  const before = await tree.locator('.moki-ui-tree-switcher-line-icon').first().boundingBox();
  await tree.getByRole('button', { name: /Expand all|全部展开|展开全部/ }).click();
  await expect(arrow).toHaveAttribute('data-moki-expanded', 'true');
  const codeBefore = await tree.locator('.moki-tree__icon').first().boundingBox();
  await page.evaluate(async () => {
    const { default: config } = await import('/src/store/useConfigStore.js');
    const current = config.getState().previewFontSize || config.getState().fontSize || 14;
    config.getState().setConfig('previewFontSize', current * 2);
  });
  await expect.poll(async () => (await tree.locator('.moki-ui-tree-switcher-line-icon').first().boundingBox()).width).toBeCloseTo(before.width * 2, 0);
  expect((await tree.locator('.moki-tree__icon').first().boundingBox()).width).toBeCloseTo(codeBefore.width * 2, 0);
  await expectAlignedSwitcher(tree);
  await tree.getByRole('button', { name: /Collapse all|全部折叠|折叠全部/ }).click();
  await expect(tree.locator('svg[data-moki-expanded="false"]')).toHaveCount(3);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(arrow).toHaveCSS('transition-duration', '0s');
  await tree.screenshot({ path: '.cache/knowledge-tree-root-guides.png' });
});

test('知识树跳转展开目标代码和上层标题，其他代码保持折叠', async ({ page }) => {
  await openDocument(page, 'preview');
  const editor = page.locator('.md-preview--milkdown .milkdown-editor');
  const codes = editor.locator('.moki-code-fold button');
  await expect(codes).toHaveCount(3);
  await codes.nth(2).click();
  await codes.nth(1).click();
  await editor.locator('h1 .md-preview__fold').click();
  await expect(codes.nth(1)).toBeHidden();
  await page.locator('.sidebar__tab').filter({ hasText: /知识树|Knowledge tree/ }).click();
  await page.locator('.sidebar').getByRole('button', { name: 'First example', exact: true }).click();
  const target = editor.locator('.knowledge-tree-target');
  await expect(target).toBeVisible();
  await expect(target).toContainText('console.log("first")');
  await expect(target).toHaveAttribute('data-md-collapsed', 'false');
  await expect(editor.locator('.moki-folded-block')).toHaveCount(1);
  expect(await target.evaluate((element) => getComputedStyle(element, '::after').boxShadow)).toContain('inset');
});

test('Milkdown inline and sidebar jumps highlight code without switching modes', async ({ page }) => {
  await openDocument(page, 'preview');
  const inlineTree = page.locator('.milkdown-knowledge-tree .knowledge-tree');
  await expect(inlineTree).toContainText('Inline map', { timeout: 30000 });
  await inlineTree.getByText('Inline second', { exact: false }).click();
  const target = page.locator('.md-preview--milkdown .knowledge-tree-target');
  await expect(target).toBeVisible();
  await expect(target).toContainText('console.log("second")');
  expect(await page.evaluate(() => window.treeTrial.store.getState().viewMode)).toBe('preview');
  await page.locator('.sidebar__tab').filter({ hasText: /知识树|Knowledge tree/ }).click();
  await page.locator('.sidebar').getByRole('button', { name: 'First example', exact: true }).click();
  await expect(target).toContainText('console.log("first")');
  expect(await target.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe('none');
  await expect.poll(() => target.evaluate((element) => {
    const panel = element.closest('.md-preview').getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return box.top >= panel.top && box.bottom <= panel.bottom;
  })).toBe(true);
  await expect(page.locator('.sidebar .moki-tree__node--jumping')).toContainText('First example');
  expect(await page.evaluate(() => window.treeTrial.store.getState().viewMode)).toBe('preview');
  await page.screenshot({ path: '.cache/knowledge-tree-milkdown.png' });
  await expect(target).toHaveCount(0, { timeout: 6000 });
  await expect(page.locator('.sidebar .moki-tree__node--jumping')).toHaveCount(0);
});

test('nested branch and leaf guides stay connected through expanded and wrapped rows', async ({ page }) => {
  await openDocument(page, 'preview');
  await page.evaluate(() => {
    window.treeTrial.openFile({ path: 'C:/notes/nested.mgtree', name: 'nested.mgtree',
      content: 'Root A\n  Leaf A\n  Branch B\n    Nested leaf\n    Nested branch\n      Deep leaf\n    Another leaf\n  A deliberately long node title that wraps across several lines to verify continuous guides and aligned symbols >js[1]\nRoot B\n  Child B\nRoot C\n  Child C' });
    window.treeTrial.store.getState().setViewMode('preview');
  });
  const tree = page.locator('.editor-content__preview.moki-tree');
  await tree.getByRole('button', { name: /Expand all|全部展开|展开全部/ }).click();
  // Limit the canvas width to exercise wrapping without changing the app layout.
  await tree.locator('.moki-tree__canvas').evaluate((element) => { element.style.width = '420px'; element.style.minWidth = '0'; });
  const geometry = await tree.locator('.moki-ui-tree-treenode:not([aria-hidden])').evaluateAll((rows) => rows.map((row) => {
    const switcher = row.querySelector(':scope > .moki-ui-tree-switcher');
    const box = row.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom, guides: getComputedStyle(switcher).backgroundImage,
      activeAncestors: [...row.querySelectorAll('.moki-ui-tree-indent-unit:not(.moki-ui-tree-indent-unit-end)')].map((unit) => ({
        height: unit.getBoundingClientRect().height, rowHeight: box.height,
        line: getComputedStyle(unit, '::before').backgroundColor,
      })) };
  }));
  expect(geometry).toHaveLength(12);
  for (const [index, row] of geometry.entries()) {
    expect(row.guides).toContain('linear-gradient');
    if (index) expect(Math.abs(row.top - geometry[index - 1].bottom)).toBeLessThan(1);
    for (const ancestor of row.activeAncestors) {
      expect(ancestor.height).toBeCloseTo(ancestor.rowHeight, 0);
      expect(ancestor.line).not.toBe('rgba(0, 0, 0, 0)');
    }
  }
  await tree.screenshot({ path: '.cache/knowledge-tree-nested-guides.png' });
});

test('tree editing preserves rendered code, typography and independent jump metadata', async ({ page }) => {
  await openDocument(page, 'preview');
  await page.evaluate(async () => {
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('previewFontSize', 24);
    window.treeTrial.openFile({ path: 'C:/notes/rename.mgtree', name: 'rename.mgtree',
      content: 'Use `Runtime.exec` to start a process >java++' });
    window.treeTrial.store.getState().setViewMode('preview');
  });
  const tree = page.locator('.editor-content__preview.moki-tree');
  const title = tree.getByRole('button', { name: 'Use Runtime.exec to start a process', exact: true });
  const before = await title.evaluate((element) => ({ font: getComputedStyle(element).fontSize, lineHeight: getComputedStyle(element).lineHeight,
    width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height }));
  await title.click();
  const input = tree.getByRole('textbox', { name: /Edit node|编辑节点/ });
  await expect(input).toHaveText('Use Runtime.exec to start a process');
  await expect(input.locator('code')).toHaveText('Runtime.exec');
  await expect(input).not.toContainText('>java');
  await expect(tree.locator('.moki-tree__reference')).toHaveText('java1');
  const after = await input.evaluate((element) => ({ font: getComputedStyle(element).fontSize, lineHeight: getComputedStyle(element).lineHeight,
    border: getComputedStyle(element).borderTopWidth, shadow: getComputedStyle(element).boxShadow, background: getComputedStyle(element).backgroundColor,
    width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height }));
  expect(after.font).toBe(before.font);
  expect(after.lineHeight).toBe(before.lineHeight);
  expect(after.width).toBeGreaterThanOrEqual(before.width - 1);
  expect(after.height).toBeGreaterThanOrEqual(before.height - 1);
  expect(after.border).toBe('0px');
  expect(after.shadow).toBe('none');
  expect(after.background).toBe('rgba(0, 0, 0, 0)');
  await tree.screenshot({ path: '.cache/knowledge-tree-inline-rename.png' });
  await input.fill('Updated process');
  await input.press('Control+a');
  await input.press('Control+Backquote');
  await expect(input.locator('code')).toHaveText('Updated process');
  await input.press('Control+z');
  await expect(input.locator('code')).toHaveCount(0);
  await input.press('Control+Shift+z');
  await expect(input.locator('code')).toHaveText('Updated process');
  await input.press('Enter');
  await expect(tree.getByRole('button', { name: 'Updated process', exact: true })).toBeVisible();
  await expect(tree.getByRole('button', { name: 'Updated process', exact: true }).locator('code')).toHaveText('Updated process');
  await expect(tree.locator('.moki-tree__reference')).toHaveText('java1');
  expect(await page.evaluate(async () => {
    const { getBuffer } = await import('/src/utils/editorBuffer.js');
    return getBuffer('C:/notes/rename.mgtree');
  })).toBe('`Updated process` >java++');
});

test('sidebar fits visible tabs and restores its width when Outline and Knowledge tree return', async ({ page }) => {
  test.setTimeout(60000);
  await openDocument(page, 'preview');
  const list = page.getByRole('tablist');
  const knowledge = list.getByRole('tab', { name: /Knowledge tree|知识树/ });
  await expect(knowledge).toBeVisible();
  // The actual file icon component supplies the same SVG used by mgtree tabs.
  await expect(knowledge.locator('svg')).toBeVisible();
  await expect(knowledge.locator('.sidebar__knowledge-icon svg[class="@Tree"]')).toBeVisible();
  await knowledge.click();
  await expect.poll(() => knowledge.evaluate((element) => {
    const color = getComputedStyle(element).color;
    const shapes = [...element.querySelectorAll('svg path, svg rect, svg circle, svg polygon')]
      .filter((shape) => getComputedStyle(shape).fill !== 'none');
    return shapes.length > 0 && shapes.every((shape) => getComputedStyle(shape).fill === color);
  })).toBe(true);
  await list.getByRole('tab', { name: /Outline|大纲/ }).click();
  const sidebar = page.locator('.sidebar');
  const divider = page.getByRole('separator', { name: /调整侧栏|Resize sidebar/ });
  /** 读取分栏手柄声明的最小尺寸。 */
  const minimum = async () => Number(await divider.getAttribute('aria-valuemin'));
  /** 测量知识树侧栏的实际宽度。 */
  const sidebarWidth = async () => (await sidebar.boundingBox()).width;
  const width = await minimum();
  await expect.poll(sidebarWidth).toBe(width);
  await page.evaluate(() => {
    window.treeTrial.openFile({ path: 'C:/notes/main.java', name: 'main.java', content: 'class Main {}' });
  });
  await expect(list.getByRole('tab', { name: /Outline|大纲/ })).toHaveCount(0);
  await expect(list.getByRole('tab', { name: /Knowledge tree|知识树/ })).toHaveCount(0);
  await expect(list.getByRole('tab', { name: /Files|文件/ })).toHaveAttribute('aria-selected', 'true');
  const hidden = list.locator('.sidebar__tab-slot--hidden').filter({
    has: page.getByRole('tab', { name: /^(Outline|大纲|Knowledge tree|知识树)$/, includeHidden: true }),
  });
  await expect(hidden).toHaveCount(2);
  await expect.poll(minimum).toBeLessThan(width);
  await expect.poll(sidebarWidth).toBe(await minimum());
  await page.evaluate(() => window.treeTrial.store.getState().setActiveTab('C:/notes/lesson.md'));
  await expect(list.getByRole('tab', { name: /Outline|大纲/ })).toBeVisible();
  await expect(knowledge).toBeVisible();
  await expect.poll(minimum).toBe(width);
  await expect.poll(sidebarWidth).toBe(width);
  await divider.focus();
  await page.keyboard.press('Home');
  await expect.poll(() => list.getByRole('tab').evaluateAll((buttons) => buttons.every((button) => {
    const label = button.lastElementChild;
    return label.scrollWidth <= label.clientWidth + 1;
  }))).toBe(true);
  await page.evaluate(async () => { const { default: i18n } = await import('/src/i18n/index.js'); await i18n.changeLanguage('zh'); });
  await expect(list.getByRole('tab', { name: '知识树' })).toBeVisible();
  await divider.focus();
  await page.keyboard.press('Home');
  await expect.poll(() => list.getByRole('tab').evaluateAll((buttons) => buttons.every((button) => {
    return button.lastElementChild.scrollWidth <= button.lastElementChild.clientWidth + 1;
  }))).toBe(true);
  await list.getByRole('tab', { name: '文件' }).click();
  await expect.poll(() => sidebar.locator('.sidebar__view > .sidebar__toolbar').evaluate(({ clientWidth, scrollWidth }) => (
    scrollWidth <= clientWidth + 1
  ))).toBe(true);
  await expect.poll(() => list.evaluate(({ clientWidth, scrollWidth }) => scrollWidth <= clientWidth + 1)).toBe(true);
  await divider.focus();
  await page.keyboard.press('End');
  await expect.poll(() => page.locator('.app__main').evaluate((element) => element.clientWidth)).toBeGreaterThanOrEqual(360);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await page.locator('.sidebar__tab-slot').first().evaluate((element) => getComputedStyle(element).transitionDuration)).toBe('0s');
});

test('keeps the selected Knowledge tree tab mounted while another Markdown tree loads', async ({ page }) => {
  await openDocument(page, 'edit');
  const sidebar = page.locator('.sidebar');
  const knowledge = sidebar.getByRole('tab', { name: /Knowledge tree|知识树/ });
  await knowledge.click();
  await expect(sidebar).toContainText('Learning map');
  const width = (await sidebar.boundingBox()).width;
  await page.evaluate(() => {
    const originalInvoke = window.__TAURI_INTERNALS__.invoke;
    const pending = new Promise((resolve) => {
      /** 解除配套文件读取的延迟并交付内容。 */
      window.finishCompanionRead = () => resolve({ success: true, content: 'New document tree' });
    });
    /** 拦截当前场景涉及的原生命令，对未接管的请求沿用已有模拟。 */
    window.__TAURI_INTERNALS__.invoke = (command, args) => (
      command === 'read_file_content' && args.path.replace(/\\/g, '/') === 'C:/notes/next.mgtree'
        ? pending : originalInvoke(command, args)
    );
    window.knowledgeTab = document.querySelector('.sidebar__tab--active');
    window.treeTrial.openFile({ path: 'C:/notes/next.md', name: 'next.md', content: '# Next' });
  });
  await expect(page.locator('.tabbar__tab--active')).toContainText('next.md');
  await expect(knowledge).toHaveAttribute('aria-selected', 'true');
  await expect(sidebar.getByText('Learning map')).toHaveCount(0);
  expect((await sidebar.boundingBox()).width).toBe(width);
  await page.evaluate(() => window.finishCompanionRead());
  await expect(sidebar).toContainText('New document tree');
  expect(await knowledge.evaluate((element) => element === window.knowledgeTab)).toBe(true);
  expect((await sidebar.boundingBox()).width).toBe(width);
});

test('visual jump settings edit all reference modes without exposing title source', async ({ page }) => {
  await openDocument(page, 'preview');
  await page.evaluate(() => {
    window.treeTrial.openFile({ path: 'C:/notes/jumps.mgtree', name: 'jumps.mgtree', content: 'Run `demo` >java++' });
    window.treeTrial.store.getState().setViewMode('preview');
  });
  const tree = page.locator('.editor-content__preview.moki-tree');
  /** 读取知识树对应源文。 */
  const source = () => page.evaluate(async () => {
    const { getBuffer } = await import('/src/utils/editorBuffer.js');
    return getBuffer('C:/notes/jumps.mgtree');
  });
  const popup = page.locator('.moki-ui-popover:not(.moki-ui-popover-hidden)');
  /** 选取指定视图模式并等待切换生效。 */
  const chooseMode = async (name) => {
    await popup.getByRole('radio', { name, exact: true }).check();
  };
  for (const [mode, suffix, numeric] of [
    ['Block number', '>python[3]', 'Number'],
    ['Skip ahead', '>python+=3', 'Step'],
    ['Same block', '>python'],
    ['Next block', '>python++'],
    ['Remove jump', ''],
  ]) {
    await tree.getByRole('button', { name: 'Edit code jump', exact: true }).click();
    if (!suffix) {
      await popup.getByRole('button', { name: 'Remove jump', exact: true }).click();
      await expect.poll(source).toBe('Run `demo`');
      continue;
    }
    await chooseMode(mode);
    if (suffix) await popup.getByRole('combobox', { name: 'Code language' }).fill('python');
    if (numeric) await popup.getByRole('spinbutton', { name: numeric }).fill('3');
    await popup.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect.poll(source).toBe(`Run \`demo\`${suffix ? ` ${suffix}` : ''}`);
    await expect(tree.locator('.moki-tree__title code')).toHaveText('demo');
  }
  await tree.locator('.moki-tree__node').hover();
  await tree.getByRole('button', { name: 'Add code jump', exact: true }).click();
  await chooseMode('Block number');
  await popup.getByRole('combobox', { name: 'Code language' }).fill('js');
  await popup.getByRole('spinbutton').fill('2');
  await popup.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect.poll(source).toBe('Run `demo` >js[2]');

  await tree.getByRole('button', { name: 'Run demo', exact: true }).click();
  const input = tree.getByRole('textbox', { name: 'Edit node' });
  await input.fill('Type ');
  await input.press('End');
  await input.pressSequentially('`code`');
  await expect(input).toHaveText('Type code');
  await expect(input.locator('code')).toHaveText('code');
  expect(await input.locator('code').evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.marginLeft, style.marginRight, style.paddingLeft, style.paddingRight, style.color === getComputedStyle(element.parentElement).color];
  })).toEqual(['4px', '4px', '4px', '4px', true]);
  await input.press('Enter');
  await expect.poll(source).toBe('Type `code` >js[2]');

  // Opening metadata while a title is being edited must save the text first.
  await tree.getByRole('button', { name: 'Type code', exact: true }).click();
  await input.fill('Pending title');
  await tree.getByRole('button', { name: 'Edit code jump', exact: true }).click();
  await chooseMode('Next block');
  await popup.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect.poll(source).toBe('Pending title >js++');
});

test('jump popups are exclusive and reuse the opaque wallpaper surface in both themes', async ({ page }) => {
  await openDocument(page, 'preview');
  await page.evaluate(async () => {
    const { saveBackgroundImage } = await import('/src/utils/backgroundImage.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    const id = await saveBackgroundImage(new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#82a8bc"/><circle cx="400" cy="300" r="240" fill="#bc9abd"/></svg>'], { type: 'image/svg+xml' }));
    config.getState().setConfig('backgroundImage', id);
    config.getState().setConfig('backgroundEnabled', true);
    window.treeTrial.openFile({ path: 'C:/notes/exclusive.mgtree', name: 'exclusive.mgtree', content: 'First >java++\nSecond >python[2]' });
    window.treeTrial.store.getState().setViewMode('preview');
  });
  await expect(page.locator('body')).toHaveClass(/moki-has-background/);
  const tree = page.locator('.editor-content__preview.moki-tree');
  const triggers = tree.getByRole('button', { name: 'Edit code jump', exact: true });
  const visible = page.locator('.moki-tree-jump-popup:visible');
  await triggers.nth(0).click();
  await expect(visible).toHaveCount(1);
  await expect(visible.getByRole('combobox')).toHaveValue('java');
  await triggers.nth(1).click();
  await expect(visible).toHaveCount(1);
  await expect(visible.getByRole('combobox')).toHaveValue('python');
  for (const theme of ['light', 'dark']) {
    await page.evaluate(async (value) => {
      const { default: store } = await import('/src/store/useThemeStore.js');
      store.getState().setTheme(value);
    }, theme);
    await expect.poll(() => visible.locator('.moki-ui-popover-inner').evaluate((element) => {
      const style = getComputedStyle(element);
      const context = document.createElement('canvas').getContext('2d');
      context.fillStyle = style.backgroundColor;
      context.fillRect(0, 0, 1, 1);
      return { alpha: context.getImageData(0, 0, 1, 1).data[3], wallpaper: style.backgroundImage.includes('blob:'),
        aligned: element.style.getPropertyValue('--moki-popup-x') !== '', opacity: style.opacity, blur: style.backdropFilter };
    })).toEqual({ alpha: 255, wallpaper: true, aligned: true, opacity: '1', blur: 'none' });
    await page.screenshot({ path: `.cache/tree-jump-popup-${theme}.png` });
  }
  await visible.getByRole('combobox').focus();
  await page.keyboard.press('Escape');
  await expect(visible).toHaveCount(0);
});

test('knowledge headers stay outside the tree scrollbar and show aligned wallpaper', async ({ page }) => {
  await openDocument(page, 'preview');
  await page.evaluate(async () => {
    window.treeTrial.openFile({ path: 'C:/notes/lesson.mgtree', name: 'lesson.mgtree',
      content: 'Examples\n' + Array.from({ length: 100 }, (_, index) => `  Example ${index + 1} >js[1]`).join('\n') });
    window.treeTrial.store.getState().setActiveTab('C:/notes/lesson.md');
  });
  await page.getByRole('tab', { name: /Knowledge tree|知识树/ }).click();
  const tree = page.locator('.sidebar .knowledge-tree').filter({ has: page.locator('.knowledge-tree__heading', { hasText: 'lesson.mgtree' }) });
  await expect(tree.getByRole('button', { name: 'Example 100', exact: true })).toBeVisible();
  const header = tree.locator('.knowledge-tree__header');
  const list = page.locator('.sidebar .knowledge-tree__list');
  const top = await header.evaluate((element) => element.getBoundingClientRect().top);
  await tree.locator('.moki-tree__scroll').evaluate((element) => { element.scrollTop = 220; });
  expect(await header.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(top, 0);
  expect(await list.evaluate((element) => element.scrollHeight <= element.clientHeight + 1)).toBe(true);
  expect(await tree.locator('.moki-tree__scroll').evaluate((element) => element.getBoundingClientRect().top
    >= element.previousElementSibling.getBoundingClientRect().bottom)).toBe(true);
  await page.evaluate(async () => {
    const { saveBackgroundImage } = await import('/src/utils/backgroundImage.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    const id = await saveBackgroundImage(new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#8ca7c0"/></svg>'], { type: 'image/svg+xml' }));
    config.getState().setConfig('backgroundImage', id);
    config.getState().setConfig('backgroundEnabled', true);
  });
  await expect.poll(() => header.evaluate((element) => {
    const style = getComputedStyle(element);
    const context = document.createElement('canvas').getContext('2d');
    context.fillStyle = style.backgroundColor; context.fillRect(0, 0, 1, 1);
    return { opaque: context.getImageData(0, 0, 1, 1).data[3] === 255,
      wallpaper: style.backgroundImage.includes('blob:'), aligned: element.style.getPropertyValue('--moki-popup-y') !== '' };
  })).toEqual({ opaque: true, wallpaper: true, aligned: true });
  const badge = tree.locator('.moki-tree__reference').nth(10);
  await badge.hover();
  await expect(page.getByRole('tooltip')).toHaveText(/Go to javascript code block 1|Go to js code block 1|跳到 js 的第 1 个代码块/);
  await expect(page.locator('.sidebar [title]')).toHaveCount(0);
  await page.screenshot({ path: '.cache/knowledge-tree-header-surface.png' });
});
