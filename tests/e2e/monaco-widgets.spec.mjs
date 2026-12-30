import { expect, test } from '@playwright/test';

test.setTimeout(60000);

/** 打开用于语言浮层测试的源码编辑器。 */
async function openEditor(page, theme) {
  await page.goto('/tests/background-harness.html');
  await page.waitForFunction(() => window.trial?.editor);
  await page.evaluate(async theme => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.main.js');
    const { editor } = window.trial;
    window.trial.apply({ theme, background: false });
    monaco.editor.setModelLanguage(editor.getModel(), 'python');
    editor.updateOptions({ wordBasedSuggestions: 'off', quickSuggestions: false, suggestSelection: 'first', suggestLineHeight: 30 });
    const lines = Array.from({ length: 100 }, (_, index) => '# Line ' + index);
    lines[1] = 'def calculate(price, quantity):';
    lines[2] = '    return price * quantity';
    lines[10] = 'calculate(price, quantity)';
    lines[14] = 'cal';
    editor.setValue(lines.join('\n'));

    // Use the app's actual editor and theme without depending on an external Python server.
    const definition = new monaco.Range(2, 5, 2, 14);
    const call = new monaco.Range(11, 1, 11, 10);
    monaco.languages.registerDefinitionProvider('python', {
      /** 为跳转控件提供测试定义位置。 */
      provideDefinition: model => ({ uri: model.uri, range: definition }),
    });
    monaco.languages.registerCompletionItemProvider('python', {
      /** 向自动补全列表提供确定的候选项。 */
      provideCompletionItems: () => ({
        suggestions: Array.from({ length: 40 }, (_, index) => {
          const label = 'calculate' + String(index).padStart(2, '0');
          return {
            label, insertText: label, kind: monaco.languages.CompletionItemKind.Function,
            documentation: 'Documentation for ' + label, range: new monaco.Range(15, 1, 15, 4),
          };
        }),
      }),
    });
    monaco.languages.registerHoverProvider('python', {
      /** 构造可复现的悬浮说明内容。 */
      provideHover: () => ({ range: call, contents: [{ value: '**calculate** returns the total cost.' }] }),
    });
    monaco.languages.registerSignatureHelpProvider('python', {
      signatureHelpTriggerCharacters: ['('],
      /** 返回函数签名和参数信息以触发提示框。 */
      provideSignatureHelp: () => ({
        /** 模拟资源释放，允许被测对象执行卸载流程。 */
        dispose() {},
        value: {
          activeSignature: 0, activeParameter: 1,
          signatures: [{
            label: 'calculate(price, quantity)',
            parameters: [{ label: 'price' }, { label: 'quantity', documentation: 'Number of items' }],
          }],
        },
      }),
    });
    monaco.languages.registerRenameProvider('python', {
      /** 给出允许重命名的标识符范围。 */
      resolveRenameLocation: () => ({ range: call, text: 'calculate' }),
      /** 构造重命名操作需要应用的文本修改。 */
      provideRenameEdits: (model, position, text) => ({
        edits: [definition, call].map(range => ({
          resource: model.uri, versionId: model.getVersionId(), textEdit: { range, text },
        })),
      }),
    });
  }, theme);
}

/** 触发指定的编辑器浮层命令。 */
async function trigger(page, command, lineNumber = 11, column = 3) {
  await page.evaluate(({ command, lineNumber, column }) => {
    const { editor } = window.trial;
    editor.setPosition({ lineNumber, column });
    editor.focus();
    editor.trigger('test', command, {});
  }, { command, lineNumber, column });
}

/** 核对浮层背景、边框与当前主题。 */
async function checkSurface(widget, theme, textSelector, rounded = true) {
  await expect(widget).toBeVisible();
  await expect(widget).toBeInViewport({ ratio: 0.98 });
  await expect.poll(() => widget.evaluate((el, { textSelector, rounded }) => {
    const style = getComputedStyle(el);
    const ctx = new OffscreenCanvas(1, 1).getContext('2d');
    /** 根据颜色分量估算背景亮度。 */
    const brightness = color => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return a ? 0.2126 * r + 0.7152 * g + 0.0722 * b : NaN;
    };
    const text = el.querySelector(textSelector);
    if (!text || !style.getPropertyValue('--moki-widget-bg').trim()) return 'missing widget theme';
    if (rounded && !parseFloat(style.borderBottomRightRadius)) return 'square corners';
    const gap = brightness(getComputedStyle(text).color) - brightness(style.backgroundColor);
    return gap > 70 ? 'dark' : gap < -70 ? 'light' : 'low contrast';
  }, { textSelector, rounded })).toBe(theme);
}

/** 检查列表滚动条的可见范围和样式。 */
async function checkScrollbar(container) {
  const slider = container.locator(':scope > .scrollbar.vertical > .slider');
  await expect(slider).toBeVisible();
  await expect(slider).toHaveCSS('width', '6px');
  await expect(slider).not.toHaveCSS('border-radius', '0px');
}

for (const theme of ['light', 'dark']) {
  test(`Monaco completion list, details and scrollbars in ${theme} mode`, async ({ page }, testInfo) => {
    await openEditor(page, theme);
    await checkScrollbar(page.locator('#editor .editor-scrollable').first());
    await trigger(page, 'editor.action.triggerSuggest', 15, 4);
    const list = page.locator('.suggest-widget.visible');
    const focused = list.locator('.monaco-list-row.focused');
    await expect(focused).toContainText('calculate00');
    await expect(focused.locator('.suggest-icon')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await checkSurface(list, theme, '.monaco-list-row:not(.focused) .label-name');
    await checkScrollbar(list.locator('.monaco-list > .monaco-scrollable-element'));
    await page.keyboard.press('ArrowDown');
    await expect(focused).toContainText('calculate01');
    await expect.poll(() => focused.evaluate(row => {
      const style = getComputedStyle(row);
      const idle = row.parentElement.querySelector('.monaco-list-row:not(.focused)');
      return Boolean(style.getPropertyValue('--moki-widget-selected').trim())
        && style.backgroundColor !== getComputedStyle(idle).backgroundColor;
    })).toBe(true);
    await page.keyboard.press('Control+Space');
    const details = page.locator('.suggest-details');
    await expect(details).toContainText('Documentation for calculate01');
    await checkSurface(details, theme, '.docs');
    const a = await list.boundingBox();
    const b = await details.boundingBox();
    const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    expect(Math.min(overlapX, overlapY)).toBeLessThanOrEqual(2);
    await list.screenshot({ path: testInfo.outputPath('suggest.png') });
    await details.screenshot({ path: testInfo.outputPath('details.png') });
    await page.keyboard.press('Enter');
    await expect(list).toBeHidden();
    expect(await page.evaluate(() => window.trial.editor.getModel().getLineContent(15))).toBe('calculate01');
  });

  test(`Monaco hover, signatures, find, rename and peek in ${theme} mode`, async ({ page }, testInfo) => {
    await openEditor(page, theme);
    await trigger(page, 'editor.action.showHover');
    const hover = page.locator('.monaco-hover').filter({ hasText: 'returns the total cost' });
    await checkSurface(hover, theme, '.hover-row');
    await hover.screenshot({ path: testInfo.outputPath('hover.png') });
    await page.keyboard.press('Escape');
    await expect(hover).toBeHidden();

    await trigger(page, 'editor.action.triggerParameterHints', 11, 18);
    const hints = page.locator('.parameter-hints-widget.visible');
    await expect(hints.locator('.parameter.active')).toHaveText('quantity');
    await expect(hints.locator('.docs')).toContainText('Number of items');
    await checkSurface(hints, theme, '.code');
    await hints.screenshot({ path: testInfo.outputPath('hints.png') });
    await page.keyboard.press('Escape');
    await expect(hints).toBeHidden();

    await trigger(page, 'actions.find');
    const find = page.locator('.find-widget.visible');
    const field = find.locator('.find-part .input');
    await expect(field).toBeFocused();
    await field.fill('return');
    await expect(find.locator('.matchesCount')).toContainText('1');
    await checkSurface(find, theme, '.find-part .input');
    await find.screenshot({ path: testInfo.outputPath('find.png') });
    await page.keyboard.press('Escape');
    await expect(find).toBeHidden();

    await trigger(page, 'editor.action.rename');
    const rename = page.locator('.monaco-editor.rename-box');
    const input = rename.locator('.rename-input');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('calculate');
    await checkSurface(rename, theme, '.rename-input');
    await rename.screenshot({ path: testInfo.outputPath('rename.png') });
    await input.fill('totalCost');
    await input.press('Enter');
    await expect.poll(() => page.evaluate(() => window.trial.editor.getModel().getLineContent(11)))
      .toBe('totalCost(price, quantity)');

    await trigger(page, 'editor.action.peekDefinition');
    const peek = page.locator('.peekview-widget');
    await expect(peek.locator('.view-lines')).toContainText('totalCost');
    await checkSurface(peek.locator('.head'), theme, '.filename', false);
    await peek.screenshot({ path: testInfo.outputPath('peek.png') });
  });
}
