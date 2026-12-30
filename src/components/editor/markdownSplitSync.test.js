import { afterEach, expect, it, vi } from 'vitest';
import { TokenizationRegistry } from 'monaco-editor/esm/vs/editor/common/languages.js';
import { bindMarkdownScroll, prepareMonacoViewport } from './markdownSplitSync';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([
  ['首屏', [[1, 30]], 0, true],
  ['停在第二屏', [[29, 58]], 0, true],
  ['后台分词已经接近视口', [[29901, 29930]], 29890, true],
  ['深处恢复', [[29901, 29930]], 20, false],
  ['首屏跨越超长折叠区', [[1, 10], [29901, 29920]], 10, false],
])('启动%s时只同步补齐邻近行，始终绘制当前视口', async (_, lines, accurate, sync) => {
  vi.spyOn(TokenizationRegistry, 'getOrCreate').mockResolvedValue({});
  const tokenization = {
    /** 模拟短文本行可即时分词的判断。 */
    isCheapToTokenize: (line) => line <= accurate,
    forceTokenization: vi.fn(),
  };
  const model = {
    /** 返回模型的测试语言标识以选择对应编辑逻辑。 */
    getLanguageId: () => 'markdown',
    /** 模拟调用方检查文档模型是否已释放。 */
    isDisposed: () => false,
    tokenization,
  };
  const editor = {
    /** 返回当前绑定的测试文档模型。 */
    getModel: () => model,
    /** 按名称提供用例需要的编辑器扩展。 */
    getContribution: () => null,
    /** 提供编辑器视口覆盖的文档区间。 */
    getVisibleRanges: () => lines.map(([startLineNumber, endLineNumber]) => ({ startLineNumber, endLineNumber })),
    render: vi.fn(),
  };
  await prepareMonacoViewport(editor);
  if (sync) expect(tokenization.forceTokenization).toHaveBeenCalledWith(lines.at(-1)[1]);
  else expect(tokenization.forceTokenization).not.toHaveBeenCalled();
  expect(editor.render).toHaveBeenCalledWith(true);
});

/** 建立源码与预览间的双向滚动绑定。 */
function bindSplit() {
  vi.useFakeTimers();
  const editorSize = { width: 500, height: 400 };
  const previewSize = { width: 500, height: 400 };
  const preview = document.createElement('div');
  Object.defineProperties(preview, {
    clientWidth: {
      /** 提供可随用例改变的预览宽度。 */
      get: () => previewSize.width,
    },
    clientHeight: {
      /** 提供可随用例改变的预览高度。 */
      get: () => previewSize.height,
    },
    scrollHeight: { value: 2400 },
  });
  /** 为无需触发的监听提供可释放订阅。 */
  const emptySubscription = () => ({
    /** 模拟资源释放，允许被测对象执行卸载流程。 */
    dispose() {},
  });
  let onLayout;
  let editorScroll = 200;
  const editor = {
    /** 提供编辑器视口的模拟尺寸。 */
    getLayoutInfo: () => editorSize,
    /** 模拟源码编辑器的完整滚动高度。 */
    getScrollHeight: () => 1400,
    /** 读取源码编辑器的模拟滚动位置。 */
    getScrollTop: () => editorScroll,
    /** 返回当前绑定的测试文档模型。 */
    getModel: () => null,
    setScrollTop: vi.fn((top) => {
      editorScroll = top;
    }),
    /** 允许测试驱动编辑器布局变化的订阅。 */
    onDidLayoutChange: (callback) => {
      onLayout = callback;
      return emptySubscription();
    },
    onDidScrollChange: emptySubscription,
    onDidChangeHiddenAreas: emptySubscription,
    onDidChangeModelContent: emptySubscription,
  };
  const unbind = bindMarkdownScroll(editor, preview);
  return { editor, preview, editorSize, previewSize, onLayout, unbind };
}

it('keeps the source scroll position on resize after scrolling the preview', () => {
  const { editor, preview, editorSize, previewSize, onLayout, unbind } = bindSplit();
  try {
    preview.scrollTop = 900;
    preview.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(32);
    expect(editor.getScrollTop()).toBe(450);

    editorSize.width = 680;
    previewSize.height = 700;
    onLayout();
    // 真实尺寸变化引发的滚动锚点修正不能反过来改写源码位置。
    preview.scrollTop = 880;
    preview.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(128);
    expect(editor.setScrollTop).toHaveBeenCalledTimes(1);
    expect(preview.scrollTop).toBe(765);
  } finally {
    unbind();
  }
});

it('accepts preview scrolling after the initial observer notification without a pane resize', () => {
  let notify;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      /** 保留分栏尺寸变化时需要触发的观察回调。 */
      constructor(callback) {
        notify = callback;
      }
      /** 模拟观察器开始监听目标节点，便于用例控制通知时机。 */
      observe() {}
      /** 模拟组件卸载时解除观察器订阅。 */
      disconnect() {}
    },
  );
  const { editor, preview, unbind } = bindSplit();
  try {
    expect(preview.scrollTop).toBe(400);
    notify();
    preview.scrollTop = 900;
    preview.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(32);
    expect(editor.getScrollTop()).toBe(450);
    vi.advanceTimersByTime(128);
    expect(preview.scrollTop).toBe(900);
  } finally {
    unbind();
  }
});

it('remaps the saved source position when the initial split reaches its actual size', () => {
  const { editor, preview, editorSize, previewSize, onLayout, unbind } = bindSplit();
  try {
    editorSize.width = 350;
    previewSize.height = 700;
    onLayout();
    vi.advanceTimersByTime(128);
    expect(editor.setScrollTop).not.toHaveBeenCalled();
    expect(preview.scrollTop).toBe(340);
  } finally {
    unbind();
  }
});

it('honors a preview wheel gesture while the first split layout is settling', () => {
  const { editor, preview, editorSize, onLayout, unbind } = bindSplit();
  try {
    editorSize.width = 350;
    onLayout();
    preview.dispatchEvent(new WheelEvent('wheel', { deltaY: 500 }));
    preview.scrollTop = 900;
    preview.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(128);
    expect(editor.getScrollTop()).toBe(450);
    expect(preview.scrollTop).toBe(900);
  } finally {
    unbind();
  }
});
