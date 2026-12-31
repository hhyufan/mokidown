import { drawings } from '../../docs/plugin-development/drawing-guides.js';
import { ui } from '../../plugins/sdk/index.mjs';
import { PLUGIN_CAPABILITIES } from '../../shared/plugin-api.mjs';
import { createHash } from 'node:crypto';
import { canonicalPackage } from '../../shared/plugin-package.mjs';
import { expect, test } from '@playwright/test';

test('plugin development docs open as an interactive HTML editor tab', async ({ page }) => {
  await page.goto('/tests/settings-harness.html?plugin-docs');
  /** 打开插件文档标签并等待目标章节可交互。 */
  const openDocs = async () => {
    await expect(page.locator('.settings-modal')).toBeVisible();
    await page
      .getByRole('navigation')
      .getByRole('button', { name: /^(Plugins|插件)$/ })
      .click();
    await page.getByRole('button', { name: /^(Plugin development|插件开发)$/ }).click();
    await page.getByRole('button', { name: /^(Plugin development docs|插件开发文档)$/ }).click();
  };
  await openDocs();
  await expect(page.locator('.settings-modal')).toBeHidden();
  const docs = page.frameLocator('.editor-content__builtin-html iframe');
  await expect(docs.locator('main h1')).toHaveText('创建第一个插件');
  await docs.locator('.top-links a[href*="api.html"]').click();
  await docs.locator('#api-filter').fill('editor.getActiveDocument');
  await expect(docs.locator('.api-card:visible')).toHaveCount(1);
  const match = docs.locator('.api-member:visible');
  await expect(match).toHaveCount(1);
  await match.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(match.locator('.api-description')).toContainText('Promise<PluginDocument | null>');
  await expect(match.locator('.api-description')).toContainText('未保存内容');
  await docs.locator('#api-filter').fill('customEditors.postMessage');
  await expect(match).toHaveCount(2);
  await docs.locator('#api-filter').fill('expectedChecksum');
  await expect(match).toHaveCount(2);
  await docs.locator('#api-filter').fill('sdk.nonExistent');
  await expect(docs.locator('#api-empty')).toBeVisible();
  await docs.locator('#api-filter').clear();
  await expect(docs.locator('#api-empty')).toBeHidden();
  await page.getByRole('button', { name: 'Open settings' }).click();
  await openDocs();
  expect(await page.evaluate(() => window.trial.docsTabs())).toHaveLength(1);
});

test('首页用脚手架启动，独立章节支持前进后退与搜索', async ({ page }) => {
  await page.goto('/docs/plugins/index.html?theme=dark');
  await expect(page.locator('h1')).toHaveText('创建第一个插件');
  await expect(page.locator('#playground,#api-filter,iframe')).toHaveCount(0);
  const commands = page.locator('.command-tabs pre:visible');
  await expect(commands).toContainText('npx --yes github:hhyufan/create-mokidown-plugin');
  await page.getByRole('button', { name: 'npm create', exact: true }).click();
  await expect(commands).toContainText('npm create');
  await page.locator('.pager a').click();
  await expect(page).toHaveURL(/scaffold\.html\?theme=dark/);
  await expect(page.locator('h1')).toHaveText('脚手架与模板');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.goBack();
  await expect(page.locator('h1')).toHaveText('创建第一个插件');
  await page.keyboard.press('Control+k');
  await page.locator('#docs-search').fill('editor.getActiveDocument');
  await page.locator('#docs-search').press('Enter');
  await expect(page).toHaveURL(/api\.html.*#api-editor.getActiveDocument/);
  await expect(page.locator('.api-member[open]')).toHaveCount(1);
});
test('文档下拉搜索保持顶栏宽度，支持过滤、键盘导航和窄屏收起', async ({ page }) => {
  await page.setViewportSize({ width: 1160, height: 680 });
  await page.goto('/docs/plugins/component-Checkbox.html');
  const shell = page.locator('.header-inner');
  const search = page.getByRole('combobox', { name: '搜索文档' });
  const panel = page.locator('#search-panel');
  const results = panel.getByRole('option');
  const assets = await page
    .locator('head script[src], head link[rel=stylesheet]')
    .evaluateAll((nodes) => nodes.map((n) => n.src || n.href));
  expect(assets).toHaveLength(5);
  for (const url of assets) expect(new URL(url).searchParams.get('v')).toMatch(/^[0-9a-f]{12}$/);
  await expect(page.locator('dialog')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(search).toBeFocused();
  await expect(panel).toBeVisible();
  await expect(panel).toHaveCSS('position', 'absolute');
  await expect(results).toHaveCount(5);
  await expect(results.first()).toHaveCSS('display', 'grid');
  const bounds = await shell.evaluate((el) => [el.scrollWidth, el.clientWidth]);
  expect(bounds).toEqual([1160, 1160]);
  expect((await panel.boundingBox()).y).toBeGreaterThan((await search.boundingBox()).y);
  await search.fill('editor');
  await panel.getByRole('button', { name: 'API' }).click();
  await expect(search).toBeFocused();
  await expect(results.first().locator('strong mark')).toContainText('editor');
  await expect(panel.locator('a:not([data-kind=api])')).toHaveCount(0);
  await expect(search).toHaveAttribute('aria-activedescendant', 'search-hit-0');
  await search.press('ArrowDown');
  await expect(search).toHaveAttribute('aria-activedescendant', 'search-hit-1');
  await search.press('ArrowUp');
  await expect(results.first()).toHaveAttribute('aria-selected', 'true');
  await search.fill('not.a.real.sdk.method');
  await expect(page.locator('#search-empty')).toBeVisible();
  await page.locator('#search-clear').click();
  await expect(page.locator('#search-empty')).toBeHidden();
  await search.press('Escape');
  await expect(panel).toBeHidden();
  await page.setViewportSize({ width: 360, height: 535 });
  const trigger = page.locator('#search-open');
  await trigger.click();
  await expect(search).toBeFocused();
  await expect(panel).toBeVisible();
  const box = await panel.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(box.y + box.height).toBeLessThanOrEqual(535);
  await page.locator('#search-close').click();
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('文档命令栏移动同一根滑条，链接与表格复用 Markdown 样式', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/docs/plugins/index.html');
  const bar = page.locator('.command-tabs .tab-marker');
  const npm = page.getByRole('button', { name: 'npm create' });
  await expect(bar).toBeVisible();
  await expect(bar).toHaveCSS('transition-property', 'transform, width');
  const before = (await bar.boundingBox()).x;
  await npm.click();
  const target = (await npm.boundingBox()).x;
  expect(target).toBeGreaterThan(before);
  await expect.poll(async () => (await bar.boundingBox()).x).toBeCloseTo(target, 0);
  const link = page.locator('.guide p a').first();
  await link.hover();
  await expect
    .poll(() =>
      link.evaluate((a) => parseFloat(getComputedStyle(a, '::before').width) / a.offsetWidth),
    )
    .toBeGreaterThan(0.99);
  const copy = page.locator('.command-tabs [data-copy]');
  await copy.hover();
  await expect(page.getByRole('tooltip')).toHaveText('复制代码');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await page.locator('.pager a').click();
  await expect(page.locator('table')).toHaveCSS('border-collapse', 'separate');
  await expect(page.locator('th').first()).toHaveCSS('border-top-left-radius', '6px');
  await expect(page.locator('tbody td').first()).toHaveCSS('border-right-width', '1px');
});

test('API 导航跟随能力分组，右侧可直接定位重载，筛选同步两栏', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        /** 记录写入剪贴板的文本以验证复制内容。 */
        writeText: async (value) => {
          window.copiedText = value;
        },
      },
    });
  });
  await page.goto('/docs/plugins/api.html?theme=dark');
  const sidebar = page.locator('#api-nav');
  const outline = page.locator('#page-outline');
  await expect(page.locator('#sidebar .side-nav')).not.toContainText('创建第一个插件');
  expect(
    await sidebar.locator('a').evaluateAll((links) => links.map((a) => a.hash.slice(1))),
  ).toEqual(await page.locator('.api-card').evaluateAll((cards) => cards.map((card) => card.id)));
  await sidebar.getByRole('link', { name: '自定义文档视图' }).click();
  await expect(sidebar.locator('[aria-current]')).toHaveAttribute('href', '#cap-ui.customEditors');
  const overload = '#api-customEditors.postMessage-2';
  await outline.locator('a[href="' + overload + '"]').click();
  await expect(page.locator('.api-member[open]')).toHaveAttribute('id', overload.slice(1));
  await expect(outline.locator('[aria-current]')).toHaveAttribute('href', overload);
  const signature = page.locator('.api-member[open]');
  await expect(signature.locator('summary .token.function')).toHaveText('postMessage');
  await expect(signature.locator('.api-signature .token.function')).toHaveText('postMessage');
  await signature.getByRole('button', { name: '复制接口链接' }).click();
  await expect(signature.getByRole('button', { name: '已复制链接' })).toBeVisible();
  expect(await page.evaluate(() => window.copiedText)).toBe(
    'https://www.miaogu.xyz/docs/plugins/api.html' + overload,
  );
  await page.locator('#api-filter').fill('editor.getActiveDocument');
  await expect(sidebar.locator('a:visible')).toHaveCount(1);
  await expect(sidebar.locator('a:visible span')).toHaveText('1');
  await expect(outline.locator('a')).toHaveText('getActiveDocument');
  await page.locator('#api-filter').fill('sdk.nonExistent');
  await expect(page.locator('#api-nav-empty')).toBeVisible();
  await expect(outline.locator('a')).toHaveCount(0);
  await page.locator('#api-filter').clear();
  await expect(sidebar.locator('a:visible')).toHaveCount(Object.keys(PLUGIN_CAPABILITIES).length);
  await page.locator('[id="cap-storage.manage"]').evaluate((el) => el.scrollIntoView());
  await expect(sidebar.locator('[aria-current]')).toHaveAttribute('href', '#cap-storage.manage');
  await expect(outline.locator('strong')).toHaveText('sdk.storage');
});

test('文档正文独立滚动，三栏复用宿主滚动条且页头固定', async ({ page }) => {
  for (const name of ['index', 'api', 'components', 'component-Button']) {
    await page.goto('/docs/plugins/' + name + '.html');
    const content = page.locator('#content');
    const sidebar = page.locator('#sidebar');
    const initial = await sidebar.evaluate((node) => node.scrollTop);
    await content.hover();
    await page.mouse.wheel(0, 250);
    await expect.poll(() => content.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await sidebar.evaluate((node) => node.scrollTop)).toBe(initial);
    expect(
      await page.locator('.docs-header').evaluate((node) => node.getBoundingClientRect().top),
    ).toBe(0);
    for (const zone of [content, sidebar, page.locator('#page-outline')]) {
      const style = await zone.evaluate((node) => ({
        width: getComputedStyle(node, '::-webkit-scrollbar').width,
        buttons: getComputedStyle(node, '::-webkit-scrollbar-button').display,
        overflow: getComputedStyle(node).overflowY,
      }));
      expect(style).toEqual({ width: '6px', buttons: 'none', overflow: 'auto' });
    }
  }
});

test('手机直接打开页尾 API 时定位到插件配置并可通过抽屉切换分组', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto('/docs/plugins/api.html#cap-configuration.read');
  await page.evaluate(() => document.fonts.ready);
  // 直接点击固定页头，避免定位器自动滚动正文改变当前章节。
  const button = await page.locator('#menu-toggle').boundingBox();
  await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
  await expect(page.locator('#sidebar')).toBeVisible();
  await expect(page.locator('#api-nav [aria-current]')).toHaveText(/插件配置/);
  await expect(page.locator('.mobile-sections [aria-current]')).toHaveText('API 参考');
  await page.locator('#api-nav a[href="#cap-editor.selection"]').click();
  await expect(page.locator('#sidebar')).toBeHidden();
  await expect(page.locator('[id="cap-editor.selection"]')).toBeInViewport();
  await expect(page.locator('#api-nav [aria-current]')).toHaveText(/选区读取/);
});

test('旧书签重定向到独立页面，窄屏可以切换章节', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/docs/plugins/index.html#block-section');
  await expect(page).toHaveURL(/blocks\.html#block-section/);
  await expect(page.locator('#block-section')).toBeInViewport();
  await page.locator('#menu-toggle').click();
  await page.locator('.side-nav a[href="./manifest.html"]').click();
  await expect(page.locator('h1')).toHaveText('清单与权限');
  await expect(page.locator('#sidebar')).toBeHidden();
  await page.goto('/docs/plugins/index.html#api');
  await expect(page).toHaveURL(/api\.html$/);
  await page.locator('.api-member').evaluateAll((rows) => rows.forEach((row) => (row.open = true)));
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  await expect
    .poll(() =>
      page
        .locator('.api-member')
        .evaluateAll((rows) => rows.filter((row) => row.scrollWidth > row.clientWidth + 1).length),
    )
    .toBe(0);
});

test('架构切换只影响当前代码块，复制跟随选中的语言和文件', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/docs/plugins/index.html');
  await expect(page.locator('.crumbs .source-switch')).toHaveCount(0);
  const commands = page.locator('.command-tabs');
  await expect(commands.locator('[data-choose="di"]')).toHaveAttribute('aria-pressed', 'true');
  await commands.locator('[data-choose="js"]').click();
  await expect(page.locator('pre[data-file="src/services/stats.service.ts"]')).toBeVisible();
  await page.locator('.command-tabs [data-copy]').click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/local\.studio -l js$/);
  await page.goto('/docs/plugins/structure.html');
  const blocks = page.locator('.code-block');
  await expect(blocks.locator('.source-switch')).toHaveCount(5);
  await blocks.first().locator('[data-choose="di"]').click();
  await expect(blocks.first().locator('pre:visible')).toHaveAttribute('data-file', 'src/index.ts');
  await expect(page.locator('pre[data-file="src/controllers/summary.ts"]')).toBeHidden();
  const views = blocks.filter({ has: page.locator('pre[data-file="src/features/preview.jsx"]') });
  await expect(views.locator('pre:visible')).toHaveAttribute(
    'data-file',
    'src/features/preview.jsx',
  );
  await views.getByRole('button', { name: 'src/views/summary.jsx' }).click();
  await views.locator('[data-copy]').click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    'export function Summary',
  );
  await views.locator('[data-choose="di"]').click();
  await expect(views.locator('pre:visible')).toHaveAttribute('data-file', 'src/views/summary.tsx');
  await views.locator('[data-choose="js"]').click();
  await expect(views.locator('pre:visible')).toHaveAttribute('data-file', 'src/views/summary.jsx');
});

test('组件工具栏切换架构时保留独立的 JSX 和 TSX 草稿', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/docs/plugins/component-Button.html');
  const js = page.locator('.demo-toolbar [data-choose="js"]');
  const di = page.locator('.demo-toolbar [data-choose="di"]');
  await js.click();
  await expect(page.locator('#sample-code')).toContainText('export default plugin(');
  const code = await page.locator('#sample-code').textContent();
  await page.getByRole('button', { name: '编辑示例' }).click();
  await page.locator('.cm-content').focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(code.replace('保存草稿', '测试 JSX'));
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('.component-canvas button')).toHaveText('测试 JSX');
  await di.click();
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(page.locator('#sample-code')).toContainText('@Inject(PLUGIN_API)');
  await js.click();
  await expect(page.locator('.cm-content')).toContainText('测试 JSX');
  await page.getByRole('button', { name: '复制完整示例' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('测试 JSX');
});

test('窄屏源码工具栏保留文件名、架构和操作，切换按钮无原生边框', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  for (const path of ['index', 'structure', 'component-Button']) {
    await page.goto('/docs/plugins/' + path + '.html');
    const switches = page.locator('.source-switch');
    await expect(switches.first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const group of await switches.all()) {
      const js = group.locator('[data-choose="js"]');
      await js.click();
      await expect(js).toHaveCSS('border-top-width', '0px');
      await expect(js).toHaveCSS('appearance', 'none');
      await expect(js).toHaveAttribute('aria-pressed', 'true');
      expect(
        await group.evaluate((el) => {
          const header = el.parentElement;
          const last = header.lastElementChild.getBoundingClientRect();
          const tabs = el.getBoundingClientRect();
          return (
            header.scrollWidth <= header.clientWidth + 1 &&
            last.top < tabs.bottom &&
            last.bottom > tabs.top
          );
        }),
      ).toBe(true);
    }
  }
});

test('组件目录的示例可操作、改写和运行，重置后移除隔离环境', async ({ page }) => {
  await page.goto('/docs/plugins/components.html#Button');
  const preview = page.locator('.component-canvas');
  const logs = page.locator('.component-log');
  await expect(page.locator('#component-nav a')).toHaveCount(
    ui.components.length + Object.keys(drawings).length,
  );
  await preview.getByRole('button').click();
  await expect(logs).toContainText('"value":"draft"');
  await expect(logs.locator('.tok-propertyName')).toHaveText(['"type"', '"actionId"', '"value"']);
  await expect(logs.locator('.tok-string')).toHaveText(['"uiAction"', '"demo"', '"draft"']);
  expect(await logs.locator('code').evaluate((el) => JSON.parse(el.textContent))).toEqual({
    type: 'uiAction',
    actionId: 'demo',
    value: 'draft',
  });
  const keyColor = await logs
    .locator('.tok-propertyName')
    .first()
    .evaluate((el) => getComputedStyle(el).color);
  await expect(logs.locator('.tok-string').first()).not.toHaveCSS('color', keyColor);
  const source = await page.locator('#sample-code').textContent();
  const toolbar = page.getByRole('group', { name: '示例操作' });
  await expect(toolbar.locator('button svg')).toHaveCount(3);
  const edit = toolbar.getByRole('button', { name: '编辑示例' });
  await edit.hover();
  await expect(page.locator('.moki-ui-tooltip-inner:visible')).toHaveText('编辑示例');
  await edit.click();
  await expect(toolbar.getByRole('button', { name: '运行' })).toBeVisible();
  const editor = page.locator('.tsx-sample');
  const content = editor.locator('.cm-content');
  await content.focus();
  await expect(content).toHaveCSS('font-family', /JetBrains Mono/);
  await expect(editor.locator('.cm-gutters')).toHaveCSS('font-family', /JetBrains Mono/);
  await expect(editor.locator('.cm-activeLine')).not.toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0)',
  );
  await expect(editor.locator('.tok-propertyName').first()).toHaveCSS('color', keyColor);
  await expect(editor.locator('.tok-keyword').first()).not.toHaveCSS('color', keyColor);
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(
    source.replace('保存草稿', '立即保存').replace('value="draft"', 'value="updated"'),
  );
  await page.keyboard.press('Control+Enter');
  await expect(preview.getByRole('button')).toHaveText('立即保存');
  await preview.getByRole('button').click();
  await expect(logs.locator('> span')).toHaveText('uiAction');
  await expect(logs.locator('.tok-string')).toHaveText(['"uiAction"', '"demo"', '"updated"']);
  await expect(logs.locator('code')).toHaveText(
    '{"type":"uiAction","actionId":"demo","value":"updated"}',
  );
  await toolbar.getByRole('button', { name: '重置' }).click();
  await expect(preview.getByRole('button')).toHaveText('保存草稿');
  await expect(page.locator('iframe')).toHaveCount(0);
  await page.locator('#control-search').fill('滑块');
  await page.locator('#component-nav a[href="./component-Slider.html"]').click();
  await expect(preview).toHaveAttribute('data-name', 'Slider');
  await expect(page.locator('.component-guide table')).toContainText('step');
});

test('组件复制图标复用指南路径，交互日志保留类型和密码遮挡', async ({ page }) => {
  await page.goto('/docs/plugins/index.html');
  const path = await page.locator('.code-header .glyph-copy path').first().getAttribute('d');
  await page.goto('/docs/plugins/component-Checkbox.html?theme=dark');
  const copy = page.getByRole('button', { name: '复制完整示例' });
  await expect(copy.locator('path')).toHaveAttribute('d', path);
  await expect(copy.locator('svg')).toHaveCSS('width', '16px');
  await page.locator('.component-canvas').getByText('包含子目录').click();
  const log = page.locator('.component-log code');
  await expect(log.locator('.tok-bool')).toHaveText('true');
  await page.goto('/docs/plugins/component-Slider.html');
  await page
    .locator('.component-canvas [role="slider"], .component-canvas input[type=range]')
    .first()
    .press('ArrowRight');
  await expect(log.locator('.tok-number')).toHaveText('70');
  await page.goto('/docs/plugins/component-Password.html');
  await page.locator('.component-canvas input').fill('test-123');
  await expect(log.locator('.tok-string').last()).toHaveText('"••••"');
  await expect(log).not.toContainText('test-123');
  await page.getByRole('button', { name: '编辑示例' }).click();
  await page.getByRole('button', { name: '运行', exact: true }).click();
  await page.locator('.component-canvas input').fill('live-123');
  await expect(page.locator('.component-output')).toContainText('输入已更新');
  await expect(page.locator('.component-log .tok-string').last()).toHaveText('"••••"');
  await expect(page.locator('.component-example')).not.toContainText('live-123');
});

test('插件开发抽屉支持回车连接、重载失败反馈和断开，窄窗不溢出', async ({ page }) => {
  const pkg = {
    format: 'mokidown-extension-v2',
    apiVersion: 1,
    id: 'example.development',
    name: 'Development',
    version: '1.5.0',
    permissions: [],
    fileExtensions: [],
    assets: { script: 'export default {}', styles: [] },
  };
  pkg.integrity = {
    mode: 'canonical-json-v1',
    sha256: createHash('sha256').update(canonicalPackage(pkg)).digest('hex'),
  };
  await page.goto('/tests/settings-harness.html?plugin-docs');
  const nav = page.getByRole('navigation').getByRole('button', { name: '插件', exact: true });
  await nav.waitFor();
  await page.evaluate(async (body) => {
    const { default: extensions } = await import('/src/store/useExtensionStore.js');
    const { id } = JSON.parse(body);
    extensions.getState().install({
      format: 'mokidown-extension-v1',
      id,
      name: 'Installed example',
      version: '1.2.3',
      permissions: [],
      fileExtensions: [],
      script: '/* installed */',
    });
    extensions.getState().toggle(id, true);
    window.__TAURI_INTERNALS__ = {
      /** 为桌面桥模拟事件回调的注册与编号。 */
      transformCallback: () => 1,
      /** 处理该用例的宿主命令，以测试数据替代真实桌面服务。 */
      invoke: async (command, args) => {
        if (command !== 'extension_http_request') return [];
        if (args.url !== 'http://localhost:3141/package') throw new Error(args.url);
        return { status: 200, body };
      },
    };
  }, JSON.stringify(pkg));
  await nav.click();
  const panel = page.locator('.service-extensions__developer');
  const toggle = panel.getByRole('button', { name: '插件开发', exact: true });
  const field = panel.getByRole('textbox');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(field).toHaveCount(0);
  await toggle.click();
  await field.fill('https://example.com/package');
  await field.press('Enter');
  await expect(panel.getByRole('alert')).toContainText('本机 HTTP 地址');
  await field.fill('http://localhost:3141/package');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await field.press('Enter');
  await expect(panel.getByRole('status')).toContainText('已连接 1 个服务');
  await expect(panel.getByText(pkg.id)).toBeVisible();
  const cards = page.locator('.language-services__card');
  const localCard = cards.filter({ hasText: 'Installed example' });
  const card = cards.filter({ hasText: pkg.name });
  const manage = card.getByRole('button', { name: '开发中', exact: true });
  const dev = panel.getByRole('switch', { name: '启用 Development 开发版' });
  await expect(panel).toContainText('v1.5.0');
  await expect(card).toContainText('v1.5.0');
  await expect(localCard).toHaveCount(0);
  await expect(card.getByRole('button', { name: /^(启用|禁用)$/ })).toHaveCount(0);
  await toggle.click();
  await manage.click();
  await expect(dev).toBeFocused();
  await expect(dev).toBeInViewport();
  await expect(dev).toBeChecked();
  await dev.click();
  await expect(panel.getByRole('status')).toHaveText('已暂停');
  await expect(dev).not.toBeChecked();
  await expect(manage).toHaveCount(0);
  await expect(localCard).toContainText('v1.2.3');
  await expect(localCard.getByRole('button', { name: '禁用', exact: true })).toBeVisible();
  await dev.click();
  await expect(manage).toBeVisible();
  await expect(card).toContainText('v1.5.0');
  await card.getByRole('button', { name: /Development/ }).click();
  await expect(page.locator('.language-services__detail-heading')).toContainText('v1.5.0');
  await expect(page.getByRole('button', { name: '卸载', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '开发中', exact: true }).click();
  await expect(dev).toBeFocused();
  await expect(dev).toBeChecked();
  await expect(panel.getByRole('status')).toContainText('已连接 1 个服务');
  await toggle.click();
  await expect(field).toHaveCount(0);
  await page.evaluate(async () => {
    /** 拦截当前场景涉及的原生命令，对未接管的请求沿用已有模拟。 */
    window.__TAURI_INTERNALS__.invoke = async () => ({ status: 503, body: 'Build failed' });
    await window.trial.refreshDevelopment('example.development');
  });
  await expect(panel.getByRole('status')).toHaveText('连接异常');
  await toggle.click();
  await expect(panel.getByRole('alert')).toContainText('Build failed');
  await panel.evaluate((el) => {
    el.style.width = '338px';
  });
  await expect.poll(() => panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  const submit = panel.getByRole('button', { name: '连接开发服务' });
  expect((await submit.boundingBox()).y).toBeGreaterThan((await field.boundingBox()).y);
  await panel.getByRole('button', { name: '断开', exact: true }).click();
  await expect(panel.getByRole('status')).toHaveText('未连接');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(manage).toHaveCount(0);
  await expect(localCard).toContainText('v1.2.3');
  await expect(localCard.getByRole('button', { name: '禁用', exact: true })).toBeVisible();
});

test('内置文档始终跟随编辑器，切换主题和壁纸不丢失章节与筛选条件', async ({ page }) => {
  await page.goto('/tests/settings-harness.html?plugin-docs');
  const nav = page.getByRole('navigation').getByRole('button', { name: '插件', exact: true });
  await nav.waitFor();
  await page.evaluate(() => {
    localStorage.setItem('mokidown-home-theme', 'light');
    window.trial.setWallpaper(false);
    window.trial.setTheme('dark');
  });
  await nav.click();
  await page.getByRole('button', { name: '插件开发', exact: true }).click();
  await page.getByRole('button', { name: '插件开发文档', exact: true }).click();
  const docs = page.frameLocator('.editor-content__builtin-html iframe');
  const root = docs.locator('html');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(docs.locator('#theme-toggle')).toBeHidden();
  await docs.locator('.top-links a[href*="api.html"]').click();
  const search = docs.locator('#api-filter');
  await search.fill('editor.getActiveDocument');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.evaluate(() => window.trial.setTheme('light'));
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.evaluate(() => {
    window.trial.setTheme('dark');
    window.trial.setWallpaper(true);
  });
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(root).toHaveAttribute('data-embedded', '');
  await expect(search).toHaveValue('editor.getActiveDocument');
  await expect(page.locator('.preview-wallpaper')).toHaveAttribute('data-preview-theme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('mokidown-home-theme'))).toBe('light');
});

test('独立文档跨章节使用 View Transitions，减少动画时关闭淡化', async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener('pagereveal', ({ viewTransition }) => {
      if (!viewTransition) return;
      viewTransition.ready.then(() => {
        const marker = getComputedStyle(
          document.documentElement,
          '::view-transition-group(docs-tab)',
        );
        window.navMotion = [marker.animationName, marker.animationDuration];
        window.transitionTimes = ['old', 'new'].map(
          (name) =>
            getComputedStyle(document.documentElement, '::view-transition-' + name + '(root)')
              .animationDuration,
        );
      });
    });
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/docs/plugins/index.html?theme=dark');
  await page.locator('.pager a').click();
  await expect(page.locator('h1')).toHaveText('脚手架与模板');
  await expect.poll(() => page.evaluate(() => window.transitionTimes)).toEqual(['0.22s', '0.22s']);
  await page.locator('.top-links a[href*="components.html"]').click();
  await expect(page.locator('h1')).toHaveText('组件总览');
  await expect
    .poll(() => page.evaluate(() => window.navMotion))
    .toEqual([expect.stringContaining('docs-tab'), '0.26s']);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.top-links a[href*="api.html"]').click();
  await expect(page.locator('#api-filter')).toBeVisible();
  expect(await page.evaluate(() => window.transitionTimes)).toBeUndefined();
  await expect(page.locator('#content')).toHaveCSS('animation-name', 'none');
});

test('宿主绘制示例使用真实的 Markdown、控件和动作协议', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/docs/plugins/component-block-markdown.html');
  await expect(page.locator('.drawing-preview table')).toBeVisible();
  await page.locator('.drawing-preview').getByText('草稿').click();
  await expect(page.locator('.component-log code')).toContainText('"value":"draft.mnote"');
  await page.goto('/docs/plugins/component-block-syntax.html');
  await expect(page.locator('.drawing-preview .katex').first()).toBeVisible();
  await expect(page.locator('.drawing-preview .token.keyword')).toContainText('const');
  await expect(page.locator('.drawing-preview .footnote-ref')).toBeVisible();
  await page.goto('/docs/plugins/component-block-legend.html');
  await expect(page.locator('.drawing-preview .note-legend')).toContainText('已完成');
  await page.goto('/docs/plugins/component-block-empty.html');
  const sprite = page.locator('.drawing-preview .moki-sprite');
  await expect(sprite).toBeVisible();
  await expect(sprite.locator('.moki-sprite__art').first()).toHaveCSS(
    'background-image',
    /moki-status-empty\.png/,
  );
  const before = await page.locator('html').getAttribute('data-theme');
  await page.locator('#theme-toggle').click();
  await expect(sprite).toHaveClass(before === 'dark' ? /moki-sprite--light/ : /moki-sprite--dark/);
  await page.goto('/docs/plugins/component-block-mask.html');
  await expect(page.locator('.plugin-ui-view__redacted-media')).toBeVisible();
  await page.locator('.drawing-choices').getByText('模糊取色').click();
  await expect(page.locator('.plugin-ui-view__redacted-media')).toHaveAttribute(
    'data-has-preview',
    'true',
  );
  await page.goto('/docs/plugins/component-block-slots.html');
  await page.locator('.drawing-choices').getByText('文件列表').click();
  await page.locator('[data-position="explorer.top"]').getByText('复查').click();
  await expect(page.locator('.component-log code')).toContainText('notes.check');
  await expect(page.locator('#sample-code')).toContainText('nestPlugin(AppModule)');
  await page.locator('.demo-toolbar [data-choose="js"]').click();
  await expect(page.locator('#sample-code')).toContainText('export default plugin(');
  await expect(page.locator('#sample-code')).toContainText("position: 'explorer.top'");
  await expect(page.locator('.component-log code')).toContainText('notes.check');
  await page.goto('/docs/plugins/component-ScrollArea.html');
  await expect(page.locator('.component-canvas .moki-scroll-area')).toBeVisible();
  expect(errors).toEqual([]);
});
