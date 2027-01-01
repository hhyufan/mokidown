import { test, expect } from '@playwright/test';

/** 在真实文件标签里通过本地拦截的模型响应验证补全，不将用例内容发往外部。 */
async function start(page, mode, text, content = 'Hello') {
  await page.route('https://completion.invalid/**', (route) =>
    route.fulfill({ json: { choices: [{ message: { content: text } }] } }),
  );
  await page.goto('/');
  await page.locator('.editor-content__welcome').waitFor();
  await page.evaluate(
    async ({ mode, content }) => {
      const { default: store } = await import('/src/store/useEditorStore.js');
      const { default: config } = await import('/src/store/useConfigStore.js');
      const { saveInlineAi } = await import('/src/services/inlineCompletion.js');
      // 测试文档只有内存快照，自动保存会触发不存在的磁盘文件冲突并挤动正文。
      config.getState().setConfig('autoSave', false);
      await saveInlineAi({
        enabled: true,
        model: 'test',
        automatic: false,
        endpoint: 'https://completion.invalid/v1',
      });
      store.getState().setViewMode(mode);
      store.getState().openFile({ path: '/inline/demo.md', name: 'demo.md', content });
    },
    { mode, content },
  );
}

const rustSource = 'fn run() {\n    \n}';
const rustSuggestion = '\n        for item in items {\n            visit(item);\n        }';
const rustExpected = 'fn run() {\n    for item in items {\n        visit(item);\n    }\n}';

test('对比右栏的 Rust 多行补全只补缺少的缩进，撤销恢复原始空白', async ({ page }) => {
  await start(page, 'edit', rustSuggestion);
  await page.evaluate(async (modified) => {
    const { default: history } = await import('/src/store/useHistoryStore.js');
    const path = '/inline/main.rs';
    history.getState().openFileComparison(path, 'fn run() {}', {
      recoveryId: 'rust-indent', originalPath: path, modifiedPath: path,
      originalName: 'main.rs', modifiedName: 'main.rs', modified,
    }, 'Recovery');
  }, rustSource);
  const editor = page.locator('.history-diff[data-ready="true"] .editor.modified .monaco-editor').first();
  await expect(editor.locator('.view-lines')).toContainText('run', { timeout: 20000 });
  await page.evaluate(async () => {
    const { editor } = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    window.indentTrial = editor.getEditors().find((e) => e.getDomNode()?.closest('.editor.modified'));
    window.indentTrial.focus();
    window.indentTrial.setPosition({ lineNumber: 2, column: 5 });
  });
  const request = page.waitForRequest('https://completion.invalid/**', { timeout: 5000 });
  await page.keyboard.press('Alt+Backslash');
  const input = JSON.parse((await request).postDataJSON().messages[1].content);
  expect(input.prefix.replaceAll('\r', '')).toBe('fn run() {\n    ');
  const ghost = editor.locator('.view-lines .ghost-text-decoration').filter({ hasText: 'for' }).first();
  await expect(ghost).toBeVisible();
  const before = await ghost.boundingBox();
  await page.keyboard.press('Tab');
  /** 保留每行行首的确切空格，不能仅比较渲染后合并过空白的文本。 */
  const readDraft = () => page.evaluate(() => window.indentTrial.getValue().replaceAll('\r', ''));
  await expect.poll(readDraft).toBe(rustExpected);
  await expect(ghost).toHaveCount(0);
  const after = await editor.locator('.view-lines').getByText(/^for\b/).first().boundingBox();
  expect(Math.abs(before.x - after.x)).toBeLessThan(2);
  await page.keyboard.press('Control+z');
  await expect.poll(readDraft).toBe(rustSource);
  await page.evaluate(async () => {
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('insertSpaces', false);
    config.getState().setConfig('tabSize', 4);
  });
  await expect.poll(() => page.evaluate(() => {
    const { tabSize, insertSpaces } = window.indentTrial.getModel().getOptions();
    return { tabSize, insertSpaces };
  })).toEqual({ tabSize: 4, insertSpaces: false });
});

test('所见即所得 Rust 代码块与源码对比保留相同的相对缩进', async ({ page }) => {
  const fence = '\x60\x60\x60';
  await start(page, 'preview', rustSuggestion, fence + 'rust\n' + rustSource + '\n' + fence);
  const code = richEditor(page).locator('.milkdown-code-block .cm-content');
  await code.locator('.cm-line').nth(1).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Alt+Backslash');
  const ghost = code.locator('.moki-ai-ghost');
  await expect(ghost).toBeVisible();
  expect(await ghost.textContent()).toBe('for item in items {\n        visit(item);\n    }');
  await page.keyboard.press('Tab');
  await expect(ghost).toHaveCount(0);
  expect(await code.locator('.cm-line').allTextContents()).toEqual(rustExpected.split('\n'));
});

test('块间横线光标可以自动和手动补全，接受及撤销只影响插入的块', async ({ page }) => {
  await start(page, 'preview', '新段落\n\n## 新标题', '前文\n\n<div>原有块</div>\n\n\n# 后文');
  const editor = richEditor(page);
  await expect(editor.locator(':scope > p')).toHaveCount(2);
  await editor.locator(':scope > p').last().click();
  await page.evaluate(async () => {
    const { applyCompletionPreferences } = await import('/src/services/inlineCompletion.js');
    applyCompletionPreferences({ automatic: true, delay: 180 });
  });
  const response = page.waitForRequest('https://completion.invalid/**', { timeout: 5000 });
  await page.keyboard.press('Backspace');
  await expect(editor.locator('.ProseMirror-gapcursor')).toHaveCount(1);
  const messages = (await response).postDataJSON().messages;
  expect(JSON.parse(messages[1].content)).toMatchObject({ prefix: '前文\n', suffix: '\n# 后文' });
  const ghost = editor.locator('.moki-ai-ghost');
  await expect(ghost).toHaveText(['新段落', '新标题']);
  await expect(page.locator('.moki-completion-toolbar')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ghost).toHaveCount(0);
  await page.keyboard.press('Alt+Backslash');
  await expect(ghost).toHaveText(['新段落', '新标题']);
  await page.keyboard.press('Tab');
  await expect(ghost).toHaveCount(0);
  await expect(editor.locator(':scope > p')).toHaveText(['前文', '新段落']);
  await expect(editor.locator('h2 + h1')).toHaveText('后文');
  await page.keyboard.press('Control+z');
  await expect(editor.locator('h2:not(.moki-ai-ghost)')).toHaveCount(0);
  await expect(editor).toContainText('原有块');
  await expect(editor.locator('h1')).toHaveText('后文');
});

test('空列表项保留前后结构并拒绝用产品介绍复述下一项', async ({ page }) => {
  const content = '- [指南](guide.md)\n- [说明](manual.md)\n- \n- 欢迎通过 [Issues](issues) 反馈问题。';
  await start(page, 'preview', '这是一个桌面编辑器。欢迎通过 Issues 反馈问题。', content);
  const editor = richEditor(page);
  await expect(editor.locator('li')).toHaveCount(4);
  await editor.locator('li').nth(2).locator('p').click();
  const response = page.waitForResponse('https://completion.invalid/**');
  await page.keyboard.press('Alt+Backslash');
  const reply = await response;
  const messages = reply.request().postDataJSON().messages;
  const { prefix, suffix } = JSON.parse(messages[1].content);
  expect(prefix).toBe('- [指南]\n- [说明]\n- ');
  expect(suffix).toContain('\n- 欢迎通过 [Issues] 反馈问题。');
  expect(messages[0].content).toContain('link index');
  await reply.finished();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(editor.locator('.moki-ai-ghost')).toHaveCount(0);
  await expect(page.locator('.moki-completion-toolbar')).toHaveCount(0);
});

test('内联建议工具栏随编辑器壁纸定位，切换背景后仍可接受建议', async ({ page }, testInfo) => {
  await start(page, 'preview', '参与本项目。', '# 参与指南\n\n欢迎阅读与');
  await page.evaluate(async () => {
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().loadConfig({ backgroundEnabled: true, defaultBackgroundEnabled: true });
  });
  const editor = richEditor(page);
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Alt+Backslash');
  const toolbar = page.locator('body > .moki-completion-toolbar');
  await expect(toolbar).toBeVisible();
  await expect(toolbar).toHaveCSS('background-image', /mokidown-.*\.webp/);
  await expect.poll(() => toolbar.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return ['x', 'y'].every(axis =>
      Math.abs(parseFloat(el.style.getPropertyValue('--moki-popup-' + axis)) - rect[axis]) < 1);
  })).toBe(true);
  await toolbar.screenshot({ path: testInfo.outputPath('suggestion-toolbar.png') });
  await page.evaluate(async () => {
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().loadConfig({ backgroundEnabled: false, defaultBackgroundEnabled: false });
  });
  await expect(toolbar).toHaveCSS('background-image', 'none');
  await toolbar.locator('[data-action="accept"]').click();
  await expect(toolbar).toHaveCount(0);
  await expect(editor).toContainText('欢迎阅读与参与本项目。');
});

for (const kind of ['Markdown', 'CodeMirror', 'Monaco']) {
  test(kind + ' 建议栏左右切换不改光标，回车执行选中操作，快捷键可直接重新生成', async ({ page }) => {
    const block = kind === 'CodeMirror';
    const source = kind === 'Monaco';
    await start(page, source ? 'edit' : 'preview', ' world', block ? '```js\nHello\n```' : 'Hello');
    const editor = source ? page.locator('.monaco-editor .view-lines').first()
      : block ? richEditor(page).locator('.cm-content') : richEditor(page);
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Alt+Backslash');
    const bar = page.locator('.moki-completion-toolbar');
    const current = bar.locator('[aria-current="true"]');
    await expect(bar).toBeVisible();
    await expect(bar.locator('[data-action="retry"] kbd')).toHaveText('Alt+\\');
    await expect(current).toHaveAttribute('data-action', 'accept');
    await page.keyboard.press('ArrowLeft');
    await expect(current).toHaveAttribute('data-action', 'dismiss');
    await page.keyboard.press('ArrowLeft');
    await expect(current).toHaveAttribute('data-action', 'retry');
    await expect.poll(() => bar.evaluate((el) => {
      const thumb = el.querySelector('.moki-completion-toolbar__thumb').getBoundingClientRect();
      const active = el.querySelector('[aria-current="true"]').getBoundingClientRect();
      return Math.max(Math.abs(thumb.x - active.x), Math.abs(thumb.width - active.width));
    })).toBeLessThan(1);
    for (const key of ['Enter', 'Alt+Backslash']) {
      const sent = page.waitForRequest('https://completion.invalid/**', { timeout: 5000 });
      await page.keyboard.press(key);
      const body = (await sent).postDataJSON();
      expect(JSON.parse(body.messages[1].content)).toMatchObject({ prefix: 'Hello', suffix: '' });
      await expect(bar).toBeVisible();
      await expect(current).toHaveAttribute('data-action', 'accept');
    }
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(current).toHaveAttribute('data-action', 'dismiss');
    await page.keyboard.press('Enter');
    await expect(bar).toHaveCount(0);
    await expect(editor).not.toContainText('world');
    await page.keyboard.press('Alt+Backslash');
    await expect(bar).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(editor).toContainText(/Hello\s+world/);
    await expect(bar).toHaveCount(0);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('!');
    await expect(editor).toContainText(/Hello\s+worl!d/);
  });
}

test('浏览器光标刚换段就手动补全，使用新的落点而不等待异步选区事件', async ({ page }) => {
  await start(page, 'preview', ' world', 'Hello\n\nNext');
  const editor = richEditor(page);
  await editor.locator('p').last().click();
  await page.keyboard.press('Control+End');
  const request = page.waitForRequest('https://completion.invalid/**', { timeout: 5000 });
  await editor.evaluate((el) => {
    const text = el.querySelector('p').firstChild;
    window.getSelection().collapse(text, text.length);
    el.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true, cancelable: true, code: 'Backslash', altKey: true,
    }));
  });
  const context = JSON.parse((await request).postDataJSON().messages[1].content);
  expect(context.prefix).toBe('Hello');
  expect(context.suffix).toContain('Next');
  await expect(page.locator('.moki-completion-toolbar')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(editor.locator('p')).toHaveText(['Hello world', 'Next']);
});

test('建议栏让出组词和普通回车，减少动态效果时滑块直接定位且 Tab 始终接受', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await start(page, 'preview', ' world');
  const editor = richEditor(page);
  await editor.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Alt+Backslash');
  const bar = page.locator('.moki-completion-toolbar');
  await expect(bar).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(bar).toHaveCount(0);
  await expect(editor.locator('p')).toHaveCount(2);
  await expect(editor).not.toContainText('world');

  await editor.locator('p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Alt+Backslash');
  await expect(bar).toBeVisible();
  await expect(bar.locator('.moki-completion-toolbar__thumb')).toHaveCSS('transition-duration', '0s');
  await page.keyboard.press('ArrowRight');
  const forwarded = await editor.evaluate((el) => {
    let count = 0;
    /** 在编辑器收到组合键前记录放行次数，避免模拟选区变更主动关闭候选。 */
    function observe(event) {
      if (!event.defaultPrevented) count++;
      event.stopPropagation();
    }
    document.body.addEventListener('keydown', observe, true);
    try {
      for (const init of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }]) {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, ...init }));
      }
    } finally {
      document.body.removeEventListener('keydown', observe, true);
    }
    return count;
  });
  expect(forwarded).toBe(3);
  await expect(bar.locator('[aria-current="true"]')).toHaveAttribute('data-action', 'retry');
  await page.keyboard.press('Tab');
  await expect(bar).toHaveCount(0);
  await expect(editor).toContainText('Hello world');
});

test('Markdown 表格仅在接受时写入，取消保留原文', async ({ page }) => {
  await start(page, 'preview', '| A | B |\n| --- | --- |\n| 1 | 2 |');
  const editor = page
    .locator('.editor-content__editable-preview:not([data-inactive]) .ProseMirror')
    .first();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Alt+Backslash');
  await expect(editor.locator('.moki-ai-ghost table')).toBeVisible();
  await expect(page.locator('.moki-completion-toolbar')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor.locator('table')).toHaveCount(0);
  await page.keyboard.press('Alt+Backslash');
  await expect(editor.locator('.moki-ai-ghost table')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(editor.locator('.moki-ai-ghost')).toHaveCount(0);
  await expect(editor.locator('table')).toContainText('2');
  await page.keyboard.press('Control+z');
  await expect(editor.locator('table')).toHaveCount(0);
});

test('Markdown 幽灵补全预览 Mermaid 图，取消不留源码，接受后继续渲染', async ({ page }) => {
  await start(
    page,
    'preview',
    '- **步骤**\n\n```mermaid\nflowchart LR\n  A[Start] --> B[Finish]\n```',
  );
  const editor = page
    .locator('.editor-content__editable-preview:not([data-inactive]) .ProseMirror')
    .first();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  const ghost = editor.locator('.moki-ai-ghost');
  const diagram = ghost.locator('.md-preview__mermaid svg').first();
  await page.keyboard.press('Alt+Backslash');
  await expect(diagram).toBeVisible({ timeout: 12000 });
  await expect(ghost.locator('pre')).toHaveCount(0);
  await expect(ghost.locator('strong')).toHaveText('步骤');
  await page.keyboard.press('Escape');
  await expect(ghost).toHaveCount(0);
  await expect(editor.locator('.md-preview__mermaid')).toHaveCount(0);
  await expect(editor).not.toContainText('flowchart');
  await page.keyboard.press('Alt+Backslash');
  await expect(diagram).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(ghost).toHaveCount(0);
  await expect(editor.locator('.milkdown-code-block .md-preview__mermaid svg').first()).toBeVisible(
    { timeout: 10000 },
  );
  await page.keyboard.press('Control+z');
  await expect(editor.locator('.milkdown-code-block')).toHaveCount(0);
});

test('所见即所得列表补全将字面量 CRLF 还原为同一项内的段落', async ({ page }) => {
  await start(page, 'preview', '上元\\r\\n\\r\\n  灯火映江面。\\r\\n\\r\\n  行人过小桥。', '- 密州');
  const item = richEditor(page).locator('li');
  await item.locator('p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Alt+Backslash');
  await expect(item.locator('p.moki-ai-ghost')).toHaveText(['灯火映江面。', '行人过小桥。']);
  await page.keyboard.press('Tab');
  await expect(item.locator('.moki-ai-ghost')).toHaveCount(0);
  await expect(item.locator('p')).toHaveText(['密州上元', '灯火映江面。', '行人过小桥。']);
  await page.keyboard.press('Control+z');
  await expect(item.locator('p')).toHaveText(['密州']);
});

test('Monaco 列表补全将字面量 CRLF 预览为多段，接受和撤销保留原文换行', async ({ page }) => {
  const content = '- 春景\r\n\r\n  前一段。\r\n\r\n- 蝶恋花 · ';
  const addition = '密州上元\r\n\r\n  灯火映江面。\r\n\r\n  行人过小桥。';
  await start(page, 'edit', addition.replaceAll('\r\n', '\\r\\n'), content);
  const editor = page.locator('.monaco-editor').first();
  await editor.locator('.view-lines').click();
  await page.keyboard.press('Control+End');
  /** 从实际模型读取换行和缩进，避免 DOM 合并空白掩盖错误。 */
  const read = () => page.evaluate(async () => {
    const { editor } = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    return editor.getEditors().find((e) => e.hasTextFocus()).getValue();
  });
  const original = await read();
  expect(original.replaceAll('\r', '')).toBe(content.replaceAll('\r', ''));
  await page.keyboard.press('Alt+Backslash');
  await expect(editor.locator('.ghost-text-decoration').first()).toContainText('密州上元');
  await expect(editor.locator('.ghost-text').filter({ hasText: '灯火' }).first()).toBeVisible();
  await expect(editor.locator('.ghost-text').filter({ hasText: '行人' }).first()).toBeVisible();
  expect(await read()).toBe(original);
  await page.keyboard.press('Tab');
  await expect.poll(read).toBe(original + (original.includes('\r') ? addition : addition.replaceAll('\r', '')));
  await page.keyboard.press('Control+z');
  await expect.poll(read).toBe(original);
});

test('Monaco 内联候选可用 Tab 接受', async ({ page }) => {
  await start(page, 'edit', ' world');
  const editor = page.locator('.monaco-editor').first();
  await editor.locator('.view-lines').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Alt+Backslash');
  await expect(editor.locator('.ghost-text,.ghost-text-decoration').first()).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(editor.locator('.view-lines')).toContainText(/Hello\s+world/);
  await expect(editor.locator('.ghost-text,.ghost-text-decoration')).toHaveCount(0);
});

for (const mode of ['preview', 'edit']) {
  test(mode + ' 自动补全只显示停顿后的候选，Esc 不改正文', async ({ page }) => {
    await start(page, mode, ' visible');
    const rich = mode === 'preview';
    const panel = page
      .locator(
        rich
          ? '.editor-content__editable-preview:not([data-inactive]) .ProseMirror'
          : '.monaco-editor .view-lines',
      )
      .first();
    await panel.click();
    await page.keyboard.press('Control+End');
    await page.evaluate(async () => {
      const { applyCompletionPreferences } = await import('/src/services/inlineCompletion.js');
      applyCompletionPreferences({ automatic: true, delay: 180 });
    });
    await page.keyboard.type('abc');
    const ghost = page
      .locator(
        rich
          ? '.moki-ai-ghost'
          : '.monaco-editor .ghost-text,.monaco-editor .ghost-text-decoration',
      )
      .first();
    await expect(ghost).toBeVisible();
    await expect(page.locator('.moki-completion-toolbar')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.moki-completion-toolbar')).toHaveCount(0);
    await expect(ghost).toHaveCount(0);
    await expect(panel).toContainText('Helloabc');
    await expect(panel).not.toContainText('visible');
  });
}

/** 提供真实 Milkdown 的可编辑区域，避免取到后台标签里的镜像。 */
function richEditor(page) {
  return page
    .locator('.editor-content__editable-preview:not([data-inactive]) .ProseMirror')
    .first();
}

test('代码围栏按语言补全，在 CodeMirror 中接受和撤销，不发送围栏外文本', async ({ page }) => {
  await start(page, 'preview', 'onsole.log(42);', 'Outside\n\n```javascript\nc\n```');
  const code = richEditor(page).locator('.cm-content');
  await code.click();
  await page.keyboard.press('End');
  const sent = page.waitForRequest('https://completion.invalid/**', { timeout: 4000 });
  await page.keyboard.press('Alt+Backslash');
  const body = (await sent).postDataJSON();
  expect(JSON.parse(body.messages[1].content)).toMatchObject({
    language: 'javascript',
    prefix: 'c',
    suffix: '',
  });
  const ghost = code.locator('.moki-ai-ghost');
  await expect(ghost).toHaveText('onsole.log(42);');
  await expect(page.locator('.moki-completion-toolbar')).toBeVisible();
  await expect
    .poll(() =>
      ghost
        .locator('span')
        .evaluateAll((nodes) => new Set(nodes.map((node) => getComputedStyle(node).color)).size),
    )
    .toBeGreaterThan(1);
  await page.keyboard.press('Escape');
  await expect(ghost).toHaveCount(0);
  await page.keyboard.press('Alt+Backslash');
  await expect(ghost).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(ghost).toHaveCount(0);
  await expect(code).toHaveText('console.log(42);');
  await page.keyboard.press('Control+z');
  await expect(code).toHaveText('c');
  await page.evaluate(async () => {
    const { applyCompletionPreferences } = await import('/src/services/inlineCompletion.js');
    applyCompletionPreferences({ automatic: true, delay: 180 });
  });
  await page.keyboard.type('x');
  await expect(ghost).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(code).toHaveText('cx');
});

for (const heading of ['Head', ''])
  test(
    '补全接在' + (heading ? '已有' : '空') + '标题光标处，后续段落和子标题在 Tab 前后位置一致',
    async ({ page }) => {
      await start(page, 'preview', 'tail\n\n### Chapter\n\nMore', heading ? '## Head' : 'Hello');
      const editor = richEditor(page);
      const title = editor.locator('h2');
      if (heading) {
        await title.click();
        await page.keyboard.press('End');
      } else {
        await editor.click();
        await page.keyboard.press('Control+End');
        await page.keyboard.press('Enter');
        await page.keyboard.type('## ');
        await expect(title).toBeVisible();
      }
      await page.keyboard.press('Alt+Backslash');
      const suffix = title.locator('.moki-ai-ghost');
      await expect(suffix).toHaveText('tail');
      await expect(editor.locator('h3')).toHaveText('Chapter');
      await page.evaluate(() => document.fonts.ready);
      const before = await suffix.boundingBox();
      const next = await editor.locator('h3').boundingBox();
      await page.keyboard.press('Tab');
      await expect(editor.locator('.moki-ai-ghost')).toHaveCount(0);
      await expect(title).toContainText(heading + 'tail');
      const after = await title.evaluate((el) => {
        const range = document.createRange();
        const node =
          Array.from(el.childNodes).find(
            (n) => n.nodeType === 3 && n.textContent.includes('tail'),
          ) ?? el.lastChild;
        range.setStart(node, node.length - 4);
        range.setEnd(node, node.length);
        return range.getBoundingClientRect().toJSON();
      });
      const accepted = await editor.locator('h3').boundingBox();
      for (const axis of ['x', 'y']) {
        expect(Math.abs(after[axis] - before[axis])).toBeLessThan(2);
        expect(Math.abs(next[axis] - accepted[axis])).toBeLessThan(2);
      }
    },
  );

for (const [kind, content, selector] of [
  ['表格', '| Header | Next |\n| --- | --- |\n| Hello | Bye |', 'td'],
  ['列表', '- Hello', 'li p'],
  ['引用', '> Hello', 'blockquote p'],
])
  test(kind + '中优先在光标所在行接受补全', async ({ page }) => {
    await start(page, 'preview', ' world', content);
    const editor = richEditor(page);
    const target = editor.locator(selector).first();
    await target.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Alt+Backslash');
    await expect(target.locator('.moki-ai-ghost')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(target.locator('.moki-ai-ghost')).toHaveCount(0);
    await expect(target).toContainText('Hello world');
    if (kind === '表格') {
      await page.keyboard.press('Tab');
      await page.keyboard.type('Next');
      await expect(editor.locator('td').nth(1)).toContainText('Next');
    }
  });

for (const block of [true, false])
  test((block ? '块级' : '行内') + '公式中按 LaTeX 续写，保留反斜线', async ({ page }) => {
    await start(page, 'preview', '\\frac{1}{2}');
    const editor = richEditor(page);
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type(block ? '$$ x+' : '$x+');
    const sent = page.waitForRequest('https://completion.invalid/**', { timeout: 4000 });
    await page.keyboard.press('Alt+Backslash');
    const request = JSON.parse((await sent).postDataJSON().messages[1].content);
    expect(request.language).toBe('latex');
    await expect(editor.locator('.moki-ai-ghost')).toHaveText('\\frac{1}{2}');
    await page.keyboard.press('Tab');
    await expect(editor.locator('.moki-ai-ghost')).toHaveCount(0);
    await expect(editor).toContainText('x+\\frac{1}{2}');
  });

test('行内代码按字面插入星号，不把代码变成加粗文字', async ({ page }) => {
  await start(page, 'preview', '**z**', 'a `test` b');
  const editor = richEditor(page);
  await editor.locator('code').first().click();
  await page.keyboard.press('Alt+Backslash');
  await expect(editor.locator('.moki-ai-ghost')).toHaveText('**z**');
  await page.keyboard.press('Tab');
  await expect(editor.locator('strong')).toHaveCount(0);
  await expect(editor.locator('code').first()).toContainText('**z**');
});

test('重复标题只显示一次，后续章节与带颜色的代码块单独排版', async ({ page }) => {
  const fence = '\x60\x60\x60';
  await start(
    page,
    'preview',
    '\n# Mermaid 演示\n\n## 概述\n\n' + fence + 'js\nconst n = 42\n' + fence,
    '# Mermaid演示',
  );
  const editor = richEditor(page);
  const title = editor.locator('h1');
  await title.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Alt+Backslash');
  await expect(editor.locator('h2.moki-ai-ghost')).toHaveText('概述');
  await expect(editor.locator('pre.moki-ai-ghost .moki-ai-token').first()).toBeVisible();
  await expect(title).toHaveText('Mermaid演示');
  await page.keyboard.press('Tab');
  await expect(title).toHaveText('Mermaid演示');
  await expect(editor.locator('h2')).toHaveText('概述');
  await expect(editor.locator('.cm-content')).toHaveText('const n = 42');
  await page.keyboard.press('Control+z');
  await expect(editor.locator('h2')).toHaveCount(0);
});

test('Mermaid 围栏里只显示新边的语法高亮，接受后不会产生嵌套围栏', async ({ page }, testInfo) => {
  const fence = '\x60\x60\x60';
  const source = 'flowchart TD\n    A[Start] --> B{Decision}';
  const body = '    B -->|Yes| C[Action 1]\n    B -->|No| D[Action 2]';
  await start(
    page,
    'preview',
    '\n' + fence + 'mermaid\n' + source + '\n' + body + '\n' + fence,
    fence + 'mermaid\n' + source + '\n' + fence,
  );
  const block = richEditor(page).locator('.milkdown-code-block').first();
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useThemeStore.js');
    store.getState().setTheme('dark');
    document.documentElement.dataset.theme = 'dark';
  });
  await block.hover();
  const code = block.locator('.cm-content');
  await block.locator('.preview-toggle-button').click();
  await code.locator('.cm-line').last().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Alt+Backslash');
  const ghost = code.locator('.moki-ai-ghost');
  await expect(ghost.locator('.mermaid-token-operator').first()).toBeVisible();
  expect(await ghost.textContent()).toBe('\n' + body);
  await expect(ghost).toHaveCSS('opacity', '0.68');
  await expect(ghost.locator('.mermaid-token-node').first()).toBeVisible();
  const before = await ghost.locator('.mermaid-token-node').first().boundingBox();
  await code.screenshot({ path: testInfo.outputPath('diagram-ghost-dark.png') });
  await page.keyboard.press('Tab');
  await expect(ghost).toHaveCount(0);
  await expect(code.locator('.cm-line')).toHaveText((source + '\n' + body).split('\n'));
  const accepted = code.locator('.cm-line').nth(2).locator('.mermaid-token-node').first();
  await expect(accepted).toHaveText('B');
  const after = await accepted.boundingBox();
  await code.screenshot({ path: testInfo.outputPath('diagram-accepted-dark.png') });
  for (const axis of ['x', 'y'])
    expect(Math.abs(before[axis] - after[axis]), '连线起始位置 ' + axis).toBeLessThan(2);
  await block.hover();
  await block.locator('.preview-toggle-button').click();
  await expect(block.locator('.md-preview__mermaid svg').first()).toBeVisible({ timeout: 12000 });
  await expect(block.locator('.mermaid-diagnostic')).toHaveCount(0);
});

test('转义换行的多幅图独立预览，Tab 后保留章节层级和图表', async ({ page }) => {
  const text =
    '2. 時序圖\\nsequenceDiagram\\n A->>B: 請求\\n B->>A: 回應\\n\\n3. 類別圖\\nclassDiagram\\n class A {\\n +method()\\n }';
  await start(page, 'preview', text, '## 1. 流程圖');
  const editor = richEditor(page);
  await editor.locator('h2').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Alt+Backslash');
  await expect(editor.locator('h2')).toHaveText(['1. 流程圖', '2. 時序圖', '3. 類別圖']);
  await expect(editor.locator('.moki-ai-ghost .md-preview__mermaid svg')).toHaveCount(2, {
    timeout: 12000,
  });
  await page.keyboard.press('Tab');
  await expect(editor.locator('h2')).toHaveText(['1. 流程圖', '2. 時序圖', '3. 類別圖']);
  await expect(editor.locator('.milkdown-code-block')).toHaveCount(2);
  await expect(editor).not.toContainText('\\n');
});

test('Monaco 源码围栏只发送代码，候选分色并在取消后释放高亮', async ({ page }, testInfo) => {
  const fence = '\x60\x60\x60';
  await start(
    page,
    'edit',
    'onsole.log(42);\nconst label = "MokiDown";',
    '文档\n\n' + fence + 'javascript\nc\n' + fence,
  );
  const editor = page.locator('.monaco-editor').first();
  await editor.locator('.view-lines').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  const sent = page.waitForRequest('https://completion.invalid/**', { timeout: 5000 });
  await page.keyboard.press('Alt+Backslash');
  const request = JSON.parse((await sent).postDataJSON().messages[1].content);
  expect(request).toMatchObject({ language: 'javascript', prefix: 'c', suffix: '' });
  await expect(editor.locator('.ghost-text-decoration').first()).toBeVisible();
  /** 只统计本次临时候选创建的高亮范围。 */
  const colors = () =>
    page.evaluate(
      () => [...CSS.highlights.keys()].filter((k) => k.startsWith('moki-ghost-')).length,
    );
  await expect.poll(colors).toBeGreaterThan(1);
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...CSS.highlights]
          .filter(([key]) => key.startsWith('moki-ghost-'))
          .flatMap(([, group]) => [...group].map((range) => range.toString()))
          .join(' '),
      ),
    )
    .toContain('MokiDown');
  await editor.screenshot({ path: testInfo.outputPath('monaco-ghost-light.png') });
  await page.keyboard.press('Escape');
  await expect.poll(colors).toBe(0);
});

for (const mode of ['preview', 'edit']) {
  test(mode + ' 恢复比较仅在右栏补全，工具栏可以重试、取消并接受校订', async ({ page }) => {
    test.setTimeout(60000);
    await start(page, 'preview', ' world');
    await page.evaluate(async (mode) => {
      const { default: history } = await import('/src/store/useHistoryStore.js');
      const file = '/inline/demo.md';
      const id = history.getState().openFileComparison(file, 'Original text', {
        recoveryId: 'demo', originalPath: file, modifiedPath: file,
        originalName: 'demo.md', modifiedName: 'demo.md',
        originalLabel: 'Disk', modifiedLabel: 'Draft', modified: 'Hello',
      }, 'Recovery');
      if (mode === 'edit') history.getState().toggleViewMode(id);
    }, mode);
    const review = page.locator('.history-diff');
    const rich = mode === 'preview';
    const editor = review.locator(rich
      ? '.history-markdown-draft__pane[data-side="modified"] .ProseMirror'
      : '.editor.modified .view-lines');
    const original = review.locator(rich
      ? '.history-markdown-draft__pane[data-side="original"] .ProseMirror'
      : '.editor.original .view-lines');
    await expect(original).toContainText('Original text', { timeout: 25000 });
    if (rich) await expect(original).toHaveAttribute('contenteditable', 'false');
    await original.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Alt+Backslash');
    await expect(page.locator('.moki-completion-toolbar')).toHaveCount(0);
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Alt+Backslash');
    const bar = page.locator('.moki-completion-toolbar');
    await expect(bar).toBeVisible();
    const fileBar = await review.locator('.history-diff__files').boundingBox();
    expect((await bar.boundingBox()).y).toBeGreaterThanOrEqual(fileBar.y + fileBar.height);
    await page.screenshot({ path: '.cache/inline-diff-' + mode + '.png' });
    await bar.locator('[data-action="dismiss"]').click();
    await expect(bar).toHaveCount(0);
    await expect(editor).not.toContainText('world');
    await page.keyboard.press('Alt+Backslash');
    await expect(bar).toBeVisible();
    const regenerated = page.waitForRequest('https://completion.invalid/**', { timeout: 7000 });
    await bar.locator('[data-action="retry"]').click();
    await regenerated;
    await bar.locator('[data-action="accept"]').click();
    await expect(bar).toHaveCount(0);
    await expect(editor).toContainText(/Hello\s+world/);
    await expect(original).toContainText('Original text');
    await expect(review.locator('.history-diff__pending')).toBeVisible();
    await page.keyboard.insertText('!');
    await expect(editor).toContainText('world!');
    await page.evaluate(async () => {
      const { default: history } = await import('/src/store/useHistoryStore.js');
      history.getState().toggleViewMode();
    });
    await expect(review.locator(rich ? '.editor.modified .view-lines' : '.history-markdown-draft__pane[data-side="modified"] .ProseMirror')).toContainText(/Hello\s+world!/, { timeout: 15000 });
  });
}
