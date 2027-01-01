import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const sample = readFileSync(new URL('../fixtures/wysiwyg/media-edit.md', import.meta.url), 'utf8');
const missing = 'https://images.moki.invalid/missing.png';
const restored = 'https://images.moki.invalid/restored.png';

test.beforeEach(async ({ page }) => {
  await page.route('https://images.moki.invalid/**', (route) => {
    if (route.request().url() === missing) return route.abort('failed');
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="58"><rect width="256" height="58" fill="#4091ff"/></svg>',
    });
  });
});

/** 加载本地 WYSIWYG 测试页面，图片响应由当前浏览器上下文控制。 */
async function openEditor(page, source = sample, readOnly = false) {
  await page.goto(
    `/tests/milkdown-flow-harness.html?${readOnly ? 'readonly&' : ''}content=${encodeURIComponent(source)}`,
  );
  const editor = page.locator('.milkdown-editor');
  await expect(editor).toBeVisible();
  return editor;
}

/** 通过编辑器的实际序列化入口检查源码，避免把视觉状态当成已保存内容。 */
async function markdown(page) {
  return page.evaluate(() => window.trial.markdown());
}

/** 用鼠标打开 HTML 源码面板，修改后通过指定快捷键或完成按钮退出。 */
async function editHtml(page, source, exit) {
  const block = page.locator('.md-preview__html-block').first();
  await block.hover();
  await block.locator('.md-preview__html-edit').click();
  const input = block.locator('textarea');
  await input.fill(source);
  if (exit === '完成') await block.locator('.md-preview__html-done').click();
  else await input.press(exit);
  await expect(input).toBeHidden();
}

for (const exit of ['Control+Enter', 'Control+Shift+Enter', 'Escape', '完成']) {
  test(`HTML 面板通过 ${exit} 退出后可续写，不删除 HTML 或改动相邻标题`, async ({ page }) => {
    const editor = await openEditor(page);
    const next = '<div>修改后的内容</div>';
    const before = await markdown(page);
    const updated = before.replace(/<div[^>]*>.*?<\/div>/, next);
    await editHtml(page, next, exit);
    await expect(editor).toBeFocused();
    expect(await markdown(page)).toBe(updated);
    await page.keyboard.insertText('补写段落');
    const written = exit === 'Control+Shift+Enter' ? `补写段落\n\n${next}` : `${next}\n\n补写段落`;
    expect(await markdown(page)).toBe(updated.replace(next, written));
    await expect(editor.locator('h2')).toHaveText(['预览区', '核对图片', '交接']);
    await page.keyboard.press('Control+z');
    expect(await markdown(page)).toBe(updated);
    await page.keyboard.press('Control+z');
    expect(await markdown(page)).toBe(before);
    await page.keyboard.press('Control+y');
    await page.keyboard.press('Control+y');
    expect(await markdown(page)).toBe(updated.replace(next, written));
  });
}

test('HTML 退出时复用下方普通段落，连续两次面板修改可分别撤销', async ({ page }) => {
  const editor = await openEditor(page, '<div>第一稿</div>\n\n紧随正文');
  await editHtml(page, '<div>第二稿</div>', 'Escape');
  await editHtml(page, '<div>第三稿</div>', '完成');
  await page.keyboard.press('Control+z');
  await expect(editor.locator('.md-preview__html-block-preview')).toHaveText('第二稿');
  await page.keyboard.press('Control+y');
  await expect(editor.locator('.md-preview__html-block-preview')).toHaveText('第三稿');
  await page.keyboard.insertText('新增');
  expect(await markdown(page)).toBe('<div>第三稿</div>\n\n新增紧随正文\n');
});

test('宽 HTML 在窄编辑器内可横向浏览至末端，外层 Markdown 不溢出', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 420 });
  const editor = await openEditor(
    page,
    [
      '## 宽表',
      '<div style="display:flex;width:780px;justify-content:space-between"><b>日期</b><b>文件清单</b></div>',
      '正常段落',
    ].join('\n\n'),
  );
  const preview = editor.locator('.md-preview__html-block-preview');
  await expect(preview).toHaveCSS('overflow-x', 'auto');
  expect(await editor.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await preview.hover();
  await page.mouse.wheel(820, 0);
  await expect
    .poll(() =>
      preview.evaluate(
        (node) =>
          node.lastElementChild.lastElementChild.getBoundingClientRect().right <=
          node.getBoundingClientRect().right + 1,
      ),
    )
    .toBe(true);
});

test('键帽、高亮、上下标支持直接编辑，撤销和重开仍保留成对源码', async ({ page }) => {
  const editor = await openEditor(
    page,
    '按 <kbd>Ctrl</kbd> 查看 <mark>交付清单</mark> 和 H<sub>2</sub>O、x<sup>2</sup>。',
  );
  const before = await markdown(page);
  await expect(editor.locator('kbd.md-preview__kbd')).toHaveText('Ctrl');
  await expect(editor.locator('sub')).toHaveText('2');
  await expect(editor.locator('sup')).toHaveText('2');
  const mark = editor.locator('mark');
  await expect(mark).toHaveText('交付清单');
  await mark.click();
  await page.keyboard.insertText('本次');
  const changed = await markdown(page);
  expect(changed).toContain('<mark>交付本次清单</mark>');
  await expect(mark).toHaveText('交付本次清单');
  await page.keyboard.press('Control+z');
  expect(await markdown(page)).toBe(before);
  await page.keyboard.press('Control+y');
  await openEditor(page, await markdown(page));
  await expect(mark).toHaveText('交付本次清单');
  expect(await markdown(page)).toBe(changed);
});

test('行内标签仅在同一段落内配对，不处理代码内的标记或复制自定义属性', async ({ page }) => {
  const source = [
    '合并 <mark>请**确认**交付</mark> 和 <mark>H<sub>2</sub>O</mark>。',
    '单独 <mark>开始',
    '跨段落</mark>。',
    '属性 <kbd data-note="说明">提示</kbd>。',
    '例子 `<kbd>P</kbd>`。',
  ].join('\n\n');
  const editor = await openEditor(page, source);
  const lines = editor.locator(':scope > p');
  await expect(lines.first().locator('strong mark, mark strong')).toHaveText('确认');
  await expect(lines.first().locator('mark sub, sub mark')).toHaveText('2');
  await expect(lines.nth(1).locator('mark')).toHaveCount(0);
  await expect(lines.nth(2).locator('mark')).toHaveCount(0);
  await expect(lines.nth(3).locator('.md-preview__kbd')).toHaveCount(0);
  await expect(lines.nth(4).locator('code')).toHaveText('<kbd>P</kbd>');
  expect(await markdown(page)).toBe(source + '\n');
});

test('十四种排版标签的文字都可在原处修改和撤销，不生成额外 Markdown 标记', async ({ page }) => {
  const tags = [
    'kbd',
    'mark',
    'sup',
    'sub',
    's',
    'b',
    'i',
    'strong',
    'em',
    'ins',
    'del',
    'u',
    'small',
    'code',
  ];
  const source = tags.map((tag) => `测试 <${tag}>示范</${tag}>通过`).join('\n\n');
  const editor = await openEditor(page, source);
  for (const tag of tags) {
    const label = editor.locator(`p > ${tag}`);
    await expect(label).toHaveText('示范');
    await label.click();
    await page.keyboard.insertText('甲');
    expect(await markdown(page)).toContain(`<${tag}>示甲范</${tag}>`);
    await page.keyboard.press('Control+z');
    expect(await markdown(page)).toBe(source + '\n');
  }
});

test('缺图有可点击的修复入口，换源、撤销、重做不会写入临时错误文案', async ({ page }) => {
  const editor = await openEditor(page);
  const original = await markdown(page);
  const failed = editor.locator('img[data-moki-image-error]');
  await expect(failed).toBeVisible();
  await failed.click();
  const address = page.locator('#milkdown-media-address');
  const text = page.locator('#milkdown-media-text');
  await expect(address).toHaveValue(missing);
  await expect(text).toHaveValue('');
  await text.fill('补发');
  await address.fill(restored);
  await address.press('Enter');
  const fixed = editor.locator('img[alt="补发"]');
  await expect(fixed).toHaveJSProperty('naturalWidth', 256);
  await expect(failed).toHaveCount(0);
  const changed = original.replace(`![](${missing})`, `![补发](${restored})`);
  expect(await markdown(page)).toBe(changed);
  await page.keyboard.press('Control+z');
  await expect(failed).toBeVisible();
  expect(await markdown(page)).toBe(original);
  await page.keyboard.press('Control+y');
  await expect(fixed).toHaveJSProperty('naturalWidth', 256);
  await openEditor(page, await markdown(page));
  expect(await markdown(page)).toBe(changed);
  await expect(fixed).toHaveJSProperty('naturalWidth', 256);
});

test('空图源左键可直接补充，窄栏工具不会挤压说明和地址', async ({ page }) => {
  await page.setViewportSize({ width: 306, height: 468 });
  const editor = await openEditor(page, '插入 ![附图]() 完成');
  await editor.locator('.moki-image-empty').click();
  const address = page.locator('#milkdown-media-address');
  const text = page.locator('#milkdown-media-text');
  await expect(text).toHaveValue('附图');
  const first = await text.boundingBox();
  const second = await address.boundingBox();
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
  expect(first.width).toBeGreaterThan(165);
  expect(second.width).toBeGreaterThan(165);
  expect(await editor.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await address.fill(restored);
  await address.press('Enter');
  await expect(editor.locator('img[alt="附图"]')).toHaveJSProperty('naturalWidth', 256);
  expect(await markdown(page)).toContain(`![附图](${restored})`);
});

test('只读模式保留缺图提示但不能改源或打开 HTML 编辑面板', async ({ page }) => {
  const editor = await openEditor(page, sample, true);
  const before = await markdown(page);
  await expect(editor.locator('.md-preview__html-edit')).toBeHidden();
  await editor.locator('img[data-moki-image-error]').click();
  await expect(page.locator('.milkdown-media-tools')).toHaveCount(0);
  expect(await markdown(page)).toBe(before);
});

test('一次粘贴两张不同的 PNG，撤销、重做和重开保持顺序及文件名', async ({ page }) => {
  const editor = await openEditor(page, '待插图\n\n留作校验');
  await page.evaluate(() => window.trial.selectTextblock(0, 'end'));
  await page.keyboard.press('Enter');
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 28;
    canvas.height = 18;
    const context = canvas.getContext('2d');
    const data = new DataTransfer();
    for (const [name, color] of [
      ['冷色.png', '#4091ff'],
      ['暖色.png', '#ed8a4c'],
    ]) {
      context.fillStyle = color;
      context.fillRect(0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      data.items.add(new File([blob], name, { type: 'image/png' }));
    }
    document.querySelector('.milkdown-editor').dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  const images = editor.locator('img[src]');
  await expect(images).toHaveCount(2);
  const pasted = await markdown(page);
  expect(pasted).toMatch(
    /!\[冷色\.png\]\(data:image\/png;base64,.+\)\n\n!\[暖色\.png\]\(data:image\/png;base64,/,
  );
  await page.keyboard.press('Control+z');
  await expect(images).toHaveCount(0);
  await page.keyboard.press('Control+y');
  await openEditor(page, await markdown(page));
  await expect(images).toHaveCount(2);
  await expect(images.first()).toHaveAttribute('alt', '冷色.png');
  await expect(images.last()).toHaveAttribute('alt', '暖色.png');
  expect(await markdown(page)).toBe(pasted);
});
