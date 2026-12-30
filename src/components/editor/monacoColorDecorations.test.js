import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachMonacoColorDecorations, collectCssColors, colorPresentationText } from './monacoColorDecorations';

/** 生成颜色装饰用的测试色值。 */
const color = (red, green, blue, alpha = 1) => ({ red, green, blue, alpha });
/** 读取色块对应的样式值。 */
const swatchStyle = () => document.getElementById('moki-monaco-color-decoration-styles');
const mounts = [];

/** 把颜色装饰挂载到受控编辑器。 */
function attach(text) {
  const listeners = {};
  /** 记录编辑器事件并提供释放入口。 */
  const listen = key => callback => {
    listeners[key] = callback;
    return {
      /** 模拟资源释放，允许被测对象执行卸载流程。 */
      dispose() {
        delete listeners[key];
      },
    };
  };
  const model = {
    /** 读取模拟文本模型当前持有的内容。 */
    getValue: () => text,
    /** 把测试文本偏移换算成编辑器行列。 */
    getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }),
  };
  const editor = {
    /** 返回当前绑定的测试文档模型。 */
    getModel: () => text === null ? null : model,
    /** 模拟替换装饰集合并返回新标识。 */
    deltaDecorations: (_, decorations) => {
      editor.decorations = decorations;
      return [];
    },
    onDidChangeModelContent: listen('change'),
    onDidChangeModel: listen('switch'),
    onMouseDown: listen('click'),
  };
  const monaco = { Range: class {}, editor: { TrackedRangeStickiness: {} } };
  const binding = attachMonacoColorDecorations(monaco, editor, null, { interactive: false });
  mounts.push(binding);
  return {
    editor,
    dispose: binding.dispose,
    /** 改变模型正文并通知装饰层。 */
    change(next) { text = next; listeners.change(); },
    /** 切换到另一模型并通知监听器。 */
    switch(next) { text = next; listeners.switch(); },
  };
}

afterEach(() => {
  for (const binding of mounts.splice(0)) binding.dispose();
  vi.useRealTimers();
});

describe('monacoColorDecorations', () => {
  it('单行两千个颜色只生成对应的规则，刷新不重建已有规则', () => {
    const text = ':root{' + Array.from({ length: 2000 }, (_, i) =>
      '--tone-' + i + ':#' + (i * 37 + 1).toString(16).padStart(6, '0') + ';').join('') + '}';
    const view = attach(text);
    const style = swatchStyle();
    const rules = style.sheet.cssRules;
    expect(text).toHaveLength(38897);
    expect(view.editor.decorations).toHaveLength(2000);
    expect(rules).toHaveLength(2000);
    expect(style.childNodes).toHaveLength(0);
    const first = rules[0];
    expect(first.style.getPropertyValue('--moki-swatch-color')).toBe('rgba(0, 0, 1, 1)');
    expect(rules[1999].style.getPropertyValue('--moki-swatch-color')).toBe('rgba(1, 32, 236, 1)');
    view.switch(text + ' #000001');
    expect(view.editor.decorations).toHaveLength(2001);
    expect(rules).toHaveLength(2000);
    expect(rules[0]).toBe(first);
    view.dispose();
    expect(swatchStyle()).toBeNull();
  });

  it('两栏共享颜色，修改、切换模型和销毁时只清理不再使用的样式', () => {
    vi.useFakeTimers();
    const left = attach('#ff0000 #00ff00 #ff0000');
    const right = attach('rgb(255, 0, 0) #0000ff');
    /** 读取当前颜色面板的显示状态。 */
    const palette = () => Array.from(swatchStyle().sheet.cssRules, rule => rule.selectorText);
    const red = '.monaco-color-swatch--255-0-0-100';
    const blue = '.monaco-color-swatch--0-0-255-100';
    const green = '.monaco-color-swatch--0-255-0-100';
    expect(palette()).toEqual([red, green, blue]);
    left.change('#0000ff');
    vi.advanceTimersByTime(120);
    expect(palette()).toEqual([red, blue]);
    right.switch(null);
    expect(palette()).toEqual([blue]);
    right.switch('#00ff00');
    expect(palette()).toEqual([blue, green]);
    left.change('#777777');
    left.dispose();
    vi.advanceTimersByTime(120);
    expect(palette()).toEqual([green]);
    right.dispose();
    expect(swatchStyle()).toBeNull();
  });

  it('同一百分比内的不同透明度不能串用样式', () => {
    const view = attach('rgba(1, 2, 3, .121) rgba(1, 2, 3, .124)');
    const rules = swatchStyle().sheet.cssRules;
    expect(rules).toHaveLength(2);
    view.switch('rgba(1, 2, 3, .124)');
    expect(rules).toHaveLength(1);
    expect(rules[0].style.getPropertyValue('--moki-swatch-color')).toBe('rgba(1, 2, 3, 0.124)');
  });

  it('finds six-digit hex and rgb/rgba colours with exact ranges', () => {
    const text =
      'a { color: #282c34; background: rgb(64, 145, 255); border-color: rgba(255, 0, 0, .5); }';
    const matches = collectCssColors(text);
    expect(matches.map((match) => match.raw)).toEqual([
      '#282c34',
      'rgb(64, 145, 255)',
      'rgba(255, 0, 0, .5)',
    ]);
    expect(matches[0]).toMatchObject({ offset: 11, length: 7 });
    expect(matches[2].color.alpha).toBeCloseTo(0.5);
  });

  it('ignores invalid and short hex colours', () => {
    expect(collectCssColors('#fff #12345 #gggggg rgb(nope)')).toEqual([]);
  });

  it('preserves hex notation and normalizes channels', () => {
    expect(colorPresentationText('#282c34', color(1, 0.5, 0))).toBe('#ff8000');
  });

  it('preserves rgb and rgba notation', () => {
    expect(colorPresentationText('rgb(1, 2, 3)', color(1, 0.5, 0))).toBe('rgb(255, 128, 0)');
    expect(colorPresentationText('rgba(1, 2, 3, 0.2)', color(1, 0.5, 0, 0.5))).toBe(
      'rgba(255, 128, 0, 0.5)',
    );
  });
});
