import { computeRanges } from 'monaco-editor/esm/vs/editor/contrib/folding/browser/indentRangeProvider.js';
import { conf as markdownLanguage } from 'monaco-editor/esm/vs/basic-languages/markdown/markdown.js';

/**
 * 使用 Monaco 自带的 Markdown 区域标记和缩进算法，沿用其层级裁剪和默认折叠上限。
 * 这两个模块不依赖 DOM。只返回行号，避免跨线程传递带方法的 FoldingRegions。
 * @param {Pick<import('monaco-editor').editor.ITextModel, 'getOptions' | 'getLineCount' | 'getLineContent'>} model 折叠所需的行读取接口。
 */
export function markdownIndentRanges(model) {
  const regions = computeRanges(model, false, markdownLanguage.folding.markers);
  const ranges = [];
  for (let index = 0; index < regions.length; index++) {
    ranges.push({
      start: regions.getStartLineNumber(index),
      end: regions.getEndLineNumber(index),
    });
  }
  return ranges;
}

/** 在后台将原文映射到 Monaco 的单行接口，保留末尾空行，行号从 1 开始。 */
export function markdownIndentRangesFromText(content, tabSize) {
  const lines = content.split(/\r\n|\r|\n/);
  return markdownIndentRanges({
    /** 提供缩进分析所需的编辑选项。 */
    getOptions: () => ({ tabSize }),
    /** 返回分析文本总行数。 */
    getLineCount: () => lines.length,
    /** 按模型行号读取文本。 */
    getLineContent: (line) => lines[line - 1],
  });
}
