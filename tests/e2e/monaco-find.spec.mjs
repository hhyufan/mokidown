import { expect, test } from '@playwright/test';

test.setTimeout(60000);

/** 开始观察查找期间折叠箭头的显示变化。 */
async function watchArrows(page) {
  await page.evaluate(() => {
    window.arrowEvents = [];
    /** 记录箭头节点的位置与可见性。 */
    const record = event => {
      if (event.pseudoElement !== '::before') return;
      if (event.propertyName !== 'transform' && !event.animationName?.startsWith('moki-fold-')) return;
      window.arrowEvents.push([event.target.className, event.propertyName || event.animationName]);
    };
    document.addEventListener('transitionrun', record);
    document.addEventListener('animationstart', record);
  });
}

/** 核对指定行折叠箭头的显示状态。 */
async function checkArrow(button, collapsed) {
  await expect.poll(() => button.evaluate(element => {
    const style = getComputedStyle(element, '::before');
    return [style.maskImage.includes('data:image/svg+xml'), new DOMMatrix(style.transform).b];
  })).toEqual([true, collapsed ? -1 : 0]);
}

/** 打开编辑器查找框并等待输入可用。 */
async function openFind(page, language) {
  await page.addInitScript(locale => localStorage.setItem('i18nextLng', locale), language);
  await page.goto('/tests/background-harness.html');
  await page.waitForFunction(() => window.trial?.editor);
  await page.evaluate(locale => {
    const { editor } = window.trial;
    window.trial.apply({ theme: locale === 'zh' ? 'dark' : 'light', background: locale === 'zh' });
    editor.setValue(Array(125).fill('needle').join('\n'));
    editor.focus();
    editor.trigger('test', 'actions.find', {});
  }, language);
  const panel = page.locator('.find-widget.visible');
  const search = panel.locator('.find-part .input');
  await expect(search).toBeFocused();
  await expect(search).toHaveAttribute('aria-label', language === 'zh' ? '查找' : 'Find');
  await search.fill('needle');
  await expect(panel.locator('.matchesCount')).toContainText('125');
  return panel;
}

/** 验证查找栏与编辑器其他控件的相对布局。 */
async function checkLayout(panel, expanded) {
  await panel.evaluate(root => Promise.allSettled(root.getAnimations().map(animation => animation.finished)));
  await expect(panel).toBeInViewport({ ratio: 0.99 });
  const { boxes, controls, counterFits, stacked, width } = await panel.evaluate(root => {
    const frame = root.getBoundingClientRect();
    /** 读取布局断言所需的屏幕矩形。 */
    const rect = element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x: x - frame.x, y: y - frame.y, width, height };
    };
    /** 根据显示样式判断控件是否可见。 */
    const shown = selector => [...root.querySelectorAll(selector)]
      .filter(el => el.offsetWidth && getComputedStyle(el).visibility !== 'hidden')
      .map(rect);
    const counter = root.querySelector('.matchesCount');
    const search = root.querySelector('.find-part .monaco-inputbox');
    return {
      width: frame.width,
      boxes: shown('.monaco-inputbox'),
      controls: shown('.button, .monaco-custom-toggle, .input, .matchesCount'),
      counterFits: counter.offsetWidth > 0 && counter.scrollWidth <= counter.clientWidth + 1,
      stacked: rect(counter).y > rect(search).y + rect(search).height,
    };
  });
  expect(boxes).toHaveLength(expanded ? 2 : 1);
  expect(boxes[0].y).toBeGreaterThanOrEqual(7);
  expect(boxes[0].height).toBeGreaterThanOrEqual(30);
  expect(boxes[0].height).toBeLessThanOrEqual(34);
  if (expanded) {
    expect(boxes[1].x).toBeCloseTo(boxes[0].x);
    if (!stacked) expect(boxes[1].width).toBeCloseTo(boxes[0].width);
    expect(boxes[1].y - boxes[0].y - boxes[0].height).toBeGreaterThanOrEqual(6);
  }
  expect(counterFits).toBe(true);
  if (width < 450 || width > 520) expect(stacked).toBe(width < 450);
  expect(controls).toHaveLength(expanded ? 14 : 10);
  for (const [i, a] of controls.entries()) {
    expect(a.width).toBeGreaterThanOrEqual(24);
    expect(a.height).toBeGreaterThanOrEqual(24);
    expect(a.x).toBeGreaterThanOrEqual(4);
    expect(a.x + a.width).toBeLessThanOrEqual(width - 4);
    for (const b of controls.slice(i + 1)) {
      const sharedWidth = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const sharedHeight = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      expect(Math.min(sharedWidth, sharedHeight), JSON.stringify({ a, b })).toBeLessThanOrEqual(0);
    }
  }
}

for (const language of ['en', 'zh']) {
  test(`find and replace remain usable in wide and narrow editors (${language})`, async ({ page }, testInfo) => {
    const panel = await openFind(page, language);
    const count = panel.locator('.matchesCount');
    const toggle = panel.locator('.button.toggle');
    const replace = panel.locator('.replace-part .input');
    await checkLayout(panel, false);
    const initial = await count.innerText();
    await panel.locator('.codicon-find-previous-match').click();
    await expect(count).not.toHaveText(initial);
    await toggle.click();
    await expect(replace).toBeVisible();
    await replace.fill('result');
    await page.mouse.move(0, 300);
    await panel.screenshot({ path: testInfo.outputPath('wide.png') });
    await checkLayout(panel, true);
    for (const width of [510, 410, 320]) {
      await page.setViewportSize({ width, height: 600 });
      await expect.poll(async () => (await panel.boundingBox()).width).toBeLessThan(width);
      await checkLayout(panel, true);
    }
    await panel.screenshot({ path: testInfo.outputPath('narrow.png') });
    await panel.locator('.codicon-find-next-match').click();
    await expect(count).toHaveText(initial);
    await panel.locator('.codicon-find-replace').click();
    await expect(count).toContainText('124');
    await panel.locator('.codicon-find-replace-all').click();
    await expect(count).toHaveText(language === 'zh' ? '无结果' : 'No results');
    expect(await page.evaluate(() => window.trial.editor.getValue())).toBe(Array(125).fill('result').join('\n'));
    await toggle.click();
    await expect(replace).toBeHidden();
    await checkLayout(panel, false);
    await panel.locator('.codicon-widget-close').click();
    await expect(panel).toBeHidden();
  });
}

test('find resize handle stays transparent and draggable', async ({ page }) => {
  const panel = await openFind(page, 'en');
  const sash = panel.locator('.monaco-sash.vertical');
  const before = await panel.boundingBox();
  await sash.hover();
  await expect(sash).toHaveClass(/\bhover\b/);
  await expect(sash).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  expect(await sash.evaluate(el => getComputedStyle(el, '::before').backgroundColor))
    .toBe('rgba(0, 0, 0, 0)');
  await page.mouse.down();
  await page.mouse.move(before.x - 80, before.y + before.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await panel.boundingBox()).width).toBeGreaterThan(before.width + 60);
});

test('multiline find and replace overlay the document without adding a top view zone', async ({ page }) => {
  const panel = await openFind(page, 'en');
  await panel.locator('.button.toggle').click();
  await panel.locator('.find-part .input').fill('needle\nneedle');
  await panel.locator('.replace-part .input').fill('first\nsecond');
  for (const width of [1024, 320]) {
    await page.setViewportSize({ width, height: 600 });
    await expect.poll(async () => (await panel.boundingBox()).width).toBeLessThan(width);
    const fields = await panel.locator('.monaco-inputbox').all();
    for (const field of fields) expect((await field.boundingBox()).height).toBeGreaterThan(48);
    await page.evaluate(() => window.trial.editor.setScrollTop(0));
    await expect.poll(() => page.evaluate(() => window.trial.editor.getTopForLineNumber(1))).toBe(0);
  }
});

test('opening, toggling and closing find preserves both short source lines', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible();
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    store.getState().openFile({ path: '/test.js', name: 'test.js', content: 'console.log(32);\ncon' });
    store.getState().setViewMode('edit');
  });
  const editor = page.locator('.monaco-editor-container .monaco-editor').first();
  const lines = editor.locator('.view-lines .view-line');
  await expect(lines).toHaveCount(2);
  await editor.locator('textarea').first().focus();
  /** 取得候选控件的顶部坐标。 */
  const tops = () => lines.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().top));
  const initial = await tops();
  const panel = editor.locator('.find-widget.visible');
  await page.keyboard.press('Control+f');
  await panel.locator('.find-part .input').fill('con');
  await expect(panel.locator('.matchesCount')).toContainText('2');
  await expect.poll(tops).toEqual(initial);
  for (const expanded of [true, false, true]) {
    await panel.locator('.button.toggle').click();
    await expect(panel.locator('.button.toggle')).toHaveAttribute('aria-expanded', String(expanded));
    await panel.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
    expect(await tops()).toEqual(initial);
  }
  await panel.locator('.codicon-widget-close').click();
  await expect(panel).toBeHidden();
  await expect.poll(tops).toEqual(initial);
});

test('only the replace row grows and shrinks during the drawer transition', async ({ page }) => {
  const panel = await openFind(page, 'en');
  for (const expanded of [true, false]) {
    const frames = await panel.evaluate(root => {
      const search = root.querySelector('.find-part .monaco-inputbox');
      const replace = root.querySelector('.replace-part');
      root.querySelector('.button.toggle').click();
      const motion = root.getAnimations().filter(a => ['grid-template-rows', 'row-gap'].includes(a.transitionProperty));
      motion.forEach(animation => animation.pause());
      const samples = [0, 0.25, 1].map(fraction => {
        for (const animation of motion) animation.currentTime = animation.effect.getTiming().duration * fraction;
        return { search: search.offsetHeight, replace: replace.offsetHeight, panel: root.offsetHeight };
      });
      motion.forEach(animation => animation.finish());
      return samples;
    });
    const [closed, middle, open] = expanded ? frames : frames.reverse();
    expect(closed.replace).toBe(0);
    expect(middle.replace).toBeGreaterThan(0);
    expect(open.replace).toBeGreaterThan(middle.replace);
    expect(closed.search).toBe(middle.search);
    expect(closed.search).toBe(open.search);
    expect(middle.panel).toBeGreaterThan(closed.panel);
    expect(middle.panel).toBeLessThan(open.panel);
    await expect(panel.locator('.replace-part')).toHaveCSS('visibility', expanded ? 'visible' : 'hidden');
  }
});

test('Monaco find and Peek arrows rotate on toggle and respect reduced motion', async ({ page }) => {
  const panel = await openFind(page, 'en');
  const replace = panel.locator('.button.toggle');
  await watchArrows(page);
  await checkArrow(replace, true);
  await replace.click();
  await checkArrow(replace, false);
  await replace.click();
  await checkArrow(replace, true);
  await panel.locator('.codicon-widget-close').click();
  await page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    const { editor } = window.trial;
    monaco.editor.setModelLanguage(editor.getModel(), 'python');
    const targets = ['first.py', 'second.py'].map(file => ({
      uri: monaco.editor.createModel('needle = 1', 'python', monaco.Uri.file('/' + file)).uri,
      range: new monaco.Range(1, 1, 1, 7),
    }));
    monaco.languages.registerDefinitionProvider('python', {
      /** 为定义跳转场景返回可预测的目标位置。 */
      provideDefinition: () => targets,
    });
    editor.setPosition({ lineNumber: 1, column: 3 });
    editor.focus();
    editor.trigger('test', 'editor.action.peekDefinition', {});
  });
  const folder = page.locator('.peekview-widget .monaco-tl-twistie.collapsible').first();
  await expect(folder).toBeVisible();
  await checkArrow(folder, false);
  await folder.click();
  await checkArrow(folder, true);
  const moving = await page.evaluate(() => window.arrowEvents);
  expect(moving).toEqual([
    [expect.stringContaining('codicon-find-expanded'), 'transform'],
    [expect.stringContaining('codicon-find-collapsed'), 'transform'],
    [expect.stringContaining('monaco-tl-twistie'), 'transform'],
  ]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await folder.click();
  await checkArrow(folder, false);
  expect(await page.evaluate(() => window.arrowEvents)).toEqual(moving);
});

test('Monaco Base64 and line folding animate regenerated glyphs', async ({ page }) => {
  await page.goto('/tests/background-harness.html');
  await page.waitForFunction(() => window.trial?.editor);
  await watchArrows(page);
  await page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    const { bindMonacoBase64Folds } = await import('/src/components/editor/monacoBase64Folds.js');
    const { bindMonacoFoldControls } = await import('/src/components/editor/markdownSplitSync.js');
    const { editor } = window.trial;
    monaco.editor.setModelLanguage(editor.getModel(), 'markdown');
    editor.updateOptions({ folding: true, showFoldingControls: 'always', foldingStrategy: 'indentation' });
    editor.setValue('Example\n  child\n![image](data:image/png;base64,' + 'ABCD'.repeat(400) + ')');
    bindMonacoBase64Folds(editor, monaco);
    bindMonacoFoldControls(editor);
  });
  const base64 = page.locator('.moki-base64-toggle').first();
  await checkArrow(base64, true);
  await base64.click();
  await checkArrow(base64, false);
  await base64.click();
  await checkArrow(base64, true);
  const line = page.locator('.margin-view-overlays :is(.codicon-folding-collapsed, .codicon-folding-expanded)').first();
  await checkArrow(line, false);
  await line.click();
  await checkArrow(line, true);
  await line.click();
  await checkArrow(line, false);
  expect(await page.evaluate(() => window.arrowEvents)).toEqual(expect.arrayContaining([
    [expect.stringContaining('moki-base64-toggle'), 'moki-fold-expand'],
    [expect.stringContaining('moki-base64-toggle'), 'moki-fold-collapse'],
    [expect.stringContaining('codicon-folding-collapsed'), 'moki-fold-collapse'],
    [expect.stringContaining('codicon-folding-expanded'), 'moki-fold-expand'],
  ]));
});
