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
    window.mediaTextFiles = textFiles;
    const callbacks = new Map();
    const events = new Map();
    let callbackId = 0;
    window.mediaEvent = (event, payload) => {
      for (const [id, name] of events) if (event === name) callbacks.get(id)?.({ event, id, payload });
    };
    window.makePng = (width, mark = false) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#3468bc';
      ctx.fillRect(0, 0, width, 64);
      if (mark) {
        ctx.fillStyle = '#ff68bc';
        ctx.fillRect(1, 1, 10, 2);
      }
      return canvas.toDataURL().split(',')[1];
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback(fn) {
        callbacks.set(++callbackId, fn);
        return callbackId;
      },
      unregisterCallback(id) { callbacks.delete(id); },
      invoke: async (command, args = {}) => {
        window.mediaCalls.push({ command, path: args.path ?? args.filePath });
        if (command === 'plugin:event|listen') {
          events.set(args.handler, args.event);
          return args.handler;
        }
        if (command === 'plugin:event|unlisten') return events.delete(args.eventId);
        if (command === 'read_binary_file' && args.path.endsWith('/before.png'))
          return { content_base64: window.otherPng, mime_type: 'image/png' };
        const name = args.path?.split('/').at(-1);
        if (command === 'plugin:dialog|open') return window.mediaPick;
        if (command === 'open_directory_index') return { id: args.id, total: 1, pageSize: 100 };
        if (command === 'read_directory_page') {
          return [{ name: 'image.png', path: '/fixtures/image.png', is_dir: false }];
        }
        if (command === 'read_binary_file' && name === 'image.png') {
          return { content_base64: window.mediaPng ?? png, mime_type: 'image/png' };
        }
        if (command === 'write_binary_file') {
          window.mediaPng = args.contentBase64;
          return;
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

test('opens raster files in image tabs and edits SVG source with a live split preview', async ({ page }) => {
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

test('edits an image inline, retains SVG marks across tabs and guards overwrites', async ({ page }) => {
  test.setTimeout(60000);
  await mockFiles(page, { '/fixtures/vector.svg': svg(40, 'red') });
  await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 320;
    window.mediaPng = canvas.toDataURL().split(',')[1];
  });
  await pick(page, '/fixtures/image.png');
  const editor = page.locator('.media-file-preview .image-editor');
  const paper = editor.locator('.image-editor__paper');
  const tool = (name) => editor.locator('.image-tools--main [data-tool="' + name + '"]');
  const overwrite = tool('overwrite');
  await expect(editor.locator('.image-editor__top [data-tool="overwrite"]')).toHaveCount(0);
  const marks = editor.locator('svg.image-editor__vectors path[data-mark]');
  const tab = page.locator('[data-tab-id="/fixtures/image.png"]');
  const writes = () => page.evaluate(() => window.mediaCalls
    .filter(({ command }) => command === 'write_binary_file').map(({ path }) => path));
  const drag = async (name, start, end) => {
    if (name) await tool(name).click();
    const { x, y, width, height } = await paper.boundingBox();
    await page.mouse.move(x + width * start[0], y + height * start[1]);
    await page.mouse.down();
    await page.mouse.move(x + width * end[0], y + height * end[1], { steps: 5 });
    await page.mouse.up();
  };

  await paper.click();
  await expect(editor.locator('.image-editor__viewport')).toHaveCSS('background-image', /repeating-conic-gradient/);
  await expect(page.locator('.moki-ui-image-preview-img')).toHaveCount(0);
  await expect(overwrite).toBeDisabled();
  await expect(tool('move')).toHaveAttribute('aria-pressed', 'true');
  const centered = await paper.boundingBox();
  await drag(null, [0.5, 0.5], [0.6, 0.5]);
  expect((await paper.boundingBox()).x - centered.x).toBeCloseTo(48, 0);
  await editor.locator('[data-tool="fit"]').click();
  await drag('shape', [0.1, 0.1], [0.4, 0.4]);
  const shape = editor.locator('[data-mark="shape"]');
  const arrow = editor.locator('[data-mark="arrow"]');
  const text = editor.locator('.image-editor__vectors text');
  const toggle = page.locator('.tabbar__actions').getByRole('button', { name: /切换工具栏|Toggle toolbar/ });
  const viewport = editor.locator('.image-editor__viewport');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(viewport.locator('.image-tools--main')).toBeVisible();
  const originalPath = await shape.getAttribute('d');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(editor.locator('button, textarea, .image-editor__dock')).toHaveCount(0);
  expect(await viewport.boundingBox()).toEqual(await editor.boundingBox());
  const full = await paper.boundingBox();
  const area = await viewport.boundingBox();
  expect(Math.max(full.width / area.width, full.height / area.height)).toBeCloseTo(1, 2);
  await drag(null, [0.1, 0.2], [0.3, 0.3]);
  await page.keyboard.press('Delete');
  await page.keyboard.press('Control+z');
  await expect(marks).toHaveCount(1);
  await expect(shape).toHaveAttribute('d', originalPath);
  await toggle.click();
  await expect(tool('shape')).toHaveAttribute('aria-pressed', 'true');
  await tool('shape').click();
  await expect(tool('move')).toHaveAttribute('aria-pressed', 'false');
  await expect(paper).toHaveCSS('cursor', 'default');
  const checkLocked = async () => {
    const before = await paper.boundingBox();
    await drag(null, [0.1, 0.2], [0.3, 0.3]);
    await drag(null, [0.6, 0.6], [0.7, 0.7]);
    expect(await paper.boundingBox()).toEqual(before);
    await expect(shape).toHaveAttribute('d', originalPath);
    await expect(editor.locator('.image-editor__selection')).toHaveCount(0);
    await expect(marks).toHaveCount(1);
  };
  await checkLocked();
  await tool('move').click();
  await expect(tool('move')).toHaveAttribute('aria-pressed', 'true');
  const activeColor = await tool('move').evaluate((el) => getComputedStyle(el).color);
  await tool('move').click();
  await expect(tool('move')).toHaveAttribute('aria-pressed', 'false');
  await expect(tool('move')).not.toHaveCSS('color', activeColor);
  await page.keyboard.down('Space');
  await checkLocked();
  await page.keyboard.up('Space');
  const verifyMove = async (mark, from, to) => {
    await tool('move').click();
    await expect(tool('move')).toHaveAttribute('aria-pressed', 'true');
    const before = await mark.boundingBox();
    await drag(null, from, to);
    const after = await mark.boundingBox();
    expect(after.x - before.x).toBeCloseTo(48, 0);
    expect(after.y - before.y).toBeCloseTo(32, 0);
    await tool('undo').click();
    expect((await mark.boundingBox()).x).toBeCloseTo(before.x, 0);
  };
  await verifyMove(shape, [0.2, 0.2], [0.3, 0.3]);
  await drag('arrow', [0.8, 0.6], [0.4, 0.4]);
  await verifyMove(arrow, [0.6, 0.5], [0.7, 0.6]);
  await tool('text').click();
  await paper.click({ position: { x: 96, y: 224 } });
  await page.keyboard.insertText('Moki');
  await toggle.click();
  await expect(editor.locator('textarea')).toHaveCount(0);
  await paper.click();
  await expect(text).toHaveText('Moki');
  await toggle.click();
  await expect(editor.locator('textarea')).toHaveValue('Moki');
  await page.keyboard.press('Enter');
  await verifyMove(text, [0.25, 0.75], [0.35, 0.85]);
  await text.dblclick({ force: true });
  await expect(editor.locator('textarea')).toHaveValue('Moki');
  await page.keyboard.press('Escape');
  await tool('undo').click();
  await expect(marks).toHaveCount(2);
  await expect(tab.locator('.tabbar__tab-dot')).toBeVisible();
  await pick(page, '/fixtures/vector.svg');
  await expect(paper).toHaveCount(0);
  await tab.click();
  await expect(marks).toHaveCount(2);
  await tool('undo').click();
  await expect(marks).toHaveCount(1);
  await tool('redo').click();
  await expect(marks).toHaveCount(2);
  await page.keyboard.press('Control+s');
  await expect(overwrite).toBeDisabled();
  await expect.poll(writes).toEqual(['/fixtures/image.png']);
  await expect(tab.locator('.tabbar__tab-dot')).toHaveCount(0);
  const rendered = await page.evaluate(async () => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + window.mediaPng;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixel = (x, y) => ctx.getImageData(x, y, 1, 1).data[3];
    return [image.width, image.height, pixel(48, 64), pixel(288, 160)];
  });
  expect(rendered).toEqual([480, 320, 255, 255]);

  await tool('crop').click();
  await expect(tool('move')).toBeDisabled();
  await expect(editor.locator('.image-tools__grip')).toHaveAttribute('aria-disabled', 'true');
  await expect(tool('move')).toHaveAttribute('aria-pressed', 'false');
  await paper.focus();
  const locked = await paper.boundingBox();
  await page.keyboard.down('Space');
  await drag(null, [0.25, 0.25], [0.75, 0.75]);
  await page.keyboard.up('Space');
  expect(await paper.boundingBox()).toEqual(locked);
  await expect(shape).toHaveAttribute('d', originalPath);
  await editor.locator('[data-tool="confirm"]').click();
  await expect(editor.locator('.image-editor__size')).toHaveText('240 × 160');
  await page.evaluate((external) => { window.mediaPng = external; }, png);
  await overwrite.click();
  await expect(editor.locator('[role=status]')).toContainText(/原图已在外部更改|changed on disk/);
  await expect(overwrite).toBeEnabled();
  expect(await writes()).toEqual(['/fixtures/image.png']);
  expect(await page.evaluate(() => window.mediaPng)).toBe(png);
  await tab.hover();
  await tab.locator('.tabbar__tab-close').click();
  await page.locator('.unsaved-modal__discard').click();
  await expect(tab).toHaveCount(0);
});

test('overwrites local Markdown images in split and visual modes without rewriting the document', async ({ page }) => {
  test.setTimeout(60000);
  const path = '/fixtures/notes.md';
  await mockFiles(page, { [path]: `![First](image.png)\n\n![Second](./image.png)\n\n![Inline](data:image/png;base64,${png})` });
  await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 320;
    window.mediaPng = canvas.toDataURL().split(',')[1];
  });
  await pick(page, path);
  const splitToggle = page.getByRole('button', { name: /Split view|分屏/ });
  await splitToggle.click();
  const split = page.locator('.editor-content__preview-frame .md-preview');
  const visual = page.locator('.milkdown-editor');
  const preview = page.locator('.moki-ui-image-preview-operations');
  const photo = page.locator('.moki-ui-image-preview-img');
  const editor = page.locator('.image-editor');
  const tool = (name) => editor.locator('.image-tools--main [data-tool="' + name + '"]');
  const overwrite = preview.locator('[data-tool="overwrite"]');
  const writes = () => page.evaluate(() => window.mediaCalls
    .filter(({ command }) => command === 'write_binary_file').map(({ path }) => path));
  const checkImages = async (container, width) => {
    for (const name of ['First', 'Second']) {
      await expect(container.getByRole('img', { name })).toHaveJSProperty('naturalWidth', width);
    }
  };
  await checkImages(split, 480);
  await split.getByRole('img', { name: 'First' }).click();
  await expect(overwrite).toBeDisabled();
  await preview.locator('[data-tool="crop"]').click();
  const paper = editor.locator('.image-editor__paper');
  await expect(paper).toBeVisible();
  const { x, y, width, height } = await paper.boundingBox();
  await page.mouse.move(x + width / 4, y + height / 4);
  await page.mouse.down();
  await page.mouse.move(x + width * 0.75, y + height * 0.75, { steps: 4 });
  await page.mouse.up();
  await editor.locator('[data-tool="confirm"]').click();
  await tool('overwrite').click();
  await expect.poll(writes).toEqual(['/fixtures/image.png']);
  await expect(tool('overwrite')).toBeDisabled();
  await checkImages(split, 240);
  await tool('undo').click();
  await expect(paper).toHaveAttribute('data-natural-width', '480');
  await page.keyboard.press('Control+s');
  await expect.poll(writes).toHaveLength(2);
  await checkImages(split, 480);
  await editor.locator('[data-tool="back"]').click();
  await expect(photo).toHaveJSProperty('naturalWidth', 480);
  await page.keyboard.press('Escape');
  await splitToggle.click();
  await page.locator('.footer__mode-toggle').click();
  await checkImages(visual, 480);
  await visual.getByRole('img', { name: 'First' }).click();
  await expect(overwrite).toBeDisabled();
  await preview.locator('.moki-ui-image-preview-operations-operation-rotateRight').click();
  await overwrite.click();
  await expect.poll(writes).toEqual(Array(3).fill('/fixtures/image.png'));
  await checkImages(visual, 320);
  await expect(photo).toHaveJSProperty('naturalWidth', 320);
  await expect(overwrite).toBeDisabled();
  await page.keyboard.press('Escape');
  await visual.getByRole('img', { name: 'Inline' }).click();
  await expect(preview).toBeVisible();
  await expect(overwrite).toHaveCount(0);
  await preview.locator('[data-tool="shape"]').click();
  await expect(tool('save')).toBeVisible();
  await expect(tool('overwrite')).toHaveCount(0);
  expect(await page.evaluate(() => window.mediaSaved)).toBeUndefined();
  await expect(page.locator('[data-tab-id="/fixtures/notes.md"] .tabbar__tab-dot')).toHaveCount(0);
});

test('external replacement updates HTML and Markdown images in Milkdown and in the file tab', async ({ page }) => {
  const path = '/fixtures/README.md';
  await mockFiles(page, { [path]: '<p align="center">\n  <img src="image.png" width="200" alt="Logo" />\n</p>\n\n![Inline](./image.png)' });
  await page.evaluate(() => { window.mediaPng = window.makePng(140); });
  await pick(page, path);
  await page.locator('.footer__mode-toggle').click();
  const visual = page.locator('.milkdown-editor');
  const replace = (width) => page.evaluate((width) => {
    window.mediaPng = window.makePng(width);
    window.mediaEvent('resource-changed', { directory: '/fixtures/', names: ['temp', 'image.png'] });
  }, width);
  await expect(visual.getByRole('img', { name: 'Logo' })).toBeVisible({ timeout: 25000 });
  const widths = () => visual.locator('img[alt="Logo"], img[alt="Inline"]').evaluateAll(images => images.map(img => img.naturalWidth));
  await expect.poll(widths).toEqual([140, 140]);
  await replace(100);
  await expect.poll(widths).toEqual([100, 100]);
  expect(await page.evaluate(async () => {
    const store = (await import('/src/store/useEditorStore.js')).default.getState();
    return !!store.tabs.find(tab => tab.id === store.activeTabId).modified;
  })).toBe(false);
  await pick(page, '/fixtures/image.png');
  const media = page.locator('.media-file-preview');
  await expect(media.getByText('100 × 64')).toBeVisible();
  await replace(140);
  await expect(media.getByText('140 × 64')).toBeVisible();
  await page.locator('[data-tab-id="/fixtures/README.md"]').click();
  await expect.poll(widths).toEqual([140, 140]);
  // A checkout can change the Markdown itself, not only the bytes at the referenced path.
  await page.evaluate(async path => {
    window.otherPng = window.makePng(72);
    window.mediaTextFiles[path] = window.mediaTextFiles[path].replaceAll('image.png', 'before.png');
    const { reconcileFileChange } = await import('/src/services/localFileOperations.js');
    await reconcileFileChange(path);
  }, path);
  await expect.poll(widths).toEqual([72, 72]);
  await page.evaluate(() => {
    window.otherPng = window.makePng(93);
    window.mediaEvent('resource-changed', { directory: '/fixtures', names: ['before.png'] });
  });
  await expect.poll(widths).toEqual([93, 93]);
});
