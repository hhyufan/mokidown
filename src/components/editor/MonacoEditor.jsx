import i18n from '@/i18n';
import './editor-first-line-placeholder.scss';
/**
 * @file Monaco 编辑器封装模块。
 *
 * 该文件负责创建 Monaco 实例、桥接缓冲区与全局状态、同步主题与语言配置，
 * 并统一接入桌面端右键菜单和移动端选区增强交互。
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useImperativeHandle,
  forwardRef,
  useState,
  useCallback,
} from 'react';
import * as monaco from 'monaco-editor';
import { StandaloneServices } from 'monaco-editor/esm/vs/editor/standalone/browser/standaloneServices.js';
import { IUndoRedoService } from 'monaco-editor/esm/vs/platform/undoRedo/common/undoRedo.js';
import '@/monaco-worker';
import useEditorStore from '@store/useEditorStore';
import useConfigStore from '@store/useConfigStore';
import { layout } from '@components/ui/layout';
import { usePreviewTypography } from '@hooks/usePreviewTypography';
import { markdownLineDuration } from '@hooks/useMarkdownJumpFeedback';
import useLspStore from '@store/useLspStore';
import { attachMonacoLsp } from '@/services/monacoLsp';
import { languageSuggestionOptions } from '@/services/monacoLanguageServices';
import { watchMonacoProblems } from '@/services/monacoProblems';
import { markdownAnalysis } from '@/services/markdownAnalysis';
import useProblemsStore from '@store/useProblemsStore';
import { externalLink, openEditorLink } from '@utils/editorLinks';
import { getFileLanguage } from '@utils/fileLanguage';
import { initMonacoShiki, isMonacoShikiReady, getMonacoThemeName, refreshMonacoThemes } from '@utils/monacoShiki';
import { syncPluginLanguagesToMonaco } from '@/services/monacoPluginLanguages';
import usePluginContributions, { getPluginLanguageFeatures } from '@store/usePluginContributions';
import { buildMonacoFontFamily, watchMonacoFonts } from '@utils/monacoFonts';
import { formatTextColorOpenTag } from '@utils/color';
import { findEnclosingColorSpan } from '@utils/remarkMarkdownTextColor';
import { installIndentRainbow } from '@utils/monacoIndentRainbow';
import { setBuffer, getBuffer, registerEditorBufferFlusher } from '@utils/editorBuffer';
import { trimBackgroundModels } from '@utils/editorRetention';
import {
  markdownUndoStep,
  noteNativeMarkdownUndo,
  recordMarkdownEdit,
} from '@utils/markdownUndo';
import { registerPluginEditor } from '@/services/pluginEditor';
import {
  getDocumentViewState,
  setDocumentViewState,
  registerDocumentViewState,
  requestDocumentViewStateSave,
} from '@utils/documentViewState';
import MonacoContextMenu from './MonacoContextMenu';
import MobileSelectionBar from './MobileSelectionBar';
import MonacoSelectionHandles from './MonacoSelectionHandles';
import { useResponsiveLayout } from '@hooks/useResponsiveLayout';
import { getResolvedHotkeys } from '@hooks/useHotkeys';
import { configureMonacoHotkeys, disposeMonacoHotkeys } from '@/services/monacoHotkeys';
import { bindMonacoMarkdownPairs } from './monacoMarkdownPairs';
import { bindMonacoInlineAi } from './monacoInlineAi';
import { bindMonacoDefinitionPreview } from './monacoDefinitionPreview';
import { bindMermaidMonaco } from './mermaidMonaco';
import MarkdownCodeLanguageMenu from './MarkdownCodeLanguageMenu';
import './monaco-editor.scss';
import { sourceImageAt } from './markdownSections';
import { createMarkdownFoldingProvider } from './monacoMarkdownFolding';
import { bindMonacoBase64Folds } from './monacoBase64Folds';
import {
  compactModelEdits,
  createBase64Model,
  hasBase64Tokens,
  sourceModelOffset,
  sourceModelPosition,
  sourceModelRange,
  sourceModelValue,
} from './monacoBase64Projection';
import { monacoEditingCommands, pasteMonacoClipboard, pasteMonacoImages } from './monacoImagePaste';
import { readImagePasteEvent } from '@utils/clipboardImages';
import { handleEditingShortcut } from '@utils/basicEditingShortcuts';
import { bindMonacoFoldControls, replaceMonacoContent, restoreMonacoViewState, saveMonacoViewState } from './markdownSplitSync';
import { readMonacoSnapshot, registerSnapshotSource } from '@utils/snapshotCapture';
import { attachMonacoColorDecorations } from './monacoColorDecorations';
import MonacoColorPopover from './MonacoColorPopover';
import './monaco-color-decorations.scss';

// Monaco 会把连续输入合并为同一撤销步骤。以原生历史条目的身份对齐 Markdown 跨模式撤销，
// 只把分组标识传入共享历史，避免它间接持有已关闭文档的模型。
const nativeUndoGroups = new WeakMap();
const documentIds = new WeakMap();
const markdownFoldingProvider = monaco.languages.registerFoldingRangeProvider(
  'markdown',
  createMarkdownFoldingProvider(documentIds, markdownAnalysis),
);
if (import.meta.hot) import.meta.hot.dispose(() => markdownFoldingProvider.dispose());

/** 从标签的内存缓冲区读取最新内容，并为本地文件或虚拟文档建立稳定的模型地址。 */
function documentModelInfo(tab) {
  const language = getFileLanguage(tab.name);
  if (!monaco.languages.getLanguages().some((item) => item.id === language))
    monaco.languages.register({ id: language });
  return {
    value: getBuffer(tab.id, tab.content || ''),
    language,
    uri:
      tab.path && /^(?:[a-z]:[\\/]|\/)/i.test(tab.path)
        ? monaco.Uri.file(tab.path)
        : monaco.Uri.parse(
            `inmemory://mokidown/${encodeURIComponent(tab.id)}/${encodeURIComponent(tab.name)}`,
          ),
  };
}

/** 为当前标签创建可复用模型，并记录后台分析使用的标签标识。 */
function createDocumentModel(value, language, uri, tabId) {
  // 插件语言可能晚于文件打开才注册，纯文本阶段也要识别内嵌图片。
  const compactImages = language === 'markdown' || getPluginLanguageFeatures(language).base64Fold ||
    (language === 'plaintext' && value.length > 256 && /data:image\/[\w.+-]+;base64,/i.test(value));
  const model = createBase64Model(monaco, value, language, uri, compactImages);
  documentIds.set(model, tabId);
  return model;
}

/** 在释放模型前清除无法按 URI 安全复用的原生历史，普通磁盘文件沿用 Monaco 的保留策略。 */
function disposeDocumentModel(model) {
  if (model.uri.scheme === 'inmemory' || model.getLanguageId() === 'markdown' || hasBase64Tokens(model)) {
    // Markdown 的跨模式撤销由共享历史接管，释放原生记录以免重做时引用已销毁的模型。
    // 其他语言的图片令牌也只属于当前模型，按相同路径重开时无法再还原旧令牌。
    StandaloneServices.get(IUndoRedoService).removeElements(model.uri);
  }
  model.dispose();
}

/** 按编辑布局配置横向滚动条。 */
function horizontalScrollbarOptions(wrapped) {
  return { horizontal: wrapped ? 'hidden' : 'auto', horizontalScrollbarSize: wrapped ? 0 : 6 };
}

/**
 * Monaco 编辑器组件。
 *
 * 负责将当前活动标签映射到 Monaco 模型，并通过 ref 向工具栏和工作区暴露编辑操作。
 * 同一实例保留各标签的撤销栈和视口，只增量更新主题、排版与语言。
 *
 * @param {object} props 组件属性。
 * @param {string} [props.className] 附加到容器上的样式类名。
 * @param {string|null} [props.tabId] 指定要显示的标签，省略时跟随活动标签，传 null 时卸下模型。
 * @param {Function} [props.onAutoSave] 按标签标识提交自动保存请求。
 * @param {Function} [props.onOpenFile] 在工作区打开链接或定义跳转指向的文件。
 * @param {object} [props.appHotkeyHandlers] 编辑器聚焦时仍需响应的应用快捷键处理函数。
 * @param {Function} [props.onEditorReady] 挂载后接收编辑器实例，解绑时接收 null。
 * @param {Function} [props.onActiveTextColorChange] 同步当前文字颜色，供工具栏显示。
 * @param {import('react').ForwardedRef<object>} ref 暴露给父组件的编辑器操作句柄。
 * @returns {JSX.Element} Monaco 编辑器及其配套浮层。
 */
const MonacoEditorComponent = forwardRef(function MonacoEditorComponent(
  { className, onAutoSave, onOpenFile, appHotkeyHandlers = {}, onEditorReady, onActiveTextColorChange, tabId },
  ref,
) {
  const containerRef = useRef(null);
  const editorRef = useRef(null);
  const onActiveTextColorChangeRef = useRef(onActiveTextColorChange);
  onActiveTextColorChangeRef.current = onActiveTextColorChange;
  // 快捷键回调通过 ref 传递：它们来自上层工作区，身份每次渲染都可能变化，
  // 放进依赖数组会导致反复重注册 Monaco 命令。
  const hotkeyHandlersRef = useRef(appHotkeyHandlers);
  hotkeyHandlersRef.current = appHotkeyHandlers;
  const modelsRef = useRef(new Map());
  const suppressModelChangeRef = useRef(false);
  const replayingHistoryRef = useRef(false);
  const pendingJump = useProblemsStore((state) => state.pendingJump);
  const highlightJumpRef = useRef(null);

  // 编辑器只关心当前激活的是哪个标签页，不直接订阅正文内容，因此输入过程
  // 不会反向触发本组件或其他内容感知组件的 React 重渲染。
  const activeTabId = useEditorStore((s) => (tabId === undefined ? s.activeTabId : tabId));
  const currentTabIdRef = useRef(activeTabId);
  const tabsRevision = useEditorStore((s) => s.tabsRevision);
  const languageRevision = useLspStore((s) => s.revision);
  const pluginLanguageRevision = usePluginContributions((s) => s.languageRevision);

  const fontSize = useConfigStore((s) => s.fontSize);
  const { fontSize: previewSize = 14, lineHeight: previewHeight = 24 } = usePreviewTypography();
  const fontFamilyBase = useConfigStore((s) => s.fontFamily);
  const lineHeight = useConfigStore((s) => s.lineHeight);
  const tabSize = useConfigStore((s) => s.tabSize);
  const wordWrap = useConfigStore((s) => s.wordWrap);
  const lineNumbers = useConfigStore((s) => s.lineNumbers);
  const minimap = useConfigStore((s) => s.minimap);
  const renderWhitespaceEnabled = useConfigStore((s) => s.renderWhitespaceEnabled);
  const insertSpaces = useConfigStore((s) => s.insertSpaces);

  const fontFamily = buildMonacoFontFamily(fontFamilyBase);

  const [highlighterReady, setHighlighterReady] = useState(isMonacoShikiReady());
  const [contextMenu, setContextMenu] = useState({ visible: false, x: 0, y: 0 });
  // 这里通过 state 暴露 Monaco 实例，而不只放在 ref 中，是为了让
  // `MobileSelectionBar` 在编辑器初始化完成后重新运行副作用；若只传 ref，
  // 由于 ref 对象本身稳定，工具栏监听可能永远挂在空实例上。
  const [editorInstance, setEditorInstance] = useState(null);
  const [codeLanguageMenu, setCodeLanguageMenu] = useState(null);
  const [colorPick, setColorPick] = useState(null);

  /** 从容器接收粘贴内容。 */
  const handleContainerPaste = useCallback((event) => {
    const { files, sources } = readImagePasteEvent(event.clipboardData);
    if (!files.length && !sources.length) return;
    event.preventDefault();
    event.stopPropagation();
    event.nativeEvent.stopImmediatePropagation?.();
    const editor = editorRef.current;
    if (!editor) return;
    void pasteMonacoImages(editor, files, sources, true).catch((error) => {
      console.warn('[paste] Failed to store pasted image:', error);
    });
  }, []);
  /** 关闭围栏语言菜单。 */
  const closeCodeLanguageMenu = useCallback(() => setCodeLanguageMenu(null), []);
  const { isAndroid, isMobileLayout, isTouchLike } = useResponsiveLayout();
  // 只在实例创建时读取这份快照，后续配置单独更新，避免重建实例并丢失撤销栈。
  const initialOptions = useRef({
    minimap, fontSize, fontFamily, lineHeight, lineNumbers, wordWrap, renderWhitespaceEnabled, isAndroid,
  });
  // 仅在真实移动端触摸布局或 Android 运行时启用移动端选区能力。像带触摸屏的
  // Windows 笔记本虽然也会上报触摸能力，但交互上仍更适合保留桌面端的
  // 原生选区与右键菜单流程。
  const useSelectionBar = isAndroid || (isMobileLayout && isTouchLike);
  // 使用 ref 保存最新布局标记，让初始化时只注册一次的 `onContextMenu`
  // 回调也能读到最新状态，而不需要重复订阅。
  const useSelectionBarRef = useRef(useSelectionBar);
  useSelectionBarRef.current = useSelectionBar;

  /**
   * 关闭桌面端自定义右键菜单并重置其定位状态。
   *
   * @returns {void}
   */
  const closeContextMenu = useCallback(() => {
    setContextMenu({ visible: false, x: 0, y: 0 });
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      /** 获取已挂载的 Monaco 实例。 */
      getEditor: () => editorRef.current,
      /** 读取模型的实时正文。 */
      getCurrentValue: () => sourceModelValue(editorRef.current?.getModel()),
      /** 查询选区当前文字颜色。 */
      getActiveTextColor() {
        const editor = editorRef.current;
        const model = editor?.getModel();
        const selection = editor?.getSelection();
        if (!model || !selection || selection.startLineNumber !== selection.endLineNumber) {
          return null;
        }
        const line = model.getLineContent(selection.startLineNumber);
        const span = findEnclosingColorSpan(
          line,
          selection.startColumn - 1,
          selection.endColumn - 1,
        );
        return span?.color ?? null;
      },
      /** 将工具栏操作交给源码编辑器。 */
      handleToolbarAction(action) {
        if (action?.command !== 'textColor') return false;
        const editor = editorRef.current;
        const model = editor?.getModel();
        const selection = editor?.getSelection();
        if (!editor || !model || !selection) return false;

        const sameLine = selection.startLineNumber === selection.endLineNumber;
        const lineText = sameLine ? model.getLineContent(selection.startLineNumber) : '';
        const enclosing = sameLine
          ? findEnclosingColorSpan(lineText, selection.startColumn - 1, selection.endColumn - 1)
          : null;

        if (action.clear) {
          if (!enclosing) {
            editor.focus();
            return true;
          }
          const inner = lineText.slice(enclosing.openEnd, enclosing.closeStart);
          const lineNumber = selection.startLineNumber;
          editor.executeEdits('toolbar', [
            {
              range: new monaco.Range(
                lineNumber,
                enclosing.openStart + 1,
                lineNumber,
                enclosing.closeEnd + 1,
              ),
              text: inner,
              forceMoveMarkers: true,
            },
          ]);
          editor.setSelection(
            new monaco.Selection(
              lineNumber,
              enclosing.openStart + 1,
              lineNumber,
              enclosing.openStart + 1 + inner.length,
            ),
          );
          editor.focus();
          return true;
        }

        const openTag = formatTextColorOpenTag(action.color);
        if (!openTag) return false;

        if (enclosing) {
          const lineNumber = selection.startLineNumber;
          editor.executeEdits('toolbar', [
            {
              range: new monaco.Range(
                lineNumber,
                enclosing.openStart + 1,
                lineNumber,
                enclosing.openEnd + 1,
              ),
              text: openTag,
              forceMoveMarkers: true,
            },
          ]);
          editor.focus();
          return true;
        }

        const selectedText = sourceModelRange(model, selection);
        const closeTag = '</span>';
        editor.executeEdits('toolbar', [
          {
            range: selection,
            text: `${openTag}${selectedText}${closeTag}`,
            forceMoveMarkers: true,
          },
        ]);
        const start = selection.getStartPosition();
        if (selectedText && sameLine) {
          editor.setSelection(
            new monaco.Selection(
              start.lineNumber,
              start.column + openTag.length,
              start.lineNumber,
              start.column + openTag.length + selectedText.length,
            ),
          );
        } else if (!selectedText) {
          editor.setPosition({
            lineNumber: start.lineNumber,
            column: start.column + openTag.length,
          });
        }
        editor.focus();
        return true;
      },
      /** 向光标处写入文字。 */
      insertText(text) {
        const editor = editorRef.current;
        if (!editor) return;
        const selection = editor.getSelection();
        editor.executeEdits('toolbar', [
          {
            range: selection,
            text,
            forceMoveMarkers: true,
          },
        ]);
        editor.focus();
      },
      /** 为选区两端插入标记。 */
      wrapSelection(before, after) {
        const editor = editorRef.current;
        if (!editor) return;
        const selection = editor.getSelection();
        const selectedText = sourceModelRange(editor.getModel(), selection);
        editor.executeEdits('toolbar', [
          {
            range: selection,
            text: before + selectedText + after,
            forceMoveMarkers: true,
          },
        ]);
        if (selectedText) {
          const newStart = selection.getStartPosition();
          editor.setSelection(
            new monaco.Selection(
              newStart.lineNumber,
              newStart.column + before.length,
              newStart.lineNumber,
              newStart.column + before.length + selectedText.length,
            ),
          );
        }
        editor.focus();
      },
    }),
    [],
  );

  /** 重放工作区历史操作。 */
  const replayHistory = useCallback((direction) => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (model?.getLanguageId() !== 'markdown') return false;
    if (direction < 0 ? model.canUndo() : model.canRedo()) return false;
    const tabId = currentTabIdRef.current;
    const step = markdownUndoStep(tabId, direction, getBuffer(tabId));
    if (!step) return false;
    const position = editor.getPosition();
    replayingHistoryRef.current = true;
    try {
      model.setValue(step.text);
      if (position) editor.setPosition(model.validatePosition(position));
      step.commit();
      return true;
    } finally {
      replayingHistoryRef.current = false;
    }
  }, []);

  const onAutoSaveRef = useRef(onAutoSave);
  onAutoSaveRef.current = onAutoSave;
  const onOpenFileRef = useRef(onOpenFile);
  onOpenFileRef.current = onOpenFile;

  // Monaco 实例只初始化一次，后续通过 model 与 options 更新内容和表现。
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const models = modelsRef.current;
    const {
      minimap, fontSize, fontFamily, lineHeight, lineNumbers, wordWrap, renderWhitespaceEnabled, isAndroid,
    } = initialOptions.current;
    const { markTabDirty, setCursorPosition, setCharacterCount } = useEditorStore.getState();

    const isDark = document.documentElement.dataset.theme === 'dark';
    const initialTheme = getMonacoThemeName(isDark);
    const tab = useEditorStore.getState().tabs.find((item) => item.id === currentTabIdRef.current);
    const initial = tab ? documentModelInfo(tab) : null;
    const initialModel = initial
      ? createDocumentModel(initial.value, initial.language, initial.uri, tab.id)
      : null;
    const initialView = tab ? getDocumentViewState(tab.id, 'monaco') : null;
    if (tab)
      modelsRef.current.set(tab.id, {
        model: initialModel,
        syncedValue: initial.value,
        syncedVersion: initialModel.getVersionId(),
        viewState: initialView,
        contentRevision: tab.contentRevision ?? 0,
      });
    currentTabIdRef.current = tab?.id || null;

    const editor = monaco.editor.create(container, {
      // 直接挂载活动文档，省去临时空白模型的创建和销毁。
      model: initialModel,
      placeholder: i18n.t('editor.firstLinePlaceholder'),
      theme: initialTheme,
      minimap,
      fontSize,
      fontFamily,
      lineHeight,
      suggestLineHeight: Math.max(30, lineHeight),
      lineNumbers: lineNumbers ? 'on' : 'off',
      wordWrap: wordWrap ? 'on' : 'off',
      wrappingStrategy: 'advanced',
      wrappingIndent: 'same',
      scrollBeyondLastLine: false,
      renderWhitespace: renderWhitespaceEnabled ? 'boundary' : 'selection',
      detectIndentation: false,
      smoothScrolling: true,
      cursorBlinking: 'smooth',
      cursorSmoothCaretAnimation: 'on',
      padding: { top: 16, bottom: 16 },
      glyphMargin: false,
      colorDecorators: false,
      folding: true,
      links: true,
      contextmenu: false,
      fixedOverflowWidgets: true,
      overviewRulerBorder: false,
      renderLineHighlight: 'none',
      unusualLineTerminators: 'off',
      // 桌面端只让隐藏的文本框承载输入法组合文本，避免软换行时整行文字覆盖可视行。
      accessibilitySupport: isAndroid ? 'auto' : 'off',
      scrollbar: {
        verticalScrollbarSize: 6,
        ...horizontalScrollbarOptions(wordWrap),
        useShadows: false,
      },
    });

    editorRef.current = editor;
    /** 根据模型内容更新空白提示。 */
    const updatePlaceholder = () => editor.updateOptions({ placeholder: i18n.t('editor.firstLinePlaceholder') });
    i18n.on('languageChanged', updatePlaceholder);
    const stopIndentRainbow = installIndentRainbow(editor, monaco);
    const stopBase64Folds = bindMonacoBase64Folds(editor, monaco);
    const stopDefinitionPreview = bindMonacoDefinitionPreview(monaco, editor);
    const stopFoldControls = bindMonacoFoldControls(editor, () => currentTabIdRef.current);
    // 运行时可能临时关闭换行，须跟随实际换行状态恢复横向滚动条。
    /** 跟随布局同步水平滚动条。 */
    const syncHorizontalScrollbar = () => {
      const wrapped = editor.getOption(monaco.editor.EditorOption.wrappingInfo).wrappingColumn >= 0;
      const current = editor.getOption(monaco.editor.EditorOption.scrollbar);
      const options = horizontalScrollbarOptions(wrapped);
      if (current.horizontalScrollbarSize !== options.horizontalScrollbarSize) {
        editor.updateOptions({ scrollbar: options });
      }
    };
    editor.onDidChangeConfiguration((event) => {
      if (
        event.hasChanged(monaco.editor.EditorOption.wrappingInfo) ||
        event.hasChanged(monaco.editor.EditorOption.scrollbar)
      )
        syncHorizontalScrollbar();
    });
    syncHorizontalScrollbar();
    restoreMonacoViewState(editor, initialView);
    const stopSessionView = registerDocumentViewState(
      'monaco',
      () => currentTabIdRef.current,
      () => saveMonacoViewState(editor),
    );
    const stopSnapshotSource = registerSnapshotSource('monaco', () => {
      const tab = useEditorStore.getState().tabs.find((item) => item.id === currentTabIdRef.current);
      return readMonacoSnapshot(editor, tab);
    });
    editor.onDidChangeCursorSelection(requestDocumentViewStateSave);
    editor.onDidScrollChange(requestDocumentViewStateSave);
    setEditorInstance(editor);
    const linkOpener = monaco.editor.registerLinkOpener({
      /** 展开代码块语言选择。 */
      async open(resource) {
        if (resource.scheme === 'file') {
          if (resource.path.endsWith('/')) return false;
          try {
            return await onOpenFileRef.current(resource.fsPath, resource.path.split('/').pop());
          } catch (_) {
            return false;
          }
        }
        const url = externalLink(resource.toString());
        if (!url) return false;
        try {
          await openEditorLink(url);
        } catch (error) {
          console.error('Unable to open link:', error);
        }
        return true;
      },
    });

    let charCountScheduled = false;
    let charCountTimer = null;
    let autoSaveTimer = null;
    const pendingAutoSave = new Map();
    let isComposing = false;
    // 连续回车后又触发软换行时，旧布局的滚动目标可能已过期，在下一帧复核光标位置。
    let caretFrame = 0;
    /** 停止自动跟随输入点。 */
    const cancelFollow = () => {
      if (caretFrame) cancelAnimationFrame(caretFrame);
      caretFrame = 0;
    };
    /** 输入后保持光标可见。 */
    const followInput = () => {
      if (caretFrame || !editor.hasTextFocus()) return;
      caretFrame = requestAnimationFrame(() => {
        caretFrame = 0;
        const position = editor.getPosition();
        if (!position || !editor.hasTextFocus() || !editor.getSelection()?.isEmpty()) return;
        const bottom = editor.getTopForPosition(position.lineNumber, position.column)
          + editor.getOption(monaco.editor.EditorOption.lineHeight);
        const height = editor.getLayoutInfo().height;
        if (height && bottom > editor.getScrollTop() + height - 16)
          editor.setScrollTop(bottom - height + 16, monaco.editor.ScrollType.Immediate);
      });
    };
    editor.onDidChangeModel(cancelFollow);
    editor.onMouseDown(cancelFollow);
    container.addEventListener('wheel', cancelFollow, { capture: true, passive: true });

    /**
     * 节流更新字符统计，降低频繁输入时的全局状态写入成本。
     */
    const scheduleCharCount = () => {
      if (charCountScheduled) return;
      charCountScheduled = true;
      charCountTimer = setTimeout(() => {
        charCountTimer = null;
        charCountScheduled = false;
        if (editorRef.current) {
          setCharacterCount(sourceModelValue(editorRef.current.getModel()).length);
        }
      }, 250);
    };

    /**
     * 分批提交待保存的标签。只处理仍打开且内容修订号一致的文档，
     * 避免延迟回调误保存外部重载后的版本。输入法组字结束后再安排下一批。
     */
    const flushAutoSave = () => {
      const tabs = useEditorStore.getState().tabs;
      for (const [tabId, revision] of pendingAutoSave) {
        const tab = tabs.find((item) => item.id === tabId);
        if (tab && (tab.contentRevision ?? 0) === revision) onAutoSaveRef.current?.(tabId);
      }
      pendingAutoSave.clear();
    };
    /** 合并短时间内的保存请求。 */
    const scheduleAutoSave = () => {
      if (isComposing || autoSaveTimer !== null) return;
      autoSaveTimer = setTimeout(() => {
        autoSaveTimer = null;
        if (isComposing) return;
        flushAutoSave();
      }, 300);
    };

    // 组合输入跟踪。监听器挂在编辑器自身的事件分发器上，编辑器 dispose 时会一并
    // 清理，因此这里不保存 disposable——之前把它存在局部变量里、并在「搜索跳转」
    // 事件中提前 dispose，会让 `isComposing` 永久停在释放那一刻的值。
    editor.onDidCompositionStart(() => {
      isComposing = true;
      if (autoSaveTimer !== null) {
        clearTimeout(autoSaveTimer);
        autoSaveTimer = null;
      }
    });
    editor.onDidCompositionEnd(() => {
      isComposing = false;
      followInput();
      // 输入法结束后 Monaco 可能才派发最后一次变更，先让它写入缓冲区再自动保存。
      if (pendingAutoSave.size) scheduleAutoSave();
    });

    editor.onDidChangeModelContent((event) => {
      if (suppressModelChangeRef.current) return;
      const tabId = currentTabIdRef.current;
      if (!tabId) return;
      const entry = models.get(tabId);
      if (!entry || entry.model !== editor.getModel()) return;
      const revision = entry.contentRevision ?? 0;
      const tab = useEditorStore.getState().tabs.find((item) => item.id === tabId);
      if (!tab || (tab.contentRevision ?? 0) !== revision) return;
      const value = sourceModelValue(entry.model, event);
      entry.syncedVersion = entry.model.getVersionId();
      entry.syncedValue = value;
      // 图片的展开和收起只改变模型表示，原文一致时无需记入历史或触发保存。
      if (value === getBuffer(tabId)) return;
      if (!event.isFlush && !event.isUndoing && !event.isRedoing) followInput();
      const model = editor.getModel();
      if (!replayingHistoryRef.current && model?.getLanguageId() === 'markdown') {
        if (event.isUndoing || event.isRedoing) {
          noteNativeMarkdownUndo(tabId, event.isUndoing ? -1 : 1);
        } else if (!event.isFlush) {
          const before = getBuffer(tabId);
          if (before !== value) {
            const element = StandaloneServices.get(IUndoRedoService).getLastElement(model.uri);
            if (element && !nativeUndoGroups.has(element)) nativeUndoGroups.set(element, Symbol());
            recordMarkdownEdit(
              tabId,
              element ? nativeUndoGroups.get(element) : undefined,
              before,
              value,
            );
          }
        }
      }
      // 1. 先同步写入编辑缓冲区，让预览、大纲等消费者按各自节流节奏读取。
      setBuffer(tabId, value);
      // 2. 立即标记当前标签，避免快速切换后标错文档。已标记的标签不会重复更新。
      // 字数统计和自动保存各自节流。
      markTabDirty(tabId, true);
      scheduleCharCount();
      pendingAutoSave.set(tabId, revision);
      scheduleAutoSave();
    });

    const stopBufferFlusher = registerEditorBufferFlusher(
      () => currentTabIdRef.current,
      () => {
        if (isComposing) return;
        const tabId = currentTabIdRef.current;
        const tab = useEditorStore.getState().tabs.find((item) => item.id === tabId);
        const entry = modelsRef.current.get(tabId);
        if (!tab || !entry || entry.model !== editor.getModel() ||
            entry.contentRevision !== (tab.contentRevision ?? 0))
          return;
        // Monaco 建模时会统一混合换行。没有编辑的模型不能用显示文本覆盖原始缓冲区。
        if (entry.syncedVersion === entry.model.getVersionId()) return;
        const value = sourceModelValue(entry.model);
        entry.syncedVersion = entry.model.getVersionId();
        entry.syncedValue = value;
        if (tabId && value !== getBuffer(tabId)) {
          setBuffer(tabId, value);
          markTabDirty(tabId, true);
        }
      },
    );
    // 插件以完整原文的 UTF-16 偏移读写，Monaco 的行列号则基于紧凑文本。
    // 同批修改在写入前一次换算，确保后面的修改不受前面替换长度的影响。
    const stopPluginEditor = registerPluginEditor(
      () => currentTabIdRef.current,
      (edits) => {
        if (isComposing) throw new Error(i18n.t('pluginErrors.composing'));
        const model = editor.getModel();
        if (!model) throw new Error('Editor model unavailable');
        editor.pushUndoStop();
        const applied = editor.executeEdits(
          'mokidown.plugin',
          compactModelEdits(model, edits).map((edit) => {
            const start = model.getPositionAt(edit.from),
              end = model.getPositionAt(edit.to);
            return {
              range: {
                startLineNumber: start.lineNumber,
                startColumn: start.column,
                endLineNumber: end.lineNumber,
                endColumn: end.column,
              },
              text: edit.text,
              forceMoveMarkers: true,
            };
          }),
        );
        editor.pushUndoStop();
        if (!applied) throw new Error(i18n.t('pluginErrors.sourceEditor'));
        return sourceModelValue(model);
      },
      {
        /** 把演示笔记的插入点映射到当前源码视口，不移动键盘焦点。 */
        sourceCaret: (offset) => {
          const node = editor.getDomNode();
          const model = editor.getModel();
          if (!node?.getClientRects().length || !model || isComposing) return null;
          const position = model.getPositionAt(offset);
          editor.setPosition(position);
          editor.revealPositionInCenterIfOutsideViewport(position, monaco.editor.ScrollType.Immediate);
          const point = editor.getScrolledVisiblePosition(position);
          if (!point) return null;
          const box = node.getBoundingClientRect();
          return { left: box.left + point.left, top: box.top + point.top, height: point.height, width: 2 };
        },
        /** 读取源码选择范围。 */
        getSelection: () => {
          const model = editor.getModel(),
            range = editor.getSelection();
          if (!model || !range) throw new Error('Editor selection unavailable');
          return {
            from: sourceModelOffset(model, range.getStartPosition()),
            to: sourceModelOffset(model, range.getEndPosition()),
          };
        },
        /** 恢复指定的源码选择范围。 */
        setSelection: ({ from, to }) => {
          if (isComposing) throw new Error(i18n.t('pluginErrors.composing'));
          const model = editor.getModel();
          if (!model) throw new Error('Editor model unavailable');
          const start = sourceModelPosition(model, from, stopBase64Folds.reveal);
          const end = from === to ? start : sourceModelPosition(model, to, stopBase64Folds.reveal);
          editor.setSelection({
            startLineNumber: start.lineNumber,
            startColumn: start.column,
            endLineNumber: end.lineNumber,
            endColumn: end.column,
          });
          editor.revealPositionInCenter(start);
          editor.focus();
        },
      },
    );

    let lastReportedTextColor;
    /** 同步工具栏文字颜色。 */
    const syncActiveTextColor = () => {
      const model = editor.getModel();
      const selection = editor.getSelection();
      let next = null;
      if (model && selection && selection.startLineNumber === selection.endLineNumber) {
        const line = model.getLineContent(selection.startLineNumber);
        next =
          findEnclosingColorSpan(line, selection.startColumn - 1, selection.endColumn - 1)?.color ??
          null;
      }
      if (next !== lastReportedTextColor) {
        lastReportedTextColor = next;
        onActiveTextColorChangeRef.current?.(next);
      }
    };

    editor.onDidChangeCursorPosition((e) => {
      setCursorPosition({
        lineNumber: e.position.lineNumber,
        column: e.position.column,
      });
    });
    editor.onDidChangeCursorSelection(syncActiveTextColor);
    editor.onDidChangeModel(syncActiveTextColor);
    editor.onDidChangeModelContent(syncActiveTextColor);
    syncActiveTextColor();

    // 统一的右键菜单与长按入口。Monaco 的 `onContextMenu` 既会在桌面右键时
    // 触发，也会在 Android 长按时触发，并且事件负载自带目标位置，省去了
    // 根据原始坐标手动反查命中位置的步骤。
    //
    // 同一个事件分流为两种交互：
    // 1. 触摸端：自动补出手指落点处的单词选区，再交给 `MobileSelectionBar`
    //    监听选区变化后自行展示。
    // 2. 桌面端：在鼠标位置弹出既有的 `MonacoContextMenu`。
    //
    // 两种场景下都需要阻止底层浏览器默认行为，避免 WebView 原生长按放大镜
    // 或页面级右键菜单与应用内交互相互抢占。
    editor.onContextMenu((event) => {
      const browserEvent = event.event?.browserEvent ?? event.event;
      browserEvent?.preventDefault?.();
      browserEvent?.stopPropagation?.();

      const targetPosition = event.target?.position;
      const image = sourceImageAt(editor.getModel(), targetPosition);
      const selection = editor.getSelection();
      const selectionEmpty = !selection || selection.isEmpty();

      if (useSelectionBarRef.current && !image) {
        // 触摸路径需要先补出一个可操作选区：先把光标放到按压位置，再扩展到
        // 周围单词范围，便于后续移动端操作条接管。
        if (targetPosition && selectionEmpty) {
          editor.setPosition(targetPosition);
          editor.focus();
          // 这里直接读取 model 的单词边界，而不是依赖 `smartSelect.expand`，
          // 因为移动端裁剪版 Monaco 未必包含对应 contribution。
          const model = editor.getModel();
          const word = model?.getWordAtPosition(targetPosition);
          if (word) {
            editor.setSelection({
              startLineNumber: targetPosition.lineNumber,
              startColumn: word.startColumn,
              endLineNumber: targetPosition.lineNumber,
              endColumn: word.endColumn,
            });
          }
        }
        // 触摸端不弹原生菜单，交由 `MobileSelectionBar` 基于新选区自行显示操作条。
        return;
      }

      // 桌面端右键路径：把已有上下文菜单钉在鼠标位置，并限制在视口范围内。
      const menuWidth = 220;
      const menuHeight = 340;
      const rawX = browserEvent?.clientX ?? 0;
      const rawY = browserEvent?.clientY ?? 0;
      const x = Math.min(rawX, window.innerWidth - menuWidth - 8);
      const y = Math.min(rawY, window.innerHeight - menuHeight - 8);
      setContextMenu({ visible: true, x, y, position: targetPosition, image });
    });

    initMonacoShiki()
      .then(() => {
        if (!editorRef.current) return;
        syncPluginLanguagesToMonaco(monaco, refreshMonacoThemes);
        setHighlighterReady(true);
        const dark = document.documentElement.dataset.theme === 'dark';
        try {
          monaco.editor.setTheme(getMonacoThemeName(dark));
        } catch (error) {
          console.error('[mokidown/highlight] failed to apply Monaco theme:', error);
          try {
            monaco.editor.setTheme(dark ? 'vs-dark' : 'vs');
          } catch (_) {
            /* Monaco 内置主题同样不可用时保持当前主题，不影响编辑。 */
          }
        }
      })
      .catch((error) => {
        console.error('[mokidown/highlight] Monaco highlight bootstrap rejected:', error);
      });

    let jumpDecoration = null;
    let jumpDecorTimer = null;
    /** 替换上一次跳转标记，空行只清除旧标记，避免留下整行底线。 */
    const showJumpLine = (range, options, duration) => {
      clearTimeout(jumpDecorTimer);
      jumpDecoration?.clear();
      if (!range) return;
      jumpDecoration = editor.createDecorationsCollection([{ range, options }]);
      jumpDecorTimer = setTimeout(() => {
        jumpDecoration?.clear();
        jumpDecoration = null;
      }, duration);
    };

    /**
     * 响应大纲跳转事件，将编辑器视口定位到目标行。
     *
     * @param {CustomEvent} e 包含目标行号的跳转事件。
     */
    const handleOutlineJump = (e) => {
      const { line, tabId } = e.detail ?? {};
      if (!currentTabIdRef.current || (tabId && tabId !== currentTabIdRef.current)) return;
      const model = editor.getModel();
      if (!model || !Number.isInteger(line) || line < 1 || line > model.getLineCount()) return;
      editor.setPosition({ lineNumber: line, column: 1 });
      editor.getContribution('editor.contrib.folding')?.revealCursor?.();
      editor.revealLineInCenter(line);
      editor.focus();
      // 行内装饰随 Monaco 的软换行重新分段，同时排除续行的虚拟缩进。
      const start = model.getLineFirstNonWhitespaceColumn(line);
      const end = model.getLineLastNonWhitespaceColumn(line);
      showJumpLine(
        start ? new monaco.Range(line, start, line, end) : null,
        { inlineClassName: 'outline-jump-highlight' },
        markdownLineDuration,
      );
    };
    window.addEventListener('outline:jump', handleOutlineJump);

    /** 搜索已单独选中匹配文本，保留其原有的整行淡出提示。 */
    highlightJumpRef.current = (line, className, duration) =>
      showJumpLine(new monaco.Range(line, 1, line, 1), { isWholeLine: true, className }, duration);

    /**
     * 吞掉已取消请求带来的未处理拒绝，避免无意义的全局报错提示。
     *
     * @param {PromiseRejectionEvent} e 浏览器未处理拒绝事件。
     */
    const handleUnhandledRejection = (e) => {
      if (e.reason?.name === 'Canceled') e.preventDefault();
    };
    window.addEventListener('unhandledrejection', handleUnhandledRejection);

    const closedTabs = useEditorStore.subscribe((state, previous) => {
      if (state.tabs === previous.tabs) return;
      const openIds = new Set(state.tabs.map((item) => item.id));
      for (const [id, entry] of modelsRef.current) {
        if (!openIds.has(id) && entry.model !== editor.getModel()) {
          disposeDocumentModel(entry.model);
          modelsRef.current.delete(id);
        }
      }
    });

    /** 按容器实际尺寸重排编辑器。 */
    const layout = () => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      const current = editor.getLayoutInfo();
      if (width > 0 && height > 0 && (current.width !== width || current.height !== height)) {
        // 尺寸变化回调发生在绘制前，layout() 会同步绘制新视口。
        editor.layout({ width, height });
      }
    };
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(layout);
    resize?.observe(container);
    if (!resize) window.addEventListener('resize', layout);
    const stopFontWatch = watchMonacoFonts(monaco, layout);
    layout();
    return () => {
      i18n.off('languageChanged', updatePlaceholder);
      stopFontWatch();
      resize?.disconnect();
      if (!resize) window.removeEventListener('resize', layout);
      window.removeEventListener('outline:jump', handleOutlineJump);
      highlightJumpRef.current = null;
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
      if (jumpDecorTimer) clearTimeout(jumpDecorTimer);
      cancelFollow();
      container.removeEventListener('wheel', cancelFollow, true);
      if (charCountTimer !== null) clearTimeout(charCountTimer);
      if (autoSaveTimer !== null) clearTimeout(autoSaveTimer);
      if (!isComposing) flushAutoSave();
      closedTabs();
      stopBufferFlusher();
      stopPluginEditor();
      stopSessionView();
      stopSnapshotSource();
      stopFoldControls();
      linkOpener.dispose();
      stopIndentRainbow();
      stopBase64Folds();
      stopDefinitionPreview?.();
      editor.dispose();
      for (const entry of models.values()) disposeDocumentModel(entry.model);
      models.clear();
      editorRef.current = null;
      setEditorInstance(null);
      onActiveTextColorChangeRef.current?.(null);
    };
  }, []);

  useLayoutEffect(() => {
    if (!onEditorReady) return;
    onEditorReady(editorRef.current);
    return () => onEditorReady(null);
  }, [onEditorReady]);

  // 切换标签时先保存视口，按标签标识复用模型和撤销栈。改名导致 URI 改变时，
  // 用最新缓冲区创建新模型，待编辑器切换完成后再释放旧模型。
  // 仅在原文或内容修订号变化时调用 setValue，避免普通切换重置原生撤销历史。
  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const tab = activeTabId
      ? useEditorStore.getState().tabs.find((t) => t.id === activeTabId) || null
      : null;
    const previousId = currentTabIdRef.current;
    const previous = modelsRef.current.get(previousId);
    if (previousId !== activeTabId && previous) {
      previous.viewState = saveMonacoViewState(editor);
      setDocumentViewState(previousId, 'monaco', previous.viewState);
    }
    if (!activeTabId || !tab) {
      currentTabIdRef.current = null;
      // 先让旧模型接收失焦事件。直接卸载聚焦的输入框会让 Monaco 在下次挂载后
      // 仍把文本快捷键判为未激活，导致能打字却无法用 End、方向键等移动光标。
      const focused = document.activeElement;
      if (editor.hasTextFocus() && editor.getDomNode()?.contains(focused)) focused.blur();
      suppressModelChangeRef.current = true;
      editor.setModel(null);
      suppressModelChangeRef.current = false;
      trimBackgroundModels(modelsRef.current, useEditorStore.getState().tabs, null, disposeDocumentModel);
      setContextMenu((menu) => (menu.visible ? { ...menu, visible: false } : menu));
      closeCodeLanguageMenu();
      return;
    }

    currentTabIdRef.current = activeTabId;
    const { value: newValue, language: lang, uri } = documentModelInfo(tab);
    let entry = modelsRef.current.get(activeTabId);
    let replacedModel = null;
    if (!entry || entry.model.uri.toString() !== uri.toString()) {
      const replaced = entry;
      entry = {
        model: createDocumentModel(newValue, lang, uri, activeTabId),
        syncedValue: newValue,
        viewState: getDocumentViewState(activeTabId, 'monaco'),
      };
      entry.syncedVersion = entry.model.getVersionId();
      modelsRef.current.set(activeTabId, entry);
      replacedModel = replaced?.model;
    }
    const switchedModel = editor.getModel() !== entry.model;
    if (switchedModel) {
      suppressModelChangeRef.current = true;
      editor.setModel(entry.model);
      suppressModelChangeRef.current = false;
      setContextMenu((menu) => (menu.visible ? { ...menu, visible: false } : menu));
    }
    if (replacedModel) disposeDocumentModel(replacedModel);
    trimBackgroundModels(modelsRef.current, useEditorStore.getState().tabs, activeTabId, disposeDocumentModel);

    if (
      entry.syncedValue !== newValue ||
      (entry.contentRevision !== undefined && entry.contentRevision !== (tab.contentRevision ?? 0))
    ) {
      suppressModelChangeRef.current = true;
      replaceMonacoContent(editor, newValue);
      entry.syncedValue = newValue;
      entry.syncedVersion = entry.model.getVersionId();
      suppressModelChangeRef.current = false;
    }
    entry.contentRevision = tab.contentRevision ?? 0;

    const model = editor.getModel();
    if (model) {
      useProblemsStore.getState().registerDocument({
        tabId: tab.id,
        fileName: tab.name,
        filePath: tab.path || '',
        uri: model.uri.toString(),
        modelUri: model.uri.toString(),
      });
      // 只在语言真的变化时才切换。`setModelLanguage` 会销毁并重建该 model 的
      // 分词状态；对 Monaco 按需加载的语言，还会重新走一遍异步 tokenizer loader。
      // 在外部改动、同步回写等场景下反复调用，会让可见行短暂失去 token，
      // 表现就是「高亮闪烁 / 部分行丢色」。
      if (model.getLanguageId() !== lang) {
        monaco.editor.setModelLanguage(model, lang);
      }
      // 仅更新活动模型。独立版 editor.updateOptions 写入共享配置会重置对比栏的缩进。
      const desiredTabSize = lang === 'mgtree' ? 2 : tabSize;
      const desiredInsertSpaces = lang === 'mgtree' ? true : insertSpaces;
      const modelOptions = model.getOptions();
      if (
        modelOptions.tabSize !== desiredTabSize ||
        modelOptions.insertSpaces !== desiredInsertSpaces
      ) {
        model.updateOptions({ tabSize: desiredTabSize, insertSpaces: desiredInsertSpaces });
      }
    }
    if (switchedModel) {
      restoreMonacoViewState(editor, entry.viewState, activeTabId);
      // 在工作区捕获快照前绘制恢复后的视口。
      editor.render(true);
    }

    useEditorStore.getState().setCharacterCount(newValue.length);
  }, [
    activeTabId,
    closeCodeLanguageMenu,
    tabsRevision,
    languageRevision,
    pluginLanguageRevision,
    insertSpaces,
    tabSize,
  ]);

  useLayoutEffect(() => {
    if (!editorRef.current) return;
    syncPluginLanguagesToMonaco(monaco, refreshMonacoThemes);
  }, [pluginLanguageRevision]);

  useEffect(() => {
    editorRef.current?.updateOptions({
      renderWhitespace: renderWhitespaceEnabled ? 'boundary' : 'selection',
    });
  }, [renderWhitespaceEnabled]);

  useEffect(() => {
    if (!editorInstance || !pendingJump || pendingJump.tabId !== activeTabId) return;
    // 延迟挂载或切换标签时，旧请求可能已失效。只在当前模型恢复视图后消费对应的定位。
    if (useProblemsStore.getState().pendingJump !== pendingJump) return;
    const model = editorInstance.getModel();
    if (!model || model !== modelsRef.current.get(activeTabId)?.model) return;
    const { start, end } = pendingJump.range;
    const range = model.validateRange(
      new monaco.Range(start.line + 1, start.character + 1, end.line + 1, end.character + 1),
    );
    editorInstance.setSelection(range);
    editorInstance.revealRangeInCenter(range);
    editorInstance.focus();
    if (pendingJump.kind === 'markdown') {
      highlightJumpRef.current?.(range.startLineNumber, 'search-jump-highlight', 1800);
    }
    useProblemsStore.getState().finishJump(pendingJump.token);
  }, [pendingJump, activeTabId, editorInstance]);

  useEffect(() => {
    if (!editorInstance) return undefined;
    const binding = attachMonacoColorDecorations(monaco, editorInstance, (info) =>
      setColorPick(info),
    );
    return () => binding.dispose();
  }, [editorInstance]);

  useEffect(() => {
    setColorPick(null);
  }, [activeTabId]);

  useEffect(() => {
    if (!editorInstance) return;
    return bindMonacoMarkdownPairs(monaco, editorInstance, setCodeLanguageMenu);
  }, [editorInstance]);

  useEffect(() => {
    if (editorInstance && activeTabId != null) return bindMonacoInlineAi(monaco, editorInstance);
  }, [editorInstance, activeTabId]);

  useEffect(() => {
    if (editorInstance) return bindMermaidMonaco(monaco, editorInstance);
  }, [editorInstance]);

  useEffect(() => {
    if (!editorInstance) return;
    let binding;
    /** 服务切换时关闭旧候选并根据当前模型更新文档词汇补全。 */
    const resetSuggestions = () => {
      editorInstance.trigger('language-services', 'hideSuggestWidget', null);
      editorInstance.trigger('language-services', 'closeParameterHints', null);
      const model = editorInstance.getModel();
      if (model) editorInstance.updateOptions(languageSuggestionOptions(model.getLanguageId()));
    };
    /** 绑定编辑器命令和事件。 */
    const bind = () => {
      binding?.dispose();
      const tab = useEditorStore
        .getState()
        .tabs.find((item) => item.id === currentTabIdRef.current);
      const model = editorInstance.getModel();
      resetSuggestions();
      binding = model && tab ? attachMonacoLsp(monaco, model, tab) : null;
    };
    bind();
    const problemWatcher = watchMonacoProblems(monaco, editorInstance);
    const modelChanged = editorInstance.onDidChangeModel(bind);
    const languageChanged = editorInstance.onDidChangeModelLanguage(bind);
    const configChanged = useLspStore.subscribe((state, previous) => {
      if (state.revision !== previous.revision && binding?.refresh(state, previous)) resetSuggestions();
    });
    const saved = useEditorStore.subscribe((state, previous) => {
      const tab = state.tabs.find((tab) => tab.id === currentTabIdRef.current);
      const before = previous.tabs.find((candidate) => candidate.id === tab?.id);
      if (tab && before?.modified && !tab.modified) binding?.save?.();
    });
    // 将定义位置解析为工作区标签，使跨文件跳转可以直接打开目标文档。
    const opener = monaco.editor.registerEditorOpener({
      /** 将定义跳转交给工作区打开。 */
      async openCodeEditor(source, resource, selection) {
        if (source !== editorInstance || resource.scheme !== 'file') return false;
        try {
          if (!await onOpenFileRef.current(resource.fsPath, resource.path.split('/').pop())) return false;
          setTimeout(() => {
            const position = selection?.startLineNumber
              ? { lineNumber: selection.startLineNumber, column: selection.startColumn }
              : selection;
            if (position) {
              editorInstance.setPosition(position);
              editorInstance.revealPositionInCenter(position);
            }
            editorInstance.focus();
          }, 0);
          return true;
        } catch (_) {
          return false;
        }
      },
    });
    return () => {
      binding?.dispose();
      modelChanged.dispose();
      languageChanged.dispose();
      configChanged();
      saved();
      opener.dispose();
      problemWatcher.dispose();
    };
  }, [editorInstance]);

  // 编辑器获得焦点时 Monaco 会吞掉自己认识的按键，全局监听收不到事件，因此
  // 应用级快捷键必须在这里再注册一次；同时把用户改过的编辑器键位写进 Monaco。
  useEffect(() => {
    if (!editorInstance) return undefined;
    /** 向当前模型应用编辑操作。 */
    const apply = () =>
      configureMonacoHotkeys(monaco, getResolvedHotkeys(), {
        appHandlers: hotkeyHandlersRef.current,
      });
    apply();
    // 键位变化时重配：先释放旧规则，避免旧键位残留。
    const unsubscribe = useConfigStore.subscribe((state, previous) => {
      if (state.hotkeys !== previous.hotkeys) apply();
    });
    return () => {
      unsubscribe();
      disposeMonacoHotkeys();
    };
  }, [editorInstance]);

  // 主题切换时优先使用 Shiki 主题，若高亮器尚未就绪则回退到 Monaco 默认主题。
  useEffect(() => {
    const observer = new MutationObserver(() => {
      const isDark = document.documentElement.dataset.theme === 'dark';
      if (highlighterReady) {
        try {
          monaco.editor.setTheme(getMonacoThemeName(isDark));
        } catch (_) {
          monaco.editor.setTheme(isDark ? 'vs-dark' : 'vs');
        }
      } else {
        monaco.editor.setTheme(isDark ? 'vs-dark' : 'vs');
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => observer.disconnect();
  }, [highlighterReady]);

  useEffect(() => {
    if (editorRef.current) {
      editorRef.current.updateOptions({
        fontSize,
        fontFamily,
        lineHeight,
        suggestLineHeight: Math.max(30, lineHeight),
      });
    }
  }, [fontSize, fontFamily, lineHeight]);

  useEffect(() => {
    if (editorRef.current) {
      editorRef.current.updateOptions({
        wordWrap: wordWrap ? 'on' : 'off',
        scrollbar: horizontalScrollbarOptions(wordWrap),
        lineNumbers: lineNumbers ? 'on' : 'off',
        minimap,
      });
    }
  }, [wordWrap, lineNumbers, minimap]);

  return (
    <>
      <div
        ref={containerRef}
        className={`monaco-editor-container ${className || ''}`}
        {...layout.variable('--md-hover-font', `${previewSize}px/${previewHeight / previewSize} var(--font-app)`)}
        // 再额外拦截一层容器级原生右键菜单，避免长按或右键冒泡穿透 Monaco
        // 视图节点后，又把宿主浏览器默认菜单弹出来。
        onContextMenu={(e) => e.preventDefault()}
        onPasteCapture={handleContainerPaste}
        onKeyDownCapture={(event) => {
          const editor = editorRef.current;
          if (!editor?.hasTextFocus()) return;
          if (handleEditingShortcut(event.nativeEvent, (action, custom) => {
            const direction = action === 'undo' ? -1 : action === 'redo' ? 1 : 0;
            if (direction && replayHistory(direction)) return true;
            if (!custom) return false;
            if (action === 'paste') {
              void pasteMonacoClipboard(editor).catch((error) => console.warn('[paste]', error));
            } else editor.trigger('shortcut', monacoEditingCommands[action], null);
            return true;
          })) event.stopPropagation();
        }}
      />
      {activeTabId != null && (!useSelectionBar || contextMenu.image) && (
        <MonacoContextMenu
          visible={contextMenu.visible}
          x={contextMenu.x}
          y={contextMenu.y}
          position={contextMenu.position}
          image={contextMenu.image}
          onClose={closeContextMenu}
          editorRef={editorRef}
          replayHistory={replayHistory}
        />
      )}
      <MobileSelectionBar
        editor={editorInstance}
        enabled={activeTabId != null && useSelectionBar}
        containerRef={containerRef}
      />
      <MonacoSelectionHandles
        editor={editorInstance}
        enabled={activeTabId != null && useSelectionBar}
      />
      <MarkdownCodeLanguageMenu
        request={activeTabId == null ? null : codeLanguageMenu}
        onClose={closeCodeLanguageMenu}
      />
      {colorPick && (
        <MonacoColorPopover info={colorPick} onClose={() => setColorPick(null)} />
      )}
    </>
  );
});

export default MonacoEditorComponent;
