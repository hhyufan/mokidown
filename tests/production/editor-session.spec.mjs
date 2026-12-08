import { test, expect } from '@playwright/test';

for (const viewMode of ['split', 'preview']) {
  const startupAnimation = viewMode === 'split';
  test(`native handover includes restored Markdown in ${viewMode} mode with startup animation ${startupAnimation ? 'on' : 'off'}`, async ({ page }) => {
    const theme = viewMode === 'split' ? 'light' : 'dark';
    const wallpaperRequests = [];
    page.on('request', (request) => {
      if (/mokidown-(light|dark)-[^/]+\.webp$/.test(request.url())) wallpaperRequests.push(request.url());
    });
    await page.addInitScript(({ mode, startupAnimation, theme }) => {
      const paths = ['/inactive.md', '/startup.md'];
      localStorage.setItem('mokidown-config', JSON.stringify({ state: {
        autoSave: false, startupAnimation, backgroundEnabled: true, defaultBackgroundEnabled: true,
        backgroundImage: 'old-custom-image',
      }, version: 0 }));
      localStorage.setItem('mokidown-theme', JSON.stringify({ state: { theme }, version: 0 }));
      localStorage.setItem('mokidown-editor', JSON.stringify({ state: {
        viewMode: mode, sidebarVisible: true,
      }, version: 0 }));
      localStorage.setItem('mokidown-session', JSON.stringify({
        version: 1, activeTabId: paths[1],
        tabs: paths.map((id) => ({ id, path: id, name: id.slice(1), ext: 'md' })),
      }));
      const reads = [];
      const decodedWallpapers = new Set();
      const decode = HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode = async function () {
        await decode.call(this);
        if (/mokidown-(light|dark)-[^/]+\.webp$/.test(this.src)) decodedWallpapers.add(this.src);
      };
      let splashRequested = false;
      let callbackId = 0;
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => ++callbackId,
        unregisterCallback() {},
        invoke: async (command, args = {}) => {
          if (command === 'request_startup_splash') splashRequested = true;
          if (command === 'read_file_content') {
            reads.push(args.path);
            if (!paths.includes(args.path)) return { success: false };
            return { success: true, content: '# Startup note\n\n- [x] restored\n\n```js\nconst ready = true;\n```' };
          }
          if (command === 'git_file_history') return { revisions: [] };
          if (command === 'main_window_ready') {
            const preview = document.querySelector('.md-preview');
            const task = preview?.querySelector('[role="checkbox"], input[type="checkbox"], [data-checked]');
            window.workspaceAtHandover = {
              firstRead: reads[0],
              splashRequested,
              heading: preview?.querySelector('h1')?.textContent,
              rendered: Boolean(preview?.getBoundingClientRect().height),
              codeHighlighted: Boolean(preview?.querySelector('pre .token.keyword, .cm-line span')),
              checked: task?.checked === true || task?.getAttribute('aria-checked') === 'true' ||
                task?.getAttribute('data-checked') === 'true',
              sourceHighlighted: Boolean(document.querySelector('.monaco-editor .view-lines span[class^="mtk"]')),
              fontsReady: document.fonts.status === 'loaded',
              wallpaperReady: document.querySelector('.app--background') !== null &&
                [...decodedWallpapers].some((url) => url.includes(`mokidown-${theme}-`)),
              wallpaperOpacity: getComputedStyle(document.documentElement)
                .getPropertyValue('--moki-background-opacity').trim(),
            };
          }
          if (command.startsWith('plugin:event|')) return ++callbackId;
          if (command.startsWith('is_')) return false;
          if (['reader_bootstrap', 'read_recovery_snapshot', 'git_repository', 'git_status'].includes(command)) return null;
          if (['get_cli_args', 'history_list', 'list_language_plugins', 'read_runtime_logs', 'reader_editor_handover'].includes(command)) return [];
          return true;
        },
      };
    }, { mode: viewMode, startupAnimation, theme });
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => window.workspaceAtHandover), { timeout: 15000 })
      .toEqual({
        firstRead: '/startup.md', splashRequested: startupAnimation, heading: 'Startup note', rendered: true, codeHighlighted: true,
        checked: true, sourceHighlighted: viewMode === 'split', fontsReady: true, wallpaperReady: true,
        wallpaperOpacity: '0.6',
      });
    expect(wallpaperRequests.length).toBeGreaterThan(0);
    expect(wallpaperRequests.every((url) => url.includes(`mokidown-${theme}-`))).toBe(true);
    const historyCount = page.locator('.timeline--git .timeline__count');
    await expect(historyCount).toHaveCSS('background-color', theme === 'light' ? 'rgba(0, 0, 0, 0)' : / \/ 0\.07\)/);
    const refresh = page.locator('.timeline--git .timeline__refresh').last();
    await refresh.hover();
    await expect(refresh).toHaveCSS('background-color', / \/ 0\.(08|1)\)/);
  });
}

test('packaged application resumes a saved document and keeps its viewport across reload', async ({ page }) => {
  await page.addInitScript(() => {
    const content = '# Resumed document\n\n' + 'Paragraph\n\n'.repeat(120);
    const saved = JSON.parse(localStorage.getItem('mokidown-session') || 'null');
    if (saved) {
      saved.tabs[0].content = content;
      localStorage.setItem('mokidown-session', JSON.stringify(saved));
      return;
    }
    localStorage.setItem('mokidown-session', JSON.stringify({ version: 1, activeTabId: 'a',
      tabs: [{ id: 'a', name: 'a.md', path: '', content, ext: 'md' }] }));
    localStorage.setItem('mokidown-editor', JSON.stringify({ state: { viewMode: 'split', sidebarVisible: false, splitRatio: 0.6 }, version: 0 }));
    localStorage.setItem('mokidown-config', JSON.stringify({ state: { autoSave: false }, version: 0 }));
  });
  const vendor = page.waitForResponse((response) => /\/assets\/monaco-vendor-.*\.js$/.test(response.url()));
  await page.goto('/');
  const vendorUrl = (await vendor).url();
  await expect(page.locator('.md-preview h1')).toHaveText('Resumed document');
  await expect(page.locator('.monaco-editor .view-lines')).toBeVisible();
  const saved = await page.evaluate(async (url) => {
    const exports = await import(url);
    const monaco = Object.values(exports).find((value) => value?.editor && value?.languages);
    const editor = monaco.editor.getEditors()[0];
    editor.setPosition({ lineNumber: 40, column: 5 });
    editor.setScrollTop(500);
    // pagehide captures the current editor on reload; no test-only flush API.
    return { cursor: editor.getPosition(), scroll: editor.getScrollTop() };
  }, vendorUrl);
  await page.reload();
  await expect(page.locator('.md-preview h1')).toHaveText('Resumed document');
  await expect.poll(() => page.evaluate(async (url) => {
    const exports = await import(url);
    const monaco = Object.values(exports).find((value) => value?.editor && value?.languages);
    const editor = monaco.editor.getEditors()[0];
    return { cursor: editor.getPosition(), scroll: editor.getScrollTop() };
  }, vendorUrl)).toEqual(saved);
  await expect(page.locator('.editor-content__welcome')).toHaveCount(0);
});

test('restores image tabs and decodes the active image before native handover', async ({ page }) => {
  await page.addInitScript(() => {
    const tabs = ['inactive.png', 'startup.png'].map((name) => ({
      id: `/${name}`, path: `/${name}`, name, ext: 'png', image: true,
    }));
    localStorage.setItem('mokidown-session', JSON.stringify({ version: 1, tabs, activeTabId: '/startup.png' }));
    localStorage.setItem('mokidown-config', JSON.stringify({ state: { startupAnimation: false }, version: 0 }));
    const reads = [];
    let id = 0;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: () => ++id,
      unregisterCallback() {},
      invoke: async (command, args = {}) => {
        if (command === 'read_file_content') reads.push(`text:${args.path}`);
        if (command === 'read_binary_file') {
          reads.push(args.path);
          return { content_base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZs0AAAAASUVORK5CYII=' };
        }
        if (command === 'main_window_ready') {
          const image = document.querySelector('.media-file-preview img');
          window.imageAtHandover = { reads: [...reads], width: image?.naturalWidth };
        }
        if (command.startsWith('plugin:event|')) return ++id;
        if (command.startsWith('is_')) return false;
        if (['reader_bootstrap', 'read_recovery_snapshot', 'git_file_history', 'git_repository', 'git_status'].includes(command)) return null;
        if (['get_cli_args', 'history_list', 'list_language_plugins', 'read_runtime_logs', 'reader_editor_handover'].includes(command)) return [];
        return true;
      },
    };
  });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.imageAtHandover), { timeout: 15000 })
    .toEqual({ reads: ['/startup.png'], width: 1 });
  await page.locator('[data-tab-id="/inactive.png"]').click();
  await expect(page.getByRole('img', { name: 'inactive.png' })).toHaveJSProperty('naturalWidth', 1);
});

for (const theme of ['light', 'dark']) {
  test(`${theme} wallpaper is visible through workspace buttons and controls across settings tabs`, async ({ page }) => {
    await page.addInitScript((theme) => {
      if (localStorage.getItem('mokidown-config')) return;
      localStorage.setItem('mokidown-theme', JSON.stringify({ state: { theme }, version: 0 }));
      localStorage.setItem('mokidown-config', JSON.stringify({ state: {
        language: 'en', backgroundEnabled: true, defaultBackgroundEnabled: true, componentBorders: true,
      }, version: 0 }));
    }, theme);
    await page.goto('/');
    const primaryButton = page.locator('.moki-action--primary');
    await expect(primaryButton).toHaveCSS('background-color', / \/ 0\.(22|42)\)/);
    const titleSearch = page.locator('.titlebar__search');
    await expect(titleSearch).toHaveCSS('border-top-color', / \/ 0\.(24|32)\)/);
    const fieldBorder = await titleSearch.evaluate((element) => getComputedStyle(element).borderTopColor);
    await page.locator('.sidebar__footer-btn').last().click();
    await page.getByRole('button', { name: 'Shortcuts', exact: true }).click();
    const field = page.getByRole('button', { name: 'Record shortcut' }).first();
    const search = page.locator('.shortcuts-settings__search');
    const nav = page.locator('.settings-nav');
    const indicator = nav.locator('.settings-nav__indicator');
    const restore = page.getByRole('button', { name: 'Restore defaults', exact: true });
    const fillAlpha = (locator) => locator.evaluate((element) => {
      const context = new OffscreenCanvas(1, 1).getContext('2d');
      context.fillStyle = getComputedStyle(element).backgroundColor;
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[3];
    });
    await expect(field).toBeVisible();
    await expect(page.locator('body')).toHaveClass(/moki-has-background/);
    const expectGlass = async (control, name) => {
      const alpha = await fillAlpha(control);
      expect(alpha, name).toBe(theme === 'light' ? 0 : 18);
      await expect(control).toHaveCSS('opacity', '1');
    };
    await expect(nav).toHaveCSS('background-color', / \/ 0\.34\)/);
    await expectGlass(search, 'shortcut search');
    await expectGlass(field, 'shortcut recording');
    await expectGlass(restore, 'restore default shortcuts');
    const normal = await fillAlpha(field);
    expect(await fillAlpha(indicator)).toBeGreaterThan(normal);
    await field.hover();
    await expect.poll(() => fillAlpha(field)).toBeGreaterThan(normal);
    await field.click();
    await expect(page.locator('.shortcut-input--capturing')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('.shortcut-input--capturing')).toHaveCount(0);
    await page.getByRole('button', { name: 'Plugins', exact: true }).click();
    await expectGlass(page.locator('.language-services__search .ant-input-affix-wrapper'), 'plugin search');
    await expectGlass(page.locator('.language-services__search .ant-btn-default').first(), 'plugin toolbar button');
    await expectGlass(page.locator('.language-services__icon').first(), 'plugin list icon');
    await expectGlass(page.locator('.language-services__card-bottom .ant-btn-default').first(), 'plugin list action');
    const pluginSearch = page.locator('.language-services__search .ant-input-affix-wrapper');
    await expect(pluginSearch).toHaveCSS('border-top-color', fieldBorder);
    await expect(page.locator('.service-extensions__developer')).toHaveCSS('border-top-color', fieldBorder);
    await page.getByRole('button', { name: 'Plugin development', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Local development package URL' })).toHaveCSS('border-top-color', fieldBorder);

    await page.getByRole('button', { name: 'General', exact: true }).click();
    const pathFields = page.locator('.settings-page .settings-path-input');
    await expect(pathFields).toHaveCount(2);
    for (const pathField of await pathFields.all()) {
      await expect(pathField).toHaveCSS('border-top-color', fieldBorder);
    }
    const selectors = page.locator('.settings-auto-width-select .ant-select-selector');
    expect(await selectors.count()).toBeGreaterThanOrEqual(2);
    for (const selector of await selectors.all()) {
      await expect(selector).toHaveCSS('border-top-color', fieldBorder);
    }
    const select = selectors.first();
    await select.click();
    await expect(page.locator('.ant-select-dropdown:visible')).toHaveCSS('border-top-color', fieldBorder);
    await expect(select).toHaveCSS('border-top-color', theme === 'light' ? 'rgb(64, 145, 255)' : 'rgb(90, 159, 255)');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Renderer', exact: true }).click();
    await expect(page.locator('.ant-input-number').first()).toHaveCSS('border-top-color', fieldBorder);
    await page.getByRole('button', { name: 'About', exact: true }).click();
    await expect(page.locator('.settings-about__hero')).toHaveCSS('border-top-color', fieldBorder);
    await page.getByRole('button', { name: 'Quick Snapshot', exact: true }).click();
    const snapshotStage = page.locator('.snapshot-quick-settings__stage');
    const snapshotCard = snapshotStage.locator('.snapshot-card');
    await expect(snapshotStage).toHaveCSS('border-top-color', fieldBorder);
    await expect(snapshotCard).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
    const sidebarRail = page.locator('.sidebar__tabs');
    const sidebarSlider = page.locator('.sidebar__tab-slider');
    await expect(sidebarRail).toHaveCSS('background-color', / \/ 0\.07\)/);
    await expect(sidebarSlider).toHaveCSS('background-color', / \/ 0\.38\)/);
    const railColor = await sidebarRail.evaluate((element) => getComputedStyle(element).backgroundColor);
    const sliderColor = await sidebarSlider.evaluate((element) => getComputedStyle(element).backgroundColor);
    const snapshotSettings = page.locator('.snapshot-quick-settings');
    const customColor = snapshotSettings.locator('.snapshot-control__custom-color .moki-color-picker');
    const swatch = customColor.locator('.moki-color-picker__swatch');
    await expectGlass(customColor, 'snapshot custom color');
    const swatchColor = await swatch.evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(await fillAlpha(swatch)).toBe(255);
    const snapshotRail = snapshotSettings.locator('.ant-slider-rail').first();
    await expect(snapshotRail).toHaveCSS('background-color', railColor);
    await expect(snapshotSettings.locator('.ant-segmented').first()).toHaveCSS('background-color', railColor);
    await expect(snapshotSettings.locator('.ant-segmented-item-selected').first()).toHaveCSS('background-color', sliderColor);

    await page.getByRole('button', { name: 'Appearance', exact: true }).click();
    const borderSetting = page.getByRole('switch', { name: 'Show decorative borders' });
    const invisibleBorder = 'rgba(0, 0, 0, 0)';
    const backgroundPreview = page.locator('.setting-background__preview');
    await expect(borderSetting).toBeChecked();
    await expect(nav).toHaveCSS('border-top-color', fieldBorder);
    await expect(backgroundPreview).toHaveCSS('border-top-color', fieldBorder);
    await borderSetting.click();
    await expect(borderSetting).not.toBeChecked();
    await expect(nav).toHaveCSS('border-top-color', invisibleBorder);
    await expect(backgroundPreview).toHaveCSS('border-top-color', invisibleBorder);
    await expect(titleSearch).toHaveCSS('border-top-color', fieldBorder);
    await expect(page.getByRole('button', { name: 'Choose image' })).toHaveCSS('border-top-color', fieldBorder);

    await page.getByRole('button', { name: 'Plugins', exact: true }).click();
    await expect(page.locator('.service-extensions__developer')).toHaveCSS('border-top-color', invisibleBorder);
    await expect(pluginSearch).toHaveCSS('border-top-color', fieldBorder);
    await page.getByRole('button', { name: 'Plugin development', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Local development package URL' })).toHaveCSS('border-top-color', fieldBorder);
    await page.getByRole('button', { name: 'About', exact: true }).click();
    await expect(page.locator('.settings-about__hero')).toHaveCSS('border-top-color', invisibleBorder);
    await page.getByRole('button', { name: 'Quick Snapshot', exact: true }).click();
    await expect(snapshotStage).toHaveCSS('border-top-color', invisibleBorder);
    await expect(snapshotCard).toHaveCSS('border-top-color', invisibleBorder);
    await expect(snapshotCard.locator('.snapshot-card__header')).not.toHaveCSS('border-bottom-color', invisibleBorder);

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-hide-decorative-borders', '');
    await page.locator('.sidebar__footer-btn').last().click();
    await page.getByRole('button', { name: 'Appearance', exact: true }).click();
    await expect(borderSetting).not.toBeChecked();
    await borderSetting.click();
    await expect(backgroundPreview).toHaveCSS('border-top-color', fieldBorder);

    const backgroundSwitch = page.getByRole('switch', { name: 'Enable background image' });
    await backgroundSwitch.click();
    await expect(backgroundPreview).toHaveCount(0);
    await expect(page.locator('body')).not.toHaveClass(/moki-has-background/);
    await expect(nav).toHaveCSS('border-top-color', fieldBorder);
    await page.getByRole('button', { name: 'Quick Snapshot', exact: true }).click();
    await expectGlass(customColor, 'snapshot custom color with wallpaper disabled');
    await expect(swatch).toHaveCSS('background-color', swatchColor);
    await expect(titleSearch).toHaveCSS('border-top-color', fieldBorder);
    await page.getByRole('button', { name: 'Shortcuts', exact: true }).click();
    await expect(field).toHaveCSS('border-top-color', fieldBorder);
    await expectGlass(field, 'shortcut recording without wallpaper');
    await page.getByRole('button', { name: 'General', exact: true }).click();
    await expect(pathFields.first()).toHaveCSS('border-top-color', fieldBorder);
    await expectGlass(pathFields.first(), 'path input without wallpaper');
    await page.getByRole('button', { name: 'Appearance', exact: true }).click();
    await expectGlass(page.getByRole('button', { name: 'Choose image' }), 'choose image without wallpaper');
    await backgroundSwitch.click();
    await expect(backgroundPreview).toBeVisible();
    await page.getByRole('switch', { name: 'Use default background' }).click();
    await expect(backgroundSwitch).toBeChecked();
    await expect(backgroundPreview).toHaveCount(0);
  });
}
