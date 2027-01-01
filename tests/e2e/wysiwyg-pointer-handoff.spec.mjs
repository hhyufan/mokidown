import { expect, test } from '@playwright/test';

const pixel = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';

/** 使用本地图片固定预览高度，使收起源码后的上下位移都明显超过一个按钮。 */
async function editCover(page, height, next, withScrollRoom = false) {
  const cover = `<p align="center">\n  <img src="${pixel}" style="width:96px;height:${height}px" alt="封面">\n</p>`;
  const paragraphs = withScrollRoom ? Array(22).fill('普通段落') : [];
  const source = [...paragraphs, cover, next, ...paragraphs, '文末'].join('\n\n');
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(source));
  const block = page.locator('.md-preview__html-block').first();
  if (withScrollRoom)
    await block.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await block.hover();
  await block.locator('.md-preview__html-edit').click();
  const input = block.locator('textarea');
  await expect(input).toBeFocused();
  await input.fill(cover.replace('封面', '新封面'));
  return block;
}

/** 只在按下前取一次坐标，松开时不让自动化工具重新定位已被失焦挪动的目标。 */
async function pressControl(page, control) {
  await control.hover();
  const box = await control.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // 按住跨过一次绘制，避免把只延迟一帧的收起误判为点击已稳定。
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

for (const [direction, height] of [
  ['变高', 320],
  ['变矮', 24],
]) {
  test('上方图片预览' + direction + '时一次点击进入下方 HTML 源码', async ({ page }) => {
    const first = await editCover(page, height, '<div>下一块</div>', true);
    const second = page.locator('.md-preview__html-block').nth(1);
    const before = await first.boundingBox();
    await second.hover();
    const target = await second.boundingBox();
    await pressControl(page, second.locator('.md-preview__html-edit'));
    await page.mouse.up();
    await expect(second.locator('textarea')).toBeFocused();
    await expect(second.locator('textarea')).toHaveValue('<div>下一块</div>');
    await expect(first.locator('textarea')).toBeHidden();
    await expect(first.locator('img')).toHaveAttribute('alt', '新封面');
    await expect
      .poll(async () => {
        const after = await first.boundingBox();
        const delta = after.height - before.height;
        return direction === '变高' ? delta : -delta;
      })
      .toBeGreaterThan(60);
    // 上下都有足够的滚动空间时，收起上方编辑区后刚打开的块也应停在原处。
    expect(Math.abs((await second.boundingBox()).y - target.y)).toBeLessThan(2);
  });
}

test('从 HTML 点击正文后在原先指向的字符之间插入', async ({ page }) => {
  const first = await editCover(page, 320, 'abcdefghij');
  const paragraph = page.locator('.milkdown-editor > p').first();
  const point = await paragraph.evaluate((element) => {
    const range = document.createRange();
    range.setStart(element.firstChild, 3);
    range.collapse(true);
    const { left, top, height } = range.getBoundingClientRect();
    return { x: left, y: top + height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  await expect(first.locator('textarea')).toBeHidden();
  await page.keyboard.insertText('X');
  await expect(paragraph).toHaveText('abcXdefghij');
});

test('从 HTML 单击任务框只切换一次', async ({ page }) => {
  const first = await editCover(page, 320, '- [ ] 复核');
  const check = page.getByRole('checkbox');
  await pressControl(page, check);
  await page.mouse.up();
  await expect(first.locator('textarea')).toBeHidden();
  await expect(check).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => window.trial.markdown())).toContain('[x] 复核');
});

test('从 HTML 单击块级公式仍选中该公式', async ({ page }) => {
  const first = await editCover(page, 320, '$$\nx+y\n$$');
  const math = page.locator('[data-type="math_block"]');
  await pressControl(page, math);
  await page.mouse.up();
  await expect(first.locator('textarea')).toBeHidden();
  await expect(math).toHaveClass(/ProseMirror-selectednode/);
});

test('从 HTML 点击表格尺寸按钮可直接打开面板', async ({ page }) => {
  const first = await editCover(page, 320, '| 名称 | 说明 |\n| --- | --- |\n| 当前 | 历史 |');
  await page.locator('th').first().hover();
  await pressControl(page, page.locator('.moki-table__edit'));
  await page.mouse.up();
  await expect(first.locator('textarea')).toBeHidden();
  await expect(page.locator('.ft__table-panel')).toBeVisible();
});

test('从 HTML 点击代码语言按钮可直接展开语言列表', async ({ page }) => {
  const first = await editCover(page, 320, '~~~js\nlet x = 42;\n~~~');
  await pressControl(page, page.locator('.language-button'));
  await page.mouse.up();
  await expect(first.locator('textarea')).toBeHidden();
  await expect(page.locator('.language-picker .list-wrapper')).toBeVisible();
});

test('按下第二个铅笔后拖到其他位置松手，不触发编辑', async ({ page }) => {
  await editCover(page, 24, '<div>下一块</div>');
  const second = page.locator('.md-preview__html-block').nth(1);
  await second.hover();
  await pressControl(page, second.locator('.md-preview__html-edit'));
  await expect(second.locator('textarea')).toBeHidden();
  await page.mouse.move(140, 500, { steps: 10 });
  await page.mouse.up();
  await expect(second.locator('textarea')).toBeHidden();
  await expect(second.locator('.md-preview__html-block-preview')).toHaveText('下一块');
});
