import { test, expect } from '@playwright/test';
import { installStartupFixture } from './startup-fixture.mjs';

for (const fence of ['js', 'cpp']) {
  test(`恢复 ${fence} 围栏时只加载所需语法，窗口交接时已显示语法颜色`, async ({ page }) => {
    const errors = [];
    const scripts = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => {
      if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname);
    });
    await page.addInitScript(installStartupFixture, {
      mode: 'split',
      startupAnimation: false,
      theme: 'dark',
      fence,
    });
    await page.goto('/');
    await expect
      .poll(() => page.evaluate(() => window.workspaceAtHandover), { timeout: 15000 })
      .toMatchObject({
        codeHighlighted: true,
        sourceHighlighted: true,
        checked: true,
        heading: 'Startup note',
      });
    /** 判断构建后的页面是否请求指定语法资源。 */
    const requested = (language) =>
      scripts.some((path) => path.startsWith('/assets/' + language + '-') && path.endsWith('.js'));
    // 对比同一生产包的两种启动场景，确保 C++ 可以补齐，也不会由 Ruby 传递引入。
    expect(requested('cpp')).toBe(fence === 'cpp');
    expect(requested('ruby')).toBe(false);
    expect(requested('swift')).toBe(false);
    expect(errors).toEqual([]);
  });
}
