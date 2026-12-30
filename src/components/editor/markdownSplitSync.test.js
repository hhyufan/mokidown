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
    isCheapToTokenize: (line) => line <= accurate,
    forceTokenization: vi.fn(),
  };
  const model = { getLanguageId: () => 'markdown', isDisposed: () => false, tokenization };
  const editor = {
    getModel: () => model,
    getContribution: () => null,
    getVisibleRanges: () => lines.map(([startLineNumber, endLineNumber]) => ({ startLineNumber, endLineNumber })),
    render: vi.fn(),
  };
  await prepareMonacoViewport(editor);
  if (sync) expect(tokenization.forceTokenization).toHaveBeenCalledWith(lines.at(-1)[1]);
  else expect(tokenization.forceTokenization).not.toHaveBeenCalled();
  expect(editor.render).toHaveBeenCalledWith(true);
});

function bindSplit() {
  vi.useFakeTimers();
  const editorSize = { width: 500, height: 400 };
  const previewSize = { width: 500, height: 400 };
  const preview = document.createElement('div');
  Object.defineProperties(preview, {
    clientWidth: { get: () => previewSize.width },
    clientHeight: { get: () => previewSize.height },
    scrollHeight: { value: 2400 },
  });
  const emptySubscription = () => ({ dispose() {} });
  let onLayout;
  let editorScroll = 200;
  const editor = {
    getLayoutInfo: () => editorSize,
    getScrollHeight: () => 1400,
    getScrollTop: () => editorScroll,
    getModel: () => null,
    setScrollTop: vi.fn((top) => {
      editorScroll = top;
    }),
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
      constructor(callback) {
        notify = callback;
      }
      observe() {}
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
