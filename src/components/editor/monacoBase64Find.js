import {
  Searcher,
  SearchParams,
} from 'monaco-editor/esm/vs/editor/common/model/textModelSearch.js';
import { ReplaceCommandThatPreservesSelection } from 'monaco-editor/esm/vs/editor/common/commands/replaceCommand.js';
import { base64SearchRanges, hasBase64Tokens, base64SearchText } from './monacoBase64Projection';

// Monaco 超过匹配上限时直接替换整个紧凑字符串，不再调用 model.findMatches。
// 沿用它的搜索参数、大小写处理、捕获组和撤销命令，只跳过与图片令牌相交的匹配。
// 按原文顺序拼接结果，不为每个匹配构建单独的 Range 和编辑命令。
/** 批量替换时保护内嵌图片。 */
function replaceMany(editor, monaco, find, state) {
  const model = editor.getModel();
  const separators = state.wholeWord
    ? editor.getOption(monaco.editor.EditorOption.wordSeparators)
    : null;
  const data = new SearchParams(
    state.searchString,
    state.isRegex,
    state.matchCase,
    separators,
  ).parseSearchRequest();
  if (!data) return;
  const text = model.getValue(monaco.editor.EndOfLinePreference.LF);
  const tokens = base64SearchRanges(model, text);
  const { regex } = data;
  const pattern = find._getReplacePattern();
  const search = new Searcher(
    data.wordSeparators,
    regex.multiline ? regex : new RegExp(regex.source, regex.flags + 'm'),
  );
  let token = 0;
  let cursor = 0;
  let result = '';
  for (let match; (match = search.next(text));) {
    const end = match.index + match[0].length;
    while (tokens[token]?.end <= match.index) token++;
    if (tokens[token]?.start < end) continue;
    if (match.length > 1 && match.some((text) => base64SearchText(model, text) !== text)) continue;
    result +=
      text.slice(cursor, match.index) + pattern.buildReplaceString(match, state.preserveCase);
    cursor = end;
  }
  result += text.slice(cursor);
  if (result === text) return;
  const command = new ReplaceCommandThatPreservesSelection(
    model.getFullModelRange(),
    result,
    editor.getSelection(),
  );
  find._executeEditorCommand('replaceAll', command);
}

/**
 * 仅接管当前编辑器的查找框，兼容切换模型和重新打开查找框。
 * 大批量替换的触发阈值、选区检查和超大文件保护仍由 Monaco 判断。
 * @returns {() => void} 销毁折叠控件时还原控制器方法。
 */
export function bindBase64Find(editor, monaco) {
  const controller = editor.getContribution('editor.contrib.findController');
  if (!controller) return () => {};
  const state = controller.getState();
  const change = state.change;
  const replaceAll = controller.replaceAll;
  let restoreLabel;
  /** 同步查找面板的状态变更。 */
  state.change = (next, ...rest) => {
    // 查找框按需创建。其无障碍提示也会读取整行，需在首次播报前处理。
    const widget = controller._widget;
    if (!restoreLabel && widget?._getAriaLabel) {
      const label = widget._getAriaLabel;
      /** 提供查找结果的无障碍说明。 */
      widget._getAriaLabel = (...args) =>
        base64SearchText(editor.getModel(), label.apply(widget, args), true);
      /** 还原查找控件原始标签。 */
      restoreLabel = () => {
        widget._getAriaLabel = label;
      };
    }
    const searchString = base64SearchText(editor.getModel(), next.searchString);
    if (searchString !== next.searchString) next = { ...next, searchString };
    return change.call(state, next, ...rest);
  };
  /** 执行保留图片的全部替换。 */
  controller.replaceAll = () => {
    const find = controller._model;
    if (!find?._largeReplaceAll || !hasBase64Tokens(editor.getModel())) {
      return replaceAll.call(controller);
    }
    const original = find._largeReplaceAll;
    /** 在大文档的快速替换路径保护图片。 */
    find._largeReplaceAll = () => replaceMany(editor, monaco, find, state);
    try {
      return replaceAll.call(controller);
    } finally {
      find._largeReplaceAll = original;
    }
  };
  return () => {
    restoreLabel?.();
    state.change = change;
    controller.replaceAll = replaceAll;
  };
}
