import { test, expect } from '@playwright/test';

const picture =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI4MCIgaGVpZ2h0PSI0MCI+PHJlY3Qgd2lkdGg9IjgwIiBoZWlnaHQ9IjQwIiBmaWxsPSJza3libHVlIi8+PC9zdmc+';
/** 打开带媒体节点的即时渲染文档。 */
async function open(page, content = '') {
  await page.goto(`/tests/milkdown-flow-harness.html?content=${encodeURIComponent(content)}`);
  await expect(page.locator('.milkdown-editor')).toBeVisible();
}
/** 找到媒体属性编辑表单。 */
const form = (page) => page.locator('.milkdown-media-form');
/** 定位媒体地址输入框。 */
const address = (page) => page.locator('#milkdown-media-address');
/** 定位媒体说明文字输入框。 */
const label = (page) => page.locator('#milkdown-media-text');
/** 提交正在编辑的媒体地址。 */
const submit = (page) => address(page).press('Enter');
const editDescription = /Edit image description|修改图片说明/;
const editSource = /Edit image source|修改图源/;

/** 接管浏览器剪贴板以记录复制类型与内容。 */
async function captureCopies(page) {
  await page.addInitScript(() => {
    window.copies = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        /** 提取复制的 PNG 或其他媒体表示。 */
        async write([item]) {
          if (item.types.includes('image/png')) {
            const blob = await item.getType('image/png');
            window.copies.push(blob.size ? blob.type : 'empty');
          } else {
            window.copies.push(await (await item.getType('text/plain')).text());
          }
        },
        /** 记录写入剪贴板的文本以验证复制内容。 */
        async writeText(text) { window.copies.push(text); },
      },
    });
  });
}

test('Mermaid preview uses one copy action for PNG, SVG and the embedded link', async ({ page }) => {
  await captureCopies(page);
  await page.setViewportSize({ width: 500, height: 720 });
  await open(page, '```mermaid\nflowchart LR\n A[Open] --> B[Save]\n```\n');
  await page.locator('.md-preview__mermaid[role="button"] > svg').first().click();
  const tools = page.locator('.moki-ui-image-preview-operations');
  const menu = page.locator('.moki-ui-image-preview-menu [role="menu"]');
  const arrow = tools.locator('button[aria-haspopup="menu"]');
  const primary = tools.locator('.moki-ui-image-preview-split > button:first-child');
  /** 取得已记录的剪贴板条目。 */
  const copies = () => page.evaluate(() => window.copies);
  await expect(tools.getByRole('button', { name: /复制 SVG|Copy SVG/ })).toHaveCount(0);
  await primary.click();
  await expect.poll(copies).toEqual(['image/png']);
  await arrow.click();
  const selected = menu.getByRole('menuitemradio', { checked: true });
  await expect(selected).toHaveText(/^(图片|Image)$/i);
  await expect(selected).toBeFocused();
  const box = await menu.boundingBox();
  expect(box.y + box.height).toBeLessThan((await tools.boundingBox()).y);
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitemradio', { name: 'SVG' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(primary).toHaveAccessibleName(/复制 SVG|Copy SVG/);
  /** 核对 SVG 文件图标使用统一外观。 */
  const checkSvgIcon = async (button) => {
    const icon = button.locator('[aria-hidden][style*="mask"]');
    await expect(icon).toHaveCSS('mask-image', /\/svg\.svg/);
    // 动画中的前景色会逐帧变化，按钮和图标需在同一帧取样。
    await expect.poll(() => icon.evaluate((node) =>
      getComputedStyle(node).backgroundColor === getComputedStyle(node.closest('button, [role="menuitemradio"]')).color,
    )).toBe(true);
  };
  await checkSvgIcon(primary);
  expect(await copies()).toEqual(['image/png']);
  await page.keyboard.press('Control+c');
  await expect.poll(copies).toEqual(['image/png', expect.stringContaining('<svg')]);
  await arrow.click();
  await expect(selected).toHaveText('SVG');
  await checkSvgIcon(selected);
  await expect(selected).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(arrow).toBeFocused();
  await arrow.click();
  await menu.getByRole('menuitemradio', { name: /图片链接|Image link/i }).click();
  await primary.click();
  const link = await page.locator('.moki-ui-image-preview-img').getAttribute('src');
  expect(link).toMatch(/^data:image\/svg\+xml/);
  await expect.poll(copies).toEqual(['image/png', expect.stringContaining('<svg'), link]);
  await arrow.click();
  await expect(selected).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu).toBeHidden();
  await expect(tools.getByRole('button', { name: /保存 SVG|Save SVG/ })).toBeFocused();
});

test('Mermaid distinguishes inline drag from click and allows horizontal pan at fit', async ({ page }) => {
  await page.setViewportSize({ width: 680, height: 600 });
  const wide = Array.from({ length: 11 }, (_, i) => `n${i}[example${i}]`).join(' --> ');
  await open(page, ['```mermaid', 'flowchart LR', wide, '```', ''].join('\n'));
  const chart = page.locator('.md-preview__mermaid[role="button"]');
  const image = page.locator('.moki-ui-image-preview-img');
  await expect(chart.locator(':scope > svg')).toBeVisible();
  /** 在媒体预览中模拟水平平移。 */
  const pan = async (target, distance) => {
    const { x, y, width, height } = await target.boundingBox();
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 + distance, y + height / 2, { steps: 6 });
    await page.mouse.up();
  };

  await chart.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node.querySelector('text'));
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await chart.click();
  await expect(image).toBeVisible();
  await image.evaluate((node) => node.decode());
  expect(await image.evaluate((node) => node.clientWidth === node.parentElement.clientWidth)).toBe(true);
  const original = await image.boundingBox();
  await pan(image, 52);
  await expect.poll(async () => (await image.boundingBox()).x).toBeCloseTo(original.x + 52, 1);
  await page.mouse.wheel(30, 0);
  await expect.poll(async () => (await image.boundingBox()).x).toBeCloseTo(original.x + 22, 1);
  expect((await image.boundingBox()).width).toBeCloseTo(original.width, 1);
  await page.keyboard.press('Escape');
  await expect(image).toBeHidden();

  const panel = page.locator('.milkdown-code-block .preview-panel');
  const { height } = await panel.boundingBox();
  await panel.click({ position: { x: 7, y: height - 7 } });
  await expect(image).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(image).toBeHidden();
  await chart.evaluate((node) => {
    node.style.setProperty('--mermaid-zoom', '1.5');
    node.scrollLeft = 0;
  });
  await pan(chart, -58);
  await expect.poll(() => chart.evaluate((node) => node.scrollLeft)).toBeGreaterThan(40);
  await expect(image).toBeHidden();
  await chart.click();
  await expect(image).toBeVisible();
});

test('image preview copies the original reference, never its temporary display URL', async ({ page }) => {
  await captureCopies(page);
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__ = {
      /** 处理该用例的宿主命令，以测试数据替代真实桌面服务。 */
      invoke: async (command) => command === 'read_binary_file'
        ? {
            content_base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZs0AAAAASUVORK5CYII=',
            mime_type: 'image/png',
          }
        : null,
    };
  });
  await open(page, '![local](C:/images/photo.png)\n');
  const thumbnail = page.locator('.milkdown-editor img[alt="local"]');
  await expect(thumbnail).toHaveAttribute('src', /^blob:/);
  await thumbnail.click();
  const tools = page.locator('.moki-ui-image-preview-operations');
  await tools.locator('button[aria-haspopup="menu"]').click();
  await expect(page.getByRole('menuitemradio')).toHaveCount(2);
  await page.getByRole('menuitemradio', { name: /图片链接|Image link/i }).click();
  await page.keyboard.press('Control+c');
  await expect.poll(() => page.evaluate(() => window.copies)).toEqual(['C:/images/photo.png']);
});

test('SVG images keep their markup when the clipboard only supports plain text', async ({ page }) => {
  await captureCopies(page);
  await page.addInitScript(() => { delete navigator.clipboard.write; });
  await open(page, `![vector](${picture})\n`);
  await page.locator('.milkdown-editor img[alt="vector"]').click();
  const tools = page.locator('.moki-ui-image-preview-operations');
  await tools.locator('button[aria-haspopup="menu"]').click();
  await page.getByRole('menuitemradio', { name: 'SVG' }).click();
  await tools.getByRole('button', { name: /复制 SVG|Copy SVG/ }).click();
  const markup = Buffer.from(picture.split(',')[1], 'base64').toString();
  await expect.poll(() => page.evaluate(() => window.copies)).toEqual([markup]);
});

test('a Base64 image supports click preview and a right-to-left image-only selection', async ({ page }) => {
  await open(page, `上文\n\n![image.png](${picture})\n\n下文\n`);
  const image = page.locator('.milkdown-editor img[alt="image.png"]');
  await image.hover();
  await expect(page.locator('.moki-ui-image-overlay .moki-ui-image-mask-info')).toHaveText(/预览|Preview/);
  await image.click();
  const preview = page.locator('.editor-image-preview-host .moki-ui-image-preview');
  await expect(preview).toBeVisible();
  await expect(preview).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(preview).not.toHaveAttribute('data-moki-popup-surface');
  await expect(page.locator('.moki-ui-image-preview-mask')).toHaveCSS('background-color', 'rgba(8, 12, 23, 0.54)');
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();
  const { x, y, width, height } = await image.boundingBox();
  await page.mouse.move(x + width + 8, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 2, y + height / 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.trial.state().selection.type)).toBe('node');
  await expect(preview).toBeHidden();
});

test('local image resolution keeps the same canvas and transparent backdrop on every frame', async ({ page }) => {
  await page.addInitScript((data) => {
    window.__TAURI_INTERNALS__ = {
      /** 处理该用例的宿主命令，以测试数据替代真实桌面服务。 */
      invoke: async (command) => {
        if (command !== 'read_binary_file') return null;
        if (window.waitForPreview) await new Promise((resolve) => { window.resolveLocalImage = resolve; });
        return { content_base64: data.split(',')[1], mime_type: 'image/svg+xml' };
      },
    };
  }, picture);
  const content = '上文\n\n![image.png](C:/images/example.svg)\n\n下文';
  await page.goto('/tests/milkdown-flow-harness.html?wallpaper&content=' + encodeURIComponent(content));
  const thumbnail = page.locator('.milkdown-editor img[alt="image.png"]');
  await expect(thumbnail).toHaveAttribute('src', /^blob:/);
  await thumbnail.evaluate(async (img) => {
    await img.decode();
    window.waitForPreview = true;
    window.framesWithPreview = [];
    /** 记录媒体节点位置随交互发生的变化。 */
    const watch = () => {
      const dialog = document.querySelector('.moki-ui-image-preview');
      if (dialog) {
        const stage = dialog.querySelector('.moki-ui-image-preview-stage');
        window.firstStage ??= stage;
        const style = getComputedStyle(dialog);
        window.framesWithPreview.push({
          sameStage: stage === window.firstStage,
          transparent: style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.backgroundImage === 'none',
          visible: !!stage && getComputedStyle(stage).opacity === '1',
        });
      }
      window.nextFrame = requestAnimationFrame(watch);
    };
    watch();
  });
  await thumbnail.click();
  await page.waitForFunction(() => window.resolveLocalImage && window.framesWithPreview.length > 2, null, { timeout: 5000 });
  const img = page.locator('.moki-ui-image-preview-img');
  const initial = await img.getAttribute('src');
  await page.locator('.moki-ui-image-preview-operations-operation-zoomOut').click();
  await page.evaluate(() => window.resolveLocalImage());
  await expect(img).not.toHaveAttribute('src', initial);
  await expect(img).toHaveCSS('transform', 'matrix(0.7, 0, 0, 0.7, 0, 0)');
  const frames = await page.evaluate(() => {
    cancelAnimationFrame(window.nextFrame);
    return window.framesWithPreview;
  });
  expect(frames.length).toBeGreaterThan(2);
  expect(frames.every((f) => f.sameStage && f.transparent && f.visible)).toBe(true);
});

test('task-list drag selection spans inline code on either side', async ({ page }) => {
  await open(page, '- [x] First `$$` last\n- [ ] Next task\n');
  const task = page.locator('.milkdown-editor li[data-task-state]').first();
  const [start, end] = await task.evaluate((element) => {
    const paragraph = element.querySelector('p');
    /** 从文本偏移构造光标边缘的测量范围。 */
    const edge = (node, offset) => {
      const range = document.createRange();
      range.setStart(node, offset);
      range.collapse(true);
      const box = range.getBoundingClientRect();
      return { x: box.x, y: box.y + box.height / 2 };
    };
    const first = [...paragraph.childNodes].find((node) => node.textContent.includes('First'));
    const last = [...paragraph.childNodes].find((node) => node.textContent.includes('last'));
    return [edge(first, 0), edge(last, last.length)];
  });
  for (const [from, to] of [[start, end], [end, start]]) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 14 });
    await page.mouse.up();
    await expect.poll(() => page.evaluate(() => document.getSelection().toString()))
      .toBe('First $$ last');
    await expect(page.locator('.md-preview__selection-code-edge')).toHaveCount(2);
  }
});

test('toolbar link uses an inline form; cancel leaves bytes unchanged; apply renders a real link and supports undo', async ({
  page,
}) => {
  await open(page, '正文\n');
  await page.evaluate(() => {
    window.trial.selectTextblock(0, 'end');
    window.trial.toolbar('link');
  });
  await expect(form(page)).toBeVisible();
  await expect(page.locator('.moki-ui-modal')).toHaveCount(0);
  await expect(address(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(form(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.trial.markdown())).toBe('正文\n');
  await page.keyboard.press('Control+k');
  await address(page).fill('https://example.com');
  await label(page).fill('项目主页');
  await submit(page);
  await expect(page.locator('.milkdown-editor a')).toHaveText('项目主页');
  await expect(page.locator('.milkdown-editor a')).toHaveAttribute('href', 'https://example.com');
  expect(await page.evaluate(() => window.trial.markdown())).toContain(
    '[项目主页](https://example.com)',
  );
  await page.keyboard.press('Control+z');
  await expect(page.locator('.milkdown-editor a')).toHaveCount(0);
});

test('handwritten links edit destination without losing inline formatting; unlink keeps the text', async ({
  page,
}) => {
  await open(page, '[**项目**主页](https://old.example)\n');
  const links = page.locator('.milkdown-editor a');
  const link = links.first();
  await link.click({ button: 'right' });
  await address(page).fill('./notes.md');
  await submit(page);
  await expect(link).toHaveAttribute('href', './notes.md');
  await expect(page.locator('.milkdown-editor strong')).toHaveText('项目');
  await link.click({ button: 'right' });
  await label(page).fill('新名称');
  await submit(page);
  await expect(link).toHaveText('新名称');
  await link.click({ button: 'right' });
  await page.locator('.milkdown-media-tools button:not([hidden])').last().click();
  await expect(links).toHaveCount(0);
  await expect(page.locator('.milkdown-editor')).toContainText('新名称');
});

test('inserting images requires an address, supplies alt, previews through MokiDown UI and can be replaced inline', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => window.trial.toolbar('image'));
  await submit(page);
  await expect(form(page).locator('[role=alert]')).toBeVisible();
  await expect(page.locator('.milkdown-editor > p > img[src]')).toHaveCount(0);
  await address(page).fill(picture);
  await submit(page);
  const image = page.locator('.milkdown-editor > p > img[src]');
  await expect(image).toHaveAttribute('alt', /.+/);
  await image.click();
  await expect(page.locator('.editor-image-preview-host .moki-ui-image-preview')).toBeVisible();
  const editorBounds = await page.locator('.md-preview--milkdown').boundingBox();
  const previewBounds = await page.locator('.editor-image-preview-host .moki-ui-image-preview-wrap').boundingBox();
  const previewImage = await page.locator('.editor-image-preview-host .moki-ui-image-preview-img').boundingBox();
  expect(previewImage.x + previewImage.width / 2).toBeCloseTo(previewBounds.x + previewBounds.width / 2, 0);
  expect(previewImage.y + previewImage.height / 2).toBeCloseTo(previewBounds.y + previewBounds.height / 2, 0);
  for (const edge of ['x', 'y', 'width', 'height']) {
    expect(previewBounds[edge]).toBeCloseTo(editorBounds[edge], 0);
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('.moki-ui-image-preview')).not.toBeVisible();
  await image.click({ button: 'right' });
  await address(page).fill('https://example.com/holiday-photo.png');
  await label(page).fill('');
  await submit(page);
  await expect(image).toHaveAttribute('alt', 'holiday photo');
  await expect(image).toHaveAttribute('src', 'https://example.com/holiday-photo.png');
  await page.keyboard.press('Control+z');
  await expect(image).toHaveAttribute('src', picture);
});

test('handwritten empty image has a visible editable placeholder', async ({ page }) => {
  await open(page, '![说明]()\n');
  await page.locator('.moki-image-empty').click({ button: 'right' });
  await expect(form(page)).toBeVisible();
  await address(page).fill(picture);
  await submit(page);
  const image = page.locator('.milkdown-editor img[src]');
  await expect(image).toHaveAttribute('src', picture);
  await expect(image).toHaveAttribute('alt', '说明');
});

test('read only images preview but expose no editing controls', async ({ page }) => {
  await page.goto(
    `/tests/milkdown-flow-harness.html?readonly&content=${encodeURIComponent(`![图](${picture})\n`)}`,
  );
  const image = page.locator('.milkdown-editor img[src]');
  await image.hover();
  await expect(page.locator('.milkdown-media-tools')).toHaveCount(0);
  await image.click();
  await expect(page.locator('.moki-ui-image-preview')).toBeVisible();
  await expect(page.getByRole('button', { name: editSource })).toHaveCount(0);
  await expect(page.getByRole('button', { name: editDescription })).toHaveCount(0);
});

test('hover never opens editing; right click opens a pinned toolbar; preview edits alt and source in place', async ({
  page,
}) => {
  await open(page, `![原说明](${picture})\n\n[链接](https://example.com)\n`);
  const image = page.locator('.milkdown-editor img[src]');
  await image.hover();
  await expect(form(page)).toHaveCount(0);
  await page.locator('.milkdown-editor a').hover();
  await expect(form(page)).toHaveCount(0);
  await image.click({ button: 'right' });
  await expect(form(page)).toBeVisible();
  await expect(page.locator('.monaco-context-menu')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await image.click();
  const tools = page.locator('.moki-ui-image-preview-extra');
  await expect(tools).toBeVisible();
  await tools.getByRole('button', { name: editDescription }).click();
  await tools.locator('input').fill('新的说明');
  await tools.locator('input').press('Enter');
  await expect(image).toHaveAttribute('alt', '新的说明');
  await expect(page.locator('.moki-ui-image-preview')).toBeVisible();
  await tools.getByRole('button', { name: editSource }).click();
  const replacement = picture + '#replacement';
  await tools.locator('input').fill(replacement);
  await tools.locator('input').press('Enter');
  await expect(image).toHaveAttribute('src', replacement);
  await expect(page.locator('.moki-ui-image-preview-img')).toHaveAttribute('src', replacement);
  const native = await page
    .locator('.moki-ui-image-preview-operations-operation')
    .first()
    .boundingBox();
  const added = await tools.locator('button').first().boundingBox();
  expect(Math.abs(native.y + native.height / 2 - added.y - added.height / 2)).toBeLessThan(3);
  await page.mouse.move(12, 12);
  await page.screenshot({ path: 'test-results/milkdown-preview-toolbar.png', animations: 'disabled' });
  await page.keyboard.press('Escape');
});

test('preview source input opens the native image picker and refreshes the image', async ({
  page,
}) => {
  await open(page, `![说明](${picture})\n`);
  await page.evaluate((base64) => {
    window.mediaCalls = [];
    window.__TAURI_INTERNALS__ = {
      /** 处理该用例的宿主命令，以测试数据替代真实桌面服务。 */
      invoke: async (command, args) => {
        window.mediaCalls.push({ command, args });
        if (command === 'plugin:dialog|open') return 'C:/images/picked.svg';
        if (command === 'read_binary_file')
          return { content_base64: base64, mime_type: 'image/svg+xml' };
        return null;
      },
    };
  }, picture.split(',')[1]);
  const image = page.locator('.milkdown-editor img[src]');
  await image.click();
  const tools = page.locator('.moki-ui-image-preview-extra');
  await tools.getByRole('button', { name: editSource }).click();
  const editor = page.locator('.milkdown-media-preview-editor');
  await expect(editor.locator('input')).toBeVisible();
  await editor.locator('button').first().click();
  await expect
    .poll(() => page.evaluate(() => window.trial.markdown()))
    .toContain('C:/images/picked.svg');
  await expect(page.locator('.moki-ui-image-preview-img')).toHaveAttribute('src', /^blob:/);
  expect(
    await page.evaluate(() =>
      window.mediaCalls.some(
        (call) =>
          call.command === 'plugin:dialog|open' &&
          call.args.options.filters[0].extensions.includes('png'),
      ),
    ),
  ).toBe(true);
});

test('tools reserve space above content and survive moving slowly from a link to its input', async ({
  page,
}) => {
  await open(page, '前面正文\n\n[项目主页](https://example.com)\n\n后面正文\n');
  const link = page.locator('.milkdown-editor a');
  await link.click({ button: 'right' });
  const tools = page.locator('.milkdown-media-tools');
  await expect(tools).toBeVisible();
  const toolBox = await tools.boundingBox();
  const linkBox = await link.boundingBox();
  expect(toolBox.y + toolBox.height).toBeLessThanOrEqual(linkBox.y);
  const edit = address(page);
  const box = await edit.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 25 });
  // Wait beyond the hide delay to catch the original disappearing-hover bug.
  await page.waitForTimeout(450);
  await expect(edit).toBeVisible();
  await edit.click();
  await expect(form(page)).toBeVisible();
  await expect(address(page)).toBeFocused();
  await page.screenshot({ path: 'test-results/milkdown-link-inline.png' });
  await page.keyboard.press('Escape');
  await expect(page.locator('.milkdown-editor > p').last()).toHaveText('后面正文');
});
