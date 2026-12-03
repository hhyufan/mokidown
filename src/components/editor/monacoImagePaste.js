import { getPluginLanguageFeatures } from '@store/usePluginContributions';
import { clipboardImageSources } from '@utils/clipboardImages';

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

export const monacoEditingCommands = {
  cut: 'editor.action.clipboardCutAction',
  copy: 'editor.action.clipboardCopyAction',
  selectAll: 'editor.action.selectAll',
  undo: 'undo',
  redo: 'redo',
};

export async function pasteMonacoClipboard(editor) {
  if (!hasNativeMenuClipboard() && !navigator.clipboard?.read) {
    editor.trigger('clipboard', 'editor.action.clipboardPasteAction', null);
    return;
  }
  const model = editor.getModel();
  const selection = editor.getSelection();
  if (!model) return;
  const version = model.getVersionId();
  const current = () => !model.isDisposed() && editor.getModel() === model &&
    model.getVersionId() === version && editor.getSelection()?.equalsSelection(selection);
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

