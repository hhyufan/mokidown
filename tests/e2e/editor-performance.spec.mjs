import { test, expect } from '@playwright/test';

/** 等待应用和编辑器测试入口就绪。 */
async function loadApplication(page) {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    const { preloadMonacoEditor } = await import('/src/utils/monacoRuntimeBoot.js');
    await preloadMonacoEditor();
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    config.getState().setConfig('autoSave', false);
    store.getState().setViewMode('edit');
    window.editorTrial = { store, config, monaco };
  });
}

test('tab switching reuses Monaco and document models while preserving edits, undo and view state', async ({ page }) => {
  test.setTimeout(60000);
  await loadApplication(page);
  await expect(page.locator('.tabbar__new-tab')).toHaveCount(0);
  await page.evaluate(() => {
    const { store } = window.editorTrial;
    store.getState().openFile({ path: '/a.md', name: 'a.md', content: 'alpha\n' + 'line\n'.repeat(100) });
  });
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('alpha');
  await expect(page.locator('.tabbar__new-tab')).toBeVisible();
  await page.evaluate(() => {
    const trial = window.editorTrial;
    trial.editor = trial.monaco.editor.getEditors()[0];
    trial.modelA = trial.editor.getModel();
    trial.editorCreates = 0; trial.modelCreates = 0;
    trial.editorListener = trial.monaco.editor.onDidCreateEditor(() => { trial.editorCreates += 1; });
    trial.modelListener = trial.monaco.editor.onDidCreateModel(() => { trial.modelCreates += 1; });
    trial.editor.pushUndoStop();
    trial.editor.executeEdits('typing', [{ range: new trial.monaco.Range(1, 6, 1, 6), text: ' edited' }]);
    trial.editor.pushUndoStop();
    trial.editor.setPosition({ lineNumber: 20, column: 3 });
    trial.editor.setScrollTop(300);
    trial.viewA = trial.editor.saveViewState();
    trial.store.getState().openFile({ path: '/b.md', name: 'b.md', content: 'beta' });
  });
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('beta');
  expect(await page.evaluate(() => window.editorTrial.store.getState().tabRenderList.map(({ name, modified }) => [name, modified])))
    .toEqual([['a.md', true], ['b.md', false]]);
  await page.evaluate(() => { window.editorTrial.modelB = window.editorTrial.editor.getModel(); });
  for (const path of ['/a.md', '/b.md', '/a.md']) {
    await page.evaluate((id) => window.editorTrial.store.getState().setActiveTab(id), path);
    await expect.poll(() => page.evaluate(() => window.editorTrial.editor.getModel().uri.path)).toBe(path);
  }
  expect(await page.evaluate(() => {
    const t = window.editorTrial;
    return { sameEditor: t.monaco.editor.getEditors()[0] === t.editor, sameModel: t.editor.getModel() === t.modelA,
      creates: t.editorCreates, models: t.modelCreates, position: t.editor.getPosition(), scroll: t.editor.getScrollTop() };
  })).toEqual({ sameEditor: true, sameModel: true, creates: 0, models: 1, position: { lineNumber: 20, column: 3 }, scroll: 300 });
  await page.evaluate(() => window.editorTrial.editor.trigger('test', 'undo', null));
  await expect.poll(() => page.evaluate(() => window.editorTrial.store.getState().getTabContent('/a.md'))).toMatch(/^alpha\n/);
  await page.evaluate(() => window.editorTrial.store.getState().closeTab('/b.md'));
  expect(await page.evaluate(() => window.editorTrial.modelB.isDisposed())).toBe(true);
  await page.evaluate(() => window.editorTrial.store.getState().replaceTabContent('/a.md', { content: 'external update' }));
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('external update');
  expect(await page.evaluate(() => window.editorTrial.editor.getModel() === window.editorTrial.modelA)).toBe(true);
  await page.evaluate(() => {
    const t = window.editorTrial;
    t.editorListener.dispose(); t.modelListener.dispose(); t.store.getState().closeTab('/a.md');
  });
  await expect(page.locator('.editor-content__welcome')).toBeVisible();
  await expect(page.locator('.tabbar__new-tab')).toHaveCount(0);
  expect(await page.evaluate(() => window.editorTrial.monaco.editor.getModels().length)).toBe(0);
});

test('reopening a virtual Monaco document clears redo entries from its disposed model', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await loadApplication(page);
  const file = { path: 'virtual.md', name: 'virtual.md', content: 'initial' };
  /** 打开用于性能计数的文档。 */
  const open = () => page.evaluate((doc) => window.editorTrial.store.getState().openFile(doc), file);
  await open();
  const lines = page.locator('.monaco-editor .view-lines');
  await expect(lines).toContainText('initial');
  await page.evaluate(async () => {
    const { monaco } = window.editorTrial;
    const editor = monaco.editor.getEditors()[0];
    for (const suffix of ['a', 'b']) {
      const end = editor.getModel().getLineMaxColumn(1);
      editor.executeEdits('test', [{ range: new monaco.Range(1, end, 1, end), text: suffix }]);
      editor.pushUndoStop();
    }
    await editor.getModel().undo();
  });
  await expect(lines).toContainText('initiala');
  await page.evaluate((id) => window.editorTrial.store.getState().closeTab(id), file.path);
  await expect(page.locator('.editor-content__welcome')).toBeVisible();
  await open();
  await expect(lines).toContainText('initial');
  expect(await page.evaluate(async () => {
    const model = window.editorTrial.monaco.editor.getEditors()[0].getModel();
    const canRedo = model.canRedo();
    await model.redo();
    return canRedo;
  })).toBe(false);
  expect(errors).toEqual([]);
});

test('同路径重开文本文件时清除旧图片令牌，普通文字仍能重做', async ({ page }) => {
  test.setTimeout(60000);
  await loadApplication(page);
  // 短图片使纯文本模型启用投影，但初始正文不会生成令牌，重开时内容完全相同。
  const content = 'initial data:image/png;base64,AAAA\n' + 'x'.repeat(280);
  const image = '![a](data:image/png;base64,' + 'AAAA'.repeat(600) + ')';
  const lines = page.locator('.monaco-editor .view-lines');
  for (const [name, insert] of [['image.txt', image], ['text.txt', '普通文字']]) {
    const path = '/' + name;
    /** 创建另一份文档以测试切换开销。 */
    const open = async () => {
      await page.evaluate(file => window.editorTrial.store.getState().openFile(file), { path, name, content });
      await expect(lines).toContainText('initial', { timeout: 15000 });
    };
    /** 关闭测试标签以测量资源释放。 */
    const close = async () => {
      await page.evaluate(id => window.editorTrial.store.getState().closeTab(id), path);
      await expect(page.locator('.editor-content__welcome')).toBeVisible();
    };
    await open();
    const before = await page.evaluate(async text => {
      const { monaco, store } = window.editorTrial;
      const editor = monaco.editor.getEditors()[0];
      const model = editor.getModel();
      editor.executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text }]);
      editor.pushUndoStop();
      const compact = model.getValue().includes('MokiBase64');
      const original = store.getState().getActiveTab().content;
      await model.undo();
      return { compact, original, canRedo: model.canRedo(), undone: model.getValue() };
    }, insert);
    expect(before).toEqual({ compact: insert === image, original: insert + content, canRedo: true, undone: content });
    await close();
    await open();
    const after = await page.evaluate(async () => {
      const { monaco, store } = window.editorTrial;
      const model = monaco.editor.getEditors()[0].getModel();
      const canRedo = model.canRedo();
      await model.redo();
      return { canRedo, source: store.getState().getActiveTab().content };
    });
    expect(after).toEqual({ canRedo: insert !== image, source: insert === image ? content : insert + content });
    await close();
  }
});

test('大型 Markdown 连续输入仅读取变更区域，滚动时按可视行更新颜色装饰', async ({ page }) => {
  test.setTimeout(60000);
  await loadApplication(page);
  await page.evaluate(() => {
    const trial = window.editorTrial;
    // 创建时安装探针，覆盖投影层提前绑定的 getValueInRange。
    trial.monaco.editor.onDidCreateModel(model => {
      if (model.uri.path !== '/typing.md') return;
      const read = model.getValue;
      const rangeRead = model.getValueInRange;
      /** 提供用例指定的模型正文读取行为。 */
      model.getValue = function(...args) { trial.fullReads++; return read.apply(this, args); };
      /** 统计指定文本范围的读取开销。 */
      model.getValueInRange = function(range, ...args) {
        if (range.startLineNumber === 1 && range.endLineNumber === model.getLineCount()) trial.fullReads++;
        return rangeRead.call(this, range, ...args);
      };
      trial.fullReads = 0;
    });
    const lines = Array.from({ length: 3200 }, (_, i) => 'line ' + i + (i < 1600 ? ' #0066cc' : ' #aa5500'));
    trial.original = ['# Large', ...lines, '![end](data:image/png;base64,' + 'ABCD'.repeat(4000) + ')'].join('\n');
    trial.store.getState().openFile({ path: '/typing.md', name: 'typing.md', content: trial.original });
  });
  const view = page.locator('.monaco-editor .view-lines');
  await expect(view).toContainText('Large', { timeout: 15000 });
  await expect(view.locator('.moki-inline-color-swatch').first()).toBeVisible();
  await expect(view.locator('.moki-inline-color-swatch').first()).toHaveCSS('background-color', 'rgb(0, 102, 204)');
  const result = await page.evaluate(async () => {
    const trial = window.editorTrial;
    const editor = trial.monaco.editor.getEditors()[0];
    const model = editor.getModel();
    const before = trial.fullReads;
    editor.pushUndoStop();
    for (let i = 0; i < 24; i++) {
      editor.executeEdits('typing', [{ range: new trial.monaco.Range(1, 8, 1, 8), text: 'x' }]);
    }
    editor.pushUndoStop();
    const fullReads = trial.fullReads - before;
    /** 获取被测编辑器当前正文。 */
    const content = () => trial.store.getState().getTabContent('/typing.md');
    const correct = content() === trial.original.replace('# Large', '# Large' + 'x'.repeat(24));
    await model.undo();
    const restored = content() === trial.original;
    const swatches = model.getAllDecorations().filter(d => d.options.beforeContentClassName?.includes('moki-inline-color-swatch')).length;
    editor.setPosition({ lineNumber: 3000, column: 1 });
    editor.revealLineInCenter(3000, trial.monaco.editor.ScrollType.Immediate);
    return { fullReads, correct, restored, swatches };
  });
  expect(result.correct).toBe(true);
  expect(result.restored).toBe(true);
  expect(result.fullReads).toBe(0);
  expect(result.swatches).toBeGreaterThan(0);
  expect(result.swatches).toBeLessThan(150);
  const revealed = view.locator('.view-line').filter({ hasText: /line\s+2998/ });
  await expect(revealed).toBeVisible();
  await expect(revealed.locator('.moki-inline-color-swatch')).toBeVisible();
  await expect(revealed.locator('.moki-inline-color-swatch')).toHaveCSS('background-color', 'rgb(170, 85, 0)');
  // 原视口的蓝色色值已经不可见，样式表只保留当前视口的橙色。
  expect(await page.evaluate(() => document.getElementById('moki-monaco-color-decoration-styles').sheet.cssRules.length)).toBe(1);
});

test('图片和超长行随跨行编辑平移，撤销、重做和换行符切换保持完整原文', async ({ page }) => {
  test.setTimeout(60000);
  await loadApplication(page);
  await page.evaluate(() => {
    const t = window.editorTrial;
    t.picture = 'DATA:IMAGE/png;BASE64,' + 'ABCD'.repeat(1200);
    t.long = 'x'.repeat(55) + '😀' + 'z'.repeat(12000);
    t.original = ['头部', '![](' + t.picture + ')', t.long, '尾部'].join('\r\n');
    t.store.getState().openFile({ path: '/atomic.md', name: 'atomic.md', content: t.original });
  });
  const markers = page.locator('.monaco-editor .moki-base64-collapsed');
  await expect(markers).toHaveCount(2, { timeout: 15000 });
  const checks = await page.evaluate(async () => {
    const t = window.editorTrial;
    const editor = t.monaco.editor.getEditors()[0];
    const model = editor.getModel();
    /** 读取性能探针采集的计数。 */
    const read = () => t.store.getState().getTabContent('/atomic.md');
    /** 确定测量使用的正文范围。 */
    const range = (...args) => new t.monaco.Range(...args);
    const checks = [read() === t.original];
    editor.pushUndoStop();
    editor.executeEdits('test', [
      { range: range(1, 1, 1, 1), text: '开始\n' },
      { range: range(4, 3, 4, 3), text: '完成' },
    ]);
    editor.pushUndoStop();
    const changed = '开始\r\n' + t.original + '完成';
    checks.push(read() === changed);
    await model.undo();
    checks.push(read() === t.original);
    await model.redo();
    checks.push(read() === changed);
    editor.executeEdits('test', [{ range: range(3, 6, 3, 9), text: '' }]);
    editor.pushUndoStop();
    checks.push(read() === changed.replace(t.picture, ''));
    await model.undo();
    checks.push(read() === changed);
    model.setEOL(t.monaco.editor.EndOfLineSequence.LF);
    checks.push(read() === changed.replaceAll('\r\n', '\n'));
    return checks;
  });
  expect(checks).toEqual([true, true, true, true, true, true, true]);
  await expect(markers).toHaveCount(2);
  await expect(markers.nth(0)).toHaveClass(/moki-base64-toggle-at-3:5/);
  await expect(markers.nth(1)).toHaveClass(/moki-base64-toggle-at-4:56/);
});

test('插件按原文偏移选择和修改折叠图片内外的文字，多处修改可一次撤销', async ({ page }) => {
  test.setTimeout(60000);
  await loadApplication(page);
  const first = 'data:image/png;base64,' + 'ABCD'.repeat(600);
  const second = 'data:image/png;base64,' + 'EFGH'.repeat(700);
  const source = '# 😀\r\n![a](' + first + ')中间![b](' + second + ')\r\n目标😀文字';
  await page.evaluate((content) => {
    window.editorTrial.store.getState().openFile({ path: '/plugin.md', name: 'plugin.md', content });
  }, source);
  const markers = page.locator('.monaco-editor .moki-base64-collapsed');
  await expect(markers).toHaveCount(2, { timeout: 15000 });
  const result = await page.evaluate(async () => {
    const { createPluginClient } = await import('/plugins/sdk/index.mjs');
    const { createExtensionBridge } = await import('/src/services/extensionBridge.js');
    const { port1, port2 } = new MessageChannel();
    const bridge = createExtensionBridge({
      package: { id: 'trial.offsets', name: 'Offsets', format: 'mokidown-extension-v2', permissions: ['editor.read', 'editor.write'] },
      settings: {},
    }, port1);
    const client = createPluginClient(port2);
    const api = client.editor;
    const { monaco } = window.editorTrial;
    const editor = monaco.editor.getEditors()[0];
    const model = editor.getModel();
    try {
      const { id, content, checksum } = await api.getActiveDocument();
      const target = content.indexOf('目标');
      await api.setSelection(id, checksum, target, target + 4);
      const selection = await api.getSelection(id);
      const actual = model.getValueInRange(editor.getSelection());
      editor.setSelection(new monaco.Range(2, 1, 2, model.getLineMaxColumn(2)));
      const across = await api.getSelection(id);
      const payload = content.indexOf('ABCD');
      const middle = content.indexOf('中间');
      const edits = [
        { from: payload + 1, to: payload + 3, text: 'XY' },
        { from: payload + 5, to: payload + 7, text: 'ZW' },
        { from: middle, to: middle + 2, text: '新的中间文字' },
        { from: target, to: target + 2, text: '正确' },
      ];
      const saved = await api.applyEdits(id, checksum, edits);
      const changed = await api.getDocument(id);
      const compactLength = model.getValueLength();
      await model.undo();
      const undone = await api.getDocument(id);
      await model.redo();
      const redone = await api.getDocument(id);
      // Monaco 会按文档的 CRLF 规范化插件插入的 LF。下一批修改可直接复用上一次的返回值。
      const at = redone.content.length;
      const appended = await api.applyEdits(id, redone.checksum, [{ from: at, to: at, text: '\nX' }]);
      const normalized = await api.getDocument(id);
      const restored = await api.applyEdits(id, appended.checksum, [{ from: at, to: normalized.content.length, text: '' }]);
      // 指向隐藏区内部的选择只展开第二张图，前一张仍保持紧凑。
      const inside = redone.content.indexOf('EFGH') + 1;
      await api.setSelection(id, redone.checksum, inside, inside + 3);
      const bytes = await api.getSelection(id);
      return {
        normalized: normalized.content, restored: restored.checksum === redone.checksum,
        selection, actual, across: across.text, changed: changed.content,
        checksumMatches: saved.checksum === changed.checksum, compactLength,
        undone: undone.content, redone: redone.content, bytes: bytes.text,
        visible: model.getValueInRange(editor.getSelection()),
      };
    } finally {
      client.dispose();
      bridge.dispose();
    }
  });
  const from = source.indexOf('目标');
  expect(result.selection).toMatchObject({ from, to: from + 4, text: '目标😀' });
  expect(result.actual).toBe('目标😀');
  expect(result.across).toBe(source.split('\r\n')[1]);
  const changed = source.replace('ABCDABCD', 'AXYDAZWD').replace('中间', '新的中间文字').replace('目标', '正确');
  expect(result.changed).toBe(changed);
  expect(result.normalized).toBe(changed + '\r\nX');
  expect(result.restored).toBe(true);
  expect(result.checksumMatches).toBe(true);
  expect(result.compactLength).toBeLessThan(256);
  expect(result.undone).toBe(source);
  expect(result.redone).toBe(changed);
  expect(result.bytes).toBe('FGH');
  expect(result.visible).toBe('FGH');
  await expect(markers).toHaveCount(1);
});

/** 建立有磁盘基线且开启自动保存的文档。 */
async function openAutoSaveDocument(page) {
  await loadApplication(page);
  await page.evaluate(() => {
    const t = window.editorTrial;
    t.config.getState().setConfig('autoSave', true);
    t.disk = 'start';
    t.writes = [];
    window.__TAURI_INTERNALS__ = {
      /** 为桌面桥模拟事件回调的注册与编号。 */
      transformCallback: () => 1,
      /** 模拟桌面桥释放回调，避免依赖原生运行时。 */
      unregisterCallback() {},
      /** 处理该用例的宿主命令，以测试数据替代真实桌面服务。 */
      async invoke(command, args) {
        if (command === 'read_file_content') {
          t.onRead?.();
          return { success: true, content: t.disk, encoding: 'UTF-8' };
        }
        if (command === 'save_file') {
          t.disk = args.content;
          t.writes.push(t.disk);
          return { success: true, file_path: args.filePath };
        }
        if (command === 'history_list') return [];
        return true;
      },
    };
    t.store.getState().openFile({ path: '/steady.md', name: 'steady.md', content: t.disk });
  });
  const input = page.locator('.monaco-editor textarea').first();
  await expect(input).toBeVisible({ timeout: 15000 });
  await input.focus();
  await page.keyboard.press('Control+End');
  return input;
}

test('编辑后立即在标签栏改名，只把最新正文写入新路径', async ({ page }) => {
  await openAutoSaveDocument(page);
  await page.evaluate(() => {
    const t = window.editorTrial;
    const invoke = window.__TAURI_INTERNALS__.invoke;
    t.operations = [];
    /** 拦截当前场景涉及的原生命令，对未接管的请求沿用已有模拟。 */
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === 'check_file_exists') return false;
      if (command === 'rename_file') {
        t.operations.push([command, args.oldPath, args.newPath]);
        return { success: true, file_path: args.newPath };
      }
      if (command === 'save_file') t.operations.push([command, args.filePath, args.content]);
      return invoke(command, args);
    };
  });
  await page.keyboard.insertText(' 待保存');
  await page.locator('.tabbar__tab-name').filter({ hasText: 'steady.md' }).dblclick();
  const field = page.locator('.tabbar__tab-rename');
  await field.fill('changed.md');
  await field.press('Enter');
  await expect(page.locator('.tabbar__tab-name').filter({ hasText: 'changed.md' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.editorTrial.operations)).toEqual([
    ['rename_file', '/steady.md', '/changed.md'],
    ['save_file', '/changed.md', 'start 待保存'],
  ]);
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('待保存');
  expect(await page.evaluate(() => window.editorTrial.store.getState().getActiveTab().modified)).toBe(false);
});

test('持续打字时自动保存中间版本，停顿后最终版本与编辑缓冲区一致', async ({ page }) => {
  test.setTimeout(60000);
  await openAutoSaveDocument(page);
  // 键间间隔始终短于一秒，整个输入周期超过五秒上限。
  const text = 'abcdefghijklmnopqrstuvwxyz0123';
  await page.keyboard.type(text, { delay: 220 });
  const first = await page.evaluate(() => window.editorTrial.writes[0]);
  expect(first).toMatch(/^start[a-z0-9]+$/);
  expect(first.length).toBeLessThan('start'.length + text.length);
  await expect.poll(() => page.evaluate(() => window.editorTrial.disk)).toBe('start' + text);
  const { modified, matches } = await page.evaluate(() => {
    const t = window.editorTrial;
    const tab = t.store.getState().getActiveTab();
    return { modified: tab.modified, matches: t.store.getState().getTabContent(tab.id) === t.disk };
  });
  expect({ modified, matches }).toEqual({ modified: false, matches: true });
});

test('Android 模式下核对磁盘时开始组词，自动保存会等到输入法提交', async ({ page }) => {
  test.setTimeout(60000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: navigator.userAgent + ' Android' });
  });
  const input = await openAutoSaveDocument(page);
  await input.evaluate((element) => {
    const t = window.editorTrial;
    /** 在读取期间模拟输入法开始组合。 */
    t.onRead = () => {
      t.onRead = null;
      element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    };
  });
  await page.keyboard.insertText('字');
  await expect.poll(() => page.evaluate(() => window.editorTrial.onRead === null)).toBe(true);
  // 等待触发组词的那次保存走完文件队列，确认它没有写出中间态。
  expect(await page.evaluate(async () => {
    const { withFileOperation } = await import('/src/services/localFileGuard.js');
    return withFileOperation('/steady.md', () => window.editorTrial.writes);
  })).toEqual([]);
  await input.evaluate((element) => element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
  await page.keyboard.insertText('词');
  await expect.poll(() => page.evaluate(() => window.editorTrial.writes)).toEqual(['start字词']);
});

test('large split preview and outline share one persistent analysis worker and coalesce input bursts', async ({ page }) => {
  test.setTimeout(60000);
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.analysisStats = { workers: 0, posts: 0 };
    window.Worker = class extends NativeWorker {
      /** 跟踪后台 Markdown 分析线程的创建。 */
      constructor(url, options) {
        super(url, options);
        this.analysis = String(url).includes('markdownAnalysis.worker');
        if (this.analysis) window.analysisStats.workers += 1;
      }
      /** 模拟消息通道发送，供用例检查发出的数据。 */
      postMessage(...args) {
        if (this.analysis) window.analysisStats.posts += 1;
        return super.postMessage(...args);
      }
    };
  });
  await loadApplication(page);
  await page.evaluate(() => {
    const { store } = window.editorTrial;
    store.getState().setViewMode('split'); store.getState().setSidebarView('outline');
    const content = '# Large One\n\n' + ('Paragraph ' + 'large text '.repeat(100) + '\n\n').repeat(200) + 'Reference[^note]\n\n[^note]: Footnote text\n';
    store.getState().openFile({ path: '/large.md', name: 'large.md', content });
  });
  await expect(page.locator('.md-preview .footnotes')).toBeAttached({ timeout: 30000 });
  await expect(page.getByRole('complementary').getByRole('heading').first()).toHaveText('Large One');
  expect(await page.evaluate(() => window.analysisStats)).toEqual({ workers: 1, posts: 1 });
  await page.evaluate(() => {
    const { monaco } = window.editorTrial;
    const editor = monaco.editor.getEditors()[0];
    for (let i = 0; i < 30; i += 1) editor.executeEdits('burst', [{ range: new monaco.Range(1, 12, 1, 12), text: 'x' }]);
  });
  await expect(page.locator('.md-preview h1')).toHaveText('Large Onexxxxxxxxxxxxxxxxxxxxxxxxxxxxxx');
  await expect.poll(() => page.evaluate(() => window.analysisStats.posts)).toBe(2);
  expect(await page.evaluate(() => window.analysisStats.workers)).toBe(1);
});

test('Milkdown prose input does not rescan unrelated HTML, math and images', async ({ page }) => {
  await page.goto('/tests/preview-harness.html?renderer=milkdown');
  const paragraph = page.locator('.milkdown-editor > p').first();
  await expect(paragraph).toBeVisible();
  await page.evaluate(async () => {
    await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
    const root = document.querySelector('.md-preview--milkdown');
    const query = root.querySelectorAll.bind(root);
    window.enhancementScans = 0;
    /** 统计正文容器内的批量节点查询。 */
    root.querySelectorAll = (selector) => {
      if (selector.includes('data-type=') || selector === 'img[src]') window.enhancementScans += 1;
      return query(selector);
    };
  });
  await paragraph.click(); await page.keyboard.press('End'); await page.keyboard.type(' plain typing', { delay: 10 });
  await expect(paragraph).toContainText('plain typing');
  await page.evaluate(async () => { await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame); });
  expect(await page.evaluate(() => window.enhancementScans)).toBe(0);
});
