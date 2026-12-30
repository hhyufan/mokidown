import { getPluginLanguageFeatures } from '@store/usePluginContributions';
import { clipboardImageSources } from '@utils/clipboardImages';

/**
 * 按下标配对剪贴板的图片文件和来源，必要时向原生端补取路径。
 * Markdown 和声明支持图片语法的插件语言插入图片标记，其他语言直接插入地址。
 * 异步解析期间若模型、版本或选区发生变化则放弃写入，多张图片可一次撤销。
 */
export async function pasteMonacoImages(editor, files, sources = [], nativePaths = false) {
  const model = editor.getModel();
  const selection = editor.getSelection();
  if (!model || !selection || (!files.length && !sources.length)) return;
  const version = model.getVersionId();
  const langId = model.getLanguageId();
  const features = getPluginLanguageFeatures(langId);
  const markdown = langId === 'markdown' || Boolean(features.markdownImages);
  if (nativePaths && !sources.length) {
    sources = clipboardImageSources({ paths: await readNativeClipboardPaths() });
  }
  const { markdownImageDestination, resolvePastedImage } = await import('./milkdownMarkdownPaste');
  const parts = [];
  for (let index = 0; index < Math.max(files.length, sources.length); index++) {
    const { src, name } = await resolvePastedImage(files[index], index, sources[index]);
    if (src) {
      const alt = features.imagePasteAlt
        ? (name ? `${name} | ${features.imagePasteAlt}` : features.imagePasteAlt)
        : name;
      parts.push(markdown ? `![${alt}](${markdownImageDestination(src)})` : src);
    }
  }
  if (!parts.length || model.isDisposed() || editor.getModel() !== model ||
    model.getVersionId() !== version || !editor.getSelection()?.equalsSelection(selection)) return;
  editor.pushUndoStop();
  editor.executeEdits('paste-image', [{ range: selection, text: parts.join('\n') }]);
  editor.pushUndoStop();
}
import { hasNativeMenuClipboard, readMenuClipboard, readNativeClipboardPaths } from '@utils/menuClipboard';

/** 可直接交给 Monaco 执行的菜单命令。粘贴需先区分图片和文字，单独处理。 */
export const monacoEditingCommands = {
  cut: 'editor.action.clipboardCutAction',
  copy: 'editor.action.clipboardCopyAction',
  selectAll: 'editor.action.selectAll',
  undo: 'undo',
  redo: 'redo',
};

/**
 * 从菜单发起粘贴，优先处理图片，只有原选区仍有效时才写入。
 * 缺少原生和浏览器剪贴板读取接口时，交回 Monaco 内置粘贴命令。
 */
export async function pasteMonacoClipboard(editor) {
  if (!hasNativeMenuClipboard() && !navigator.clipboard?.read) {
    editor.trigger('clipboard', 'editor.action.clipboardPasteAction', null);
    return;
  }
  const model = editor.getModel();
  const selection = editor.getSelection();
  if (!model) return;
  const version = model.getVersionId();
  /** 确认粘贴目标模型未切换。 */
  const current = () => !model.isDisposed() && editor.getModel() === model &&
    model.getVersionId() === version && editor.getSelection()?.equalsSelection(selection);
  /** 将图片引用插入当前模型。 */
  const insert = (text) => editor.trigger('clipboard', 'paste', {
    text, pasteOnNewLine: false, multicursorText: null,
  });
  const clipboard = await readMenuClipboard();
  const { text, files } = clipboard;
  const sources = clipboardImageSources(clipboard);
  if (!current()) return;
  if (files.length || sources.length) {
    await pasteMonacoImages(editor, files, sources);
    return;
  }
  if (text) insert(text);
}

