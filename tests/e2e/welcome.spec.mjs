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
  await rows.nth(4).focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(5)).toBeFocused();
  await page.evaluate(async () => {
    (await import('/src/store/useConfigStore.js')).default.setState({ mokiDisplay: 'hidden' });
  });
  await expect(welcome.locator('.moki-welcome__visual')).toHaveCount(0);
  await expect(rows).toHaveCount(6);
});
