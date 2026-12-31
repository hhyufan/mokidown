import { test, expect } from '@playwright/test';
import { packagePlugin } from '../../scripts/lib/package-plugin.mjs';

test('严格 SDK 插件从沙箱读取、提出差异、确认应用和停用重连', async ({ page }) => {
  const { manifest } = await packagePlugin('plugins/examples/agent');
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.locator('.editor-content__welcome').waitFor();
  await page.evaluate(async (pkg) => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: extensions } = await import('/src/store/useExtensionStore.js');
    const { default: config } = await import('/src/store/useConfigStore.js');
    config.getState().setConfig('autoSave', false);
    store.getState().setViewMode('preview');
    store.getState().openFile({ path: '/agent/test.md', name: 'test.md', content: 'hello world' });
    window.extensions = extensions;
    extensions.getState().install(pkg);
    await extensions
      .getState()
      .configure(pkg.id, { endpoint: 'https://agent.invalid/v1', model: 'example' });
    extensions.getState().toggle(pkg.id, true);
  }, manifest);
  const drawer = page.locator('.plugin-drawers');
  const doc = page
    .locator('.editor-content__editable-preview:not([data-inactive]) .ProseMirror')
    .first();
  await expect(doc).toContainText('hello world');
  await expect(drawer).toBeVisible({ timeout: 8000 });
  await page.evaluate(() => {
    window.requests = [];
    window.__TAURI_INTERNALS__ = {
      /** 只替换桌面端口，校验服务实际拿到的请求。 */
      transformCallback: () => 1,
      /** 返回一次工具调用和一份可确认的提案。 */
      invoke: async (cmd, args) => {
        if (cmd !== 'extension_http_request') return [];
        window.requests.push(JSON.parse(args.body));
        if (window.requests.length > 2)
          return {
            status: 200,
            body: JSON.stringify({ choices: [{ message: { content: ' **SDK**' } }] }),
          };
        const action =
          window.requests.length === 1
            ? { action: 'read', offset: 0 }
            : { action: 'replace', before: 'hello', after: '你好', text: '替换问候语' };
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(action) } }] }),
        };
      },
    };
  });
  await drawer.locator('[role=switch]').click();
  const composer = drawer.locator('textarea');
  await composer.fill('修改问候语');
  await composer.press('Enter');
  await expect(drawer.locator('.agent-diff')).toContainText('+ 你好');
  await expect(doc).toContainText('hello world');
  const requests = await page.evaluate(() => window.requests);
  expect(requests).toHaveLength(2);
  expect(JSON.stringify(requests[0])).not.toContain('hello world');
  expect(JSON.stringify(requests[1])).toContain('hello world');
  await drawer.getByRole('button', { name: '文档助手' }).click();
  await expect(composer).toBeHidden();
  await drawer.getByRole('button', { name: '文档助手' }).click();
  await drawer.getByText('应用修改', { exact: true }).click();
  await expect(doc).toContainText('你好 world');
  await page.evaluate(async (id) => {
    const { applyCompletionPreferences } = await import('/src/services/inlineCompletion.js');
    applyCompletionPreferences({ enabled: true, automatic: false, provider: id + ':suggest' });
  }, manifest.id);
  await doc.click({ position: { x: 10, y: 10 } });
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Alt+Backslash');
  await expect(doc.locator('.moki-ai-ghost strong')).toHaveText('SDK');
  await page.keyboard.press('Tab');
  await expect(doc.locator('strong')).toHaveText('SDK');
  await expect(doc.locator('.moki-ai-ghost')).toHaveCount(0);
  await page.evaluate((id) => {
    delete window.__TAURI_INTERNALS__;
    window.extensions.getState().toggle(id, false);
  }, manifest.id);
  await expect(drawer).toHaveCount(0);
  await page.evaluate((id) => window.extensions.getState().toggle(id, true), manifest.id);
  await expect(drawer).toBeVisible();
  expect(errors).toEqual([]);
});

test('设置面板可打开，保存补全后重新打开本机 JSON，凭据不落盘', async ({ page }) => {
  await page.goto('/tests/settings-harness.html?plugin-docs');
  await page.getByRole('navigation').getByRole('button', { name: 'AI', exact: true }).click();
  await page.getByLabel('模型名称', { exact: true }).fill('test-model');
  await page.getByLabel('API 密钥', { exact: true }).fill('test-only-secret');
  const form = page.locator('.inline-ai-settings');
  await expect(form.getByRole('heading', { name: '内联补全', exact: true })).toBeVisible();
  await expect(form.locator('[role=switch]')).toHaveCount(1);
  await expect(
    form.getByText(/补全来源|停止输入后自动补全|Markdown 文档|其他源码文件|保存设置|删除密钥/),
  ).toHaveCount(0);
  await form.getByRole('switch', { name: '内联补全', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { useInlineAi } = await import('/src/services/inlineCompletion.js');
        return useInlineAi.getState().config.enabled;
      }),
    )
    .toBe(true);
  const file = await page.evaluate(async () => {
    const { loadSettingsDocument } = await import('/src/services/settingsDocuments.js');
    return (await loadSettingsDocument('localSettings')).content;
  });
  expect(file).not.toContain('test-only-secret');
  expect(JSON.parse(file).inlineCompletion).toMatchObject({
    enabled: true,
    model: 'test-model',
    provider: 'builtin',
    context: 3000,
    markdown: true,
    code: true,
  });
});

test('DeepSeek 测试使用已存密钥和当前额度，窄屏不遮挡输入框', async ({ page }) => {
  await page.setViewportSize({ width: 1133, height: 675 });
  await page.goto('/tests/settings-harness.html');
  await page.getByRole('navigation').getByRole('button', { name: 'AI', exact: true }).click();
  await page.evaluate(async () => {
    window.probes = [];
    window.__TAURI_INTERNALS__ = {
      /** 仅模拟系统凭据状态和模型返回，不访问用户凭据及外网。 */
      invoke: async (cmd, args) => {
        if (cmd !== 'inline_ai_complete') return [];
        const { body, url, useStoredKey } = args.input;
        window.probes.push({ body: JSON.parse(body), url, useStoredKey });
        if (window.probes.length === 1)
          return JSON.stringify({
            choices: [
              { finish_reason: 'length', message: { content: '', reasoning_content: 'hidden' } },
            ],
          });
        if (window.probes.length === 2) throw '401';
        return JSON.stringify({ choices: [{ message: { content: '2' } }] });
      },
    };
    const { saveInlineAi } = await import('/src/services/inlineCompletion.js');
    await saveInlineAi(
      { endpoint: 'https://api.deepseek.com', model: 'deepseek-flash' },
      'temporary-test-key',
    );
  });
  await expect(page.getByLabel('API 密钥', { exact: true })).toHaveAttribute(
    'placeholder',
    '已设置，留空保留',
  );
  const status = page.locator('.inline-ai-settings [role=status]');
  const button = page.getByRole('button', { name: '测试连接' });
  await button.click();
  await expect(status).toContainText('长度限制');
  await expect(status).not.toContainText('hidden');
  const probes = await page.evaluate(() => window.probes);
  expect(probes[0]).toMatchObject({
    body: { model: 'deepseek-flash', max_tokens: 160, thinking: { type: 'disabled' } },
    useStoredKey: true,
    url: 'https://api.deepseek.com/v1/chat/completions',
  });
  for (const width of [1133, 500]) {
    await page.setViewportSize({ width, height: 675 });
    const scroll = page.locator('.settings-modal__content');
    await scroll.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    expect(await scroll.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(page.getByLabel('最大生成 Token 数')).toBeInViewport();
  }
  await button.click();
  await expect(status).toContainText('认证失败');
  await button.click();
  await expect(status).toContainText('连接成功。开启内联补全');
});

test('组件文档使用真实抽屉、逐行差异与结构化消息事件', async ({ page }) => {
  await page.goto('/docs/plugins/component-EditorDrawer.html');
  const canvas = page.locator('.component-canvas');
  await canvas.getByRole('button', { name: '文档助手' }).click();
  await expect(canvas.locator('.agent-drawer__body')).toBeHidden();
  await page.goto('/docs/plugins/component-DiffBlock.html');
  await expect(canvas.locator('[data-kind=add]')).toContainText('+');
  await expect(canvas.locator('[data-kind=remove]')).toContainText('-');
  await page.goto('/docs/plugins/component-MessageComposer.html');
  const input = canvas.locator('textarea');
  await input.fill('第一行');
  await input.press('Shift+Enter');
  await input.pressSequentially('test');
  await input.press('Enter');
  await expect(page.locator('.component-log').first()).toContainText('send');
  await expect(input).toHaveValue('');
});
