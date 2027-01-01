import { test, expect } from '@playwright/test';
import { expectLinkLine } from './linkLine.mjs';

/**
 * 大纲跳转的回归。
 *
 * 用户实际踩到的场景是「含链接的无序列表」：
 *   * [功能文档](docs/Function/README.md) · [语言服务](docs/语言服务.md)
 * 它同时暴露了两个问题：
 *   1. 大纲文本若保留 URL（`功能文档(docs/...)`），就与渲染出的文本
 *      （`功能文档 · 语言服务`）对不上，前缀匹配失败；
 *   2. 匹配失败后回退到编辑器节点查找，而那里把柯里化的 findChildren
 *      当成两参函数调用，拿到的是函数而非数组，`.find` 直接抛 TypeError。
 *
 * 注意 Milkdown 是懒加载的：必须等编辑器挂载后再点大纲，
 * 否则 handler 里 wrapperRef/editorRef 还是空的，跳转会被静默忽略。
 */
async function openOutlineDocument(page) {
  await page.evaluate(async () => {
    const text = [
      '# Title',
      '',
      ...Array.from({ length: 30 }, (_, i) => `- item ${i}`),
      '',
      '* [功能文档](docs/Function/README.md) · [语言服务](docs/语言服务.md)',
      '',
      '## Tail heading',
      '',
    ].join('\n');
    const { default: store } = await import('/src/store/useEditorStore.js');
    store.getState().openFile({ path: '/outline.md', name: 'outline.md', content: text });
    store.getState().setViewMode('preview');
    store.getState().setSidebarView('outline');
  });
  await expect(page.locator('.outline__item--heading', { hasText: 'Title' })).toBeVisible({ timeout: 20000 });
  await expect(page.locator('.md-preview--milkdown')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(600);
}

/** 逐行比对跳转底线和文本节点的真实宽度，容器留白不算标题内容。 */
async function expectTextWidth(page, selector) {
  const target = page.locator(selector + '.markdown-jump-target');
  await expect(target).toBeVisible();
  await expect.poll(() => target.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const rows = new Map();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim() || node.parentElement.closest('button')) continue;
      range.selectNodeContents(node);
      for (const { top, left, right } of range.getClientRects()) {
        const row = rows.get(top) ?? { left, right };
        rows.set(top, { left: Math.min(row.left, left), right: Math.max(row.right, right) });
      }
    }
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const widths = style.backgroundSize.split(',').map((size) => parseFloat(size));
    const starts = style.backgroundPositionX.split(',').map((pos) => parseFloat(pos));
    return rows.size > 0 && rows.size === widths.length && Array.from(rows.values()).every(
      ({ left, right }, i) => Math.abs(widths[i] - (right - left)) < 1 &&
        Math.abs(starts[i] - (left - box.left)) < 1,
    );
  })).toBe(true);
}

/** 读取当前编辑器滚动位置以验证大纲跳转。 */
async function scrollTop(page) {
  return page.evaluate(() => document.querySelector('.md-preview--milkdown')?.scrollTop ?? -1);
}

test('outline jumps to a linked list item without throwing', async ({ page }) => {
  test.setTimeout(60000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await openOutlineDocument(page);

  // 大纲标签里不应残留 URL。
  const linked = page.locator('.outline__item--list-unordered', { hasText: '功能文档' });
  await expect(linked).toBeVisible({ timeout: 15000 });
  await expect(linked).toContainText('功能文档 · 语言服务');
  await expect(linked).not.toContainText('docs/');
  await linked.hover();
  await expect(linked).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expectLinkLine(linked.locator('.outline__label'), true);
  await page.mouse.move(0, 0);
  await expectLinkLine(linked.locator('.outline__label'), false);

  expect(await scrollTop(page)).toBe(0);
  await linked.click();
  await expectTextWidth(page, 'p');
  await page.waitForTimeout(1000);

  // 不再崩溃，而且真的滚过去了。
  expect(errors).toEqual([]);
  expect(await scrollTop(page)).toBeGreaterThan(0);
});

test('outline jumps to a plain list item', async ({ page }) => {
  test.setTimeout(60000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await openOutlineDocument(page);

  await page.locator('.outline__item--list-unordered', { hasText: 'item 25' }).click();
  await page.waitForTimeout(1000);

  expect(errors).toEqual([]);
  expect(await scrollTop(page)).toBeGreaterThan(0);
});

test('outline still jumps to headings', async ({ page }) => {
  test.setTimeout(60000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await openOutlineDocument(page);

  await page.locator('.outline__item--heading', { hasText: 'Tail heading' }).click();
  await expectTextWidth(page, 'h2');
  await expect(page.locator('h2.markdown-jump-target')).toHaveCount(0, { timeout: 1500 });
  await page.locator('.outline__item--heading', { hasText: 'Title' }).click();
  await expectTextWidth(page, 'h1');
  await page.locator('.outline__item--heading', { hasText: 'Tail heading' }).click();
  await page.waitForTimeout(1000);

  expect(errors).toEqual([]);
  expect(await scrollTop(page)).toBeGreaterThan(0);
});

for (const html of [true, false]) {
  test((html ? 'HTML' : 'Markdown') + ' 居中一级标题在大纲定位全程保持原位置和行高', async ({ page }) => {
    await page.goto('/');
    await page.locator('.editor-content__welcome').waitFor();
    await page.evaluate(async (html) => {
      const { default: store } = await import('/src/store/useEditorStore.js');
      const title = html ? '<h1 align="center">MokiDown</h1>' : '# MokiDown';
      const content = '<p align="center">Demo</p>\n\n' + title + '\n\n短描述\n\n## 细节\n\n内容';
      store.getState().openFile({ path: '/position.md', name: 'position.md', content });
      store.getState().setViewMode('preview');
      store.getState().setSidebarView('outline');
    }, html);
    const title = page.locator('.md-preview--milkdown h1');
    await expect(title).toBeVisible({ timeout: 20000 });
    if (html) {
      await expect(page.locator('.md-preview__html-block-preview h1[align="center"]')).toHaveCount(1);
    }
    const target = page.locator('.outline__item--heading', { hasText: 'MokiDown' });
    await target.hover();
    await title.evaluate(async (node) => {
      await document.fonts.ready;
      const pane = node.closest('.md-preview');
      const range = document.createRange();
      const text = [...node.childNodes].find((n) => n.nodeType === Node.TEXT_NODE);
      range.selectNodeContents(text);
      const samples = window.titlePositions = [];
      /** 只比较文档内的位置，允许正常跳转改变视口。 */
      function sample() {
        const box = range.getBoundingClientRect();
        const article = pane.getBoundingClientRect();
        const bounds = node.getBoundingClientRect();
        samples.push([box.x - article.x + pane.scrollLeft, box.y - article.y + pane.scrollTop,
          box.width, box.height, bounds.width, bounds.height, pane.scrollWidth, pane.scrollHeight,
          getComputedStyle(node).position, getComputedStyle(node, '::after').content]);
        if (!window.stopSampling) requestAnimationFrame(sample);
      }
      sample();
    });
    await target.click();
    await expectTextWidth(page, 'h1');
    await expect(page.locator('h1.markdown-jump-target')).toHaveCount(0, { timeout: 1500 });
    const positions = await page.evaluate(() => {
      window.stopSampling = true;
      return [...new Set(window.titlePositions.map((row) => JSON.stringify(row)))];
    });
    expect(positions).toHaveLength(1);
  });
}

test('a jump whose target is absent from the DOM falls back without throwing', async ({ page }) => {
  test.setTimeout(60000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await openOutlineDocument(page);

  // 直接派发一个 DOM 中匹配不到的目标，强制走编辑器节点查找这条回退路径。
  // 这正是柯里化 bug 的爆点：修复前 findChildren 返回函数，`.find` 必然抛 TypeError。
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('outline:jump', {
      detail: { line: 9999, text: 'nowhere-in-this-document', type: 'list-unordered' },
    }));
  });
  await page.waitForTimeout(600);

  expect(errors).toEqual([]);
});
