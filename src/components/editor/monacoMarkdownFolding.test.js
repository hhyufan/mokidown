import { expect, it, vi } from 'vitest';
import { computeRanges } from 'monaco-editor/esm/vs/editor/contrib/folding/browser/indentRangeProvider.js';
import { conf } from 'monaco-editor/esm/vs/basic-languages/markdown/markdown.js';
import { createMarkdownAnalysisClient } from '@/services/markdownAnalysis';
import { markdownIndentRangesFromText } from '@/services/markdownAnalysisIndent';
import { createMarkdownFoldingProvider } from './monacoMarkdownFolding';
import { markdownFoldingRanges } from './markdownSections';

/** 构造按版本提供正文的 Markdown 模型。 */
function textModel(source, tabSize) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  return {
    tabSize,
    /** 返回折叠算法使用的缩进配置。 */
    getOptions() {
      return { tabSize: this.tabSize };
    },
    /** 读取模拟文本模型当前持有的内容。 */
    getValue: () => source,
    /** 返回当前测试模型版本，供编辑缓存判断是否失效。 */
    getVersionId: () => 1,
    /** 提供测试模型当前的总行数。 */
    getLineCount: () => lines.length,
    /** 按行号获取测试文档中的单行内容。 */
    getLineContent: (line) => lines[line - 1],
    /** 模拟调用方检查文档模型是否已释放。 */
    isDisposed: () => false,
  };
}

// 直接调用原先在主线程逐行读取模型的算法，独立核对行号、顺序和截断位置。
/** 计算未应用 Markdown 规则时的缩进折叠范围。 */
function originalIndentRanges(model) {
  const regions = computeRanges(model, false, conf.folding.markers);
  return Array.from({ length: regions.length }, (_, i) => ({
    start: regions.getStartLineNumber(i),
    end: regions.getEndLineNumber(i),
  }));
}

it.each([1, 2, 4, 8])(
  '制表宽度 %i 下，混合换行、空行、嵌套与未闭合区域和 Monaco 一致',
  (tabSize) => {
    const source =
      '<!-- #region A -->\r\n  a\n\tb\n\t  c\r\n\n  <!-- region B -->\r\n' +
      '  d\r    e\r  <!-- endregion -->\n<!-- #endregion -->\n\n<!-- region -->\n  f\n';
    const ranges = markdownIndentRangesFromText(source, tabSize);
    expect(ranges).toEqual(originalIndentRanges(textModel(source, tabSize)));
    expect(ranges).toContainEqual({ start: 1, end: 10 });
    expect(ranges).toContainEqual({ start: 6, end: 9 });
  },
);

it('折叠范围超过 5000 个时仍按 Monaco 的缩进层级裁剪，保留后面的浅层区域', () => {
  const source = 'root\n  sub\n    leaf\n'.repeat(3000);
  const ranges = markdownIndentRangesFromText(source, 4);
  expect(ranges).toHaveLength(5000);
  expect(ranges).toEqual(originalIndentRanges(textModel(source, 4)));
  // offSide 为 false，末尾空行仍属于最后一个折叠范围。
  expect(ranges.at(-1)).toEqual({ start: 8998, end: 9001 });
});

it('十万行文档在后台分析成功后，主线程不再逐行读取模型', async () => {
  const source = 'root\n  child\n'.repeat(50000);
  const model = textModel(source, 4);
  const lines = vi.spyOn(model, 'getLineContent');
  const result = { folds: [], indentFolds: markdownIndentRangesFromText(source, 4) };
  const analyze = vi.fn(async () => result);
  const provider = createMarkdownFoldingProvider(new WeakMap([[model, 'doc']]), { analyze });
  const dispose = vi.fn();
  const ranges = await provider.provideFoldingRanges(
    model,
    {},
    {
      /** 模拟注册语言服务请求取消时的回调。 */
      onCancellationRequested: () => ({ dispose }),
    },
  );
  expect(ranges).toHaveLength(5000);
  expect(ranges).toEqual(result.indentFolds);
  expect(result.folds).toEqual([]);
  expect(await provider.provideFoldingRanges(model, {}, {})).toBe(ranges);
  expect(analyze).toHaveBeenCalledOnce();
  expect(analyze).toHaveBeenCalledWith('doc', source, 4, expect.any(AbortSignal));
  expect(dispose).toHaveBeenCalledOnce();
  expect(lines).not.toHaveBeenCalled();
});

it.each([false, true])(
  '取消折叠后跳过无人等待的任务，保留共享预览（有预览 %s）',
  async (shared) => {
    const worker = { postMessage: vi.fn(), terminate: vi.fn() };
    const analysis = createMarkdownAnalysisClient(() => worker);
    const source = 'line\n'.repeat(6500);
    const model = textModel(source, 4);
    const lines = vi.spyOn(model, 'getLineContent');
    const provider = createMarkdownFoldingProvider(new WeakMap([[model, 'doc']]), analysis);
    const dispose = vi.fn();
    const token = {
      isCancellationRequested: false,
      onCancellationRequested: vi.fn(() => ({ dispose })),
    };
    /** 向折叠请求返回对应编号的后台分析结果。 */
    const finish = () =>
      worker.onmessage({ data: { id: worker.postMessage.mock.calls.at(-1)[0].id, result: {} } });
    try {
      const busy = analysis.analyze('busy', '占用线程');
      const ranges = provider.provideFoldingRanges(model, {}, token);
      const preview = shared ? analysis.analyze('doc', source) : null;
      token.isCancellationRequested = true;
      token.onCancellationRequested.mock.calls[0][0]();
      finish();
      await busy;
      expect(worker.postMessage).toHaveBeenCalledTimes(shared ? 2 : 1);
      if (shared) {
        finish();
        expect((await preview).footnotes).toBe(source);
      }
      expect(await ranges).toEqual([]);
      expect(dispose).toHaveBeenCalledOnce();
      expect(lines).not.toHaveBeenCalled();
      expect(worker.terminate).not.toHaveBeenCalled();
    } finally {
      analysis.dispose();
    }
  },
);

it('真实 Worker 消息处理合并结构与缩进折叠，切换制表宽度不重算预览', async () => {
  const source = '# Heading\n\n~~~\n  parent\n\tchild\n' + 'line\n'.repeat(6500) + '~~~\n';
  const model = textModel(source, 2);
  const lines = vi.spyOn(model, 'getLineContent');
  const scope = {
    /** 模拟消息通道发送，供用例检查发出的数据。 */
    postMessage: (data) => worker.onmessage({ data }),
  };
  const worker = { postMessage: vi.fn((data) => scope.onmessage({ data })), terminate: vi.fn() };
  const analysis = createMarkdownAnalysisClient(() => worker);
  const provider = createMarkdownFoldingProvider(new WeakMap([[model, 'doc']]), analysis);
  vi.stubGlobal('self', scope);
  try {
    await import('../../workers/markdownAnalysis.worker');
    const first = await provider.provideFoldingRanges(model, {}, {});
    const shared = await analysis.analyze('doc', source);
    expect(shared.folds).toEqual(markdownFoldingRanges(source));
    expect(first).toEqual(shared.folds.concat(originalIndentRanges(textModel(source, 2))));
    expect(worker.postMessage).toHaveBeenCalledOnce();
    model.tabSize = 4;
    const next = await provider.provideFoldingRanges(model, {}, {});
    expect(next).toEqual(shared.folds.concat(originalIndentRanges(textModel(source, 4))));
    expect(next).not.toEqual(first);
    expect(worker.postMessage.mock.calls[1][0]).toMatchObject({ tabSize: 4, indentOnly: true });
    expect((await analysis.analyze('doc', source)).outline).toBe(shared.outline);
    expect(lines).not.toHaveBeenCalled();
  } finally {
    analysis.dispose();
    vi.unstubAllGlobals();
  }
});

it('制表宽度在分析期间变化时，丢弃旧回执且不在主线程补算', async () => {
  const model = textModel('line\n'.repeat(6500), 2);
  const lines = vi.spyOn(model, 'getLineContent');
  /** 触发文档分析并收集折叠区间。 */
  const analyze = async () => ({ folds: [], indentFolds: [{ start: 1, end: 5 }] });
  const provider = createMarkdownFoldingProvider(new WeakMap([[model, 'doc']]), { analyze });
  const previous = provider.provideFoldingRanges(model, {}, {});
  model.tabSize = 4;
  expect(await previous).toEqual([]);
  expect(lines).not.toHaveBeenCalled();
});

it('后台不可用时保留 Markdown 标题、代码块和原有的区域及缩进折叠', async () => {
  const source =
    '# 标题\n\n~~~\n<!-- region -->\n  x\n<!-- endregion -->\n' + 'z'.repeat(200001) + '\n~~~';
  const model = textModel(source, 4);
  const analyze = vi.fn().mockRejectedValue(new Error('worker unavailable'));
  const provider = createMarkdownFoldingProvider(new WeakMap([[model, 'doc']]), { analyze });
  const ranges = await provider.provideFoldingRanges(model, {}, {});
  expect(analyze).toHaveBeenCalledOnce();
  expect(ranges).toEqual(markdownFoldingRanges(source).concat(originalIndentRanges(model)));
});
