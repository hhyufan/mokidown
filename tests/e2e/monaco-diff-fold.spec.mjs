import { expect, test } from '@playwright/test';

test('only the toggled diff row rotates in both panes', async ({ page }) => {
  await page.goto('/tests/background-harness.html');
  await page.waitForFunction(() => window.trial?.editor);
  await page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    const { bindMonacoDiffFolds } = await import('/src/components/editor/monacoDiffFolds.js');
    const { editor } = window.trial;
    const target = editor.getContainerDomNode();
    editor.dispose();
    const diff = monaco.editor.createDiffEditor(target, {
      renderSideBySide: true, glyphMargin: true, folding: false,
      hideUnchangedRegions: { enabled: true, contextLineCount: 2, minimumLineCount: 3 },
    });
    bindMonacoDiffFolds(target);
    window.animated = [];
    target.addEventListener('animationstart', event => {
      if (event.animationName.startsWith('moki-fold-')) window.animated.push(event.animationName);
    });
    const lines = Array.from({ length: 24 }, (_, i) => 'line ' + i);
    diff.setModel({
      original: monaco.editor.createModel(lines.join('\n')),
      modified: monaco.editor.createModel(lines.with(12, 'changed').join('\n')),
    });
  });
  const hidden = page.locator('.diff-hidden-lines .codicon-unfold');
  const shown = page.locator('.fold-unchanged.codicon-fold');
  /** 收集折叠时可见的动画对象。 */
  const animations = () => page.evaluate(() => window.animated);
  /** 定位对比区域中的折叠箭头。 */
  const arrow = async (selector, collapsed) => {
    await expect.poll(() => selector.first().evaluate(element => {
      const style = getComputedStyle(element, '::before');
      return [style.maskImage.includes('data:image/svg+xml'), new DOMMatrix(style.transform).b];
    })).toEqual([true, collapsed ? -1 : 0]);
  };
  await expect(hidden).toHaveCount(4);
  await arrow(hidden, true);
  expect(await animations()).toEqual([]);
  await hidden.first().click();
  await expect(shown).toHaveCount(2);
  await expect.poll(animations).toEqual(['moki-fold-expand', 'moki-fold-expand']);
  await arrow(shown, false);
  await shown.first().click();
  await expect(hidden).toHaveCount(4);
  await expect.poll(animations).toEqual([
    'moki-fold-expand', 'moki-fold-expand', 'moki-fold-collapse', 'moki-fold-collapse',
  ]);
  await arrow(hidden, true);
});
