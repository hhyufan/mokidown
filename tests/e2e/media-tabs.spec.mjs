import { expect, test } from '@playwright/test';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZs0AAAAASUVORK5CYII=';
const svg = (width, fill, path = 'M0 0 H30 V20 Z') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20"><path d="${path}" fill="${fill}"/></svg>`;
const openLabel = /Open image in tab|在标签页中打开图片/;

async function mockFiles(page, textFiles) {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(({ png, textFiles }) => {
    window.mediaCalls = [];
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      unregisterCallback() {},
      invoke: async (command, args = {}) => {
        window.mediaCalls.push({ command, path: args.path ?? args.filePath });
        const name = args.path?.split('/').at(-1);
        if (command === 'plugin:dialog|open') return window.mediaPick;
        if (command === 'open_directory_index') return { id: args.id, total: 1, pageSize: 100 };
        if (command === 'read_directory_page') {
          return [{ name: 'image.png', path: '/fixtures/image.png', is_dir: false }];
        }
        if (command === 'read_binary_file' && name === 'image.png') {
          return { content_base64: png, mime_type: 'image/png' };
        }
        if (command === 'read_file_content') {
          return { success: Object.hasOwn(textFiles, args.path), content: textFiles[args.path], encoding: 'UTF-8' };
        }
        if (command === 'get_file_info') {
          return { path: args.path, name, is_file: true, size: textFiles[args.path]?.length || 68 };
        }
        if (command === 'save_file') {
          window.mediaSaved = args;
          textFiles[args.filePath] = args.content;
          return { success: true, file_path: args.filePath };
        }
        if (command === 'git_file_history') return null;
        if (command === 'history_list') return [];
        return true;
      },
    };
  }, { png, textFiles });
}

async function pick(page, path) {
  await page.evaluate((value) => { window.mediaPick = value; }, path);
  await page.keyboard.press('Control+o');
  await expect(page.getByText(path.split('/').at(-1), { exact: true }).first()).toBeVisible();
}

test('opens raster files in read-only tabs and edits SVG source with a live split preview', async ({ page }) => {
  test.setTimeout(60000);
  const path = '/fixtures/vector.svg';
  await mockFiles(page, { [path]: svg(40, 'red') });
  await page.evaluate(async () => {
    const { loadWorkspaceFiles } = await import('/src/services/workspaceFiles.js');
    await loadWorkspaceFiles('/fixtures', { navigate: true });
  });
  await page.locator('.file-tree__item-name').getByText('image.png', { exact: true }).click();
  const media = page.locator('.media-file-preview');
  await expect(media.getByRole('img', { name: 'image.png' })).toHaveJSProperty('naturalWidth', 1);
  await expect(media.getByText('1 × 1')).toBeVisible();
  await page.keyboard.press('Control+s');
  const calls = await page.evaluate(() => window.mediaCalls);
  expect(calls.some(({ command, path }) => command === 'read_file_content' && path === '/fixtures/image.png')).toBe(false);
  expect(calls.some(({ command }) => command === 'save_file')).toBe(false);

  await pick(page, path);
  await page.getByRole('button', { name: /Split view|分屏/ }).click();
  await expect(media.getByRole('img', { name: 'vector.svg' })).toHaveJSProperty('naturalWidth', 40);
  const source = page.locator('.editor-content__monaco-surface:visible .view-line').first();
  await expect(source).toContainText('<svg');
  await source.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('Invalid XML');
  await expect(media.getByRole('alert')).toBeVisible();
  await page.keyboard.press('Control+a');
  const updated = svg(96, 'royalblue', 'M0 0 H90 V20 Z');
  await page.keyboard.insertText(updated);
  await expect.poll(() => page.evaluate(async (tabPath) => {
    const { getBuffer } = await import('/src/utils/editorBuffer.js');
    return getBuffer(tabPath);
  }, path)).toBe(updated);
  await expect(media.getByRole('img', { name: 'vector.svg' })).toHaveJSProperty('naturalWidth', 96);
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => window.mediaSaved?.content)).toBe(updated);
});

test('opens Markdown images and image links from source, rendered preview and the lightbox', async ({ page }) => {
  test.setTimeout(60000);
  const path = '/fixtures/pictures.md';
  const imageSource = `data:image/png;base64,${png}`;
  await mockFiles(page, { [path]: `![Inline picture](${imageSource})\n\n[Local picture](image.png)\n\n![Local image](image.png)` });
  await pick(page, path);
  const source = page.locator('.editor-content__monaco-surface:visible .view-line');
  await source.filter({ hasText: 'Local picture' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: openLabel }).click();
  const media = page.locator('.media-file-preview');
  await expect(media.getByRole('img', { name: 'image.png' })).toHaveJSProperty('naturalWidth', 1);
  await page.locator('[data-tab-id="/fixtures/pictures.md"]').click();
  await page.getByRole('button', { name: /Split view|分屏/ }).click();
  const split = page.locator('.editor-content__preview-frame .md-preview');
  await split.getByRole('img', { name: 'Local image' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: openLabel }).click();
  await expect(media.getByRole('img', { name: 'image.png' })).toBeVisible();
  await expect(page.locator('[data-tab-id="/fixtures/image.png"]')).toHaveCount(1);
  await page.locator('[data-tab-id="/fixtures/pictures.md"]').click();
  await split.getByRole('img', { name: 'Inline picture' }).click();
  await page.getByRole('button', { name: openLabel }).click();
  await expect(media.getByRole('img', { name: 'Inline picture' })).toHaveJSProperty('naturalWidth', 1);

  // The editable Markdown view also exposes the action on both image surfaces.
  await page.locator('[data-tab-id="/fixtures/pictures.md"]').click();
  await page.getByRole('button', { name: /Split view|分屏/ }).click();
  await page.locator('.footer__mode-toggle').click();
  const visual = page.locator('.milkdown-editor');
  await visual.getByRole('img', { name: 'Inline picture' }).click({ button: 'right' });
  await page.getByRole('button', { name: openLabel }).click();
  await expect(media.getByRole('img', { name: 'Inline picture' })).toBeVisible();
  await page.locator('[data-tab-id="/fixtures/pictures.md"]').click();
  await visual.getByRole('img', { name: 'Inline picture' }).click();
  await page.getByRole('button', { name: openLabel }).click();
  await expect(media.getByRole('img', { name: 'Inline picture' })).toBeVisible();
});
