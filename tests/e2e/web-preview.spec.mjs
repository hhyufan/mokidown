import { expect, test } from '@playwright/test';
import path from 'node:path';

const bridge = path.resolve('src/utils/previewFrameBridge.js');

test('Windows preview synchronizes native bounds, navigation and overlays', async ({ page }) => {
  await page.goto('/tests/native-web-preview-harness.html');
  const viewport = page.locator('.web-page__native');
  await expect(viewport).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0);
  /** 记录发送给原生网页预览的控制指令。 */
  const command = (name) =>
    page.evaluate(
      (suffix) =>
        window.nativePreview.commands.findLast(
          (entry) => entry.command === `native_web_preview_${suffix}`,
        ),
      name,
    );
  /** 向网页预览派发模拟宿主事件。 */
  const emit = (event) => page.evaluate((data) => window.nativePreview.emit(data), event);
  /** 收集标签和原生预览区域的布局坐标。 */
  const layout = () => command('layout');
  await expect.poll(async () => (await command('open'))?.bounds.visible).toBe(false);
  const { id } = await command('open');
  await emit({ type: 'contentReady', navigationId: 1 });
  await expect.poll(async () => (await layout())?.bounds.visible).toBe(true);
  await page.evaluate(() => window.nativePreview.enableWallpaper());
  await expect
    .poll(async () => (await layout())?.appearance)
    .toMatchObject({ enabled: true, light: 46, dark: 76 });
  await page.evaluate(async () =>
    (await import('/src/store/useThemeStore.js')).default.getState().setTheme('dark'),
  );
  await expect.poll(async () => (await layout())?.appearance.darkTheme).toBe(true);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(async () => (await layout())?.appearance.darkTheme).toBe(true);
  await expect(viewport).not.toHaveAttribute('data-native-wallpaper', '');
  const before = (await layout()).bounds.width;
  await page.evaluate(() => window.nativePreview.delayLayout());
  await page.setViewportSize({ width: 900, height: 700 });
  await expect.poll(async () => (await layout()).bounds.width).toBeLessThan(before);
  const x = (await layout()).bounds.x;
  await page.evaluate(() => {
    const style = document.documentElement.style;
    style.setProperty('--moki-background-size', '1200px 800px');
    style.setProperty('--moki-background-x', '0px');
    style.setProperty('--moki-background-y', '0px');
    document.querySelector('#root').style.marginLeft = '120px';
  });
  await expect.poll(async () => (await viewport.boundingBox()).x).toBeGreaterThan(x);
  expect((await layout()).bounds.x).toBe(x);
  await page.evaluate(() => window.nativePreview.finishLayout());
  await expect
    .poll(async () => {
      const { bounds } = await layout();
      return bounds.x > x && bounds.wallpaper?.x === -bounds.x;
    })
    .toBe(true);

  await page.evaluate(() => {
    const popup = document.createElement('div');
    popup.className = 'moki-ui-modal-mask';
    popup.style.cssText = 'position: fixed; inset: 0';
    document.body.append(popup);
  });
  await expect.poll(async () => (await layout()).bounds.visible).toBe(false);
  await page.locator('.moki-ui-modal-mask').evaluate((popup) => popup.remove());
  await expect.poll(async () => (await layout()).bounds.visible).toBe(true);

  await emit({ type: 'page', url: 'https://preview.example/next', icons: [] });
  await expect(page.locator('.preview-address input')).toHaveValue('https://preview.example/next');
  const shown = await layout();
  await page.evaluate(() => window.nativePreview.setActive(false));
  await expect(viewport).toBeHidden();
  await expect.poll(async () => (await command('hide'))?.activation).toBe(shown.activation + 1);
  expect((await command('hide')).id).toBe(id);
  expect(await command('close')).toBeUndefined();
  await page.evaluate(() => window.nativePreview.setActive(true));
  await expect(viewport).toBeVisible();
  await expect.poll(async () => (await layout())?.activation).toBe(shown.activation + 2);
  expect(await layout()).toMatchObject({ id, bounds: { visible: true } });
  expect(
    await page.evaluate(() =>
      window.nativePreview.commands.filter((entry) => entry.command === 'native_web_preview_open'),
    ),
  ).toHaveLength(1);
  await expect(page.locator('.preview-address input')).toHaveValue('https://preview.example/next');
  await emit({ type: 'popup', url: 'https://preview.example/external' });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.nativePreview.commands.findLast((entry) => entry.command === 'open_external')?.url,
      ),
    )
    .toBe('https://preview.example/external');
  await page.evaluate(() => window.nativePreview.openInEditor(true));
  await emit({ type: 'popup', url: 'https://preview.example/editor-tab' });
  await expect
    .poll(() => page.evaluate(() => window.nativePreview.tabUrls()))
    .toContain('https://preview.example/editor-tab');

  await emit({ type: 'navigation', success: false, status: 403, navigationId: 2 });
  await emit({ type: 'contentReady', navigationId: 2 });
  await expect(page.getByRole('alert')).toContainText('HTTP 403');
  await expect.poll(async () => (await layout()).bounds.visible).toBe(false);
  await page.evaluate(() => window.nativePreview.unmount());
  await expect.poll(async () => (await command('close'))?.id).toBe(id);
});

test('Windows preview never reveals a previous page during a pending navigation', async ({
  page,
}) => {
  await page.goto('/tests/native-web-preview-harness.html');
  const address = page.locator('.preview-address input');
  await expect(address).toBeVisible();
  /** 查找指定类型的最近一条预览命令。 */
  const last = (suffix) =>
    page.evaluate(
      (name) => window.nativePreview.commands.findLast((c) => c.command === name),
      'native_web_preview_' + suffix,
    );
  await page.evaluate(() => {
    window.nativePreview.delayLayout();
    window.nativePreview.emit({ type: 'contentReady', revision: 0, navigationId: 1 });
  });
  await expect.poll(async () => (await last('layout'))?.bounds.visible).toBe(true);
  const shown = await last('layout');
  const next = 'https://preview.example/next';
  await address.fill(next);
  await address.press('Enter');
  await expect.poll(async () => (await last('navigate'))?.url).toBe(next);
  // 即使旧布局尚未返回，也必须先使它失效，不能让原生子窗口盖住加载提示。
  expect((await last('hide'))?.activation).toBeGreaterThan(shown.activation);
  await page.evaluate(() => window.nativePreview.setActive(false));
  await expect(address).toBeHidden();
  const hidden = await last('hide');
  await page.evaluate(() => {
    window.nativePreview.setActive(true);
    window.nativePreview.emit({ type: 'contentReady', revision: 0, navigationId: 1 });
    window.nativePreview.finishLayout();
  });
  await expect(address).toBeVisible();
  await expect
    .poll(async () => (await last('layout')).activation)
    .toBeGreaterThan(hidden.activation);
  expect((await last('layout')).bounds.visible).toBe(false);
  await page.evaluate(() =>
    window.nativePreview.emit({ type: 'contentReady', revision: 1, navigationId: 2 }),
  );
  await expect.poll(async () => (await last('layout')).bounds.visible).toBe(true);
  expect((await last('layout')).id).toBe(shown.id);
});

test('closing a web tab while opening releases even a late native session', async ({ page }) => {
  await page.goto('/tests/native-web-preview-harness.html?delayOpen');
  await expect(page.locator('.web-page__native')).toBeVisible();
  await page.evaluate(() => window.nativePreview.unmount());
  /** 读取当前场景发出的预览命令序列。 */
  const commands = () => page.evaluate(() => window.nativePreview.commands);
  const [{ id }, hide, close] = await commands();
  expect(hide).toMatchObject({ command: 'native_web_preview_hide', id });
  expect(close).toMatchObject({ command: 'native_web_preview_close', id });
  await page.evaluate(() => window.nativePreview.finishOpen());
  await expect.poll(() => page.evaluate(() => window.nativePreview.sessionCount())).toBe(0);
  expect((await commands()).at(-1)).toEqual(close);
  expect((await commands()).some((entry) => entry.bounds?.visible)).toBe(false);
});

for (const exit of ['pagehide', 'detach', 'unmount']) {
  test(`Windows preview releases its window on ${exit} during a pending layout`, async ({
    page,
  }) => {
    await page.goto('/tests/native-web-preview-harness.html');
    await expect(page.locator('.web-page__native')).toBeVisible();
    await page.evaluate(() => {
      window.nativePreview.delayLayout();
      window.nativePreview.emit({ type: 'contentReady', navigationId: 1 });
    });
    /** 读取切换标签后新产生的预览指令。 */
    const commands = () => page.evaluate(() => window.nativePreview.commands);
    await expect.poll(async () => (await commands()).at(-1)?.bounds?.visible).toBe(true);
    const { id, activation } = (await commands()).at(-1);
    await page.evaluate((reason) => {
      if (reason === 'pagehide') window.dispatchEvent(new PageTransitionEvent('pagehide'));
      if (reason === 'detach') document.querySelector('#root').remove();
      if (reason === 'unmount') window.nativePreview.unmount();
    }, exit);
    await expect.poll(() => page.evaluate(() => window.nativePreview.sessionCount())).toBe(0);
    await page.evaluate(async () => {
      window.nativePreview.finishLayout();
      window.dispatchEvent(new Event('resize'));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    expect((await commands()).slice(-2)).toEqual([
      { command: 'native_web_preview_hide', id, activation: activation + 1 },
      { command: 'native_web_preview_close', id },
    ]);
  });
}

const content = `<style>
html,body{background:#fff;color:rgb(25,35,45)}
.card{background:rgb(245,240,235)}input,button,select{background:#eee;color:#123}
button:hover{background:rgb(100,150,200)}
html[data-theme="dark"]{color-scheme:dark}
html[data-theme="dark"],html[data-theme="dark"] body{background:#181818;color:#eee}
html[data-theme="dark"] .card{background:#222}
html[data-theme="dark"] input{background:#333;color:#eee}
@media (prefers-color-scheme:dark) {
  html.follow-system, html.follow-system body { background:#181818;color:#eee }
}
.notif, [role="dialog"], [role="dialog"] button{background:#fff;color:#123}
.search-overlay,.settings-overlay,.custom-backdrop{display:none;position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.35);backdrop-filter:blur(2px)}
.search-box,.settings-card,.custom-panel{margin:25px;width:260px;padding:16px;border-radius:10px;background:rgb(255,255,255,.55);box-shadow:0 6px 18px #0003}
html[data-theme="dark"] .settings-card{background:rgb(32,32,32,.5)}
</style><main class="card" style="background-image: none"><h1>Cross-origin preview</h1><input value="visible text"><button>Add</button><select><option>Option</option></select><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E"></main>
<div class="notif">Notification</div><div role="dialog"><button>Dialog action</button></div>
<div class="search-overlay"><div class="search-box">Search results</div></div>
<div class="settings-overlay"><div class="settings-card">Settings</div></div>
<div class="custom-backdrop"><div class="custom-panel">Custom popup</div></div>`;

test('native page appearance follows the website theme and keeps its text and dialogs readable', async ({
  page,
}) => {
  await page.route('https://preview.example/native', (route) =>
    route.fulfill({ contentType: 'text/html', body: content }),
  );
  await page.goto('https://preview.example/native');
  await page.evaluate(() => {
    window.__mokiNativePreview = true;
  });
  await page.addScriptTag({ path: bridge });
  await page.evaluate(() => window.__mokiSetNativePreview({ enabled: true, light: 46, dark: 76 }));

  const root = page.locator('html');
  await expect(root).toHaveCSS('background-color', 'color(srgb 1 1 1 / 0.46)');
  await expect(page.locator('input')).toHaveCSS('color', 'rgb(17, 34, 51)');
  await root.evaluate((html) => {
    html.dataset.theme = 'dark';
  });
  await expect(root).toHaveCSS(
    'background-color',
    'color(srgb 0.0941176 0.0941176 0.0941176 / 0.76)',
  );
  await expect(page.locator('input')).toHaveCSS('color', 'rgb(238, 238, 238)');
  await expect(page.getByRole('dialog')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.evaluate(() => window.__mokiSetNativePreview({ enabled: false }));
  await expect(root).toHaveCSS('background-color', 'rgb(24, 24, 24)');
});

/** 获取视口中指定像素的颜色。 */
async function readViewportPixel(page, viewport) {
  const rect = await viewport.boundingBox();
  const pixel = await page.screenshot({
    clip: {
      x: Math.floor(rect.x + 5),
      y: Math.floor(rect.y + rect.height / 2),
      width: 1,
      height: 1,
    },
  });
  return page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(
      await (await fetch(`data:image/png;base64,${base64}`)).blob(),
    );
    const context = new OffscreenCanvas(1, 1).getContext('2d');
    context.drawImage(bitmap, 0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
  }, pixel.toString('base64'));
}

test('cross-origin pages and dynamic controls get translucent surfaces without fading text', async ({
  page,
}) => {
  // 记录 Vite 的实际模块请求，确保欢迎页不提前下载网页渲染器和跨域桥接脚本。
  const modules = [
    '/src/components/editor/WebPageView.jsx',
    '/src/hooks/usePreviewFrame.js',
    '/src/utils/previewFrameBridge.js',
  ];
  const requested = new Set();
  page.on('request', (request) => requested.add(new URL(request.url()).pathname));
  // Playwright 默认给每一帧强制浅色，会盖掉跨域 iframe 从宿主继承的 color-scheme。
  await page.emulateMedia({ colorScheme: null });
  // 与 WebView2 的文档初始化脚本一样，跨域子帧也会收到预览桥接脚本。
  await page.addInitScript({ path: bridge });
  await page.route('https://preview.example/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: content }),
  );
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 40000 });
  for (const path of modules) expect(requested).not.toContain(path);
  await page.evaluate(async () => {
    (await import('/src/store/useThemeStore.js')).default.getState().setTheme('light');
    const { saveBackgroundImage } = await import('/src/utils/backgroundImage.js');
    const wallpaper = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480">
      <rect width="640" height="480" fill="#2070d0"/><rect x="450" width="190" height="480" fill="#d07020"/>
    </svg>`;
    const backgroundImage = await saveBackgroundImage(
      new Blob([wallpaper], { type: 'image/svg+xml' }),
    );
    const config = (await import('/src/store/useConfigStore.js')).default;
    config.setState({
      backgroundEnabled: true,
      backgroundImage,
      backgroundTransparency: { light: 46, dark: 76 },
    });
    const store = (await import('/src/store/useEditorStore.js')).default;
    store.getState().openWebTab('https://preview.example/');
  });
  const preview = page.frameLocator('.web-page__frame');
  await expect(preview.locator('body')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  for (const path of modules) expect(requested).toContain(path);
  await expect(preview.locator('input')).toHaveCSS(
    'background-color',
    'color(srgb 0.933333 0.933333 0.933333 / 0.38)',
  );
  await expect(preview.locator('input')).toHaveCSS('color', 'rgb(17, 34, 51)');
  await expect(preview.locator('img')).toHaveCSS('opacity', '1');
  await preview.locator('main').evaluate((main) => {
    const input = document.createElement('input');
    input.id = 'dynamic';
    main.append(input);
  });
  await expect(preview.locator('#dynamic')).toHaveCSS(
    'background-color',
    'color(srgb 0.933333 0.933333 0.933333 / 0.38)',
  );
  await preview.getByRole('button', { name: 'Add' }).hover();
  await expect(preview.getByRole('button', { name: 'Add' })).toHaveCSS(
    'background-color',
    'color(srgb 0.392157 0.588235 0.784314 / 0.38)',
  );
  const frame = page.locator('.web-page__frame');
  const viewport = page.locator('.web-page__viewport');
  await expect(viewport).toHaveAttribute('data-preview-theme', 'light');
  await expect(viewport).toHaveCSS('background-image', /blob:/);
  await expect(viewport).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  /** 核对嵌入页面与编辑器容器的边界是否重合。 */
  const isAligned = () =>
    viewport.evaluate((element) => {
      const root = getComputedStyle(document.documentElement);
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      const size = root.getPropertyValue('--moki-background-size');
      const x = parseFloat(root.getPropertyValue('--moki-background-x')) - rect.left;
      const y = parseFloat(root.getPropertyValue('--moki-background-y')) - rect.top;
      const [imageX, imageY] = style.backgroundPosition
        .split(',')
        .at(-1)
        .trim()
        .split(' ')
        .map(parseFloat);
      return (
        size &&
        style.backgroundSize.endsWith(size) &&
        Math.abs(imageX - x) < 1 &&
        Math.abs(imageY - y) < 1
      );
    });
  await expect.poll(isAligned).toBe(true);
  const lightPixel = await readViewportPixel(page, viewport);
  expect(lightPixel[2]).toBeGreaterThan(lightPixel[0]);

  await expect(viewport).toHaveAttribute('data-preview-theme', 'light');
  await expect(viewport).toHaveCSS('--moki-preview-wash', '46%');
  await expect(preview.locator('html')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(preview.locator('input').first()).toHaveCSS(
    'background-color',
    'color(srgb 0.933333 0.933333 0.933333 / 0.38)',
  );
  await expect(preview.locator('input').first()).toHaveCSS('color', 'rgb(17, 34, 51)');
  await expect(preview.locator('.notif')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(preview.getByRole('button', { name: 'Dialog action' })).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  );
  await expect(preview.getByRole('button', { name: 'Add' })).toHaveCSS(
    'background-color',
    'color(srgb 0.392157 0.588235 0.784314 / 0.38)',
  );
  expect(await readViewportPixel(page, viewport)).toEqual(lightPixel);
  for (const [backdrop, panel] of [
    ['.search-overlay', '.search-box'],
    ['.custom-backdrop', '.custom-panel'],
  ]) {
    await preview.locator(backdrop).evaluate((element) => {
      element.style.display = 'block';
    });
    await expect(preview.locator(panel)).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await preview.locator(backdrop).evaluate((element) => {
      element.style.display = '';
    });
  }
  await expect(preview.locator('.search-overlay')).toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0.35)',
  );
  await page.evaluate(async () =>
    (await import('/src/store/useThemeStore.js')).default.getState().setTheme('dark'),
  );
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await expect(frame).toHaveCSS('color-scheme', 'dark');
  await expect(preview.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(viewport).toHaveAttribute('data-preview-theme', 'dark');
  await expect(viewport).toHaveCSS('--moki-preview-wash', '76%');
  await expect(viewport).toHaveCSS('background-color', 'rgb(24, 24, 24)');
  await expect(preview.locator('html')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(preview.locator('input').first()).toHaveCSS(
    'background-color',
    'color(srgb 0.2 0.2 0.2 / 0.38)',
  );
  await expect(preview.locator('input').first()).toHaveCSS('color', 'rgb(238, 238, 238)');
  await preview.locator('.settings-overlay').evaluate((element) => {
    element.style.display = 'block';
  });
  await expect(preview.locator('.settings-card')).toHaveCSS('background-color', 'rgb(28, 28, 28)');
  await preview.locator('.settings-overlay').evaluate((element) => {
    element.style.display = '';
  });
  const darkPixel = await readViewportPixel(page, viewport);
  expect(darkPixel[0]).toBeLessThan(lightPixel[0] - 60);
  expect(darkPixel[2]).toBeGreaterThan(darkPixel[0]);
  await page.setViewportSize({ width: 1190, height: 760 });
  await expect.poll(isAligned).toBe(true);
  expect(await preview.locator('main').getAttribute('style')).toBe('background-image: none');
  await preview.locator('html').evaluate((html) => {
    delete html.dataset.theme;
    html.classList.add('follow-system');
  });
  await expect(frame).toHaveCSS('color-scheme', 'dark');
  await expect(viewport).toHaveAttribute('data-preview-theme', 'dark');
  // 只切换宿主的系统偏好，让跨域网页按 iframe 的实际配色方案响应媒体查询。
  const host = await page.context().newCDPSession(page);
  try {
    for (const value of ['dark', 'light']) {
      await host.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value }],
      });
      await expect
        .poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches))
        .toBe(value === 'dark');
      await expect(preview.locator('body')).toHaveCSS('color', 'rgb(238, 238, 238)');
      await expect(viewport).toHaveAttribute('data-preview-theme', 'dark');
    }
  } finally {
    await host.detach();
  }
  await page.evaluate(async () =>
    (await import('/src/store/useThemeStore.js')).default.getState().setTheme('light'),
  );
  await expect(frame).toHaveCSS('color-scheme', 'light');
  await expect(viewport).toHaveAttribute('data-preview-theme', 'light');
  await expect(preview.locator('body')).toHaveCSS('color', 'rgb(25, 35, 45)');
  await page.evaluate(async () =>
    (await import('/src/store/useConfigStore.js')).default.setState({ backgroundEnabled: false }),
  );
  await expect(preview.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(preview.locator('input').first()).toHaveCSS(
    'background-color',
    'rgb(238, 238, 238)',
  );
});

test('opening links reuses the second pane of an existing HTML split', async ({ page }) => {
  await page.route('https://preview.example/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: content }),
  );
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 40000 });
  await page.evaluate(async () => {
    const store = (await import('/src/store/useEditorStore.js')).default;
    store.getState().openFile({
      path: '/site/index.html',
      name: 'index.html',
      content: '<h1>Local preview</h1>',
    });
    store.getState().setViewMode('split');
  });
  await expect(page.locator('.html-preview__frame')).toBeVisible();
  await page.evaluate(async () =>
    (await import('/src/store/useEditorStore.js')).default
      .getState()
      .openWebSplit('https://preview.example/first'),
  );
  await expect(page.locator('.html-preview__frame')).toBeHidden();
  await expect(page.locator('.editor-content__split-divider:visible')).toHaveCount(1);
  // 分隔条可能先于懒加载的 Monaco 出现，等占位容器被真实编辑器替换后再测量。
  await expect(page.locator('.editor-content__editor .monaco-editor')).toBeVisible();
  await expect(page.locator('.web-page')).toBeVisible();
  const source = await page.locator('.editor-content__editor').boundingBox();
  const target = await page.locator('.web-page').boundingBox();
  expect(target.x).toBeGreaterThan(source.x + source.width - 1);
  expect(Math.abs(target.y - source.y)).toBeLessThan(2);
  await page.evaluate(async () =>
    (await import('/src/store/useEditorStore.js')).default
      .getState()
      .openWebSplit('https://preview.example/second'),
  );
  await expect(page.locator('.web-page__frame')).toHaveCount(1);
  await expect(page.locator('.web-page__frame')).toHaveAttribute(
    'src',
    'https://preview.example/second',
  );
  await page.evaluate(async () =>
    (await import('/src/store/useEditorStore.js')).default.getState().closeWebSplit(),
  );
  await expect(page.locator('.web-page__frame')).toHaveCount(0);
  await expect(page.locator('.html-preview__frame')).toBeVisible();
});

test('breadcrumb fades affect only clipped content while scrolling', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 40000 });
  await page.evaluate(async () => {
    const { default: files } = await import('/src/store/useFileStore.js');
    const { default: editors } = await import('/src/store/useEditorStore.js');
    const currentDir = `/tmp/${'workspace-'.repeat(22)}`;
    files.setState({ currentDir, explorerMode: 'files' });
    editors
      .getState()
      .openFile({ path: `${currentDir}/notes.txt`, name: 'notes.txt', content: 'notes' });
  });

  for (const selector of ['.file-tree__breadcrumb-scroll', '.footer__breadcrumb-path']) {
    const scroll = page.locator(selector);
    await expect
      .poll(() => scroll.evaluate((element) => element.scrollWidth - element.clientWidth))
      .toBeGreaterThan(50);
    // 路径变化后组件会在下一帧自动滚向末尾，先等它完成，避免覆盖下面的手动滚动。
    await expect.poll(() => scroll.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    await scroll.evaluate((element) => {
      element.scrollLeft = 0;
    });
    await expect(scroll).toHaveCSS('mask-image', /linear-gradient/);
    await scroll.evaluate((element) => {
      element.scrollLeft = element.scrollWidth;
    });
    await expect(scroll).toHaveCSS('mask-image', 'none');
  }
  for (const selector of ['.file-tree__breadcrumb-scroll-wrap', '.footer__breadcrumb']) {
    expect(
      await page
        .locator(selector)
        .evaluate((element) => getComputedStyle(element, '::after').content),
    ).toBe('none');
  }
});

test('preview navigation can open editor tabs and uses the page declared CDN icon', async ({
  page,
}) => {
  await page.addInitScript({ path: bridge });
  await page.route('https://icons.example/**', (route) => {
    if (route.request().url().endsWith('/missing.ico')) return route.fulfill({ status: 404 });
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="7" fill="white"/></svg>',
    });
  });
  await page.route('https://navigate.example/**', (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/favicon.ico') return route.fulfill({ status: 404 });
    return route.fulfill({
      contentType: 'text/html',
      body: `<html><head>
      <link rel="icon" href="https://icons.example/missing.ico">
      <link rel="icon" href="//icons.example/declared.svg">
      </head><body><h1>Preview ${pathname}</h1><input aria-label="Draft">
      <a href="/same-pane">Same pane</a>
      <a href="/new-tab" target="_blank" rel="noopener">New editor tab</a>
      <button onclick="window.open('/script-tab', '_blank')">Script popup</button>
      <button onclick="history.pushState({}, '', '/spa-route')">SPA route</button>
      </body></html>`,
    });
  });
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 40000 });
  await page.evaluate(async () => {
    const config = (await import('/src/store/useConfigStore.js')).default;
    config.setState({ openLinksInEditor: true, backgroundEnabled: false });
    (await import('/src/store/useEditorStore.js')).default
      .getState()
      .openWebTab('https://navigate.example/');
  });
  const web = page.locator('.web-page:visible').frameLocator('iframe');
  const breadcrumb = page.locator('.footer__breadcrumb-segment--web');
  const icon = page.locator('.tabbar__tab--active .tabbar__tab-favicon');
  await expect(icon).toHaveAttribute('src', 'https://icons.example/declared.svg');
  await expect.poll(() => icon.evaluate((image) => image.naturalWidth)).toBe(16);
  const marker = await icon.evaluate((image) => {
    const style = getComputedStyle(image.parentElement, '::after');
    const resolved = document.createElement('span');
    resolved.style.backgroundColor = 'color-mix(in srgb, var(--accent) 78%, transparent)';
    image.parentElement.append(resolved);
    const accent = getComputedStyle(resolved).backgroundColor;
    resolved.remove();
    return {
      belowIcon: parseFloat(style.insetBlockStart) > image.height,
      blue: style.backgroundColor === accent,
    };
  });
  expect(marker).toEqual({ belowIcon: true, blue: true });
  const outlines = await icon.evaluate((image) => {
    const root = document.documentElement;
    const previousTheme = root.getAttribute('data-theme');
    root.dataset.theme = 'light';
    const light = getComputedStyle(image).filter;
    root.dataset.theme = 'dark';
    const dark = getComputedStyle(image).filter;
    if (previousTheme === null) root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', previousTheme);
    return { light, dark };
  });
  expect(outlines.light).toContain('drop-shadow');
  expect(outlines.dark).toContain('drop-shadow');
  expect(outlines.light).not.toBe(outlines.dark);
  await web.getByRole('link', { name: 'Same pane' }).click();
  await expect(web.getByRole('heading')).toHaveText('Preview /same-pane');
  await expect(breadcrumb).toHaveText('https://navigate.example/same-pane');
  await web.getByRole('button', { name: 'SPA route' }).click();
  await expect.poll(() => web.locator('html').evaluate(() => location.pathname)).toBe('/spa-route');
  await expect(breadcrumb).toHaveText('https://navigate.example/spa-route');
  await web.getByRole('textbox', { name: 'Draft' }).fill('Keep my draft');
  const originalTab = await page
    .locator('.tabbar__tab--active[data-web-tab]')
    .getAttribute('data-tab-id');
  await web.getByRole('link', { name: 'New editor tab' }).click();
  await expect(breadcrumb).toHaveText('https://navigate.example/new-tab');
  await expect(web.getByRole('heading')).toHaveText('Preview /new-tab');
  await expect(icon).toHaveAttribute('src', 'https://icons.example/declared.svg');
  await page.evaluate(async () =>
    (await import('/src/store/useEditorStore.js')).default.getState().createUntitledTab(),
  );
  await expect(page.locator('.web-page:visible')).toHaveCount(0);
  await page.locator(`[data-tab-id="${originalTab}"]`).click();
  await expect(breadcrumb).toHaveText('https://navigate.example/spa-route');
  await expect(web.getByRole('textbox', { name: 'Draft' })).toHaveValue('Keep my draft');
  await web.getByRole('button', { name: 'Script popup' }).click();
  await expect(breadcrumb).toHaveText('https://navigate.example/script-tab');
  expect(page.context().pages()).toHaveLength(1);
});

test('a local preview moves between split and tab and copies the address field', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        /** 记录写入剪贴板的文本以验证复制内容。 */
        writeText: async (value) => {
          window.copiedAddress = value;
        },
      },
    });
  });
  let requests = 0;
  await page.route(/^http:\/\/(localhost|127\.0\.0\.1):5173\//, (route) => {
    requests += 1;
    return route.fulfill({ contentType: 'text/html', body: content });
  });
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 40000 });
  const url = 'http://localhost:5173/docs?view=full#header';
  await page.evaluate(
    async (url) =>
      (await import('/src/store/useEditorStore.js')).default.getState().openWebSplit(url),
    url,
  );

  const web = page.locator('.web-page');
  const input = web.getByRole('textbox');
  await expect(input).toHaveValue(url);
  await expect(web.locator('.preview-address')).toHaveCSS('border-radius', '999px');
  await expect(web.frameLocator('iframe').getByRole('heading')).toBeVisible();
  const initialRequests = requests;
  await web.locator('.preview-address__button--refresh').click();
  await expect.poll(() => requests).toBe(initialRequests + 1);

  const draft = 'http://localhost:5173/typed';
  await input.fill(draft);
  await web.locator('.preview-address__button--copy').click();
  expect(await page.evaluate(() => window.copiedAddress)).toBe(draft);
  await input.press('Escape');

  const divider = page.locator('.editor-content__split-divider');
  const breadcrumb = page.locator('.footer__breadcrumb-segment--web');
  await web.locator('.preview-address__button--move').click();
  await expect(divider).toHaveCount(0);
  await expect(breadcrumb).toHaveText(url);
  await input.fill('/next');
  await input.press('Enter');
  await expect(breadcrumb).toHaveText('http://localhost:5173/next');
  await web.locator('.preview-address__button--move').click();
  await expect(divider).toBeVisible();
  await expect(breadcrumb).toHaveCount(0);
  await expect(web).toHaveCount(1);
  await expect(input).toHaveValue('http://localhost:5173/next');

  const alias = 'http://127.0.0.1:5173/other';
  await page.evaluate(
    async (url) =>
      (await import('/src/store/useEditorStore.js')).default.getState().openWebTab(url),
    alias,
  );
  await expect(divider).toHaveCount(0);
  await expect(breadcrumb).toHaveText(alias);
  await expect(web).toHaveCount(1);
  await web.locator('.preview-address__button--move').click();
  await web.locator('.preview-address__button--close').click();
  await expect(web).toHaveCount(0);
  await expect(page.locator('.editor-content__welcome')).toBeVisible();
});
test('terminal links keep the context menu and support all left-click modifiers', async ({
  page,
}) => {
  await page.goto('/tests/terminal-harness.html');
  const terminal = page.locator('#terminal-panel');
  await expect(terminal.getByRole('status')).toHaveText('Local terminal', { timeout: 20000 });
  const url = 'http://localhost:5173/test';
  const other = 'http://localhost:5174/docs';
  await page.evaluate(
    ([url, other]) => {
      // 固定工作目录，切到网页标签时仍显示输出链接的同一终端会话。
      window.terminalTrial.openFolder('C:\\work');
      window.terminalTrial.emit(`\r\n${url}\r\n${other}\r\n`);
    },
    [url, other],
  );
  /** 把指针移到链接上以检查提示和目标地址。 */
  const hoverLink = async (target) => {
    const row = terminal.locator('.xterm-rows > div').filter({ hasText: target });
    await expect(row).toBeVisible();
    const rect = await row.boundingBox();
    const point = [rect.x + 4, rect.y + rect.height / 2];
    await page.mouse.move(...point);
    // xterm 6 由屏幕层接收鼠标事件，文本行只负责绘制。
    const screen = terminal.locator('.xterm-screen');
    await expect(screen).toHaveClass(/xterm-cursor-pointer/);
    await expect(screen).toHaveCSS('cursor', 'pointer');
    return point;
  };
  const menuPoint = await hoverLink(url);
  await page.mouse.click(...menuPoint, { button: 'right' });
  await expect(page.getByRole('menuitem')).toHaveCount(5);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem')).toHaveCount(0);
  for (const [target, keys, tabs, active, split] of [
    [url, ['Control'], [url], null, null],
    [url, ['Control', 'Shift'], [url], url, null],
    // 另一服务可与当前标签并存，同一服务移入分栏时应合并重复的网页标签。
    [other, ['Control', 'Alt'], [url], url, other],
    [url, ['Control', 'Alt'], [], null, url],
  ]) {
    const point = await hoverLink(target);
    for (const key of keys) await page.keyboard.down(key);
    await page.mouse.click(...point);
    for (const key of keys.toReversed()) await page.keyboard.up(key);
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const state = (await import('/src/store/useEditorStore.js')).default.getState();
          const webTabs = state.tabs.filter((tab) => tab.builtin === 'web');
          return {
            tabs: webTabs.map((tab) => tab.url),
            active: webTabs.find((tab) => tab.id === state.activeTabId)?.url ?? null,
            split: state.webSplitUrl,
          };
        }),
      )
      .toEqual({ tabs, active, split });
  }
  expect(
    await page.evaluate(() =>
      window.terminalTrial.commands.some(({ command }) => command === 'open_external'),
    ),
  ).toBe(false);
});

test('原生网页在无壁纸或仅切换主题时也同步编辑器配色', async ({ page }) => {
  await page.route('https://preview.example/native-theme', (route) =>
    route.fulfill({ contentType: 'text/html', body: content }),
  );
  await page.goto('https://preview.example/native-theme');
  await page.evaluate(() => {
    window.__mokiNativePreview = true;
  });
  await page.addScriptTag({ path: bridge });
  for (const editorTheme of ['dark', 'light', 'dark']) {
    await page.evaluate(
      (editorTheme) => window.__mokiSetNativePreview({ enabled: false, editorTheme }),
      editorTheme,
    );
    await expect(page.locator('html')).toHaveAttribute('data-theme', editorTheme);
    await expect(page.locator('body')).toHaveCSS(
      'color',
      editorTheme === 'dark' ? 'rgb(238, 238, 238)' : 'rgb(25, 35, 45)',
    );
  }
});
