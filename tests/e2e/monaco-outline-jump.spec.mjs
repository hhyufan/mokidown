import { test, expect } from '@playwright/test';

const heading = '## 简短标题 Short 🐳';
const item = '- ' + '长标题Abc'.repeat(20) + '结束';

/** 打开两端留有空白的源码行，在窄窗口下强制长列表项换行。 */
async function openSource(page) {
  await page.setViewportSize({ width: 920, height: 720 });
  await page.goto('/');
  await expect(page.locator('.editor-content__welcome')).toBeVisible({ timeout: 30000 });
  await page.evaluate(
    async (content) => {
      const { preloadMonacoEditor } = await import('/src/utils/monacoRuntimeBoot.js');
      await preloadMonacoEditor();
      const { default: store } = await import('/src/store/useEditorStore.js');
      const { default: config } = await import('/src/store/useConfigStore.js');
      config.getState().setConfig('autoSave', false);
      config.getState().setConfig('wordWrap', true);
      store.getState().openFile({ path: '/outline-wrap.md', name: 'outline-wrap.md', content });
      store.getState().setViewMode('edit');
      store.getState().setSidebarView('outline');
    },
    ['# 标题', '  ' + heading + '  ', '', '  ' + item + '   ', '', '第二节'].join('\n'),
  );
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('简短标题', {
    timeout: 20000,
  });
}

/** 按可视行合并语法片段，检查实际画线的文字和虚拟缩进。 */
async function readJump(page) {
  return page
    .locator('.monaco-editor .view-line .outline-jump-highlight')
    .first()
    .evaluate((first) => {
      const editor = first.closest('.monaco-editor');
      const line = getComputedStyle(first, '::after');
      const animation = first
        .getAnimations({ subtree: true })
        .find((entry) => entry.effect.pseudoElement === '::after');
      const rows = [...editor.querySelectorAll('.view-line:has(.outline-jump-highlight)')].map(
        (row) => {
          const spans = [...row.querySelectorAll('.outline-jump-highlight')];
          const bounds = row.getBoundingClientRect();
          return {
            text: spans
              .map((span) => span.textContent)
              .join('')
              .replaceAll('\u00a0', ' '),
            left: spans[0].getBoundingClientRect().left - bounds.left,
            right: bounds.right - spans.at(-1).getBoundingClientRect().right,
          };
        },
      );
      return {
        rows,
        style: [line.bottom, line.height, line.pointerEvents],
        duration: animation?.effect.getTiming().duration,
        offsets: animation?.effect.getKeyframes().map((frame) => frame.offset),
      };
    });
}

test('源码大纲只标记实际文字，软换行后每行跳过虚拟缩进并在一秒后清除', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openSource(page);
  await page.locator('.outline__item--heading', { hasText: '简短标题' }).click();
  const short = await readJump(page);
  expect(short.rows).toHaveLength(1);
  expect(short.rows[0].text).toBe(heading);
  expect(short.rows[0].left).toBeGreaterThan(1);
  expect(short.rows[0].right).toBeGreaterThan(100);
  expect(short.style).toEqual(['-2px', '1px', 'none']);
  expect(short.duration).toBe(1000);
  expect(short.offsets).toEqual([0, 0.2, 0.8, 1]);

  await page.locator('.outline__item--list-unordered').click();
  const wrapped = await readJump(page);
  expect(wrapped.rows.length).toBeGreaterThan(1);
  expect(wrapped.rows.map((row) => row.text).join('')).toBe(item);
  for (const row of wrapped.rows) expect(row.left).toBeGreaterThan(1);
  await expect(page.locator('.outline-jump-highlight')).toHaveCount(0, { timeout: 2200 });
});

test('减少动画时大纲仍有静态底线，搜索跳转继续选中匹配文字并高亮整行', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSource(page);
  await page.locator('.outline__item--heading', { hasText: '简短标题' }).click();
  const short = await readJump(page);
  expect(short.style).toEqual(['-2px', '1px', 'none']);
  expect(short.duration).toBeUndefined();
  await page.evaluate(async () => {
    const { default: store } = await import('/src/store/useEditorStore.js');
    const { default: problems } = await import('/src/store/useProblemsStore.js');
    problems.getState().requestJump({
      tabId: store.getState().activeTabId,
      kind: 'markdown',
      range: { start: { line: 1, character: 5 }, end: { line: 1, character: 9 } },
    });
  });
  const highlight = page.locator('.monaco-editor .search-jump-highlight');
  await expect(highlight).toBeVisible();
  expect(await highlight.evaluate((element) => element.style.width)).toBe('100%');
  await expect(page.locator('.outline-jump-highlight')).toHaveCount(0);
  expect(
    await page.evaluate(async () => {
      const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
      const editor = monaco.editor.getEditors()[0];
      return editor.getModel().getValueInRange(editor.getSelection());
    }),
  ).toBe('简短标题');
});
