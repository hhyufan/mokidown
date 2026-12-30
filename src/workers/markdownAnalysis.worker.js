import { extractItems } from '../utils/markdownOutline';
import { parseMarkdownAnalysis } from '../components/editor/markdownSections';
import { markdownIndentRangesFromText } from '../services/markdownAnalysisIndent';
import { textPreviewPlan } from './textPreviewPlan';

// 一次解析同时计算大纲和折叠，只把紧凑的结果传回主线程。
// 脚注预览仍使用当前版本的原文，主线程已有该字符串。
self.onmessage = ({ data: { id, content = '', tabSize, indentOnly } }) => {
  const indentFolds = markdownIndentRangesFromText(content, tabSize);
  if (indentOnly) {
    self.postMessage({ id, result: { indentFolds } });
    return;
  }
  const { blocks, folds } = parseMarkdownAnalysis(content);
  const preview = textPreviewPlan(content, blocks);
  self.postMessage({
    id,
    result: { folds, indentFolds, preview, outline: extractItems(content, blocks) },
  });
};
