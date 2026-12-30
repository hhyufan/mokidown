import { markdownIndentRanges } from '@/services/markdownAnalysisIndent';
import { shouldAnalyzeInWorker } from '@utils/markdownSize';
import { markdownFoldingRanges } from './markdownSections';
import { compactModelValue, sourceModelValue } from './monacoBase64Projection';

/**
 * 合并 Markdown 结构折叠和 Monaco 缩进折叠。模型版本号不随制表宽度变化，
 * 因此缓存命中和异步回执都需要同时校验版本和 tabSize。
 * @param {WeakMap} documentIds 从模型映射到大纲和分栏预览共用的文档标识。
 * @param {Object} analysis 共用后台分析服务。
 */
export function createMarkdownFoldingProvider(documentIds, analysis) {
  const cache = new WeakMap();
  return {
    /** 为 Markdown 模型提供折叠范围。 */
    async provideFoldingRanges(model, _context, token) {
      if (token.isCancellationRequested) return [];
      const version = model.getVersionId();
      const { tabSize } = model.getOptions();
      const cached = cache.get(model);
      if (cached?.version === version && cached.tabSize === tabSize) return cached.ranges;

      // 图片令牌不跨行，也不改变行首缩进和区域标记。含大图片的短文可按紧凑文本就地解析。
      const compact = compactModelValue(model);
      let result;
      if (shouldAnalyzeInWorker(compact)) {
        // Monaco 的取消只撤销此次折叠订阅，仍在显示的预览和大纲可继续等待同一结果。
        const consumer = new AbortController();
        const cancellation = token.onCancellationRequested?.(() => consumer.abort());
        try {
          const id = documentIds.get(model) ?? model.uri.toString();
          result = await analysis.analyze(id, sourceModelValue(model), tabSize, consumer.signal);
        } catch {
          // 后台线程不可用时仍保留原有的同步折叠能力。
        } finally {
          cancellation?.dispose();
        }
        if (
          consumer.signal.aborted ||
          token.isCancellationRequested ||
          model.isDisposed() ||
          model.getVersionId() !== version ||
          model.getOptions().tabSize !== tabSize
        )
          return [];
      }

      // 保持原来的合并顺序，避免修改与预览、大纲共享的数组。
      const folds = result?.folds ?? markdownFoldingRanges(compact);
      const ranges = folds.concat(result?.indentFolds ?? markdownIndentRanges(model));
      cache.set(model, { version, tabSize, ranges });
      return ranges;
    },
  };
}
