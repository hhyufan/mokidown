import { expect, test } from '@playwright/test';

test('靠近窗口右边缘的撤销更改提示保持一行并留在视口内', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.goto('/');
  await page.locator('.editor-content__welcome').waitFor();
  await page.evaluate(async () => {
    const { default: history } = await import('/src/store/useHistoryStore.js');
    await (await import('/src/i18n/index.js')).default.changeLanguage('zh');
    history.getState().setDiff({
      tabId: null, timestamp: 2, content: 'left',
      external: { modified: 'right', originalName: 'before.md', modifiedName: 'after.md' },
    });
  });
  await page.getByRole('button', { name: '撤销更改', exact: true }).hover();
  const tip = page.locator('.moki-ui-tooltip-inner').filter({ hasText: '撤销更改' });
  await expect(tip).toBeVisible();
  await expect.poll(() => tip.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(node);
    return { lines: range.getClientRects().length, inside: rect.left >= 0 && rect.right <= innerWidth };
  })).toEqual({lines: 1, inside: true});
});

/** 提供本地历史项用于对比预览。 */
async function localHistory(page, path, current, previous, language) {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async ({ path, current, previous, language }) => {
    const { default: editors } = await import('/src/store/useEditorStore.js');
    const { default: history } = await import('/src/store/useHistoryStore.js');
    if (language) {
      const { default: i18n } = await import('/src/i18n/index.js');
      await i18n.changeLanguage(language);
    }
    let disk = current;
    window.__TAURI_INTERNALS__ ??= {};
    window.__TAURI_INTERNALS__.transformCallback ??= () => 1;
    window.__TAURI_INTERNALS__.unregisterCallback ??= () => {};
    /** 拦截当前场景涉及的原生命令，对未接管的请求沿用已有模拟。 */
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === 'read_file_content') return { success: true, content: disk, encoding: 'UTF-8' };
      if (command === 'read_binary_file') throw new Error('Images are served by Vite in this test');
      if (command === 'save_file') {
        disk = args.content;
        window.historyDiskContent = disk;
        return { success: true, file_path: args.filePath };
      }
      if (command === 'history_list') return [];
      if (command === 'git_file_history') return null;
      return true;
    };
    editors.getState().openFile({ path, name: path.slice(1), content: current });
    history.getState().setDiff({ tabId: path, timestamp: 1, content: previous });
  }, { path, current, previous, language });
}

test('unchanged items and blank lines separate the same hunks in source and rendered diffs', async ({ page }) => {
  test.setTimeout(60000);
  const middle = 'An unchanged list item with enough text to wrap. '.repeat(6);
  await localHistory(page, '/list-alignment.md',
    `- First new item\n- ${middle}\n- Third new item\n\n- Fourth new item`,
    `- First old item\n- ${middle}\n- Third old item\n\n- Fourth old item`,
  );
  const preview = page.locator('.history-markdown-draft');
  const original = preview.locator('.history-markdown-draft__pane[data-side="original"]');
  const first = preview.locator('[data-direction="right"] [data-history-line="1"]');
  const third = preview.locator('[data-direction="right"] [data-history-line="3"]');
  await expect(preview).toHaveAttribute('data-aligned', '');
  await expect(first).toBeVisible();
  await expect(third).toBeVisible();
  await expect(preview.locator('[data-direction="right"] [data-history-line]')).toHaveCount(3);
  const firstItem = await original.getByText('First old item').boundingBox();
  const firstArrow = await first.boundingBox();
  expect(Math.abs(firstArrow.y - firstItem.y)).toBeLessThan(12);
  const bands = preview.locator('[data-history-background][data-kind="removed"]');
  const [firstBand, lastBand, unchanged] = await Promise.all([
    bands.first().boundingBox(), bands.nth(1).boundingBox(),
    original.getByText(middle.trim()).boundingBox(),
  ]);
  expect(firstBand.y + firstBand.height).toBeLessThan(unchanged.y + 2);
  expect(lastBand.y).toBeGreaterThan(unchanged.y + unchanged.height - 2);
  const previewMarker = preview.locator('.history-markdown-diff__marker').first();
  const markerStyle = await previewMarker.evaluate((marker) => {
    const { color, fontFamily, fontSize } = getComputedStyle(marker);
    return { color, fontFamily, fontSize };
  });
  const toggle = page.locator('.footer__mode-toggle');
  await toggle.click();
  await expect(page.locator('.history-diff__source-arrow[data-direction="right"]')).toHaveCount(3);
  for (const [kind, sign] of [['insert', '+'], ['delete', '−']]) {
    const marker = page.locator(`.history-diff__editor .cldr.${kind}-sign`).first();
    await expect(marker).toBeVisible();
    expect(await marker.evaluate((element) => {
      const { color, fontFamily, fontSize, content } = getComputedStyle(element, '::before');
      return { color, fontFamily, fontSize, content };
    })).toEqual({ ...markerStyle, content: `"${sign}"` });
  }
  await toggle.click();
  await third.click();
  await expect.poll(() => page.evaluate(() => window.historyDiskContent))
    .toBe(`- First new item\n- ${middle}\n- Third old item\n\n- Fourth new item`);
  await expect(first).toBeVisible();
  await expect(third).toHaveCount(0);
});

test('rendered hunks and unchanged tasks align inside the same parent list', async ({ page }) => {
  test.setTimeout(60000);
  const longer = 'More text that will wrap into multiple rendered lines. '.repeat(9).trim();
  /** 构造历史用例中的文档信息。 */
  const document = (firstTasks, flag, lastTasks) => [
    '- [ ] Parent task', '  - [ ] Before changes', ...firstTasks,
    '  - [ ] Shared task after the deletion', '', `  - [${flag}] Change the checkbox`,
    '  - [ ] Shared task after the checkbox', ...lastTasks,
    '  - [ ] Shared task after the addition',
  ].join('\n');
  const current = document([], 'x', ['  - [x] A new task']);
  const previous = document([`  - [x] ${longer}`, '  - [x] Another deleted task'], ' ', []);
  await localHistory(page, '/nested-task-alignment.md', current, previous);
  const preview = page.locator('.history-markdown-draft');
  const original = preview.locator('.history-markdown-draft__pane[data-side="original"]');
  const modified = preview.locator('.history-markdown-draft__pane[data-side="modified"]');
  await expect(preview.locator('[data-history-line]')).toHaveCount(3);
  await expect(preview).toHaveAttribute('data-aligned', '');
  for (const text of [
    'Shared task after the deletion', 'Change the checkbox', 'Shared task after the checkbox',
    'Shared task after the addition',
  ]) {
    await expect.poll(async () => {
      const [left, right] = await Promise.all([
        original.getByText(text, { exact: true }).boundingBox(),
        modified.getByText(text, { exact: true }).boundingBox(),
      ]);
      return Math.abs(left.y - right.y);
    }).toBeLessThan(2);
  }
  await expect(original.locator('[data-history-sync-gap]')).toBeVisible();
  await expect(modified.locator('[data-history-sync-gap]')).toBeVisible();
});

test('undo and redo of a saved comparison hunk update the file across view modes', async ({ page }) => {
  test.setTimeout(60000);
  const current = '# New heading\n\nKeep the local edit.';
  const previous = '# Old heading\n\nKeep the historical text.';
  await localHistory(page, '/undo-hunk.md', current, previous);
  const preview = page.locator('.history-markdown-draft');
  await preview.locator('[data-history-line="1"]').click();
  const reverted = '# Old heading\n\nKeep the local edit.';
  /** 读取或模拟历史比较使用的磁盘版本。 */
  const disk = () => page.evaluate(() => window.historyDiskContent);
  await expect.poll(disk).toBe(reverted);
  await expect(preview.locator('[data-history-line="1"]')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect.poll(disk).toBe(current);
  await expect(preview.locator('[data-history-line="1"]')).toBeEnabled();
  await page.locator('.footer__mode-toggle').click();
  await expect(page.locator('.history-diff__editor')).toBeVisible();
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(disk).toBe(reverted);
  await expect(page.locator('.history-diff__editor .editor.modified .view-line')
    .filter({ hasText: 'Old heading' })).toBeVisible();
});

test('a Markdown block shows individual changes and reverts separately from the next changed block', async ({ page }) => {
  test.setTimeout(60000);
  /** 获取当前历史视图中的文档正文。 */
  const content = (word, title) =>
    `- First ${word} item\n- Second ${word} item\n- Unchanged tail\n\n# Stable separator\n\n## ${title}`;
  await localHistory(page, '/line-revert.md', content('fresh', 'Current title'), content('old', 'Earlier title'));
  const preview = page.locator('.history-markdown-draft');
  const modified = preview.locator('.history-markdown-draft__pane[data-side="modified"]');
  await expect(modified.locator('li .history-markdown-word--added')).toHaveText(['fresh', 'fresh']);
  const stripes = preview.locator('[data-side="modified"] > :is([data-history-change-line="1"], [data-history-change-line="2"])');
  await expect(stripes).toHaveCount(2);
  const band = preview.locator('[data-history-background][data-side="modified"][data-first-line="1"]');
  await expect(band).toHaveCount(1);
  const [area, last] = await Promise.all([band.boundingBox(), stripes.last().boundingBox()]);
  expect(area.y + area.height).toBeGreaterThanOrEqual(last.y + last.height - 1);
  await expect(preview.locator('[data-side="modified"] > [data-history-change-line="3"]')).toHaveCount(0);
  await expect.poll(async () => (await stripes.first().boundingBox())?.height).toBeGreaterThan(15);
  expect((await stripes.first().boundingBox()).width).toBeGreaterThan(220);
  await expect(preview.locator('[data-direction="right"] [data-history-line="2"]')).toHaveCount(0);
  await preview.locator('[data-direction="right"] [data-history-line="1"]').click();
  await expect(modified.getByText('Second old item')).toBeVisible();
  await expect(modified.getByText('First old item')).toBeVisible();
  await expect(modified.locator('li .history-markdown-word--added')).toHaveCount(0);
  await expect(modified.getByRole('heading', { name: 'Current title' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.historyDiskContent))
    .toBe(content('old', 'Current title'));
});

test('source history folds Base64 and other very long lines in both panes', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    const { default: editors } = await import('/src/store/useEditorStore.js');
    const { default: history } = await import('/src/store/useHistoryStore.js');
    /** 提取预览可见文字以断言历史版本。 */
    const text = (word) => [
      `![${word}](data:image/png;base64,${'ABCD'.repeat(3000)})`,
      `${word} ${'long-line '.repeat(1100)}`,
      'Following line',
    ].join('\n\n');
    editors.getState().openFile({ path: '/fold-source.md', name: 'fold-source.md', content: text('new') });
    history.getState().setDiff({ tabId: editors.getState().activeTabId, timestamp: 1, content: text('old') });
  });
  await expect(page.locator('.history-markdown-draft')).toBeVisible({ timeout: 20000 });
  await page.locator('.footer__left .footer__mode-toggle').click();
  const diff = page.locator('.history-diff__editor');
  for (const side of ['original', 'modified']) {
    const pane = diff.locator(`.editor.${side}`);
    const image = pane.locator('.moki-base64-collapsed').filter({ hasText: 'Base64' });
    const longLine = pane.locator('.moki-base64-collapsed').filter({ hasNotText: 'Base64' });
    await expect(image).toBeVisible();
    await expect(longLine).toHaveCount(1);
    await expect(pane.locator('.moki-base64-payload:visible')).toHaveCount(0);
    await image.click();
    await expect(image).toHaveCount(0);
    // 行首和图片数据可能被 Monaco 拆成不同的可视行，分别校验源文与起始折叠控件。
    await expect(pane.locator('.view-lines')).toContainText(/!\[(?:old|new)\]\(\s*data:image\/png;base64,ABCD/);
    const startToggle = pane.locator('.moki-base64-toggle:not(.moki-base64-collapsed, .moki-base64-end-toggle)');
    await expect(startToggle).toHaveCount(1);
    await expect(startToggle).not.toHaveClass(/moki-base64-rotating/);
    await startToggle.click();
    await expect(image).toBeVisible();
  }
  await page.locator('.footer__left .footer__mode-toggle').click();
  await expect(page.locator('.history-markdown-draft')).toBeVisible();
  await expect(diff).toHaveCount(0);
});

test('rendered history marks task-state and fenced-code edits while leaving adjacent lines unmarked', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible();
  await page.evaluate(async () => {
    const { default: editors } = await import('/src/store/useEditorStore.js');
    const { default: history } = await import('/src/store/useHistoryStore.js');
    /** 取得切换后需要核对的内容。 */
    const content = (flag, value) => [
      `- [${flag}] A task with unchanged text`, '- [ ] Adjacent task', '', '~~~js',
      'let unchanged = 1;', `let changed = "${value}";`, '~~~',
    ].join('\n');
    editors.getState().openFile({
      path: '/rendered-marks.md', name: 'rendered-marks.md', content: content('x', 'new'),
    });
    history.getState().setDiff({
      tabId: editors.getState().activeTabId, timestamp: 1, content: content(' ', 'old'),
    });
  });
  const preview = page.locator('.history-markdown-draft');
  for (const [side, tone, value] of [['original', 'removed', 'old'], ['modified', 'added', 'new']]) {
    const pane = preview.locator(`.history-markdown-draft__pane[data-side="${side}"]`);
    await expect(pane.locator(`.history-markdown-task--${tone}`)).toHaveCount(1);
    await expect(pane.locator(`.cm-content .history-markdown-word--${tone}`)).toHaveText(value);
    const stripes = preview.locator(`[data-side="${side}"] > [data-history-change-line]`);
    await expect(stripes).toHaveCount(2);
    const background = preview.locator(`[data-history-background][data-side="${side}"][data-kind="${tone}"]`);
    await expect(background).toHaveCount(2);
    const unchangedLine = pane.locator('.cm-line').filter({ hasText: 'unchanged' });
    await expect(unchangedLine).toBeVisible();
    const [first, last, unchanged] = await Promise.all([
      background.first().boundingBox(), background.last().boundingBox(), unchangedLine.boundingBox(),
    ]);
    expect(first.y + first.height).toBeLessThan(unchanged.y + 1);
    expect(last.y).toBeGreaterThanOrEqual(unchanged.y + unchanged.height - 1);
  }
  await expect(preview.locator('[data-history-line]')).toHaveCount(2);
});

test('source comparison localizes both arrows and reverts added lines independently', async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    const { default: editors } = await import('/src/store/useEditorStore.js');
    const { default: history } = await import('/src/store/useHistoryStore.js');
    const { default: i18n } = await import('/src/i18n/index.js');
    await i18n.changeLanguage('zh');
    editors.getState().openFile({
      path: '/source-arrows.txt',
      name: 'source-arrows.txt',
      content: 'Before\nCurrent heading text\nShared tail',
    });
    history.getState().setDiff({
      tabId: editors.getState().activeTabId,
      timestamp: 1,
      content: 'Before\nFormer heading text\nShared tail',
    });
  });
  const diff = page.locator('.history-diff__editor');
  const right = diff.locator('.editor.modified');
  const line = right.locator('.view-line').filter({ hasText: 'Current heading text' });
  await line.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('New line A');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('New line B');
  const remove = diff.getByRole('button', { name: '撤销新增行' });
  const restore = diff.getByRole('button', { name: '撤销此处更改' });
  await expect(remove).toBeVisible();
  await expect(restore).toBeVisible();
  const pane = await right.boundingBox();
  const leftArrow = await remove.boundingBox();
  const rightArrow = await restore.boundingBox();
  expect(leftArrow.x + leftArrow.width).toBeLessThanOrEqual(pane.x + 0.5);
  expect(rightArrow.x).toBeGreaterThanOrEqual(pane.x - 0.5);
  await restore.hover();
  await expect(page.getByRole('tooltip').filter({ hasText: '撤销此处更改' })).toBeVisible();
  await page.evaluate(async () => {
    await (await import('/src/i18n/index.js')).default.changeLanguage('en');
  });
  await expect(diff.getByRole('button', { name: 'Revert change' })).toBeVisible();
  await diff.getByRole('button', { name: 'Revert added lines' }).click();
  await expect(right.locator('.view-line').filter({ hasText: /New line [AB]/ })).toHaveCount(0);
  await expect(line).toBeVisible();
});

test('Markdown comparison can edit the current draft in Milkdown and review it in both modes', async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  const initial = '# Current heading\n\nA draft paragraph.';
  await page.evaluate(async (content) => {
    const { default: editors } = await import('/src/store/useEditorStore.js');
    const { default: history } = await import('/src/store/useHistoryStore.js');
    let disk = content;
    window.__TAURI_INTERNALS__ = {
      /** 处理该用例的宿主命令，以测试数据替代真实桌面服务。 */
      invoke: async (command, args) => {
        if (command === 'read_file_content')
          return { success: true, content: disk, encoding: 'UTF-8' };
        if (command === 'save_file') {
          disk = args.content;
          window.historyDraftSaved = disk;
          return { success: true, file_path: args.filePath };
        }
        if (command === 'history_list') return [];
        return true;
      },
    };
    editors
      .getState()
      .openFile({ path: '/wysiwyg-history.md', name: 'wysiwyg-history.md', content });
    history.getState().setDiff({
      tabId: editors.getState().activeTabId,
      timestamp: 1,
      content: '# Former heading\n\nA draft paragraph.',
    });
  }, initial);
  const history = page.locator('.history-diff');
  const draft = history.locator('.history-markdown-draft');
  const milkdown = draft.locator('.milkdown-editor[contenteditable="true"]');
  const heading = milkdown.getByRole('heading', { name: 'Current heading' });
  const former = draft
    .locator('.milkdown-editor[contenteditable="false"]')
    .getByRole('heading', { name: 'Former heading' });
  await expect(former).toBeVisible();
  await expect(heading).toBeVisible();
  expect(Math.abs((await former.boundingBox()).y - (await heading.boundingBox()).y)).toBeLessThan(
    2,
  );
  await expect(draft.locator('[data-history-background][data-kind="removed"]')).toBeVisible();
  await expect(draft.locator('[data-history-background][data-kind="added"]')).toBeVisible();
  await expect(draft.locator('.history-markdown-diff__revert')).toBeVisible();
  await heading.click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' revised');
  await expect(milkdown.getByRole('heading', { name: 'Current heading revised' })).toBeVisible();
  await page.getByRole('button', { name: /切换工具栏|Toggle toolbar/ }).click();
  await milkdown.getByText('A draft paragraph.', { exact: true }).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await page
    .locator('.ft--show')
    .getByRole('button', { name: /粗体|Bold/ })
    .click();
  await expect(milkdown.locator('strong')).toHaveText('A draft paragraph.');
  await expect(history.locator('.history-diff__actions .moki-ui-btn-primary')).toBeEnabled();
  expect(
    await page.evaluate(async () => {
      const { getBuffer } = await import('/src/utils/editorBuffer.js');
      const { default: editors } = await import('/src/store/useEditorStore.js');
      return getBuffer(editors.getState().activeTabId);
    }),
  ).toBe(initial);
  await page.locator('.footer__left .footer__mode-toggle').click();
  await expect(
    history.locator('.editor.modified .view-line').filter({ hasText: 'Current heading revised' }),
  ).toBeVisible();
  await page.locator('.footer__left .footer__mode-toggle').click();
  await expect(milkdown.getByRole('heading', { name: 'Current heading revised' })).toBeVisible();
  await expect(milkdown.locator('strong')).toHaveText('A draft paragraph.');
  await page.keyboard.press('Control+z');
  await expect(milkdown.locator('strong')).toHaveCount(0);
  await page.keyboard.press('Control+Shift+z');
  await expect(milkdown.locator('strong')).toHaveText('A draft paragraph.');
  expect(await page.evaluate(() => window.historyDraftSaved)).toBeUndefined();
  await history.locator('.history-diff__actions .moki-ui-btn-primary').click();
  await expect(history).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.historyDraftSaved))
    .toContain('# Current heading revised\n\n**A draft paragraph.**');
});

test('Markdown history and plugin comparisons open rendered and share the footer mode switch', async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    const { default: editors } = await import('/src/store/useEditorStore.js');
    const { default: history } = await import('/src/store/useHistoryStore.js');
    editors.getState().openFile({
      path: '/comparison.md',
      name: 'comparison.md',
      content: '# Current heading\n\n- [x] Present task',
    });
    const tabId = editors.getState().activeTabId;
    history
      .getState()
      .setDiff({ tabId, timestamp: 1, content: '# Former heading\n\n- [ ] Earlier task' });
  });
  const history = page.locator('.history-diff');
  const footerMode = page.locator('.footer__left .footer__mode-toggle');
  await expect(history.getByRole('heading', { name: 'Former heading' })).toBeVisible();
  await expect(history.getByRole('heading', { name: 'Current heading' })).toBeVisible();
  await expect(history.locator('.history-diff__editor')).toBeHidden();
  await footerMode.click();
  await expect(history.locator('.history-diff__editor')).toBeVisible();
  await expect(history.getByRole('heading', { name: 'Former heading' })).toHaveCount(0);
  const apply = history.locator('.history-diff__actions .moki-ui-btn-primary');
  await expect(apply).toBeDisabled();
  const changedLine = history
    .locator('.editor.modified .view-line')
    .filter({ hasText: 'Current heading' });
  await changedLine.click();
  await page.keyboard.press('Home');
  await expect(apply).toBeDisabled();
  await page.keyboard.press('Shift+End');
  await expect(apply).toBeEnabled();
  await expect(apply).toHaveAccessibleName(/应用选中差异|Apply selected changes/);
  await page.keyboard.press('ArrowRight');
  await expect(apply).toBeDisabled();
  await footerMode.click();
  await expect(history.getByRole('heading', { name: 'Former heading' })).toBeVisible();
  await footerMode.click();
  await page.evaluate(async () => {
    const { default: history } = await import('/src/store/useHistoryStore.js');
    const { diff, setDiff } = history.getState();
    setDiff({
      ...diff,
      content: '# Cloud heading',
      pluginId: 'fixture.generic',
      label: 'Cloud comparison',
    });
  });
  await expect(history.getByRole('heading', { name: 'Cloud heading' })).toBeVisible();
  await expect(history.locator('.history-diff__editor')).toBeHidden();
});

test('Markdown history keeps HTML, tables and fenced code intact and folds unchanged blocks', async ({
  page,
}) => {
  test.setTimeout(60000);
  const shared = [
      '<p align="center">',
      '  <img alt="Project logo" width="200" height="200" src="/src/assets/characters/moki-icon.png">',
      '</p>',
      '',
      '<h1 align="center">Project title</h1>',
      '',
      '<p align="center">',
      '  <a href="https://example.test/license"><img alt="License badge" width="24" height="24" src="/src/assets/characters/moki-icon.png"></a>',
      '  <img alt="Build badge" width="24" height="24" src="/src/assets/characters/moki-icon.png">',
      '</p>',
      '',
      '<p align="center">',
      '  <a href="https://example.test/docs">Docs</a> ·',
      '  <a href="https://example.test/download">Download</a>',
      '</p>',
      '',
      '| Option | Value |',
      '| --- | --- |',
      '| First | A |',
      '| Second | B |',
      '',
      '~~~csharp',
      'try {',
      '  Console.WriteLine("Kept");',
      '} finally {',
      '}',
      '~~~',
      '',
  ].join('\n');
  const current = '# New intro\n\n' + shared.replace('| First | A |', '| First     | A   |') + '\n# New footer';
  await localHistory(page, '/rendered.md', current, '# Old intro\n\n' + shared + '\n# Old footer', 'zh');
  const preview = page.locator('.history-markdown-diff');
  const folds = preview.locator('.history-markdown-diff__fold');
  await expect(folds).toHaveCount(4, { timeout: 15000 });
  await expect(preview.locator('[data-history-line]')).toHaveCount(3);
  /** 计算分割线相对预览容器的位置。 */
  const dividerOffset = () =>
    page.evaluate(() => {
      const header = document.querySelector('.history-diff__file');
      const body = document.querySelector('.history-markdown-diff__cell[data-side="original"]');
      return Math.abs(header.getBoundingClientRect().right - body.getBoundingClientRect().right);
    });
  await expect.poll(dividerOffset).toBeLessThan(0.5);
  const label = await folds.first().innerText();
  expect(label).toMatch(/已隐藏 \d+ 行/);
  await expect(folds.nth(1)).toHaveText(label);
  const footerMode = page.locator('.footer__left .footer__mode-toggle');
  await footerMode.click();
  const source = page.locator('.history-diff__editor');
  const center = source.locator('.diff-hidden-lines .center').first();
  await expect(center).toContainText(/已隐藏 \d+ 行/, { timeout: 15000 });
  await center.locator('a[role="button"]').click();
  await source.locator('.fold-unchanged').first().hover();
  await expect(page.locator('.moki-ui-tooltip-inner').getByText('折叠未更改区域')).toBeVisible();
  await footerMode.click();
  const glyph = await folds.first().locator('svg').elementHandle();
  await folds.first().click();
  const collapseFold = preview.locator('.history-markdown-diff__fold-action');
  await expect(folds).toHaveCount(2);
  await expect(collapseFold).toHaveCount(2);
  await expect(collapseFold.first()).toBeVisible();
  expect(await glyph.evaluate(el => el.isConnected && el.dataset.mokiExpanded)).toBe('true');
  await expect(collapseFold.last()).toBeVisible();
  await preview.locator('.history-markdown-diff__fold-action[data-side="modified"]').click();
  await expect(folds).toHaveCount(4);
  await page
    .getByRole('button', { name: /全部展开未更改内容|Expand all unchanged regions/ })
    .click();
  await expect(preview.locator('.history-markdown-diff__fold[aria-expanded="false"]')).toHaveCount(
    0,
  );
  await page
    .getByRole('button', { name: /全部折叠未更改内容|Collapse all unchanged regions/ })
    .click();
  await expect(folds.first()).toHaveAttribute('aria-expanded', 'false');
  await page
    .getByRole('button', { name: /全部展开未更改内容|Expand all unchanged regions/ })
    .click();
  await expect.poll(dividerOffset).toBeLessThan(0.5);
  for (const side of ['original', 'modified']) {
    const pane = preview.locator(`.history-markdown-draft__pane[data-side="${side}"]`);
    const logo = pane.getByRole('img', { name: 'Project logo' });
    await expect(logo.locator('..')).toHaveAttribute('align', 'center');
    const logoBox = await logo.boundingBox();
    const titleBox = await pane.getByRole('heading', { name: 'Project title' }).boundingBox();
    expect(logoBox.y + logoBox.height).toBeLessThanOrEqual(titleBox.y);
    await logo.click();
    const lightbox = page.locator('.editor-image-preview-host');
    const enlarged = lightbox.locator('.moki-ui-image-preview-img');
    await expect(enlarged).toBeVisible();
    await expect.poll(() => enlarged.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
    const comparisonBounds = await page.locator('.history-diff').boundingBox();
    const maskBounds = await lightbox.locator('.moki-ui-image-preview-mask').boundingBox();
    for (const edge of ['x', 'y', 'width', 'height']) {
      expect(maskBounds[edge]).toBeCloseTo(comparisonBounds[edge], 0);
    }
    await page.keyboard.press('Escape');
    await expect(lightbox).toHaveCount(0);
    const docs = pane.getByRole('link', { name: 'Docs' });
    const download = pane.getByRole('link', { name: 'Download' });
    const docsBox = await docs.boundingBox();
    const downloadBox = await download.boundingBox();
    expect(docsBox.y).toBe(downloadBox.y);
    const license = await pane.getByRole('img', { name: 'License badge' }).boundingBox();
    const build = await pane.getByRole('img', { name: 'Build badge' }).boundingBox();
    expect(license.y).toBe(build.y);
    expect(license.x).toBeLessThan(build.x);
    await expect(pane.getByRole('table').getByRole('row')).toHaveCount(3);
    await pane.locator('.milkdown-code-block').scrollIntoViewIfNeeded();
    const code = pane.locator('.cm-content');
    await expect(code).toContainText('Console.WriteLine("Kept")');
    await expect(code).not.toContainText('~~~');
  }
  await footerMode.click();
  await expect(page.locator('.history-diff__editor .diff-hidden-lines .center')).toHaveCount(0);
  await footerMode.click();
  const revert = preview.locator('.history-markdown-diff__revert').first();
  await expect(revert.locator('.codicon-arrow-right')).toHaveCount(1);
  const changedRow = revert.locator('xpath=ancestor::*[@data-history-row]');
  const arrowBox = await revert.boundingBox();
  for (const side of ['original', 'modified']) {
    const pane = changedRow.locator(`.history-markdown-diff__cell[data-side="${side}"]`);
    const marker = pane.locator('.history-markdown-diff__marker');
    await expect(marker).toHaveText(side === 'original' ? '−' : '+');
    const markerBox = await marker.boundingBox();
    const contentBox = await preview
      .locator(`.history-markdown-draft__pane[data-side="${side}"] .milkdown-editor`)
      .boundingBox();
    expect(markerBox.x + markerBox.width).toBeLessThanOrEqual(contentBox.x);
    if (side === 'modified') {
      const paneBox = await pane.boundingBox();
      expect(arrowBox.x).toBeGreaterThanOrEqual(paneBox.x);
      expect(arrowBox.x + arrowBox.width).toBeLessThan(markerBox.x);
    }
  }
  await revert.click();
  await expect(
    preview.locator('.milkdown-editor[contenteditable="true"] > h1').first(),
  ).toContainText('Old intro');
  await expect(preview.getByRole('heading', { name: 'New footer' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.historyDiskContent))
    .toBe(current.replace('New intro', 'Old intro'));
});

test('Markdown history stripes the missing side of an insertion or deletion', async ({ page }) => {
  test.setTimeout(60000);
  const previous = '# Intro\n\n# Deleted\n\nA second deleted block.\n\n# Shared\n# Anchor\n# End';
  await localHistory(page, '/gaps.md', '# Intro\n\n# Shared\n# Anchor\n# Inserted\n# End', previous);
  const preview = page.locator('.history-markdown-diff');
  const deletion = preview.locator('[data-history-background][data-kind="gap"][data-side="modified"]');
  const insertion = preview.locator('[data-history-background][data-kind="gap"][data-side="original"]');
  await expect(deletion).toHaveCount(1);
  await expect(deletion).toHaveCSS('background-image', /repeating-linear-gradient/);
  await expect(preview.getByText('A second deleted block.')).toBeVisible();
  const toolbarAlpha = await page
    .locator('.history-diff__actions .moki-ui-btn-default')
    .first()
    .evaluate((button) => {
      const context = document.createElement('canvas').getContext('2d');
      context.fillStyle = getComputedStyle(button).backgroundColor;
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[3];
    });
  expect(toolbarAlpha).toBeGreaterThan(0);
  expect(toolbarAlpha).toBeLessThan(255);
  await expect(insertion).toHaveCSS('background-image', /repeating-linear-gradient/);
  await preview.locator('[data-direction="right"] [data-history-line]').click();
  await expect(deletion).toHaveCount(0);
  await expect(insertion).toBeVisible();
  const remove = preview.locator('[data-direction="left"] [data-history-line]');
  await expect(remove.locator('.codicon-arrow-left')).toHaveCount(1);
  const gap = await insertion.boundingBox();
  const arrow = await remove.boundingBox();
  expect(arrow.x + arrow.width).toBeLessThanOrEqual(gap.x + gap.width + 0.5);
  await remove.click();
  await expect.poll(() => page.evaluate(() => window.historyDiskContent)).toBe(previous);
  await expect(page.locator('.history-diff__empty')).toContainText(/没有更改|No changes/);
  await expect(preview.locator('.history-markdown-diff__fold, [data-history-background]')).toHaveCount(0);
  await expect(preview).toBeHidden();
});

test('unrelated replacement blocks start side by side and leave one trailing gap', async ({ page }) => {
  test.setTimeout(60000);
  await localHistory(page, '/parallel.md',
    '- New navigation\n- Another navigation item\n- One more item\n\n# Stable separator',
    '> Previous note\n\n# Stable separator',
  );
  const preview = page.locator('.history-markdown-draft');
  await expect(preview).toHaveAttribute('data-aligned', '');
  const older = preview.getByText('Previous note');
  const newer = preview.getByText('New navigation', { exact: true });
  expect(Math.abs((await older.boundingBox()).y - (await newer.boundingBox()).y)).toBeLessThan(30);
  const oldRegion = preview.locator('[data-history-background][data-side="original"]');
  const newRegion = preview.locator('[data-history-background][data-side="modified"]');
  expect((await oldRegion.boundingBox()).y).toBeCloseTo((await newRegion.boundingBox()).y, 0);
  const tail = preview.locator('[data-side="original"] > .history-markdown-diff__gap-tail');
  await expect(tail).toHaveCSS('background-image', /repeating-linear-gradient/);
  const tailBox = await tail.boundingBox();
  expect(tailBox.height).toBeGreaterThan(10);
  await expect.poll(() => tail.evaluate((element) => {
    const band = element.parentElement.querySelector('[data-history-background]');
    return element.getBoundingClientRect().top - band.getBoundingClientRect().bottom;
  })).toBeCloseTo(0, 0);
  await expect(preview.locator('[data-history-line]')).toHaveCount(1);
});

test('本地历史在改后缀时保留右侧草稿、旧图标和两种语言，窄栏不溢出', async ({ page }) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 1280, height: 710 });
  await localHistory(page, '/component-AutoComplete.html', 'const enabled = true', '<input />', 'zh');
  const diff = page.locator('.history-diff');
  const labels = diff.locator('.history-diff__file');
  const icons = labels.locator('.comparison-file__icon');
  const editor = diff.locator('.editor.modified .view-lines');
  await expect(editor).toBeVisible({ timeout: 25000 });
  const previous = await icons.first().getAttribute('src');
  expect(previous).toBeTruthy();
  await expect(icons.last()).toHaveAttribute('src', previous);
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText(' // draft');
  await expect(diff.locator('.history-diff__pending')).toBeVisible();
  await page.evaluate(async () => {
    const { applyWorkspaceMove } = await import('/src/services/workspaceMoves.js');
    applyWorkspaceMove('/component-AutoComplete.html', '/component-AutoComplete.ts');
  });
  await expect(labels.first()).toContainText('component-AutoComplete.html');
  await expect(labels.last()).toContainText('component-AutoComplete.ts');
  await expect(labels.last()).toContainText('已重命名');
  await expect(icons.first()).toHaveAttribute('src', previous);
  await expect(icons.last()).not.toHaveAttribute('src', previous);
  await expect(editor).toContainText('draft');
  await expect(diff.locator('.editor.original .view-lines')).toContainText('<input');
  await expect(diff.locator('.history-diff__pending')).toBeVisible();
  await diff.screenshot({ path: '.cache/renamed-comparison.png' });
  await page.setViewportSize({ width: 480, height: 710 });
  await expect.poll(() => labels.evaluateAll((list) =>
    list.every((label) => label.scrollWidth <= label.clientWidth + 1),
  )).toBe(true);
});
