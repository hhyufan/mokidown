import { test, expect } from '@playwright/test';
import { expectLinkLine } from './linkLine.mjs';

/** 打开长行文档并应用指定换行设置。 */
async function setup(page) {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    const { preloadMonacoEditor } = await import('/src/utils/monacoRuntimeBoot.js');
    await preloadMonacoEditor();
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    config.getState().setConfig('autoSave', false);
    config.getState().setConfig('wordWrap', true);
    store.getState().openFile({ path: '/wrapping.md', name: 'wrapping.md', content: '# Short text' });
    window.wrappingTrial = { store, config, monaco };
  });
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('Short text');
  await page.locator('.monaco-editor').hover();
}

/** 判断编辑器横向滚动条是否可见。 */
async function horizontalVisible(page) {
  return page.locator('.monaco-editor .scrollbar.horizontal').evaluateAll((bars) =>
    bars.some((bar) => {
      const style = getComputedStyle(bar);
      return bar.getBoundingClientRect().height > 0 && style.display !== 'none'
        && style.visibility !== 'hidden' && Number(style.opacity) > 0;
    }));
}

test('Monaco 链接复用正文底线，不改变宽度或 Ctrl 激活行为', async ({ page }) => {
  await setup(page);
  const url = 'https://example.org/notes';
  await page.evaluate((url) => {
    const { store, config } = window.wrappingTrial;
    config.getState().setConfig('openLinksInEditor', true);
    store.setState({
      /** 记录 Monaco 交给内置浏览器的地址，避免在测试中访问外网。 */
      openWebTab: (address) => { window.wrappingTrial.opened = address; },
    });
    store.getState().replaceTabContent('/wrapping.md', { content: `See ${url} here` });
  }, url);
  const link = page.locator('.monaco-editor .view-line :is(.detected-link, .detected-link-active)').first();
  await expect(link).toBeVisible();
  await page.mouse.move(0, 0);
  await expectLinkLine(link, false);
  const before = await link.boundingBox();
  await link.hover();
  await expectLinkLine(link, true);
  await page.mouse.move(0, 0);
  await expectLinkLine(link, false);
  expect(await link.boundingBox()).toEqual(before);
  // 按住 Ctrl 从外部移入，避免依赖编辑器已获得键盘焦点。激活时 Monaco 会替换原来的 span。
  const x = before.x + before.width / 2;
  const y = before.y + before.height / 2;
  await page.keyboard.down('Control');
  try {
    await page.mouse.move(x, y);
    await expect(link).toHaveClass(/detected-link-active/);
    await page.mouse.click(x, y);
    await expect.poll(() => page.evaluate(() => window.wrappingTrial.opened)).toBe(url);
  } finally {
    await page.keyboard.up('Control');
  }
});

test('XAML 命名空间不提供打开操作，普通属性保留同址链接和完整的悬停底线', async ({ page }) => {
  await setup(page);
  const url = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
  await page.evaluate((url) => {
    const { store, config } = window.wrappingTrial;
    config.getState().setConfig('openLinksInEditor', true);
    store.setState({
      /** 记录链接，无需实际访问外部网站。 */
      openWebTab: (address) => { window.wrappingTrial.opened = address; },
    });
    store.getState().openFile({
      path: '/MainWindow.xaml', name: 'MainWindow.xaml',
      content: `<Window xmlns="${url}"\r\n xmlns:mc = '${url}'>\r\n<Hyperlink NavigateUri="${url}"/>\r\n</Window>`,
    });
  }, url);
  const editor = page.locator('[data-mode-id="xml"]');
  const links = editor.locator('.view-line :is(.detected-link, .detected-link-active)');
  await expect.poll(async () => (await links.allTextContents()).join('')).toBe(url);
  await expect(editor.locator('.view-line:has(.detected-link)').first()).toContainText('NavigateUri');
  await links.last().hover();
  for (const part of await links.all()) await expectLinkLine(part, true);
  await links.last().click({ modifiers: ['Control'] });
  await expect.poll(() => page.evaluate(() => window.wrappingTrial.opened)).toBe(url);
});

test('Monaco 激活链接时覆盖 HTML 实体拆分的片段和换行后的完整网址', async ({ page }) => {
  await setup(page);
  const html = 'https://example.org/foo?q=1&amp;b=bar';
  const long = `https://example.org/${'foobar/'.repeat(36)}?long=1`;
  await page.evaluate((content) => window.wrappingTrial.store.getState().replaceTabContent('/wrapping.md', { content }),
    `<a href="${html}">foo</a>\n[site](https://example.net/foo)\n${long}`);
  const links = page.locator('.monaco-editor .view-line :is(.detected-link, .detected-link-active)');
  const active = page.locator('.monaco-editor .view-line .detected-link-active');
  await links.last().hover();
  const parts = page.locator('.monaco-editor .view-line .detected-link');
  await expect.poll(async () => (await parts.allTextContents()).join('')).toContain(long);
  const fragments = await parts.all();
  let remaining = long.length;
  for (const part of fragments.reverse()) {
    await expectLinkLine(part, remaining > 0);
    remaining -= (await part.textContent()).length;
  }
  await page.mouse.move(0, 0);
  for (const part of fragments) await expectLinkLine(part, false);
  await page.keyboard.down('Control');
  try {
    for (const [target, url] of [[links.first(), html], [links.last(), long]]) {
      await target.hover();
      await expect.poll(async () => (await active.allTextContents()).join('')).toBe(url);
      expect(await active.count()).toBeGreaterThan(1);
      for (const part of await active.all()) await expectLinkLine(part, true);
    }
    expect(await active.first().evaluate((element) => element.getBoundingClientRect().top))
      .toBeLessThan(await active.last().evaluate((element) => element.getBoundingClientRect().top));
    await expect.poll(() => horizontalVisible(page)).toBe(false);
  } finally {
    await page.keyboard.up('Control');
  }
});

test('word wrap removes the horizontal scrollbar across long lines, resizing and split view', async ({ page }) => {
  await setup(page);
  await expect.poll(() => horizontalVisible(page)).toBe(false);
  await page.evaluate(() => {
    const { store } = window.wrappingTrial;
    store.getState().replaceTabContent('/wrapping.md', { content:
      '# Wide document\n' + 'long-unbroken-identifier'.repeat(180) + '\n' + '\t'.repeat(25) + '中文🙂abc '.repeat(150) });
  });
  for (const [width, split] of [[1200, false], [900, true], [1500, true], [800, false]]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate((split) => window.wrappingTrial.store.getState().setViewMode(split ? 'split' : 'edit'), split);
    await expect(page.locator('.monaco-editor .view-lines')).toBeVisible();
    await page.locator('.monaco-editor').hover();
    await expect.poll(() => horizontalVisible(page)).toBe(false);
    await expect.poll(() => page.evaluate(() => {
      const { monaco } = window.wrappingTrial;
      const editor = monaco.editor.getEditors()[0];
      return editor.getOption(monaco.editor.EditorOption.wrappingInfo).wrappingColumn;
    })).toBeGreaterThan(0);
  }
});

test('scrollbar hover respects Monaco visibility and wrap can still be toggled', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => window.wrappingTrial.config.getState().setConfig('wordWrap', false));
  // No overflow: hovering must not resurrect Monaco's invisible scrollbar.
  await expect.poll(() => horizontalVisible(page)).toBe(false);
  await page.evaluate(() => window.wrappingTrial.store.getState().replaceTabContent('/wrapping.md', { content: 'x'.repeat(4000) }));
  await expect.poll(() => horizontalVisible(page)).toBe(true);
  await page.evaluate(() => window.wrappingTrial.config.getState().setConfig('wordWrap', true));
  await expect.poll(() => horizontalVisible(page)).toBe(false);
  await page.evaluate(() => window.wrappingTrial.monaco.editor.getEditors()[0].updateOptions({ wordWrapOverride1: 'off' }));
  await expect.poll(() => horizontalVisible(page)).toBe(true);
  await page.evaluate(() => window.wrappingTrial.config.getState().setConfig('wordWrap', false));
  await expect.poll(() => horizontalVisible(page)).toBe(true);
  await page.evaluate(() => window.wrappingTrial.config.getState().setConfig('wordWrap', true));
  await expect.poll(() => horizontalVisible(page)).toBe(true);
  await page.evaluate(() => window.wrappingTrial.monaco.editor.getEditors()[0].updateOptions({ wordWrapOverride1: 'inherit' }));
  await expect.poll(() => horizontalVisible(page)).toBe(false);
});

test('historical diff wraps both panes without horizontal scrollbars', async ({ page }) => {
  await setup(page);
  await page.evaluate(async () => {
    const { store } = window.wrappingTrial;
    store.getState().replaceTabContent('/wrapping.md', { content: 'current text '.repeat(180) });
    const { default: history } = await import('/src/store/useHistoryStore.js');
    history.getState().setDiff({ tabId: '/wrapping.md', timestamp: 1, content: 'historical text '.repeat(180) });
  });
  // Markdown 历史默认显示渲染结果，切到源码比较后只检查比较窗口，主编辑器仍会在后台保留。
  await expect(page.locator('.history-markdown-draft')).toBeVisible();
  await page.locator('.footer__mode-toggle').click();
  const comparison = page.locator('.history-diff__editor');
  await expect(comparison.locator('.monaco-editor')).toHaveCount(2);
  await comparison.hover();
  await expect.poll(() => horizontalVisible(comparison)).toBe(false);
  await expect.poll(() => page.evaluate(() => {
    const { monaco } = window.wrappingTrial;
    const diff = monaco.editor.getDiffEditors()[0];
    return [diff.getOriginalEditor(), diff.getModifiedEditor()]
      .map((editor) => editor.getOption(monaco.editor.EditorOption.wrappingInfo).wrappingColumn > 0);
  })).toEqual([true, true]);
});

test('IME composition across a wrapped line does not scroll or overlap the editor line', async ({ page }) => {
  await setup(page);
  await page.setViewportSize({ width: 540, height: 700 });
  const line = '* [ ] Markdown 预览无法渲染 Base64 的图片以及 base64 的图片';
  await page.evaluate((text) => {
    const { store } = window.wrappingTrial;
    store.getState().setSidebarVisible(false);
    store.getState().replaceTabContent('/wrapping.md', { content: `\n\n\n\n${text}\n` });
  }, line);
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('base64');
  await page.evaluate(() => {
    const { monaco } = window.wrappingTrial;
    const editor = monaco.editor.getEditors()[0];
    editor.setPosition({ lineNumber: 5, column: editor.getModel().getLineMaxColumn(5) });
    editor.focus();
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'ying', selectionStart: 4, selectionEnd: 4 });
  const state = await page.evaluate(() => {
    const ta = document.querySelector('.monaco-editor textarea.inputarea');
    const wrappedLine = [...document.querySelectorAll('.monaco-editor .view-line')]
      .find((el) => el.textContent.includes('ying'));
    return {
      value: ta.value,
      scrollLeft: ta.scrollLeft,
      taTop: ta.getBoundingClientRect().top,
      lineTop: wrappedLine?.getBoundingClientRect().top ?? null,
    };
  });
  expect(state.value).toBe('ying');
  expect(state.scrollLeft).toBe(0);
  expect(state.lineTop).not.toBeNull();
  expect(Math.abs(state.taTop - state.lineTop)).toBeLessThan(2);
  await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
});

test('split source pane remeasures late webfonts and never clips wrapped CJK, ASCII or emoji lines', async ({ page }) => {
  test.setTimeout(60000);
  let releaseFonts;
  const fontGate = new Promise((resolve) => {
    releaseFonts = resolve;
  });
  await page.route('**/*.woff2', async (route) => {
    if (/JetBrainsMono|SourceHanSans/i.test(route.request().url())) {
      await fontGate;
    }
    await route.continue();
  });
  await page.setViewportSize({ width: 1320, height: 850 });
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  const content = [
    '# MDE (Markdown Editor) Code Wiki',
    '',
    '本文档旨在为 MDE (Markdown Editor)项目提供全面、结构化的代码架构与实现指南。MDE 是一个基于 Tauri 2 + React + Monaco Editor + Milkdown 构建的跨平台 Markdown 编辑器，支持本地文件管理、多视图编辑及增量云同步。',
    '',
    'MDE 项目采用**客户端-云端**混合架构。客户端是一个依托 Tauri 的跨平台桌面/移动应用，云端则是一个基于 NestJS 的同步服务。',
    '',
    '🎉🚀✅⚠️✨🔥💡📌'.repeat(6) + ' mixed tail',
  ].join('\n');
  await page.evaluate(async (text) => {
    const { preloadMonacoEditor } = await import('/src/utils/monacoRuntimeBoot.js');
    await preloadMonacoEditor();
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('autoSave', false);
    config.getState().setConfig('wordWrap', true);
    store.getState().setSidebarVisible(false);
    store.getState().openFile({ path: '/split-wrap.md', name: 'split-wrap.md', content: text });
    store.getState().setViewMode('split');
  }, content);
  await expect(page.locator('.editor-content__workspace--split .md-preview h1')).toBeVisible();
  releaseFonts();
  await expect.poll(() => page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    const editor = monaco.editor.getEditors()[0];
    return editor.getOption(monaco.editor.EditorOption.fontInfo).typicalHalfwidthCharacterWidth;
  })).toBeGreaterThan(8);
  for (const [width, ratio] of [[1320, 0.5], [1180, 0.42], [1440, 0.58]]) {
    await page.setViewportSize({ width, height: 850 });
    await page.evaluate(async (nextRatio) => {
      const { default: store } = await import('/src/store/useEditorStore.js');
      store.getState().setSplitRatio(nextRatio);
    }, ratio);
    await expect.poll(() => page.evaluate(() => {
      const scrollable = document.querySelector('.monaco-editor .monaco-scrollable-element')?.getBoundingClientRect();
      if (!scrollable) return 1;
      const lines = [...document.querySelectorAll('.monaco-editor .view-line')];
      if (!lines.length) return 1;
      return Math.max(...lines.map((el) => {
        const spans = [...el.querySelectorAll('span')];
        const maxRight = spans.length ? Math.max(...spans.map((s) => s.getBoundingClientRect().right)) : scrollable.left;
        return maxRight - scrollable.right;
      }));
    })).toBeLessThanOrEqual(0);
  }
});

