import { extractItems } from '../utils/markdownOutline';
import { parseMarkdownAnalysis } from '../components/editor/markdownSections';
import { cursorLineSpans } from '../components/history/markdownHistoryModel';
import { markdownIndentRangesFromText } from '../services/markdownAnalysisIndent';
import { parseParagraphEdit, plainTextAnalysis, textPreviewPlan } from './textPreviewPlan';

// 一次解析同时计算大纲和折叠，只把紧凑的结果传回主线程。
// 脚注预览仍使用当前版本的原文，主线程已有该字符串。
/** 在工作线程处理正文分析或增量编辑并按请求编号回传。 */
self.onmessage = ({ data: { id, content = '', tabSize, indentOnly, edit, text, withCursor } }) => {
  if (edit) {
    self.postMessage({ id, paragraph: parseParagraphEdit(text, edit) });
    return;
  }
  const indentFolds = markdownIndentRangesFromText(content, tabSize);
  if (indentOnly) {
    self.postMessage({ id, result: { indentFolds } });
    return;
  }
  const plain = plainTextAnalysis(content);
  if (plain) {
    self.postMessage({ id, result: { ...plain, indentFolds } });
    return;
  }
  const { blocks, folds } = parseMarkdownAnalysis(content);
  const preview = textPreviewPlan(content, blocks);
  self.postMessage({
    id,
    result: {
      folds,
      indentFolds,
      preview,
      outline: extractItems(content, blocks),
      ...(withCursor && !preview ? { cursorSpans: cursorLineSpans(content, blocks) } : {}),
    },
  });
};
