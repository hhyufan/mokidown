import { expect, test } from '@playwright/test';

test.setTimeout(60000);

/** 获取当前 Mermaid 源码编辑器。 */
async function sourceEditor(page, name, content) {
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(async ({ name, content }) => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    store.getState().openFile({ path: '/' + name, name, content });
    store.getState().setViewMode('edit');
  }, { name, content });
  const input = page.locator('.monaco-editor textarea').first();
  await input.focus();
  await page.keyboard.press('Control+End');
  return page.locator('.view-lines');
}

test('Monaco isolates diagrams in Markdown and inserts only the local branch', async ({ page }) => {
  const lines = await sourceEditor(page, 'two.md', [
    '# 中文笔记', '```mermaid', 'gitGraph', 'branch remote', '```',
    '~~~mermaid', 'gitGraph', 'branch local', 'checkout', '~~~',
  ].join('\r\n'));
  await expect(lines.locator('.mermaid-token-keyword').filter({ hasText: 'gitGraph' })).toHaveCount(2);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await page.keyboard.type(' ');
  const list = page.locator('.suggest-widget.visible');
  await expect(list).toContainText('local');
  await expect(list).not.toContainText('remote');
  await page.keyboard.type('lo');
  await expect(lines).toContainText('checkout lo');
  const selected = list.locator('.monaco-list-row.focused');
  await expect(selected).toContainText('local');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Space');
  await expect(selected).toContainText('local');
  await page.keyboard.press('Enter');
  await expect(lines).toContainText('checkout local');
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Control+Space');
  await expect(list).not.toContainText('gitGraph');
});

test('standalone Mermaid files provide participant suggestions after an arrow', async ({ page }) => {
  const lines = await sourceEditor(page, 'sequence.mmd', 'sequenceDiagram\nparticipant Alice\nparticipant Bob\nAlice');
  await expect(lines.locator('.mermaid-token-keyword').first()).toHaveText('sequenceDiagram');
  await page.keyboard.type('->>');
  await expect(page.locator('.suggest-widget.visible')).toContainText('Bob');
  await page.keyboard.type('B');
  await expect(page.locator('.suggest-widget.visible .monaco-list-row.focused')).toContainText('Bob');
  await page.keyboard.press('Tab');
  await expect(lines).toContainText('Alice->>Bob');
});

test('Milkdown highlights the source and keeps completion navigation inside the block', async ({ page }) => {
  const doc = '```mermaid\nflowchart LR\nA[开始] --> B[结束]\nB\n```\n\nOutside';
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(doc));
  const block = page.locator('.milkdown-code-block');
  await block.hover();
  const input = block.locator('.cm-content');
  await block.locator('.preview-toggle-button').click();
  await expect(input).toBeVisible();
  await expect(input.locator('.mermaid-token-keyword')).toHaveText('flowchart');
  await input.locator('.cm-line').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' --> ');
  await expect(input.locator('.cm-line').last()).toHaveText('B --> ');
  const list = page.locator('.cm-tooltip-autocomplete');
  await expect(list).toContainText('A');
  await expect(list).toContainText('B');
  await page.keyboard.press('ArrowDown');
  await expect(input).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Space');
  await expect(list).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(input.locator('.cm-line').last()).toHaveText('B --> A');
  await expect(list).not.toBeVisible();
});

test('swimlane completions and documentation share the theme and fit narrow windows', async ({ page }, testInfo) => {
  const doc = '```mermaid\nswimlane-beta LR\nsubgraph Writer\n  draft[编辑笔记]\nend\nsubgraph App\n  save[保存笔记]\nend\n```';
  await page.goto('/tests/milkdown-flow-harness.html?content=' + encodeURIComponent(doc));
  const block = page.locator('.milkdown-code-block');
  await block.hover();
  await block.locator('.preview-toggle-button').click();
  const input = block.locator('.cm-content');
  const panel = page.locator('.moki-mermaid-completions');
  const help = panel.locator('.cm-completionInfo');
  const selected = panel.locator('[aria-selected=true]');
  await input.locator('.cm-line').nth(3).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Control+Space');
  await expect(selected).toContainText('end');
  await expect(help).toBeVisible();
  for (const theme of ['dark', 'light']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await expect.poll(() => help.evaluate(el => {
      const ctx = document.createElement('canvas').getContext('2d');
      /** 估算语法高亮颜色的可见亮度。 */
      const brightness = color => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        return ctx.getImageData(0, 0, 1, 1).data[1];
      };
      const style = getComputedStyle(el);
      brightness(getComputedStyle(el.parentElement).backgroundColor);
      const background = brightness(style.backgroundColor);
      const gap = brightness(style.color) - background;
      return gap > 80 ? 'dark' : gap < -80 ? 'light' : 'low contrast';
    })).toBe(theme);
    await expect(help).toBeInViewport({ ratio: 1 });
    const bounds = await panel.boundingBox();
    const details = await help.boundingBox();
    expect(details.x).toBeGreaterThanOrEqual(bounds.x);
    expect(details.x + details.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
    await panel.screenshot({ path: testInfo.outputPath('completion-' + theme + '.png') });
  }
  await page.setViewportSize({ width: 320, height: 480 });
  await expect(panel).toBeInViewport({ ratio: 1 });
});

test('the Mermaid picker uses the shared wallpaper and unboxed icons', async ({ page }, testInfo) => {
  const doc = '```mermaid\nflowchart LR\nA[打开文档]\nB[编辑]\nA\n```';
  await page.goto('/tests/milkdown-flow-harness.html?wallpaper&content=' + encodeURIComponent(doc));
  const block = page.locator('.milkdown-code-block');
  await block.hover();
  await block.locator('.preview-toggle-button').click();
  await block.locator('.cm-line').last().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Control+Space');
  const panel = page.locator('.moki-mermaid-completions');
  await expect(panel).toContainText('打开文档');
  await expect(panel).toHaveCSS('background-image', /data:image\/svg/);
  await expect(panel.locator('.mermaid-completion-icon').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect.poll(() => panel.evaluate(el => {
    const box = el.getBoundingClientRect();
    return Math.max(...['x', 'y'].map(axis => Math.abs(box[axis] -
      parseFloat(el.style.getPropertyValue('--moki-popup-' + axis)))));
  })).toBeLessThan(1);
  expect(await panel.locator('ul').evaluate(el => getComputedStyle(el, '::-webkit-scrollbar').width)).toBe('6px');
  for (const theme of ['dark', 'light']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await panel.screenshot({ path: testInfo.outputPath('picker-' + theme + '.png') });
  }
});
