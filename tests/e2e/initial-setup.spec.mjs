import { expect, test } from '@playwright/test';
import app from '../../src-tauri/tauri.conf.json' with { type: 'json' };

test.use({ locale: 'zh-CN', colorScheme: 'light', reducedMotion: 'reduce' });

/** 使用空白 Windows 主窗口，保留首次生成的本地设置文档，供同一用例刷新后重新读取。 */
async function firstLaunch(page) {
  await page.addInitScript((version) => {
    Object.defineProperty(navigator.userAgentData ?? navigator, 'platform', { value: 'Windows' });
    let next = 0;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      /** 不向真实宿主发送事件解绑请求。 */
      unregisterListener() {},
    };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      /** 为桌面事件监听器提供独立编号。 */
      transformCallback: () => ++next,
      /** 模拟宿主释放回调。 */
      unregisterCallback() {},
      /** 既不注入已完成标记，也不访问本机文件和系统设置。 */
      async invoke(command, args = {}) {
        if (command === 'main_window_ready') window.setupWorkspaceReady = true;
        if (command === 'picker_locations') {
          return { folders: [['documents', 'C:\\Images']], drives: ['C:\\'] };
        }
        if (command === 'picker_quick_access') return [];
        if (command === 'picker_list') {
          return {
            entries: [
              {
                name: 'sky.svg',
                path: 'C:\\Images\\sky.svg',
                is_dir: false,
                size: 127,
                modified: 1780198201,
              },
            ],
          };
        }
        if (command === 'plugin:fs|read_file' && args.path.endsWith('sky.svg')) {
          return new TextEncoder().encode(
            '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="skyblue"/></svg>',
          ).buffer;
        }
        if (command === 'open_settings_document' && args.kind === 'localSettings') {
          const path = 'C:/editor-settings/local-settings.jsonc';
          if (!localStorage.getItem(path)) localStorage.setItem(path, args.seed);
          return { path, content: localStorage.getItem(path) };
        }
        if (command === 'read_file_content') {
          const content = localStorage.getItem(args.path);
          return { success: content !== null, content };
        }
        if (command === 'write_file_content') {
          localStorage.setItem(args.path, args.content);
          return;
        }
        if (command.startsWith('plugin:event|')) return ++next;
        if (command.startsWith('is_') || command === 'plugin:window|is_always_on_top') return false;
        if (command === 'plugin:app|version') return version;
        if (
          ['reader_bootstrap', 'read_recovery_snapshot', 'plugin:updater|check'].includes(command)
        )
          return null;
        if (
          [
            'get_cli_args',
            'list_language_plugins',
            'history_list',
            'read_runtime_logs',
            'reader_editor_handover',
          ].includes(command)
        )
          return [];
        return true;
      },
    };
  }, app.version);
  await page.goto('/');
  const setup = page.locator('.moki-setup');
  await expect(setup).toHaveAttribute('data-step', 'language', { timeout: 30000 });
  await expect(setup.locator('[data-setup-language="zh"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.moki-tour, .tabbar__tab')).toHaveCount(0);
  return setup;
}

/** 等到启动交接完成再断言，避免首屏尚未挂载时误判为没有弹窗。 */
async function expectNormalRestart(page) {
  await page.reload();
  await page.waitForFunction(() => window.setupWorkspaceReady);
  await expect(page.locator('.moki-welcome')).toBeVisible();
  await expect(page.locator('.moki-setup, .moki-tour, .tabbar__tab')).toHaveCount(0);
}

test('first launch keeps both language labels and checks inset on wide and narrow windows', async ({
  page,
}) => {
  const setup = await firstLaunch(page);
  for (const width of [760, 390]) {
    await page.setViewportSize({ width, height: 625 });
    const choices = setup.locator('[data-setup-language]');
    await expect(choices).toHaveCount(2);
    for (const button of await choices.all()) {
      const [left, right] = await button.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const text = document.createRange();
        text.selectNodeContents(element.firstChild);
        const check = element.querySelector('.moki-setup__check').getBoundingClientRect();
        return [text.getBoundingClientRect().left - bounds.left, bounds.right - check.right];
      });
      expect(left).toBeGreaterThanOrEqual(12);
      expect(Math.abs(left - right)).toBeLessThan(2);
    }
    await choices.last().click();
  }
});

test('first launch starts the selected tour only after confirming the last step', async ({
  page,
}) => {
  test.setTimeout(60000);
  const setup = await firstLaunch(page);
  const next = setup.locator('.moki-setup__next');
  await next.click();
  await expect(setup).toHaveAttribute('data-step', 'appearance');
  await expect(setup.locator('[data-setup-language]')).toHaveCount(0);
  await expect(setup.locator('[data-setup-background="default"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('body')).toHaveClass(/moki-has-background/);
  await next.click();
  await expect(setup).toHaveAttribute('data-step', 'preferences');
  await next.click();
  await expect(setup).toHaveAttribute('data-step', 'launch');
  await expect(setup.locator('[data-setup-tour]')).toBeChecked();
  const tour = page.locator('.moki-tour');
  await expect(tour).toHaveCount(0);
  await page.evaluate(() => {
    /** 只记录设置消失后的第一帧，防止后续加载完成掩盖欢迎页闪现。 */
    function captureHandoff() {
      if (document.querySelector('.moki-setup')) return requestAnimationFrame(captureHandoff);
      const editor = document.querySelector('.milkdown-editor');
      window.setupFirstFrame = {
        tab: document.querySelector('.tabbar__tab--active .tabbar__tab-name')?.textContent,
        editable: Boolean(editor?.isContentEditable && editor.checkVisibility()),
        welcome: Boolean(document.querySelector('.moki-welcome')?.checkVisibility()),
      };
    }
    requestAnimationFrame(captureHandoff);
  });
  await next.click();
  await expect(setup).toHaveCount(0, { timeout: 15000 });
  await expect
    .poll(() => page.evaluate(() => window.setupFirstFrame))
    .toEqual({
      tab: '导览笔记.md',
      editable: true,
      welcome: false,
    });
  await expect(tour).toHaveAttribute('data-step', 'writing', { timeout: 15000 });
  await expect(page.locator('.sidebar__version')).toHaveText('v' + app.version);
  await expect(page.locator('.milkdown-editor > h1')).toHaveText('写下新的想法', {
    timeout: 15000,
  });
  await tour.locator('.moki-tour__close').click();
  await expect(tour).toHaveCount(0);
  await expectNormalRestart(page);
});

test('first launch keeps preferences across steps and restarts without the deselected tour', async ({
  page,
}) => {
  test.setTimeout(60000);
  const setup = await firstLaunch(page);
  const next = setup.locator('.moki-setup__next');
  const back = setup.locator('.moki-setup__back');
  const english = setup.locator('[data-setup-language="en"]');
  await english.click();
  await expect(next).toHaveText('Next');
  await next.click();
  await back.click();
  await expect(english).toHaveAttribute('aria-pressed', 'true');
  await next.click();
  await setup.locator('[data-setup-theme="dark"]').click();
  await next.click();
  const fileDialog = setup.locator('[data-setup-file-dialog]');
  await expect(fileDialog).toBeChecked();
  await fileDialog.click();
  await expect(fileDialog).not.toBeChecked();
  await back.click();
  await expect(setup).toHaveAttribute('data-step', 'appearance');
  await next.click();
  await expect(fileDialog).not.toBeChecked();
  await next.click();
  const startTour = setup.locator('[data-setup-tour]');
  await expect(startTour).toBeChecked();
  await startTour.click();
  await back.click();
  await expect(setup).toHaveAttribute('data-step', 'preferences');
  await next.click();
  await expect(startTour).not.toBeChecked();
  await next.click();
  await expect(setup).toHaveCount(0);
  await expect(page.locator('.moki-welcome')).toBeVisible();
  await expect(page.locator('.moki-tour, .tabbar__tab')).toHaveCount(0);
  await expectNormalRestart(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('body')).toHaveClass(/moki-has-background/);
  const config = await page.evaluate(async () => {
    const store = (await import('/src/store/useConfigStore.js')).default;
    const { language, backgroundEnabled, defaultBackgroundEnabled, useMokiFileDialog } =
      store.getState();
    return { language, backgroundEnabled, defaultBackgroundEnabled, useMokiFileDialog };
  });
  expect(config).toEqual({
    language: 'en',
    backgroundEnabled: true,
    defaultBackgroundEnabled: true,
    useMokiFileDialog: false,
  });
});

test('first launch can skip from the language step without saving a draft or starting the tour', async ({
  page,
}) => {
  test.setTimeout(60000);
  const setup = await firstLaunch(page);
  await setup.locator('[data-setup-language="en"]').click();
  await setup.locator('.moki-setup__skip').click();
  await expect(setup).toHaveCount(0);
  await expect(page.locator('.moki-tour')).toHaveCount(0);
  await expectNormalRestart(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
  await expect(page.locator('body')).not.toHaveClass(/moki-has-background/);
});

test('first launch resumes after interruption and discards unconfirmed previews on skip', async ({
  page,
}) => {
  test.setTimeout(60000);
  const setup = await firstLaunch(page);
  await setup.locator('[data-setup-language="en"]').click();
  await setup.locator('.moki-setup__next').click();
  await setup.locator('[data-setup-theme="dark"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('body')).toHaveClass(/moki-has-background/);
  await page.reload();
  await expect(setup).toHaveAttribute('data-step', 'language', { timeout: 15000 });
  await expect(setup.locator('[data-setup-language="zh"]')).toHaveAttribute('aria-pressed', 'true');
  await setup.locator('.moki-setup__next').click();
  await expect(setup.locator('[data-setup-theme="light"]')).toHaveAttribute('aria-pressed', 'true');
  await setup.locator('[data-setup-background="none"]').click();
  await expect(page.locator('body')).not.toHaveClass(/moki-has-background/);
  await setup.locator('[data-setup-theme="dark"]').click();
  await setup.locator('[data-setup-background="default"]').click();
  await setup.locator('.moki-setup__skip').click();
  await expect(setup).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('body')).not.toHaveClass(/moki-has-background/);
  await expect(page.locator('.moki-tour')).toHaveCount(0);
  await expectNormalRestart(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
  await expect(page.locator('body')).not.toHaveClass(/moki-has-background/);
});

test('first launch previews a custom wallpaper through the file picker and keeps it after restart', async ({
  page,
}) => {
  test.setTimeout(60000);
  const setup = await firstLaunch(page);
  await setup.locator('.moki-setup__next').click();
  const custom = setup.locator('[data-setup-background="custom"]');
  await custom.click();
  const picker = page.locator('dialog.moki-picker[open]');
  await picker.getByText('sky.svg', { exact: true }).dblclick();
  await expect(custom).toHaveAttribute('aria-pressed', 'true');
  await expect(custom.locator('img')).toBeVisible();
  await expect(page.locator('body')).toHaveClass(/moki-has-background/);
  /** 检查配置仓库，区分临时预览与启动后已保存的图片。 */
  const config = () =>
    page.evaluate(async () => {
      const { backgroundImage, backgroundImageName } = (
        await import('/src/store/useConfigStore.js')
      ).default.getState();
      return { backgroundImage, backgroundImageName };
    });
  expect((await config()).backgroundImage).toBeFalsy();
  await custom.click();
  await expect(picker).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(custom).toHaveAttribute('aria-pressed', 'true');
  const next = setup.locator('.moki-setup__next');
  await next.click();
  await next.click();
  await expect(setup.locator('.moki-setup__ready')).toContainText('sky.svg');
  await setup.locator('[data-setup-tour]').click();
  await next.click();
  await expect(setup).toHaveCount(0);
  await expectNormalRestart(page);
  await expect(page.locator('body')).toHaveClass(/moki-has-background/);
  expect(await config()).toEqual({
    backgroundImage: expect.stringMatching(/.+/),
    backgroundImageName: 'sky.svg',
  });
});
