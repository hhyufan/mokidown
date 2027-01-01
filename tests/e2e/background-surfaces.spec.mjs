import { test, expect } from '@playwright/test';

test('浮动工具栏和插件抽屉共享壁纸，普通工具栏与内层选项不重复铺图', async ({ page }) => {
  await page.goto('/tests/background-harness.html');
  await page.waitForFunction(() => window.trial);
  await page.evaluate(() => {
    window.trial.apply({ theme: 'dark', background: true });
    const bar = document.createElement('div');
    bar.role = 'toolbar';
    bar.id = 'floating-tools';
    bar.style.cssText = 'position:fixed;left:48px;top:96px;width:150px;height:50px';
    const panel = document.createElement('div');
    panel.role = 'listbox';
    panel.style.cssText = 'position:absolute;background:var(--surface)';
    bar.append(panel);
    const inline = document.createElement('div');
    inline.id = 'inline-tools';
    inline.role = 'toolbar';
    const drawerHost = document.createElement('div');
    drawerHost.className = 'plugin-drawers';
    drawerHost.appendChild(document.createElement('section')).className = 'agent-drawer';
    document.body.append(bar, inline, drawerHost);
  });
  const bar = page.locator('#floating-tools');
  const panel = bar.locator('[role="listbox"]');
  await expect(bar).toHaveAttribute('data-moki-popup-surface', 'auto');
  await expect(bar).toHaveCSS('--moki-popup-x', '48px');
  await expect(bar).toHaveCSS('background-image', /data:image/);
  await expect(page.locator('.plugin-drawers > .agent-drawer')).toHaveCSS('background-image', /data:image/);
  await expect(page.locator('#inline-tools')).not.toHaveAttribute('data-moki-popup-surface');
  await expect(panel).not.toHaveAttribute('data-moki-popup-surface');
  await expect(panel).toHaveCSS('background-image', 'none');
  await expect(panel).toHaveCSS('background-color', /0\.38\)/);
  await bar.evaluate((el) => { el.style.left = '105px'; });
  await expect(bar).toHaveCSS('--moki-popup-x', '105px');
  await page.evaluate(() => window.trial.apply({ theme: 'light', background: false }));
  await expect(bar).toHaveCSS('background-image', 'none');
  await expect(panel).toHaveCSS('background-color', /0\.38\)/);
});

test('new floating surfaces inherit the workspace through a portal or a standard role', async ({ page }) => {
  await page.goto('/tests/background-harness.html');
  await page.waitForFunction(() => window.trial);
  await page.evaluate(() => {
    window.trial.apply({ theme: 'dark', background: true });
    window.trial.showSurfaces();
  });
  for (const id of ['portal-probe', 'auto-probe']) {
    const panel = page.locator('body > #' + id);
    await expect(panel).toHaveCSS('background-image', /data:image/);
    await expect(panel).not.toHaveCSS('box-shadow', 'none');
    await expect(panel).toHaveCSS('--moki-popup-x', '36px');
    await panel.evaluate(el => { el.style.left = '96px'; });
    await expect(panel).toHaveCSS('--moki-popup-x', '96px');
  }
  await expect(page.locator('#inline-options')).not.toHaveAttribute('data-moki-popup-surface');
  await page.evaluate(() => window.trial.apply({ theme: 'light', background: false }));
  await expect(page.locator('#portal-probe')).toHaveCSS('background-image', 'none');
  await expect(page.locator('#auto-probe')).toHaveCSS('background-image', 'none');
});

test('turning off the bundled wallpaper keeps the editor canvas and dividers in both themes', async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => {
    const { default: editor } = await import('/src/store/useEditorStore.js');
    const { default: notifications } = await import('/src/store/useNotificationStore.js');
    editor.getState().openFile({
      path: '/wallpaper.md', name: 'wallpaper.md', content: '# Wallpaper',
    });
    editor.getState().setViewMode('split');
    editor.getState().setToolbarVisible(true);
    notifications.getState().notify('info', 'Surface test', '', 0);
  });
  const split = page.locator('.editor-content__workspace--split');
  // 首次进入分栏时并行加载两个编辑器。以文档实际可见作为截图前提，避免采到占位页。
  await expect(split.locator('.monaco-editor .view-lines')).toContainText('Wallpaper', { timeout: 30000 });
  await expect(split.locator('.md-preview h1')).toHaveText(/Wallpaper/, { timeout: 30000 });
  await expect(split.locator('.monaco-editor')).toBeVisible();
  await expect(split.locator('.md-preview')).toBeVisible();
  /** 从画布取样以核验壁纸颜色。 */
  const canvasColors = async () => {
    const sample = await page.screenshot({
      clip: { x: 480, y: 345, width: 560, height: 30 },
      animations: 'disabled',
      scale: 'css',
    });
    return page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
      ctx.drawImage(image, 0, 0);
      return [20, 500].map((x) => Array.from(ctx.getImageData(x, 15, 1, 1).data.slice(0, 3)));
    }, sample.toString('base64'));
  };
  const app = page.locator('.app');
  const titlebar = page.locator('.titlebar');
  const timeline = page.locator('.sidebar .timeline').first();
  const toolbar = page.locator('.ft--show');
  const notification = page.locator('.notif').filter({ hasText: 'Surface test' });
  for (const mode of ['light', 'dark']) {
    await page.evaluate(async (mode) => {
      const { default: theme } = await import('/src/store/useThemeStore.js');
      const { default: config } = await import('/src/store/useConfigStore.js');
      theme.getState().setTheme(mode);
      config.getState().loadConfig({
        backgroundEnabled: true,
        defaultBackgroundEnabled: true,
        defaultBackgroundTransparency: { light: 40, dark: 55 },
      });
    }, mode);
    await expect(app).toHaveCSS('background-image', new RegExp(`mokidown-${mode}\\.webp`));
    await expect(timeline).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    for (const surface of [toolbar, notification]) {
      await expect(surface).toBeVisible();
      await expect(surface).toHaveCSS('background-image', new RegExp(`mokidown-${mode}\\.webp`));
    }
    await app.evaluate(async (el) => {
      const url = getComputedStyle(el).getPropertyValue('--moki-background-image').trim();
      const image = new Image();
      image.src = JSON.parse(url.slice(4, -1));
      await image.decode();
    });
    const wallpaper = await canvasColors();
    const borderColor = await titlebar.evaluate((el) => getComputedStyle(el).borderBottomColor);
    expect(borderColor).toBe(mode === 'light' ? 'rgb(229, 229, 231)' : 'rgb(58, 58, 60)');
    const search = page.locator('.titlebar__search');
    const searchBorder = await search.evaluate((el) => getComputedStyle(el).borderTopColor);
    expect(searchBorder).toMatch(mode === 'light' ? / \/ 0\.24\)/ : / \/ 0\.32\)/);
    const searchFill = await search.evaluate((el) => getComputedStyle(el).backgroundColor);
    await page.evaluate(async () => {
      const { default: config } = await import('/src/store/useConfigStore.js');
      config.getState().loadConfig({ backgroundEnabled: false, defaultBackgroundEnabled: false });
    });
    await expect(app).toHaveCSS('background-image', 'none');
    await expect(timeline).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(titlebar).toHaveCSS('border-bottom-color', borderColor);
    await expect(page.locator('.sidebar__header')).toHaveCSS('border-bottom-color', borderColor);
    await expect(page.locator('.tabbar')).toHaveCSS('border-bottom-color', borderColor);
    await expect(page.locator('.footer')).toHaveCSS('border-top-color', borderColor);
    await expect(search).toHaveCSS('border-top-color', searchBorder);
    await expect(search).toHaveCSS('background-color', searchFill);
    const workspaceColor = await app.evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect(toolbar).toHaveCSS('background-color', workspaceColor);
    await expect(toolbar).toHaveCSS('background-image', 'none');
    await expect(notification).toHaveCSS('background-color', workspaceColor);
    await expect(notification).toHaveCSS('background-image', /linear-gradient.*none/);
    const plain = await canvasColors();
    expect(plain[0]).toEqual(plain[1]);
    const differences = plain.flatMap((color, pane) =>
      color.map((channel, index) => Math.abs(channel - wallpaper[pane][index])),
    );
    expect(Math.max(...differences)).toBeLessThanOrEqual(4);
  }
});

test('minimap pixels and the actual breadcrumb popup follow background and theme changes', async ({
  page,
}, testInfo) => {
  test.setTimeout(60000);
  await page.goto('/tests/background-harness.html');
  await page.waitForFunction(() => window.trial);
  await page.locator('.footer__breadcrumb-segment').filter({ hasText: /^tmp$/ }).click();
  const popup = page.locator('.footer__dropdown');
  await expect(popup).toBeVisible();
  // This popup is portalled to body, outside the application.
  expect(await popup.evaluate((el) => el.closest('.app') === null)).toBe(true);

  for (const options of [
    { theme: 'light', background: false },
    { theme: 'light', background: true },
    { theme: 'dark', background: true },
    { theme: 'dark', background: false },
    { theme: 'light', background: true },
  ]) {
    await page.evaluate((value) => window.trial.apply(value), options);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const canvas = document.querySelector('.minimap canvas');
          const pixels = canvas
            .getContext('2d')
            .getImageData(0, 0, canvas.width, canvas.height).data;
          return {
            // A blank point must be transparent while text is still rendered.
            blankAlpha: pixels[pixels.length - 1],
            hasText: pixels.some((v, i) => i % 4 === 3 && v > 0),
          };
        }),
      )
      .toEqual({ blankAlpha: 0, hasText: true });

    const surface = await popup.evaluate((el) => {
      const style = getComputedStyle(el);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = style.backgroundColor;
      ctx.fillRect(0, 0, 1, 1);
      return {
        alpha: ctx.getImageData(0, 0, 1, 1).data[3],
        image: style.backgroundImage,
        blur: style.backdropFilter,
      };
    });
    if (options.background) {
      expect(surface.image).toContain('data:image/svg+xml');
    } else {
      // 非背景模式保持不透明，避免底下的内容透上来。
      expect(surface.image).toBe('none');
    }
    expect(surface.alpha).toBe(255);
    expect(surface.blur).toBe('none');
    if (options.theme === 'dark' && options.background) {
      await page.screenshot({ path: testInfo.outputPath('dark-background.png') });
    }
  }
});

test('Monaco find and completion surfaces repaint the wallpaper over an opaque base', async ({
  page,
}) => {
  test.setTimeout(45000);
  await page.goto('/tests/background-harness.html');
  await page.waitForFunction(() => window.trial);
  await page.evaluate(() => {
    window.trial.apply({ theme: 'light', background: true });
    window.trial.editor.getAction('actions.find').run();
  });
  /** 检查给定表面的背景与透明度。 */
  const checkSurface = async (widget) => {
    await expect(widget).toBeVisible();
    await expect(widget).toHaveCSS('background-image', /data:image\/svg\+xml/);
    await expect(widget).toHaveCSS('backdrop-filter', 'none');
    expect(
      await widget.evaluate((element) => {
        const style = getComputedStyle(element);
        const context = new OffscreenCanvas(1, 1).getContext('2d');
        context.fillStyle = style.backgroundColor;
        context.fillRect(0, 0, 1, 1);
        return {
          alpha: context.getImageData(0, 0, 1, 1).data[3],
          x: parseFloat(element.style.getPropertyValue('--moki-popup-x')),
        };
      }),
    ).toMatchObject({ alpha: 255, x: expect.any(Number) });
  };
  await checkSurface(page.locator('.find-widget.visible'));
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.trial.showSuggestions());
  const suggestions = page
    .locator('.suggest-widget.visible')
    .filter({ hasText: 'surfaceSuggestion' });
  await checkSurface(suggestions);
  await page.evaluate(() => window.trial.apply({ theme: 'dark', background: false }));
  await expect(suggestions).toHaveCSS('background-image', 'none');
});
