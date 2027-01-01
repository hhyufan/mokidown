import { expect, test } from '@playwright/test';

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });
import { setup, choose } from './windows-file-picker.fixture.mjs';

test('Windows 打开文件可导航和筛选，多选顺序及取消返回值与原入口一致', async ({ page }) => {
  await setup(page);
  const dialog = await choose(page, 'open', { multiple: true, filters: [{ name: 'Markdown', extensions: ['md'] }] });
  await expect(dialog.getByText('package.json')).toHaveCount(0);
  await dialog.getByRole('option', { name: /^src / }).dblclick();
  await expect(dialog.getByText('notes.md')).toBeVisible();
  await page.keyboard.press('Alt+ArrowLeft');
  const search = dialog.locator('.wp-search input');
  await search.fill('README');
  await dialog.getByText('README.md', { exact: true }).click();
  await dialog.getByText('README_EN.md', { exact: true }).click({ modifiers: ['Control'] });
  await dialog.getByRole('button', { name: '打开', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await choose(page, 'open');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.pickerTest.results)).toEqual([
    ['C:\\Code\\MokiDown\\README.md', 'C:\\Code\\MokiDown\\README_EN.md'], null,
  ]);
});

test('Windows 保存切换后缀并在覆盖前确认，Escape 仅退出当前层', async ({ page }) => {
  await setup(page);
  const dialog = await choose(page, 'save', { defaultPath: 'README.txt', filters: [
    { name: 'Markdown', extensions: ['md'] }, { name: 'Text', extensions: ['txt'] },
  ] });
  await dialog.locator('#wp-filter').selectOption('0');
  await expect(dialog.locator('#wp-name')).toHaveValue('README.md');
  await dialog.getByText('保存', { exact: true }).click();
  await expect(dialog.getByRole('alertdialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('alertdialog')).toHaveCount(0);
  await dialog.locator('#wp-name').fill('README');
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: '替换' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.pickerTest.results)).toEqual(['C:\\Code\\MokiDown\\README.md']);
});

test('Windows 目录选择保留当前路径并支持新建子目录、窄窗口及主题切换', async ({ page }) => {
  await setup(page);
  const dialog = await choose(page, 'open', { directory: true });
  await expect(dialog.getByText('README.md')).toHaveCount(0);
  await page.setViewportSize({ width: 720, height: 480 });
  const light = await dialog.evaluate((el) => getComputedStyle(el).color);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await expect.poll(() => dialog.evaluate((el) => getComputedStyle(el).color)).not.toBe(light);
  await expect.poll(() => dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByRole('button', { name: '新建文件夹' }).click();
  await dialog.getByRole('alertdialog').locator('input').fill('资料');
  await page.keyboard.press('Enter');
  await expect(dialog.getByText('资料', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '选择文件夹' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.pickerTest.results)).toEqual(['C:\\Code\\MokiDown\\资料']);
});

test('弹窗右下角没有斜纹，仍然可以拖动改变宽高', async ({ page }) => {
  await setup(page);
  const dialog = await choose(page, 'open', { directory: true });
  await expect(dialog).toHaveCSS('resize', 'both');
  const box = await dialog.boundingBox();
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  const clip = { x: right - 20, y: bottom - 20, width: 20, height: 20 };
  const corner = await page.screenshot({ clip, animations: 'disabled' });
  await dialog.evaluate((el) => { el.style.resize = 'none'; });
  const plain = await page.screenshot({ clip, animations: 'disabled' });
  expect(corner.equals(plain)).toBe(true);
  await dialog.evaluate((el) => el.style.removeProperty('resize'));
  await page.mouse.move(right - 6, bottom - 6);
  await page.mouse.down();
  await page.mouse.move(right - 72, bottom - 52, { steps: 5 });
  await page.mouse.up();
  const resized = await dialog.boundingBox();
  expect(resized.width).toBeLessThan(box.width);
  expect(resized.height).toBeLessThan(box.height);
});

test('左侧箭头和图钉不另起一行，文件名和目录名随窗口占满剩余宽度', async ({ page }) => {
  await setup(page);
  const dialog = await choose(page, 'open');
  const row = dialog.locator('.wp-branch').filter({ hasText: '桌面' }).first();
  await row.hover();
  const arrow = await row.locator('.wp-branch-arrow').boundingBox();
  const place = await row.locator('.wp-place').boundingBox();
  const pin = await row.locator('.wp-pin').boundingBox();
  expect(Math.abs(arrow.y - pin.y)).toBeLessThan(1);
  expect(Math.abs(arrow.y + arrow.height / 2 - place.y - place.height / 2)).toBeLessThan(1);
  expect((await row.boundingBox()).height).toBe(32);
  const field = await dialog.locator('#wp-name').boundingBox();
  const filter = await dialog.locator('.wp-filter').boundingBox();
  const glyph = await dialog.locator('.wp-filter .wp-chevron').boundingBox();
  expect(filter.x - field.x - field.width).toBeCloseTo(8);
  expect(filter.x + filter.width - glyph.x - glyph.width).toBeCloseTo(12);
  if (process.env.PICKER_SCREENSHOTS) await dialog.screenshot({ path: '.cache/wysiwyg/latest-picker.png' });
  await expect(row.locator('.wp-pin')).toHaveCSS('pointer-events', 'none');
  await expect(dialog.locator('.wp-quick-access .wp-place')).toHaveText(['桌面', 'My Project', 'src']);
  await expect(dialog.locator('.wp-quick-access .wp-pin')).toHaveCount(2);
  await page.evaluate(() => {
    window.pickerTest.quick = [window.pickerTest.quick[2], window.pickerTest.quick[0]];
    window.dispatchEvent(new Event('focus'));
  });
  await expect(dialog.locator('.wp-quick-access .wp-place')).toHaveText(['src', '桌面']);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await choose(page, 'open', { directory: true });
  await expect(dialog.locator('#wp-filter')).toHaveCount(0);
  await expect(dialog.locator('.wp-quick-access .wp-place')).toHaveText(['src', '桌面']);
  const width = await dialog.locator('#wp-name').boundingBox();
  expect(width.width).toBeGreaterThan(field.width + filter.width);
  if (process.env.PICKER_SCREENSHOTS) await dialog.screenshot({ path: '.cache/wysiwyg/latest-directory.png' });
});

test('系统快速访问目录可展开，常用项无图钉，文件名支持引号多选', async ({ page }) => {
  await setup(page);
  const dialog = await choose(page, 'open', { multiple: true });
  const branch = dialog.locator('.wp-branch').filter({ hasText: /^src$/ });
  await expect(branch).toHaveCount(1);
  await branch.hover();
  await branch.locator('.wp-branch-arrow').click();
  await expect(branch.locator('.wp-branch-arrow')).toHaveAttribute('aria-expanded', 'true');
  await expect(branch.locator('.wp-pin')).toHaveCount(0);
  await dialog.locator('#wp-name').fill('"README.md" "README_EN.md"');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.pickerTest.results[0])).toEqual([
    'C:\\Code\\MokiDown\\README.md', 'C:\\Code\\MokiDown\\README_EN.md',
  ]);
});

test('回车搜索子目录，Escape 恢复当前目录，路径联想只填写不直接打开', async ({ page }) => {
  await setup(page);
  const dialog = await choose(page, 'open');
  await page.keyboard.press('Control+f');
  await page.keyboard.type('notes');
  await page.keyboard.press('Enter');
  await expect(dialog.getByText('notes.md')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog.getByText('package.json')).toBeVisible();
  await dialog.locator('#wp-name').fill('src\\no');
  await expect(dialog.locator('.wp-combo [role=option]')).toHaveText('notes.md');
  await page.keyboard.press('Tab');
  await expect(dialog.locator('#wp-name')).toHaveValue('src\\notes.md');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.pickerTest.results[0])).toBe('C:\\Code\\MokiDown\\src\\notes.md');
});

test('通用开关即时切换打开、保存、目录选择，原生模式保留 Tauri 参数和取消返回值', async ({ page }) => {
  await page.goto('/tests/settings-harness.html');
  await page.waitForFunction(() => window.trial);
  await page.evaluate(() => {
    window.nativeCalls = [];
    window.__TAURI_INTERNALS__ = {
      /** 记录经过原生路由的请求，模拟用户关闭系统对话框。 */
      async invoke(name, data) {
        if (name.startsWith('plugin:dialog|')) window.nativeCalls.push([name, data.options]);
        return null;
      },
    };
    window.trial.render();
  });
  const toggle = page.getByRole('switch', { name: '使用 MokiDown 文件对话框' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  const result = await page.evaluate(async () => {
    const { open, save } = await import('/src/services/fileDialog.js');
    const values = await Promise.all([open({ multiple: true }), open({ directory: true }), save({ defaultPath: 'test.md' })]);
    return [values, window.nativeCalls];
  });
  expect(result).toEqual([[null, null, null], [
    ['plugin:dialog|open', { multiple: true }], ['plugin:dialog|open', { directory: true }],
    ['plugin:dialog|save', { defaultPath: 'test.md' }],
  ]]);
  await expect(page.locator('dialog.moki-picker')).toHaveCount(0);
});

test('空白处新建文件，按文件名定位，重命名、复制和删除都指向同一个文件', async ({ page }) => {
  await setup(page);
  const dialog = await choose(page, 'open', { multiple: true });
  const field = dialog.locator('.wp-prompt input');
  await dialog.locator('.wp-viewport').click({ position: { x: 2, y: 5 }, button: 'right' });
  await dialog.getByRole('menuitem', { name: '新建文件', exact: true }).click();
  await field.fill('aaa.txt');
  await page.keyboard.press('Enter');
  await expect(dialog.getByText('aaa.txt')).toBeVisible();
  await dialog.locator('.wp-viewport').focus();
  await page.keyboard.type('aaa');
  await expect(dialog.locator('#wp-name')).toHaveValue('aaa.txt');
  await page.keyboard.press('F2');
  await expect(field).toHaveValue('aaa.txt');
  await field.fill('abc.txt');
  await page.keyboard.press('Enter');
  await expect(dialog.getByText('abc.txt')).toBeVisible();
  await dialog.getByText('abc.txt').click();
  await page.keyboard.press('Control+c');
  await expect.poll(() => page.evaluate(() => window.pickerTest.calls.find(([key]) => key === 'write_clipboard_paths')?.[1]))
    .toMatchObject({ paths: ['C:\\Code\\MokiDown\\abc.txt'], cut: false });
  await dialog.getByText('abc.txt').click({ button: 'right' });
  await dialog.getByRole('menuitem', { name: '显示更多选项' }).click();
  await expect.poll(() => page.evaluate(() => window.pickerTest.calls.find(([key]) => key === 'picker_shell')?.[1]))
    .toMatchObject({ paths: ['C:\\Code\\MokiDown\\abc.txt'], properties: false });
  await page.keyboard.press('Delete');
  await expect(dialog.getByRole('alertdialog')).toContainText('abc.txt');
  await dialog.getByRole('alertdialog').getByRole('button', { name: '删除' }).click();
  await expect(dialog.getByText('abc.txt')).toHaveCount(0);
  await expect(dialog.getByText('README.md', { exact: true })).toBeVisible();
});

test('图片在图标和缩略图模式显示真实像素，详情窗格单独请求大图', async ({ page }) => {
  await setup(page);
  const dialog = await choose(page, 'open', { filters: [{ name: 'PNG', extensions: ['png'] }] });
  const image = dialog.locator('.wp-thumbnails canvas');
  await expect(image).toBeVisible();
  expect(await image.evaluate((canvas) => Array.from(canvas.getContext('2d').getImageData(0, 0, 1, 1).data)))
    .toEqual([41, 97, 211, 255]);
  await image.click();
  await page.keyboard.press('Alt+p');
  await expect(dialog.locator('.wp-preview canvas')).toBeVisible();
  await dialog.getByRole('button', { name: '更改视图' }).click();
  await dialog.getByRole('button', { name: '图标', exact: true }).click();
  await expect(dialog.locator('.wp-tiles:not(.wp-thumbnails) canvas')).toBeVisible();
  expect(await page.evaluate(() => window.pickerTest.calls.filter(([name]) => name === 'picker_thumbnail')
    .map(([, args]) => args.edge))).toEqual([320, 512, 160]);
});
