import { expect, test } from '@playwright/test';

/** 等待启动的空闲任务结束，再注入虚拟工作区，避免对测试路径发起磁盘读取。 */
async function openWelcome(page) {
  await page.goto('/');
  const welcome = page.locator('.moki-welcome');
  await expect(welcome).toBeVisible({ timeout: 30000 });
  await page.evaluate(() => new Promise((resolve) => requestIdleCallback(() => resolve())));
  return welcome;
}

test('welcome shows scoped recent paths and follows configured shortcuts and commands', async ({
  page,
}) => {
  const welcome = await openWelcome(page);
  await expect(welcome.locator('h1')).toHaveText('MokiDown');
  await expect(welcome.locator('.moki-recent')).toHaveCount(0);
  await page.evaluate(async () => {
    (await import('/src/store/useConfigStore.js')).default.setState({
      hotkeys: { openFile: 'Ctrl+Alt+KeyO', search: '' },
    });
    (await import('/src/store/useEditorStore.js')).default.setState({ sidebarVisible: false });
    (await import('/src/store/useFileStore.js')).default.setState({
      currentDir: 'C:\\Notes\\',
      recentFiles: [
        { name: 'secret.md', path: 'C:\\secret.md', ownerUserId: 'other' },
        { name: 'README.md', path: 'c:/notes/docs/README.md' },
        { name: 'README.md', path: 'C:\\Notes-2\\README.md' },
        { name: 'index.ts', path: 'C:\\Notes\\index.ts' },
        { name: 'main.rs', path: 'C:\\Notes\\src\\main.rs' },
        { name: 'test.py', path: 'C:\\Notes\\src\\test.py' },
        { name: 'six.md', path: 'C:\\Notes\\six.md' },
      ],
    });
  });
  await expect(welcome.getByRole('heading', { name: 'Notes', exact: true })).toBeVisible();
  const hash = welcome.locator('h1 > span');
  await expect(hash).toHaveCSS('color', 'rgb(245, 108, 108)');
  await expect(hash).toHaveCSS('font-weight', '600');
  await expect(hash).toHaveCSS(
    'font-family',
    await welcome.locator('h1').evaluate((title) => getComputedStyle(title).fontFamily),
  );
  const actions = welcome.locator('.moki-welcome__rows').first().getByRole('button');
  const recent = welcome.locator('.moki-recent .moki-welcome__row');
  await expect(actions.nth(1).locator('kbd')).toHaveText('Ctrl+Alt+O');
  await expect(actions.nth(3).locator('kbd')).toHaveCount(0);
  await expect(recent).toHaveCount(5);
  await expect(recent.locator('.moki-welcome__path')).toHaveText([
    'docs',
    'C:\\Notes-2',
    '.',
    'src',
    'src',
  ]);
  await actions.nth(1).focus();
  await page.keyboard.press('ArrowRight');
  await expect(recent.nth(1)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(recent.nth(2)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(actions.nth(2)).toBeFocused();
  await welcome.locator('.moki-welcome__heading button').click();
  await expect(page.locator('.sidebar__recent-list')).toContainText('six.md');
  await expect(page.locator('.sidebar__recent-list')).not.toContainText('secret.md');
  await actions.nth(3).click();
  const input = page.locator('.search-dropdown > input');
  await expect(input).toBeFocused();
  await expect(page.locator('.search-dropdown__toolbar')).toBeVisible();
  await expect(page.locator('.search-dropdown__results')).toHaveCount(0);
  const illustration = page.locator('.search-dropdown__panel .moki-status-empty__image');
  await expect(illustration).toBeVisible();
  await expect(illustration).toHaveAttribute('src', /search-idle-light\.png/);
  await expect.poll(() => illustration.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
  await illustration.click();
  await expect(input).toBeFocused();
  await input.fill('index.ts');
  await expect(page.locator('.search-dropdown__item')).toHaveCount(1);
  await expect(illustration).toHaveCount(0);
  await input.clear();
  await expect(page.locator('.search-dropdown__results')).toHaveCount(0);
  await page.locator('.search-dropdown__scope .moki-ui-select-selector').click();
  await page
    .locator('.search-dropdown__scope-menu .moki-ui-select-item-option')
    .filter({ hasText: /^(Open files|已打开文件)$/ })
    .click();
  await expect(input).toBeFocused();
  await expect(page.locator('.search-dropdown__scope')).toHaveText(/Open files|已打开文件/);
  await expect(page.locator('.search-dropdown__results')).toHaveCount(0);
  await input.fill('no-match');
  await expect(illustration).toHaveAttribute('src', /search-empty-light\.png/);
  await expect.poll(() => illustration.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
  await input.clear();
  await expect(illustration).toHaveAttribute('src', /search-idle-light\.png/);
  await page.evaluate(async () => {
    (await import('/src/store/useThemeStore.js')).default.getState().setTheme('dark');
  });
  await expect(illustration).toHaveAttribute('src', /search-idle-dark\.png/);
  await expect.poll(() => illustration.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
  await input.fill('no-match');
  await expect(page.locator('.search-dropdown__results')).toBeVisible();
  await expect(illustration).toHaveAttribute('src', /search-empty-dark\.png/);
  await expect.poll(() => illustration.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
  await page.evaluate(async () => {
    (await import('/src/store/useConfigStore.js')).default.setState({ mokiDisplay: 'hidden' });
  });
  await expect(illustration).toHaveCount(0);
  await expect(page.locator('.search-dropdown__panel .moki-status-empty__title')).toBeVisible();
  await input.clear();
  await expect(illustration).toHaveCount(0);
  await expect(page.locator('.search-dropdown__idle .moki-status-empty__title')).toBeVisible();
  await page.keyboard.press('Escape');
  await actions.last().click();
  await expect(page.locator('.settings-modal')).toBeVisible();
});

test('search uses the title bar field style and the same typography as empty Recent', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openWelcome(page);
  await page.evaluate(async () => {
    const editor = (await import('/src/store/useEditorStore.js')).default.getState();
    editor.setSidebarVisible(true);
    editor.setSidebarView('recent');
  });
  await page.keyboard.press('Control+p');
  const input = page.locator('.search-dropdown > input');
  const miniature = page.locator('.search-dropdown__miniature');
  const field = page.locator('.titlebar__search');
  await expect(miniature).toBeVisible();
  await expect(miniature).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(field).toHaveCSS(
    'border-top',
    await miniature.evaluate((el) => getComputedStyle(el).borderTop),
  );
  await expect(miniature).toContainText(await input.getAttribute('placeholder'));
  await expect(miniature.locator('kbd')).toHaveText(
    await field.locator(':scope > kbd').innerText(),
  );
  await miniature.click();
  await expect(input).toBeFocused();
  /** 读取主句与说明的字号、字重、行高和主题颜色。 */
  const textStyles = (container) =>
    container.locator('.moki-status-empty > p').evaluateAll((nodes) =>
      nodes.map((node) => {
        const { fontSize, fontWeight, lineHeight, color } = getComputedStyle(node);
        return { fontSize, fontWeight, lineHeight, color };
      }),
    );
  const recent = page.locator('.sidebar__view');
  const panel = page.locator('.search-dropdown__panel');
  await expect(recent.locator('.moki-status-empty__hint')).toBeVisible();
  expect(await textStyles(panel)).toEqual(await textStyles(recent));
  const modes = panel.getByRole('radiogroup');
  const thumb = modes.locator('.moki-ui-segmented-thumb');
  const content = modes.getByRole('radio').nth(1);
  await thumb.evaluate((el) => {
    el.addEventListener('transitionstart', (event) => {
      if (event.propertyName === 'left') el.dataset.moved = 'yes';
    });
  });
  await content.click();
  await expect(content).toBeChecked();
  await expect(input).toBeFocused();
  await expect(thumb).toHaveAttribute('data-moved', 'yes');
  await expect
    .poll(async () => Math.abs((await thumb.boundingBox()).x - (await content.boundingBox()).x))
    .toBeLessThan(0.5);
  await expect(miniature).toContainText(await input.getAttribute('placeholder'));
  await input.press('Alt+1');
  await expect(modes.getByRole('radio').first()).toBeChecked();
  await input.press('Alt+2');
  await expect(content).toBeChecked();
  await input.fill('no-match');
  await expect(miniature).toHaveCount(0);
  await expect(panel.locator('.moki-status-empty__hint')).toBeVisible();
  expect(await textStyles(panel)).toEqual(await textStyles(recent));
});

test('welcome keeps animated symbols around the artwork and rows inside a narrow editor', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const welcome = await openWelcome(page);
  const art = welcome.locator('.moki-sprite');
  const symbol = welcome.locator('.moki-ambient__symbol').first();
  await expect(symbol).toHaveCSS('animation-name', 'moki-symbol-drift');
  expect((await art.boundingBox()).width).toBeGreaterThan(128);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(symbol).toHaveCSS('animation-name', 'none');
  await expect(symbol).toBeVisible();
  await page.setViewportSize({ width: 375, height: 780 });
  await page.evaluate(async () => {
    const path = 'C:\\Notes\\' + 'long-folder-'.repeat(8);
    const name = 'long-file-'.repeat(12) + '.md';
    (await import('/src/store/useThemeStore.js')).default.getState().setTheme('dark');
    (await import('/src/store/useFileStore.js')).default.setState({
      currentDir: path,
      recentFiles: [{ path: path + '\\src\\' + name, name }],
    });
  });
  await expect(art).toHaveClass(/moki-sprite--dark/);
  await expect(welcome.locator('.moki-recent')).toBeVisible();
  expect(await welcome.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  const visual = await welcome.locator('.moki-welcome__orbit').boundingBox();
  const title = await welcome.locator('h1').boundingBox();
  expect(visual.x).toBeGreaterThanOrEqual(title.x + title.width);
  const rows = welcome.locator('.moki-welcome__row');
  await rows.nth(5).focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(6)).toBeFocused();
  await page.evaluate(async () => {
    (await import('/src/store/useConfigStore.js')).default.setState({ mokiDisplay: 'hidden' });
  });
  await expect(welcome.locator('.moki-welcome__visual')).toHaveCount(0);
  await expect(rows).toHaveCount(7);
});

/** 读取实时缓冲区，验证可视编辑和源码编辑使用同一份草稿。 */
async function activeNote(page) {
  return page.evaluate(async () => {
    const { default: store, getEditorViewMode } = await import('/src/store/useEditorStore.js');
    const state = store.getState();
    const tab = state.getActiveTab();
    return { text: state.getTabContent(tab.id), dirty: tab.modified, mode: getEditorViewMode(state) };
  });
}

test('tour demonstrates live editing, source and split without requiring input', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const welcome = await openWelcome(page);
  const tour = page.locator('.moki-tour');
  await expect(tour).toHaveCount(0);
  await welcome.getByRole('button', { name: /功能导览|Feature tour/ }).click();
  await expect(tour).toHaveAttribute('data-step', 'writing');
  await expect(tour).toHaveAttribute('data-positioned', 'true', {timeout:15000});
  // 目标框只保留局部光晕，停下或开启减少动态效果时也不能给工作区加蒙版。
  const halo = await tour.locator('.moki-tour__frame').evaluate((node) =>
    getComputedStyle(node).boxShadow.match(/[\d.]+px/g)?.map(parseFloat) ?? [],
  );
  expect(Math.max(0, ...halo)).toBeLessThan(12);
  await expect(page.locator('.milkdown-editor strong, .milkdown-editor .moki-text-color')).toHaveCount(0);
  await tour.locator('.moki-ui-btn-primary').click();
  await expect(tour).toHaveAttribute('data-step', 'toolbar');
  await expect(page.locator('.ft--show')).toBeVisible();
  await tour.locator('.moki-ui-btn-primary').click();
  await expect(tour).toHaveAttribute('data-step', 'wash');
  await expect(page.locator('.milkdown-editor .moki-text-color').first()).toBeVisible();
  await expect(tour).toHaveAttribute('data-positioned', 'true');
  await expect(tour.locator('.moki-tour__bubble, .moki-tour__frame')).toHaveCount(0);
  await expect(tour.locator('.moki-tour__countdown')).toBeVisible();
  await tour.locator('.moki-ui-btn-primary').click();
  await expect(tour).toHaveAttribute('data-step', 'tasks');
  await expect.poll(async () => (await activeNote(page)).text).toMatch(/- \[x\] .+\n- \[ \]/);
  await tour.locator('.moki-ui-btn-primary').click();
  await expect(tour).toHaveAttribute('data-step', 'mode');
  await expect(page.locator('.milkdown-editor > h3').first()).toBeVisible();
  await expect.poll(async () => (await activeNote(page)).text).toMatch(/\n### /);
  await tour.locator('.moki-ui-btn-primary').click();
  await expect(tour).toHaveAttribute('data-step', 'split');
  await expect(page.locator('.editor-content__workspace--split')).toBeVisible();
  await expect.poll(async () => (await activeNote(page)).text).toMatch(/- \[x\] .+\n- \[x\]/);
  expect(await activeNote(page)).toMatchObject({ dirty: false, mode: 'split' });
  await expect(tour).toHaveAttribute('data-positioned', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(tour).toHaveAttribute('data-step', 'mode');
  const seen = [];
  while ((await tour.count()) && seen.length < 16) {
    await expect(tour).toHaveAttribute('data-positioned', 'true');
    const id = await tour.getAttribute('data-step');
    seen.push(id);
    if (id === 'search') {
      await page.setViewportSize({ width: 390, height: 730 });
      await expect.poll(() => page.evaluate(() => {
        const target = document.querySelector('.search-dropdown__panel').getBoundingClientRect();
        const frame = document.querySelector('.moki-tour__frame').getBoundingClientRect();
        return target.right <= innerWidth && Math.abs(frame.bottom - target.bottom - 5) < 1 &&
          Math.abs(frame.left - target.left + 5) < 1 &&
          Math.abs(frame.right - target.right - 5) < 1;
      })).toBe(true);
    }
    const frame = await tour.locator('.moki-tour__frame').boundingBox();
    const bubble = await tour.locator('.moki-tour__bubble').boundingBox();
    const viewport = page.viewportSize();
    expect(bubble.x).toBeGreaterThanOrEqual(0);
    expect(bubble.x + bubble.width).toBeLessThanOrEqual(viewport.width);
    expect(bubble.y).toBeGreaterThanOrEqual(0);
    expect(bubble.y + bubble.height).toBeLessThanOrEqual(viewport.height);
    expect(bubble.x >= frame.x + frame.width || frame.x >= bubble.x + bubble.width ||
      bubble.y >= frame.y + frame.height || frame.y >= bubble.y + bubble.height).toBe(true);
    await tour.locator('.moki-ui-btn-primary').click();
  }
  expect(seen).toEqual(expect.arrayContaining(['mode', 'split', 'console', 'sidebar', 'files', 'project', 'outline', 'recent', 'search']));
  await expect(tour).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('mokidown:onboarding'))).toBe('completed');
  await expect(welcome).toBeVisible();
});

test('tour artwork follows the theme and its bubble and arrow stay aligned to the wallpaper', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWelcome(page);
  await page.keyboard.press('Shift+F1');
  const bubble = page.locator('.moki-tour__bubble');
  const guide = bubble.locator('.moki-sprite--tour');
  await expect(page.locator('.moki-tour')).toHaveAttribute('data-positioned', 'true', {timeout:15000});
  await expect(guide).toBeVisible();
  expect((await guide.boundingBox()).width).toBeGreaterThanOrEqual(140);
  for (const mode of ['light', 'dark']) {
    await page.evaluate(async (mode) => {
      const { default: theme } = await import('/src/store/useThemeStore.js');
      const { default: config } = await import('/src/store/useConfigStore.js');
      theme.getState().setTheme(mode);
      config.getState().loadConfig({ backgroundEnabled: true, defaultBackgroundEnabled: true });
    }, mode);
    await expect(guide).toHaveClass(new RegExp('moki-sprite--' + mode));
    const layer = guide.locator('.moki-sprite__art--' + mode);
    const sprite = mode === 'light' ? /tour\/writing(-left|-bottom)?\.webp/ : /tour\/toolbar-open\.webp/;
    await expect(layer).toHaveCSS('background-image', sprite);
    await expect(layer).toHaveCSS('background-position', mode === 'light' ? '0% 0%' : '100% 0%');
    await expect(bubble).toHaveCSS('background-image', new RegExp('mokidown-' + mode));
    await expect.poll(() => bubble.evaluate((panel) => {
      const arrow = panel.querySelector('.moki-tour__arrow');
      return [panel, arrow].every((node) => {
        const box = node.getBoundingClientRect();
        const x = parseFloat(node.style.getPropertyValue('--moki-popup-x'));
        const y = parseFloat(node.style.getPropertyValue('--moki-popup-y'));
        return Math.abs(x - box.x) < 1 && Math.abs(y - box.y) < 1;
      }) && getComputedStyle(arrow, '::before').backgroundImage === getComputedStyle(panel).backgroundImage;
    })).toBe(true);
    if (mode === 'light') await page.keyboard.press('ArrowRight');
  }
  await page.evaluate(async () => {
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().loadConfig({ backgroundEnabled: false, mokiDisplay: 'hidden' });
  });
  await expect(guide).toHaveCount(0);
  await expect(bubble).toHaveCSS('background-image', 'none');
  await expect(bubble).toHaveCSS('background-color', await page.locator('.app').evaluate(
    (node) => getComputedStyle(node).backgroundColor,
  ));
});

test('the task guide changes its pointing pose as the bubble moves', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1910, height: 920 });
  await openWelcome(page);
  await page.keyboard.press('Shift+F1');
  const bubble = page.locator('.moki-tour__bubble');
  await bubble.locator('.moki-ui-btn-primary').click();
  await expect(page.locator('.moki-tour')).toHaveAttribute('data-step', 'toolbar');
  await bubble.locator('.moki-ui-btn-primary').click();
  await expect(page.locator('.moki-tour')).toHaveAttribute('data-step', 'wash');
  await page.locator('.moki-tour .moki-ui-btn-primary').click();
  const layer = bubble.locator('.moki-sprite__art--light');
  await expect(bubble).toHaveAttribute('data-side', 'right');
  await expect(layer).toHaveCSS('background-image', /tour\/writing-left\.webp/);
  await page.setViewportSize({ width: 1010, height: 776 });
  await expect(bubble).toHaveAttribute('data-side', 'top');
  await expect(layer).toHaveCSS('background-image', /tour\/writing-bottom\.webp/);
});

test('replay isolates the original document and restores its tab and mode', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWelcome(page);
  await page.evaluate(async () => {
    const store = (await import('/src/store/useEditorStore.js')).default;
    store.getState().setViewMode('edit');
    store.getState().createUntitledTab({name: 'original.md', content: '# Keep my document'});
  });
  await expect(page.locator('.monaco-editor .view-lines').first()).toBeVisible({ timeout: 15000 });
  await page.keyboard.press('Shift+F1');
  const tour = page.locator('.moki-tour');
  await expect(tour).toHaveAttribute('data-positioned', 'true');
  await expect(page.locator('.tabbar__tab')).toHaveCount(2);
  expect((await activeNote(page)).mode).toBe('preview');
  await tour.locator('.moki-tour__close').click();
  await expect(tour).toHaveCount(0);
  await expect(page.locator('.tabbar__tab')).toHaveCount(1);
  expect(await activeNote(page)).toEqual({text: '# Keep my document', mode: 'edit', dirty: true});
});

test('editing takes over the demo without losing input or dismissing the tour', async ({ page }) => {
  await openWelcome(page);
  await page.keyboard.press('Shift+F1');
  const tour = page.locator('.moki-tour');
  await expect(tour).toHaveAttribute('data-positioned', 'true', { timeout: 15000 });
  await tour.locator('.moki-tour__bubble h2').click();
  await expect(tour.locator('.moki-tour__bubble')).toBeVisible();
  await page.locator('.milkdown-editor > p').first().click();
  await expect(page.locator('.milkdown-editor')).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.insertText('abc');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.insertText('!');
  await expect(tour.locator('.moki-tour__bubble')).toBeVisible();
  await expect.poll(async () => (await activeNote(page)).text).toContain('ab!c');
  const edited = await activeNote(page);
  expect(edited.dirty).toBe(true);
  await page.waitForTimeout(2550);
  expect(await activeNote(page)).toEqual(edited);
  await tour.locator('.moki-tour__close').click();
  await expect(tour).toHaveCount(0);
  expect(await activeNote(page)).toEqual(edited);
});

test('typing during the opening animation cancels the remaining edits but keeps the tour', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openWelcome(page);
  await page.keyboard.press('Shift+F1');
  const tour = page.locator('.moki-tour');
  await expect(tour.locator('.moki-tour__pointer')).toHaveCount(1, { timeout: 15000 });
  const heading = page.locator('.milkdown-editor > h1');
  await expect(heading).toBeVisible();
  await expect(tour).toHaveAttribute('data-playing', 'true');
  await expect(tour.locator('.moki-tour__frame')).toHaveCount(0);
  await heading.click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('My draft');
  await expect(tour).toHaveAttribute('data-paused', 'true');
  await expect(tour.locator('.moki-tour__pointer')).toHaveCount(0);
  await tour.locator('.moki-tour__resume .moki-ui-btn').click();
  await expect(tour.locator('.moki-tour__bubble')).toBeVisible();
  await tour.locator('.moki-tour__close').click();
  await expect(heading).toContainText('My draft');
  expect((await activeNote(page)).dirty).toBe(true);
});

test('collapsed sidebar and search remain interactive during the tour', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const welcome = await openWelcome(page);
  await page.locator('.footer__toggle-sidebar').click();
  await expect(page.locator('.sidebar')).toHaveClass(/sidebar--hidden/);
  await welcome.getByRole('button', { name: /功能导览|Feature tour/ }).click();
  const tour = page.locator('.moki-tour');
  for (const id of ['writing', 'toolbar', 'wash', 'tasks', 'mode', 'split', 'console']) {
    await expect(tour).toHaveAttribute('data-step', id);
    await tour.locator('.moki-ui-btn-primary').click();
  }
  await expect(tour).toHaveAttribute('data-step', 'sidebar');
  await expect(tour.locator('.moki-tour__bubble')).toHaveAttribute('data-side', 'top');
  await expect(tour.locator('.moki-sprite__art--light')).toHaveCSS('background-image', /tour\/sidebar-bottom\.webp/);
  await page.keyboard.press('ArrowRight');
  await expect(tour).toHaveAttribute('data-step', 'search');
  const search = page.locator('.search-dropdown > input');
  await expect(tour).toHaveAttribute('data-positioned', 'true');
  await search.click();
  await expect(tour.locator('.moki-tour__bubble')).toBeVisible();
  await expect(tour).toHaveAttribute('data-step', 'search');
  await expect(search).toBeFocused();
  await expect(page.locator('.search-dropdown__toolbar')).toBeVisible();
  await expect(page.locator('.sidebar')).toHaveClass(/sidebar--hidden/);
  await page.locator('.search-dropdown__item').first().click();
  await expect(page.locator('.search-dropdown__panel')).toHaveCount(0);
  await expect(tour.locator('.moki-tour__bubble')).toBeVisible();
  await expect(tour).toHaveAttribute('data-step', 'search');
  await expect.poll(async () => (await activeNote(page)).mode).toBe('edit');
});

test('a click on a highlighted checkbox edits the note and keeps the explanation open', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWelcome(page);
  await page.keyboard.press('Shift+F1');
  const tour = page.locator('.moki-tour');
  await tour.locator('.moki-ui-btn-primary').click();
  await expect(tour).toHaveAttribute('data-positioned', 'true');
  await tour.locator('.moki-ui-btn-primary').click();
  await expect(tour).toHaveAttribute('data-step', 'wash');
  await tour.locator('.moki-ui-btn-primary').click();
  await expect(tour).toHaveAttribute('data-step', 'tasks');
  const checkbox = page.locator('.milkdown-editor .md-preview__task-checkbox').first();
  await expect(checkbox).toHaveAttribute('aria-checked', 'true');
  await checkbox.click();
  await expect(checkbox).toHaveAttribute('aria-checked', 'false');
  await expect(tour.locator('.moki-tour__bubble')).toBeVisible();
  await expect(tour).toHaveAttribute('data-step', 'tasks');
  await tour.locator('.moki-tour__close').click();
  await expect(checkbox).toHaveAttribute('aria-checked', 'false');
  expect((await activeNote(page)).dirty).toBe(true);
});

test('tour animates the real search field, switches to content and restores the prior query', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWelcome(page);
  const input = page.locator('.search-dropdown > input');
  await input.fill('my-existing-query');
  await input.press('Escape');
  await page.keyboard.press('Shift+F1');
  const tour = page.locator('.moki-tour');
  const next = tour.locator('.moki-ui-btn-primary');
  for (const id of ['writing', 'toolbar', 'wash', 'tasks', 'mode', 'split', 'console', 'sidebar', 'files', 'project', 'outline']) {
    await expect(tour).toHaveAttribute('data-step', id);
    await next.click();
  }
  await expect(tour).toHaveAttribute('data-step', 'recent');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // 逐帧检查，覆盖第一次展开、文件匹配、切换到正文时的空查询和最后一组结果。
  await page.evaluate(() => {
    const layouts = new Set();
    window.searchTourLayouts = layouts;
    /** 记录从气泡出现到演示完成的每个不同落点。 */
    function measure() {
      const tour = document.querySelector('.moki-tour[data-step="search"]');
      if (tour?.querySelector('.moki-tour__frame')) {
        const rects = ['frame', 'bubble', 'guide'].map((name) => {
          const rect = tour.querySelector('.moki-tour__' + name).getBoundingClientRect();
          return [rect.x, rect.y, rect.width, rect.height].map(Math.round);
        });
        layouts.add(JSON.stringify(rects));
      }
      if (tour?.dataset.positioned !== 'true' && document.querySelector('.moki-tour'))
        requestAnimationFrame(measure);
    }
    measure();
  });
  await next.click();
  await expect(tour.locator('.moki-tour__pointer')).toBeVisible();
  await expect(page.locator('.search-dropdown__filename mark').first()).toHaveText(/导览笔记|Tour notes/);
  await expect(tour).toHaveAttribute('data-positioned', 'animating');
  await expect(tour.locator('.moki-tour__bubble .moki-tour__countdown')).toBeVisible();
  await expect(page.locator('.search-dropdown__modes [role="radio"]').last()).toHaveAttribute('aria-checked', 'true');
  await expect(tour).toHaveAttribute('data-positioned', 'true');
  await expect(page.locator('.search-dropdown__preview mark').first()).toHaveText(/灵感|idea/);
  expect(await page.evaluate(() => [...window.searchTourLayouts])).toHaveLength(1);
  await tour.locator('.moki-tour__bubble h2').click();
  await expect(page.locator('.search-dropdown__panel')).toBeVisible();
  await next.click();
  await expect(tour).toHaveAttribute('data-step', 'status');
  await expect(page.locator('.search-dropdown__panel')).toHaveCount(0);
  await expect(input).toHaveValue('my-existing-query');

  // 回到演示中途直接输入，剩余帧不能再改写查询、切换模式或抢走焦点。
  await page.keyboard.press('ArrowLeft');
  await expect(tour).toHaveAttribute('data-step', 'search');
  await expect(page.locator('.search-dropdown__filename mark').first()).toBeVisible();
  await input.click();
  await input.fill('written by me');
  await expect(page.locator('.search-dropdown__panel')).not.toHaveAttribute('data-tour-search');
  await page.waitForTimeout(2600);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('written by me');
  await expect(page.locator('.search-dropdown__modes [role="radio"]').first()).toHaveAttribute('aria-checked', 'true');
  await expect(tour.locator('.moki-tour__bubble')).toBeVisible();
  await tour.locator('.moki-tour__close').click();
  await expect(input).toHaveValue('written by me');
});

test('toolbar tour selects real text, opens Wash, applies a preset and collapses without changing preferences', async ({page}) => {
  test.setTimeout(45000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWelcome(page);
  await page.evaluate(async () => {
    localStorage.setItem('mokidown:last-text-color', '#22c55e');
    const editor = (await import('/src/store/useEditorStore.js')).default.getState();
    editor.setToolbarVisible(true);
    editor.createUntitledTab({name: 'original.md', content: '# Original'});
  });
  await expect(page.locator('.ft--show')).toBeVisible({timeout: 15000});
  await page.keyboard.press('Shift+F1');
  const tour = page.locator('.moki-tour');
  const next = tour.locator('.moki-ui-btn-primary');
  await expect(tour).toHaveAttribute('data-positioned', 'true', {timeout:15000});
  await expect(page.locator('.ft--show')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await next.click();
  await expect(tour).toHaveAttribute('data-step', 'toolbar');
  await expect(tour).toHaveAttribute('data-positioned', 'animating');
  await expect(page.locator('.ft--show')).toBeVisible();
  await expect(tour).toHaveAttribute('data-positioned', 'true');
  await expect(tour.locator('.moki-sprite__art--light')).toHaveCSS('background-image', /tour\/toolbar-open\.webp/);
  await expect(page.locator('.milkdown-editor .moki-text-color')).toHaveCount(0);
  // 从色板首次绘制到选色结束逐帧检查，不能只看停下来的位置。
  await page.evaluate(() => {
    const watch = { frames: 0, overlap: 0 };
    window.tourPalette = watch;
    /** 只记录颜色浮层存在时的帧，关闭面板后立即停止。 */
    function check() {
      const panel = document.querySelector('.ft__color-panel')?.getBoundingClientRect();
      if (!panel && watch.frames > 0) return;
      if (panel) {
        watch.frames++;
        const bubble = document.querySelector('.moki-tour__bubble')?.getBoundingClientRect();
        if (!bubble || (bubble.left < panel.right && panel.left < bubble.right &&
            bubble.top < panel.bottom && panel.top < bubble.bottom)) watch.overlap++;
      }
      requestAnimationFrame(check);
    }
    check();
  });
  await next.click();
  await expect(tour).toHaveAttribute('data-step', 'wash');
  await expect.poll(() => page.evaluate(() => getSelection().toString())).toMatch(/文字自然流淌|a single idea/);
  await expect(page.locator('.ft--show')).toBeVisible();
  await expect(tour).toHaveAttribute('data-positioned', 'animating');
  await expect(tour.locator('.moki-sprite__art--light')).toHaveCSS('background-image', /tour\/toolbar\.webp/);
  // 暂停翻页以检查薄涂结果。点击气泡里的倒计时不应清掉正文选区或打断工具栏。
  await tour.locator('.moki-tour__countdown').click();
  await expect(tour.locator('.moki-tour__countdown')).toHaveAttribute('aria-pressed', 'true');
  const button = await page.locator('.ft--show .ft__color-wrap > button').boundingBox();
  const frame = await tour.locator('.moki-tour__frame').boundingBox();
  expect(Math.abs(frame.x + frame.width / 2 - button.x - button.width / 2)).toBeLessThan(3);
  await expect(page.locator('.ft__color-panel [data-preset="amber"]')).toBeVisible();
  await expect(tour.locator('.moki-tour__bubble')).toBeVisible();
  const wash = page.locator('.milkdown-editor > p [data-moki-color="#f97316"]');
  await expect(wash).toHaveText(/文字自然流淌|a single idea/);
  await expect(page.locator('.ft--show, .ft__color-panel')).toHaveCount(0);
  await expect(tour.locator('.moki-tour__bubble, .moki-tour__frame')).toHaveCount(0);
  await expect(tour).toHaveAttribute('data-positioned', 'true');
  await expect(tour.locator('.moki-tour__countdown')).toHaveAttribute('aria-pressed', 'true');
  await expect(tour.locator('.moki-tour__replay')).toBeVisible();
  const palette = await page.evaluate(() => window.tourPalette);
  expect(palette.frames).toBeGreaterThan(0);
  expect(palette.overlap).toBe(0);
  expect((await activeNote(page)).dirty).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('mokidown:last-text-color'))).toBe('#22c55e');
  await next.click();
  await expect(tour).toHaveAttribute('data-step', 'tasks');
  await expect(tour).toHaveAttribute('data-positioned', 'animating');
  await expect(page.locator('.md-preview__task-checkbox').first()).toHaveAttribute('aria-checked','false');
  await expect(page.locator('.md-preview__task-checkbox').first()).toHaveAttribute('aria-checked','true');
  await expect(wash).toBeVisible();
  await tour.locator('.moki-tour__close').click();
  await expect(page.locator('.ft--show')).toBeVisible();
  expect((await activeNote(page)).text).toBe('# Original');
});

test('source tour inserts the third hash, switches files and navigates the new outline before Recent', async ({page}) => {
  test.setTimeout(65000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWelcome(page);
  await page.evaluate(async () => {
    const store = (await import('/src/store/useEditorStore.js')).default;
    store.getState().setViewMode('edit');
    store.getState().createUntitledTab({name:'original.md', content: '# Keep my draft'});
  });
  await expect(page.locator('.monaco-editor .view-lines').first()).toBeVisible({timeout:15000});
  await page.keyboard.press('Shift+F1');
  const tour = page.locator('.moki-tour');
  const next = tour.locator('.moki-ui-btn-primary');
  await next.click();
  await expect(tour).toHaveAttribute('data-step','toolbar');
  await next.click();
  await expect(tour).toHaveAttribute('data-step','wash');
  await next.click();
  await expect(tour).toHaveAttribute('data-step','tasks');
  await expect(next).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await next.click();
  await expect(tour).toHaveAttribute('data-positioned','animating');
  await tour.locator('.moki-tour__countdown').click();
  const heading = page.locator('.view-line:visible').filter({hasText:/从灵感开始|First\s+draft/}).first();
  await expect(heading).toHaveText(/^##\s/);
  await expect(tour.locator('.moki-tour__caret--source')).toBeVisible();
  await expect(heading).toHaveText(/^###\s/);
  await expect(page.locator('.milkdown-editor > h3:visible').first()).toBeVisible();
  await expect(tour).toHaveAttribute('data-positioned','true');
  await tour.locator('.moki-tour__replay').click();
  await expect(tour.locator('.moki-tour__countdown')).toHaveAttribute('aria-pressed', 'false');
  await tour.locator('.moki-tour__countdown').click();
  await expect(heading).toHaveText(/^##\s/);
  await expect(heading).toHaveText(/^###\s/);
  await expect(tour).toHaveAttribute('data-positioned','true');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const id of ['split', 'console', 'sidebar']) {
    await next.click();
    await expect(tour).toHaveAttribute('data-step',id);
    await expect(next).toBeVisible();
    await expect(page.locator('[data-tour-panel="recent"]')).toHaveCount(0);
  }
  const activeTab = page.locator('.tabbar__tab--active .tabbar__tab-name');
  const tabs = page.locator('.tabbar__tabs .tabbar__tab-name');
  const editor = page.locator('.editor-content__editable-preview:not([data-inactive]) .milkdown-editor');
  const tourNote = /^(导览笔记|Tour notes)\.md$/;
  const readingList = /^(阅读清单|Reading list)\.md$/;
  await expect(activeTab).toHaveText(tourNote);
  await expect(editor.locator(':scope > h1')).toHaveText(/写下新的想法|Project notes/);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await next.click();
  await expect(tour).toHaveAttribute('data-step', 'files');
  for (const replay of [false, true]) {
    if (replay) await tour.locator('.moki-tour__replay').click();
    await expect(tour).toHaveAttribute('data-positioned', 'animating');
    await expect(activeTab).toHaveText(tourNote);
    await expect(page.locator('[data-tour-panel="files"] [aria-current="true"]')).toHaveText(readingList);
    await expect(activeTab).toHaveText(readingList);
    await expect(editor.locator(':scope > h1')).toHaveText(/^(阅读清单|Reading list)$/);
    await expect(tour).toHaveAttribute('data-positioned', 'true');
    await expect(tabs).toHaveText(['original.md', tourNote, readingList]);
  }
  await next.click();
  await expect(tour).toHaveAttribute('data-step', 'project');
  await expect(tour).toHaveAttribute('data-positioned', 'true');
  await expect(activeTab).toHaveText(readingList);
  const bill = editor.locator(':scope > h2').filter({hasText:/旧书店的账单|secondhand bookshop/});
  const top = await bill.evaluate(el => el.getBoundingClientRect().top);
  await next.click();
  await expect(page.locator('[data-tour-panel="outline"] [data-tour-heading]')).toBeVisible();
  await expect(activeTab).toHaveText(readingList);
  await expect(tour).toHaveAttribute('data-positioned','animating');
  await expect(bill).toHaveClass(/markdown-jump-target/);
  await expect.poll(() => bill.evaluate(el => el.getBoundingClientRect().top)).toBeLessThan(top - 60);
  await expect(tour).toHaveAttribute('data-positioned','true');
  await next.click();
  await expect(page.locator('[data-tour-panel="recent"]')).toBeVisible();
  await expect(tour).toHaveAttribute('data-positioned','true');
  await tour.locator('.moki-tour__close').click();
  await expect(tabs).toHaveText(['original.md']);
  expect(await activeNote(page)).toEqual({text: '# Keep my draft', mode: 'edit', dirty: true});
});
