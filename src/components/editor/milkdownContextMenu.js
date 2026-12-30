import { commandsCtx, editorViewCtx, serializerCtx } from '@milkdown/kit/core';
import { AllSelection, TextSelection } from '@milkdown/kit/prose/state';
import { undoDepth, redoDepth } from '@milkdown/kit/prose/history';
import { toggleMark } from '@milkdown/kit/prose/commands';
import { undoCommand, redoCommand } from '@milkdown/kit/plugin/history';
import { toggleStrongCommand, emphasisSchema, wrapInHeadingCommand, wrapInBlockquoteCommand, createCodeBlockCommand } from '@milkdown/kit/preset/commonmark';
import { toggleStrikethroughCommand } from '@milkdown/kit/preset/gfm';
import { insert } from '@milkdown/kit/utils';
import { EditorView as CodeMirrorView } from '@codemirror/view';
import { readMenuClipboard } from '@utils/menuClipboard';
import { clipboardImageSources } from '@utils/clipboardImages';
import { copyMarkdownImage, selectedImageSource } from './milkdownImageClipboard';
import { getResolvedHotkeys } from '@hooks/useHotkeys';
import { formatKeybinding } from '@utils/keybinding';
import { editingShortcutOf } from '@utils/basicEditingShortcuts';
import { captureRenderedSelection, openSnapshotPayload, runQuickSnapshot } from '@utils/snapshotCapture';
import { renderedMarkdownHtml, selectedMarkdownHtml, selectedRange } from '@utils/markdownSelection';
import { persistentMilkdownDocument } from './milkdownEditingFlow';
import useEditorStore from '@store/useEditorStore';
import { readLastTextColor, rememberTextColor } from '@utils/color';
import {
  applyMilkdownTextColor,
  clearMilkdownTextColor,
  getActiveMilkdownTextColor,
  milkdownTextColorMark,
} from './milkdownTextColorMark';

/** 识别代码编辑器当前语言。 */
function codeBlockLanguageForCm(view, cmElement) {
  try {
    const block = cmElement?.closest?.('.milkdown-code-block');
    if (block) {
      const pos = view.posAtDOM(block, 0);
      const $pos = view.state.doc.resolve(Math.max(0, Math.min(pos, view.state.doc.content.size)));
      for (let depth = $pos.depth; depth >= 0; depth--) {
        const node = $pos.node(depth);
        if (node.type.name === 'code_block') return node.attrs.language || 'plaintext';
      }
      const after = $pos.nodeAfter;
      if (after?.type.name === 'code_block') return after.attrs.language || 'plaintext';
      const label = block.querySelector('.language-button')?.textContent?.trim();
      if (label) return label;
    }
  } catch {
    // CodeMirror 已卸载时按纯文本处理。
  }
  return 'plaintext';
}

/** 将正文选区序列化为 Markdown。 */
function serializeProseSelection(state, serialize) {
  const { selection, schema } = state;
  const fallback = state.doc.textBetween(selection.from, selection.to, '\n\n');
  try {
    const slice = selection.content();
    let doc = schema.topNodeType.createAndFill(null, slice.content);
    if (!doc && schema.nodes.paragraph) {
      const paragraph = schema.nodes.paragraph.createAndFill(null, slice.content);
      if (paragraph) doc = schema.topNodeType.createAndFill(null, paragraph);
    }
    if (!doc) return fallback;
    const serialized = serialize(doc);
    return String(serialized || '').trim() || fallback;
  } catch {
    return fallback;
  }
}

/** 提取选区渲染后的网页内容。 */
function renderedHtmlSelection(view, tab, target) {
  const selected = selectedMarkdownHtml(view.dom);
  if (selected) return captureRenderedSelection(selected.root, tab, selected.range);
  const block = target?.closest(renderedMarkdownHtml) ||
    view.dom.querySelector('.md-preview__html-block.ProseMirror-selectednode > .md-preview__html-block-preview');
  if (!block || block.hidden) return null;
  const blockRange = block.ownerDocument.createRange();
  blockRange.selectNodeContents(block);
  return captureRenderedSelection(block, tab, blockRange);
}

/** 从文档状态生成快照。 */
function snapshotFromEditorState({ state, codeState, language, serialize, tab, readRenderedSelection }) {
  const fileName = tab.name || '';
  const documentPath = tab.path || '';
  if (codeState) {
    const main = codeState.selection.main;
    const hasSelection = !main.empty;
    return {
      mode: 'code',
      content: hasSelection ? codeState.sliceDoc(main.from, main.to) : codeState.doc.toString(),
      language,
      fileName,
      documentPath,
      startLine: hasSelection ? codeState.doc.lineAt(main.from).number : 1,
      isSelection: hasSelection,
    };
  }
  const { selection } = state;
  const { $from, $to } = selection;
  const code = selection.node?.type.name === 'code_block' ? selection.node
    : $from.sameParent($to) && $from.parent.type.name === 'code_block' ? $from.parent
    : null;
  if (code) {
    const from = selection.node || selection.empty ? 0 : $from.parentOffset;
    const to = selection.node || selection.empty ? code.content.size : $to.parentOffset;
    return {
      mode: 'code',
      content: code.textContent.slice(from, to),
      language: code.attrs.language || 'plaintext',
      fileName,
      documentPath,
      startLine: code.textContent.slice(0, from).split('\n').length,
      isSelection: !selection.empty,
    };
  }
  const rendered = readRenderedSelection?.();
  if (rendered) return rendered;
  const hasSelection = !selection.empty;
  const content = hasSelection
    ? serializeProseSelection(state, serialize)
    : serialize(persistentMilkdownDocument(state));
  return {
    mode: 'markdown',
    content: String(content || ''),
    language: 'markdown',
    fileName,
    documentPath,
    startLine: 1,
    isSelection: hasSelection,
  };
}

/** 为截图提取代码块、已渲染 HTML 或正文的内容快照。优先读取显式指定或当前聚焦的代码编辑器。 */
export function extractMilkdownSnapshot(editor, cmElement, fileName, documentPath) {
  const { view, serialize } = editor.action((ctx) => ({
    view: ctx.get(editorViewCtx),
    serialize: ctx.get(serializerCtx),
  }));
  if (!view || view.isDestroyed) return null;
  const activeElement = view.dom.ownerDocument.activeElement;
  const activeCmEl = cmElement || (view.dom.contains(activeElement) && activeElement.closest('.cm-editor'));
  const cm = activeCmEl ? CodeMirrorView.findFromDOM(activeCmEl) : null;
  const editorState = useEditorStore.getState();
  const tab = {
    name: fileName || editorState.tabs.find((tab) => tab.id === editorState.activeTabId)?.name,
    path: documentPath,
  };
  const htmlPayload = cm ? null : renderedHtmlSelection(view, tab);
  return htmlPayload || snapshotFromEditorState({
    state: view.state,
    codeState: cm?.state,
    language: cm && codeBlockLanguageForCm(view, activeCmEl),
    serialize,
    tab,
    /** 读取当前可见选区文本。 */
    readRenderedSelection: () => captureRenderedSelection(view.dom, tab),
  });
}

/** 异步读取剪贴板后先恢复原选区。若选区仍有效，向对应的代码或富文本编辑器派发粘贴事件。 */
export async function pasteMilkdownClipboard(view, cm, restore) {
  const clipboard = await readMenuClipboard();
  const { text, files, html } = clipboard;
  const sources = clipboardImageSources(clipboard);
  if ((!text && !files.length && !sources.length) || !restore()) return;
  const clipboardData = new DataTransfer();
  if (text) clipboardData.setData('text/plain', text);
  if (html) clipboardData.setData('text/html', html);
  if (clipboard.paths?.length || clipboard.uriList) {
    clipboardData.setData('text/uri-list', clipboard.paths?.join('\n') || clipboard.uriList);
  }
  for (const file of files) clipboardData.items.add(file);
  const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
  if (cm) cm.contentDOM.dispatchEvent(event);
  else if (files.length || sources.length) view.someProp('handlePaste', (handler) => handler(view, event, null));
  else view.pasteText(text, event);
}

/** 根据右键落点和选区生成菜单项，保留打开菜单时的内容与位置，避免异步命令误改后续文档。 */
export function milkdownContextItems({
  editor, target, selectionRoot, domRange, x, y, t, canReplayHistory, replayHistory, documentPath,
}) {
  const { view, serialize } = editor.action((ctx) => ({
    view: ctx.get(editorViewCtx),
    serialize: ctx.get(serializerCtx),
  }));
  const cmElement = target.closest('.cm-editor');
  const cm = cmElement ? CodeMirrorView.findFromDOM(cmElement) : null;
  const editorState = useEditorStore.getState();
  const activeTab = editorState.tabs.find((tab) => tab.id === editorState.activeTabId);
  const tab = {
    name: documentPath?.split(/[\\/]/).pop() || activeTab?.name,
    path: documentPath || activeTab?.path,
  };
  const rangeInCode = cm && domRange &&
    cm.contentDOM.contains(domRange.startContainer) && cm.contentDOM.contains(domRange.endContainer);
  const rangePayload = domRange && !rangeInCode && captureRenderedSelection(selectionRoot, tab, domRange);
  const nativeHtmlRange = domRange && selectedMarkdownHtml(selectionRoot, domRange);
  const htmlPayload = !cm && !domRange &&
    renderedHtmlSelection(view, tab, target);
  if (cm && cm.state.selection.main.empty) {
    const position = cm.posAtCoords({ x, y });
    if (position != null) cm.dispatch({ selection: { anchor: position } });
  } else if (!cm && !htmlPayload && !domRange && view.state.selection.empty && !selectedRange(view.dom)) {
    const position = view.posAtCoords({ left: x, top: y });
    if (position) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(position.pos))));
  }
  const selection = cm ? cm.state.selection : view.state.selection;
  // 截图命令直接读取打开菜单时的快照，无须重新聚焦编辑器。
  const renderedPayload = rangePayload || htmlPayload || (!cm && captureRenderedSelection(view.dom, tab));
  const snapshotState = {
    state: view.state,
    codeState: cm?.state,
    language: cm && codeBlockLanguageForCm(view, cmElement),
    serialize,
    tab,
  };
  /** 读取菜单操作所需快照。 */
  const readSnapshot = () => renderedPayload || snapshotFromEditorState(snapshotState);
  const doc = cm ? cm.state.doc : view.state.doc;
  const selectedImage = cm || renderedPayload ? '' : selectedImageSource(view.state);
  const selected = renderedPayload ? renderedPayload.content
    : cm ? cm.state.sliceDoc(selection.main.from, selection.main.to)
    : selection.node?.type.name === 'html_block' ? selection.node.attrs.value
    : view.state.doc.textBetween(selection.from, selection.to, '\n\n');
  /** 判断菜单对应的视图是否仍有效。 */
  const current = () => cm ? cm.dom.isConnected && cm.state.doc === doc : !view.isDestroyed && view.state.doc === doc;
  /** 在命令执行前恢复选区。 */
  const restore = () => {
    if (!current()) return false;
    if (cm) { cm.dispatch({ selection }); cm.focus(); }
    else {
      // 重复选择同一公式会展开源码并额外产生一步撤销记录。
      if (!view.state.selection.eq(selection)) view.dispatch(view.state.tr.setSelection(selection));
      view.focus();
    }
    return true;
  };
  /** 将编辑动作应用到选区。 */
  const edit = (text) => {
    if (!restore()) return;
    if (cm) cm.dispatch(cm.state.replaceSelection(text));
    else if (text === '') view.dispatch(view.state.tr.deleteSelection().scrollIntoView());
    else editor.action(insert(text, true));
  };
  /** 恢复焦点后调用编辑器命令。 */
  const run = (command, payload) => {
    if (!restore()) return;
    editor.action((ctx) => ctx.get(commandsCtx).call(command.key, payload));
    view.focus();
  };
  /** 执行历史回退或重做。 */
  const history = (command, direction) => {
    if (!restore()) return;
    if (!replayHistory?.(direction)) editor.action((ctx) => ctx.get(commandsCtx).call(command.key));
    view.focus();
  };
  /** 构建编辑菜单条目。 */
  const item = (key, action, disabled = false) => ({
    key, label: t(`editor.menu.${key}`), ...editingShortcutOf(key), run: action, disabled,
  });
  const inCode = Boolean(cm || view.state.selection.$from.parent.type.spec.code);
  const activeTextColor = editor.action((ctx) =>
    getActiveMilkdownTextColor(view.state, milkdownTextColorMark.type(ctx)),
  );
  const hotkeys = getResolvedHotkeys();
  /** 解析菜单快捷键。 */
  const binding = (id) => ({ keybinding: hotkeys[id], shortcut: formatKeybinding(hotkeys[id]) });
  return [
    item('undo', () => history(undoCommand, -1), undoDepth(view.state) === 0 && !canReplayHistory?.(-1)),
    item('redo', () => history(redoCommand, 1), redoDepth(view.state) === 0 && !canReplayHistory?.(1)),
    { key: 's1', separator: true },
    item('cut', async () => { await navigator.clipboard.writeText(selected); edit(''); }, !selected || Boolean(htmlPayload || nativeHtmlRange)),
    item('copy', () => selectedImage
      ? copyMarkdownImage(selectedImage, documentPath)
      : navigator.clipboard.writeText(selected), !selected && !selectedImage),
    item('paste', () => pasteMilkdownClipboard(view, cm, restore), Boolean(htmlPayload || nativeHtmlRange)),
    { key: 's2', separator: true },
    item('selectAll', () => {
      if (!restore()) return;
      if (cm) cm.dispatch({ selection: { anchor: 0, head: cm.state.doc.length } });
      else view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
    }),
    {
      key: 'snapshot',
      label: t('editor.menu.snapshot'),
      ...binding('captureSnapshot'),
      runOnPress: true,
      /** 打开选区快照面板。 */
      run: () => openSnapshotPayload(readSnapshot()),
    },
    {
      key: 'quickSnapshot',
      label: t('editor.menu.quickSnapshot'),
      ...binding('quickSnapshot'),
      runOnPress: true,
      /** 快速生成选区快照。 */
      run: () => runQuickSnapshot(readSnapshot()),
    },
    { key: 's3', separator: true },
    { key: 'bold', label: t('toolbar.bold'), ...binding('markdownBold'), disabled: inCode,
      /** 切换选区粗体。 */
      run: () => run(toggleStrongCommand) },
    { key: 'italic', label: t('toolbar.italic'), ...binding('markdownItalic'), disabled: inCode,
      /** 切换选区斜体。 */
      run: () => {
      if (!restore()) return;
      editor.action((ctx) => toggleMark(emphasisSchema.type(ctx), { marker: '*' })(view.state, view.dispatch.bind(view)));
    } },
    { key: 'strikethrough', label: t('toolbar.strikethrough'), ...binding('markdownStrikethrough'), disabled: inCode,
      /** 切换删除线。 */
      run: () => run(toggleStrikethroughCommand) },
    {
      key: 'textColor',
      label: activeTextColor ? t('toolbar.clearTextColor') : t('toolbar.textColor'),
      ...binding('markdownTextColor'),
      disabled: inCode,
      /** 修改选区文字颜色。 */
      run: () => {
        if (!restore()) return;
        editor.action((ctx) => {
          const markType = milkdownTextColorMark.type(ctx);
          if (activeTextColor) {
            if (clearMilkdownTextColor(view, markType)) view.focus();
            return;
          }
          const color = readLastTextColor();
          if (applyMilkdownTextColor(view, markType, color)) {
            rememberTextColor(color);
            view.focus();
          }
        });
      },
    },
    { key: 's4', separator: true },
    { key: 'heading', label: t('editor.menu.heading2'), ...binding('markdownHeading2'), disabled: inCode,
      /** 将当前块转换为二级标题。 */
      run: () => run(wrapInHeadingCommand, 2) },
    { key: 'blockquote', label: t('toolbar.blockquote'), ...binding('markdownQuote'), disabled: inCode,
      /** 将选区包进引用块。 */
      run: () => run(wrapInBlockquoteCommand) },
    { key: 'code', label: t('toolbar.code'), ...binding('markdownCodeBlock'), disabled: inCode,
      /** 插入未指定语言的代码块。 */
      run: () => run(createCodeBlockCommand, '') },
  ];
}
