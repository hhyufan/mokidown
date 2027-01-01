import { layout } from '@components/ui/layout';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Tooltip } from '@components/ui';
import { invoke } from '@tauri-apps/api/core';
import { CheckOutlined, CloseOutlined, EditOutlined, EyeOutlined, HistoryOutlined, SwapOutlined } from '@components/ui/icons';
import ScrollEdgeShadows from '@components/editor/ScrollEdgeShadows';
import useHistoryStore, { comparisonDrafts, comparisonForTab, isMarkdownComparison } from '@store/useHistoryStore';
import useEditorStore from '@store/useEditorStore';
import useThemeStore from '@store/useThemeStore';
import { installIndentRainbow } from '@utils/monacoIndentRainbow';
import useConfigStore from '@store/useConfigStore';
import useNotificationStore from '@store/useNotificationStore';
import { updateRecoveryDraft } from '@/services/recoveryService';
import { bindMonacoInlineAi } from '@components/editor/monacoInlineAi';
import { bindMonacoDiffLsp } from '@components/editor/monacoDiffLsp';
import { useFileManager } from '@hooks/useFileManager';
import { useEditorBufferContent } from '@hooks/useEditorBufferContent';
import useComparisonTypography from '@hooks/useComparisonTypography';
import { broadcastToPlugins, executePluginCommand, sendToPlugin } from '@utils/pluginBus';
import { getBuffer, flushEditorBuffer } from '@utils/editorBuffer';
import {
  clearMarkdownUndo,
  markdownUndoDirection,
  markdownUndoStep,
  recordMarkdownEdit,
} from '@utils/markdownUndo';
import { sha256 } from '../../../shared/plugin-package.mjs';
import { watchGitReference, watchResource } from '@/services/resourceWatch';
import { historyCapture, readFileContent, writeFileContent } from '@utils/tauriApi';
import { withFileOperation } from '@/services/localFileGuard';
import { reconcileFileChange } from '@/services/localFileOperations';
import { reportRuntimeLog } from '@/services/runtimeLogs';
import { getFileLanguage } from '@utils/fileLanguage';
import {
  hasSelectedHistoryChanges,
  historyAddition,
  historyReplacement,
  historySourceDiffOptions,
  restoreSelectedHistoryChanges,
} from '@utils/historyChanges';
import { mountHistorySourceArrows } from './historySourceArrows';
import { mountHistorySourceFoldLabels } from './historySourceFoldLabels';
import MokiStatusEmpty from '@components/moki/MokiStatusEmpty';
import MilkdownTooltips from '@components/editor/MilkdownTooltips';
import MonacoContextMenu from '@components/editor/MonacoContextMenu';
import { monacoEditingCommands, pasteMonacoClipboard } from '@components/editor/monacoImagePaste';
import { bindMonacoBase64Folds } from '@components/editor/monacoBase64Folds';
import { bindMonacoDiffFolds } from '@components/editor/monacoDiffFolds';
import { attachMonacoColorDecorations } from '@components/editor/monacoColorDecorations';
import MonacoColorPopover from '@components/editor/MonacoColorPopover';
import '@components/editor/monaco-editor.scss';
import { handleEditingShortcut } from '@utils/basicEditingShortcuts';
import { matchesHotkey, replacedHotkey } from '@hooks/useHotkeys';
import { isCapturingShortcut } from '@/configs/hotkeys';
import { isImeComposing } from '@utils/keyboard';
import { MONACO_ACTION_IDS } from '@/services/monacoHotkeys';
import { readMonacoSnapshot, registerSnapshotSource } from '@utils/snapshotCapture';
import MarkdownHistoryDiff, {
  HISTORY_FOLD_CONTEXT,
  HISTORY_FOLD_MINIMUM,
} from './MarkdownHistoryDiff';
import { useMarkdownHistoryComparison } from './useMarkdownHistoryComparison';
import { prepareMonacoRuntime } from '@utils/monacoRuntimeBoot';
import { buildMonacoFontFamily, watchMonacoFonts } from '@utils/monacoFonts';
import { comparisonFiles } from './comparisonFiles';
import ComparisonFileLabel from './ComparisonFileLabel';
import './history.scss';

/** 格式化历史时间戳。 */
function formatTime(timestamp) {
  return new Date(timestamp).toLocaleString();
}

/** 统一对比用的换行。 */
const normalizeLines = (text) => text.replace(/\r\n|\r/g, '\n');
const NO_CHANGES = [];
const COMPARISON_OPEN_TIMEOUT_MS = 15000;
/** 生成初始差异折叠状态。 */
const defaultFoldState = () => ({ defaultExpanded: false, overrides: new Map() });
const sourceHotkeys = Object.keys(MONACO_ACTION_IDS);

/** 读取指定 Git 引用的内容。 */
async function readGitReference(external, { path, reference }) {
  const content = await invoke('git_reference_text', {
    directory: external.repository, gitPath: external.gitEdit.gitPath, path, reference,
  });
  return { success: true, content: content ?? '', missing: content === null };
}

/** 规范化用于匹配的路径。 */
function comparablePath(path) {
  const normalized = String(path || '').replaceAll('\\', '/');
  return /^(?:[a-z]:|\/\/)/i.test(normalized) ? normalized.toLowerCase() : normalized;
}

/** 为应用后的版本记录历史。 */
async function captureAppliedHistory(path, previousContent, content, restoredFrom, onError) {
  if (!path || /^[a-z][a-z\d+.-]*:\/\//i.test(path)) return;
  let accessDenied = false;
  /** 保存当前内容快照。 */
  const capture = async (...args) => {
    try {
      return (await historyCapture(...args)) !== false || !args[2]?.force;
    } catch (error) {
      const detail = error?.message || String(error);
      accessDenied ||= /\bos error (?:5|13)\b|access is denied|permission denied|拒绝访问/i.test(
        detail,
      );
      console.warn('[history] snapshot failed:', error);
      return false;
    }
  };
  const previousSaved = await capture(path, previousContent);
  const latestSaved = await capture(path, content, {
    force: true,
    ...(restoredFrom !== undefined ? { restoredFrom } : {}),
  });
  if (previousSaved || latestSaved) useHistoryStore.getState().notifyHistoryWrite(path);
  if (!previousSaved || !latestSaved)
    onError(accessDenied ? 'history.snapshotAccessDenied' : 'history.snapshotFailed');
}

/** 挂载源码历史对比编辑器。 */
function MonacoHistoryDiff({
  original,
  modified,
  originalName,
  originalPath,
  openFile,
  editable,
  fileName,
  documentPath,
  active,
  theme,
  fontSize,
  fontFamily,
  lineHeight,
  tabSize,
  arrowLabels,
  busy,
  noChanges,
  initiallyExpanded,
  onDraftChange,
  onRevert,
  onSelectionReady,
  onSplitChange,
  onDiffComputed,
  onReadyChange,
  onErrorChange,
  apiRef,
}) {
  const { t } = useTranslation();
  const containerRef = useRef(null);
  const diffRef = useRef(null);
  const contextEditorRef = useRef(null);
  const [contextMenu, setContextMenu] = useState(null);
  const [colorPick, setColorPick] = useState(null);
  /** 撤下差异菜单。 */
  const closeContextMenu = useCallback(() => setContextMenu(null), []);
  const originalModelRef = useRef(null);
  const modifiedModelRef = useRef(null);
  const runtimeRef = useRef(null);
  const foldLabelsRef = useRef(null);
  const [ready, setReady] = useState(false);
  const insertSpaces = useConfigStore((state) => state.insertSpaces);
  const [error, setError] = useState('');
  const updatingRef = useRef(false);
  const latestRef = useRef(null);

  const originalLanguage = useMemo(() => getFileLanguage(originalName || ''), [originalName]);
  const language = useMemo(() => getFileLanguage(fileName || ''), [fileName]);
  const mono = useMemo(() => buildMonacoFontFamily(fontFamily), [fontFamily]);
  latestRef.current = {
    original,
    modified,
    openFile,
    originalLanguage,
    language,
    fileName,
    documentPath,
    t,
    theme,
    fontSize,
    mono,
    lineHeight,
    arrowLabels,
    busy,
    initiallyExpanded,
    onDraftChange,
    onRevert,
    onSelectionReady,
    onSplitChange,
    onDiffComputed,
  };

  useEffect(() => {
    if (!containerRef.current) return undefined;
    let cancelled = false;
    let revealFrame = 0;
    const listeners = [];
    /** 反馈对比加载错误。 */
    const fail = (failure) => {
      if (!cancelled) setError(String(failure?.message || failure));
    };
    Promise.all([
      import('monaco-editor'),
      import('@utils/monacoShiki'),
      import('@/monaco-worker'),
      prepareMonacoRuntime(),
    ])
      .then(async ([monaco, { getMonacoThemeName }]) => {
        if (cancelled || !containerRef.current) return;
        runtimeRef.current = { monaco, getMonacoThemeName };
        const props = latestRef.current;
        const theme = getMonacoThemeName(props.theme === 'dark');
        monaco.editor.setTheme(theme);
        const diff = monaco.editor.createDiffEditor(containerRef.current, {
          theme,
          automaticLayout: true,
          readOnly: props.busy,
          originalEditable: false,
          renderSideBySide: true,
          useInlineViewWhenSpaceIsLimited: false,
          renderOverviewRuler: false,
          overviewRulerBorder: false,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          renderLineHighlight: 'none',
          glyphMargin: true,
          lineDecorationsWidth: 22,
          renderMarginRevertIcon: false,
          renderGutterMenu: false,
          fixedOverflowWidgets: true,
          folding: false,
          lineNumbers: 'on',
          wordWrap: 'on',
          diffWordWrap: 'on',
          wrappingStrategy: 'advanced',
          renderWhitespace: 'boundary',
          fontSize: props.fontSize,
          fontFamily: props.mono,
          lineHeight: props.lineHeight,
          diffAlgorithm: 'advanced',
          ...historySourceDiffOptions,
          hideUnchangedRegions: {
            enabled: true,
            contextLineCount: HISTORY_FOLD_CONTEXT,
            minimumLineCount: HISTORY_FOLD_MINIMUM,
            revealLineCount: 2,
          },
          scrollbar: {
            verticalScrollbarSize: 6,
            horizontal: 'hidden',
            horizontalScrollbarSize: 0,
            useShadows: false,
          },
        });
        diffRef.current = diff;
        listeners.push({ dispose: bindMonacoDiffFolds(containerRef.current) });
        const originalModel = monaco.editor.createModel(props.original, props.originalLanguage);
        originalModelRef.current = originalModel;
        const modifiedModel = monaco.editor.createModel(props.modified, props.language);
        modifiedModelRef.current = modifiedModel;
        const originalEditor = diff.getOriginalEditor(),
          modifiedEditor = diff.getModifiedEditor();
        contextEditorRef.current = modifiedEditor;
        listeners.push({ dispose: bindMonacoInlineAi(monaco, modifiedEditor) });
        for (const editor of [originalEditor, modifiedEditor]) {
          listeners.push({ dispose: bindMonacoBase64Folds(editor, monaco) });
        }
        listeners.push(
          attachMonacoColorDecorations(monaco, originalEditor, null, { interactive: false }),
        );
        listeners.push(
          attachMonacoColorDecorations(monaco, modifiedEditor, setColorPick, {
            /** 判断是否能执行对比操作。 */
            interactive: () => !latestRef.current.busy,
          }),
        );
        listeners.push({ dispose: watchMonacoFonts(monaco) });
        modifiedEditor.updateOptions?.({ contextmenu: false });
        const contextListener = modifiedEditor.onContextMenu?.((event) => {
          const mouse = event.event.browserEvent ?? event.event;
          mouse.preventDefault();
          mouse.stopPropagation();
          setContextMenu({ x: mouse.clientX, y: mouse.clientY, position: event.target?.position });
        });
        if (contextListener) listeners.push(contextListener);
        const modifiedDom = modifiedEditor.getDomNode?.();
        if (modifiedDom) {
          const stopSnapshot = registerSnapshotSource(modifiedDom, () =>
            readMonacoSnapshot(modifiedEditor, {
              name: latestRef.current.fileName,
              path: latestRef.current.documentPath,
            }),
          );
          listeners.push({ dispose: stopSnapshot });
        }
        listeners.push({
          dispose: installIndentRainbow(originalEditor, monaco),
        });
        listeners.push({
          dispose: installIndentRainbow(modifiedEditor, monaco),
        });
        const arrows = modifiedEditor.onDidScrollChange
          ? mountHistorySourceArrows(containerRef.current, modifiedEditor)
          : null;
        if (arrows) listeners.push(arrows);
        /** 同步左右面板布局。 */
        const updateSplit = () => {
          if (cancelled || !containerRef.current) return;
          const offset =
            modifiedEditor.getContainerDomNode().getBoundingClientRect().left -
            containerRef.current.getBoundingClientRect().left;
          if (offset > 0) latestRef.current.onSplitChange(offset);
        };
        listeners.push(originalEditor.onDidLayoutChange(updateSplit));
        listeners.push(modifiedEditor.onDidLayoutChange(updateSplit));
        let side = 'modified';
        let computedVersion = -1;
        let computed;
        let expandInitial = props.initiallyExpanded;
        /** 读取已折叠的差异范围。 */
        const readFolds = () => diff.saveViewState?.()?.modelState?.collapsedRegions;
        /** 向宿主报告本次对比状态。 */
        const reportComparison = () => {
          if (!computed || computedVersion !== modifiedModel.getVersionId()) return;
          const regions = readFolds();
          const folds = Array.isArray(regions)
            ? regions.map(({ range }) => range).filter(([start, end]) => end > start)
            : null;
          latestRef.current.onDiffComputed({
            ...computed,
            folds,
            foldableCount: regions?.length ?? 0,
          });
        };
        for (const editor of [originalEditor, modifiedEditor]) {
          if (editor.onDidChangeHiddenAreas)
            listeners.push(
              editor.onDidChangeHiddenAreas(() => {
                if (editor === modifiedEditor) reportComparison();
              }),
            );
        }
        /** 取得当前侧的选区。 */
        const getSelection = () =>
          (side === 'original' ? originalEditor : modifiedEditor).getSelection();
        /** 同步依赖选区的操作状态。 */
        const updateSelectionReady = () => {
          latestRef.current.onSelectionReady(
            computedVersion === modifiedModel.getVersionId() &&
              hasSelectedHistoryChanges(diff.getLineChanges(), getSelection(), side),
          );
        };
        for (const [name, editor] of [
          ['original', originalEditor],
          ['modified', modifiedEditor],
        ]) {
          listeners.push(
            editor.onDidFocusEditorText(() => {
              side = name;
              updateSelectionReady();
            }),
            editor.onDidChangeCursorSelection(() => {
              if (side === name) updateSelectionReady();
            }),
          );
        }
        listeners.push(
          originalModel.onDidChangeContent(() => {
            computedVersion = -1;
            arrows?.update([]);
            latestRef.current.onSelectionReady(false);
          }),
        );
        listeners.push(
          modifiedModel.onDidChangeContent(() => {
            arrows?.update([]);
            latestRef.current.onSelectionReady(false);
            if (!updatingRef.current) latestRef.current.onDraftChange(modifiedModel.getValue());
          }),
        );
        listeners.push(
          diff.onDidUpdateDiff(() => {
            const changes = diff.getLineChanges();
            computedVersion = modifiedModel.getVersionId();
            updateArrows(changes);
            updateSelectionReady();
            computed = changes && {
              original: normalizeLines(originalModel.getValue()),
              modified: normalizeLines(modifiedModel.getValue()),
              changes,
            };
            if (computed && expandInitial) {
              expandInitial = false;
              diff.showAllUnchangedRegions?.();
            }
            reportComparison();
          }),
        );
        /** 恢复变更并保留选中侧。 */
        const restore = (changes, selection, selectedSide) => {
          if (latestRef.current.busy || computedVersion !== modifiedModel.getVersionId()) return;
          const content = restoreSelectedHistoryChanges(
            originalModel.getValue(),
            modifiedModel.getValue(),
            changes,
            selection,
            selectedSide,
          );
          if (content === modifiedModel.getValue()) return;
          if (latestRef.current.onRevert) {
            latestRef.current.onRevert(content);
            return;
          }
          modifiedEditor.pushUndoStop();
          modifiedEditor.executeEdits('history-selection', [
            { range: modifiedModel.getFullModelRange(), text: content },
          ]);
          modifiedEditor.pushUndoStop();
        };
        /** 回退指定的差异区块。 */
        const restoreChange = (change) => {
          const originalSide = !change.modifiedEndLineNumber;
          const startLineNumber = originalSide
            ? change.originalStartLineNumber
            : change.modifiedStartLineNumber;
          const endLineNumber = originalSide
            ? change.originalEndLineNumber
            : change.modifiedEndLineNumber;
          restore(
            [change],
            { startLineNumber, endLineNumber, endColumn: Infinity },
            originalSide ? 'original' : 'modified',
          );
        };
        /** 刷新差异行间的操作箭头。 */
        const updateArrows = (changes) => {
          if (!arrows) return;
          const { arrowLabels: labels, busy: locked } = latestRef.current;
          arrows.update(
            locked
              ? []
              : (changes || []).flatMap((change) => {
                  const {
                    modifiedStartLineNumber: ms,
                    modifiedEndLineNumber: me,
                  } = change;
                  const actions = [];
                  const replacement = historyReplacement(change);
                  if (replacement)
                    actions.push({
                      line: ms,
                      after: !me,
                      direction: 'right',
                      label: labels.revert,
                      /** 应用替换版本。 */
                      run: () => restoreChange(replacement),
                    });
                  const addition = historyAddition(change);
                  if (addition)
                    actions.push({
                      line: addition.modifiedStartLineNumber,
                      direction: 'left',
                      label: labels.remove,
                      /** 作为新增内容应用。 */
                      run: () => restoreChange(addition),
                    });
                  return actions;
                }),
          );
        };
        apiRef.current = {
          /** 定位指定的差异区块。 */
          goToDiff(direction) {
            diff.goToDiff(direction);
          },
          /** 请求重排差异操作入口。 */
          refreshArrows() {
            if (computedVersion === modifiedModel.getVersionId())
              updateArrows(diff.getLineChanges());
          },
          /** 批量展开或收起未改动部分。 */
          setAllFolds(expanded) {
            if (expanded) diff.showAllUnchangedRegions?.();
            else diff.collapseAllUnchangedRegions?.();
            reportComparison();
          },
          /** 提取选中的源码文本。 */
          getSelectedContent() {
            if (computedVersion !== modifiedModel.getVersionId()) return null;
            const changes = diff.getLineChanges();
            const selection = getSelection();
            if (!hasSelectedHistoryChanges(changes, selection, side)) return null;
            return restoreSelectedHistoryChanges(
              originalModel.getValue(),
              modifiedModel.getValue(),
              changes,
              selection,
              side,
            );
          },
          restoreChange,
        };
        diff.setModel({ original: originalModel, modified: modifiedModel });
        const foldLabels = mountHistorySourceFoldLabels(containerRef.current, (...args) =>
          latestRef.current.t(...args),
        );
        listeners.push(foldLabels);
        foldLabelsRef.current = foldLabels;
        updateSplit();
        await diff.waitForDiff();
        if (cancelled) return;
        if (expandInitial) {
          expandInitial = false;
          diff.showAllUnchangedRegions();
        }
        // 等 Monaco 在下一次绘制前应用差异折叠。序列化的折叠记录只用于保存状态，
        // 窗格实际显示的行数可能更多。
        revealFrame = requestAnimationFrame(() => {
          if (cancelled) return;
          try {
            updateSplit();
            originalEditor.render?.(true);
            modifiedEditor.render?.(true);
            setReady(true);
          } catch (failure) {
            fail(failure);
          }
        });
      })
      .catch(fail);

    return () => {
      cancelled = true;
      if (revealFrame) cancelAnimationFrame(revealFrame);
      listeners.forEach((listener) => listener.dispose());
      apiRef.current = null;
      diffRef.current?.dispose();
      originalModelRef.current?.dispose();
      modifiedModelRef.current?.dispose();
      diffRef.current = null;
      contextEditorRef.current = null;
      runtimeRef.current = null;
      foldLabelsRef.current = null;
      originalModelRef.current = null;
      modifiedModelRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    updatingRef.current = true;
    try {
      if (originalModelRef.current && originalModelRef.current.getValue() !== original)
        originalModelRef.current.setValue(original);
      if (modifiedModelRef.current && modifiedModelRef.current.getValue() !== modified)
        modifiedModelRef.current.setValue(modified);
    } finally {
      updatingRef.current = false;
    }
  }, [original, modified]);

  useEffect(() => {
    const monaco = runtimeRef.current?.monaco;
    if (!monaco) return;
    if (originalModelRef.current)
      monaco.editor.setModelLanguage(originalModelRef.current, originalLanguage);
    if (modifiedModelRef.current)
      monaco.editor.setModelLanguage(modifiedModelRef.current, language);
  }, [originalLanguage, language]);

  useEffect(() => {
    if (!ready) return;
    // 单独配置模型。给独立版 DiffEditor 传 tabSize 会重写共享配置并重新推断空格模式。
    for (const model of [originalModelRef.current, modifiedModelRef.current]) {
      model?.updateOptions?.(
        model.getLanguageId() === 'mgtree' ? { tabSize: 2, insertSpaces: true } : { tabSize, insertSpaces },
      );
    }
  }, [ready, originalLanguage, language, tabSize, insertSpaces]);

  useEffect(() => {
    if (!ready || !active || noChanges || !diffRef.current) return;
    return bindMonacoDiffLsp(
      runtimeRef.current.monaco,
      diffRef.current,
      { name: originalName, path: originalPath },
      { name: fileName, path: documentPath, readOnly: !editable },
      (path, name) => latestRef.current.openFile(path, name),
    );
  }, [ready, active, noChanges, originalName, originalPath, fileName, documentPath, editable]);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (runtime && diffRef.current)
      runtime.monaco.editor.setTheme(runtime.getMonacoThemeName(theme === 'dark'));
    diffRef.current?.updateOptions({
      readOnly: busy,
      fontSize,
      fontFamily: mono,
      lineHeight,
    });
  }, [theme, busy, fontSize, mono, lineHeight]);

  useEffect(() => {
    apiRef.current?.refreshArrows();
  }, [apiRef, arrowLabels, busy]);

  useEffect(() => {
    foldLabelsRef.current?.update();
  }, [t]);

  useEffect(() => {
    onReadyChange?.(ready);
    return () => onReadyChange?.(false);
  }, [onReadyChange, ready]);

  useEffect(() => {
    onErrorChange?.(error);
    return () => onErrorChange?.('');
  }, [onErrorChange, error]);

  useEffect(() => {
    if (!active || noChanges) closeContextMenu();
  }, [active, closeContextMenu, noChanges]);

  /** 处理源码对比快捷键。 */
  const handleSourceKeyDown = (event) => {
    const editor = contextEditorRef.current;
    const keyboard = event.nativeEvent;
    if (!editor?.hasTextFocus() || event.defaultPrevented || isImeComposing(keyboard)
      || isCapturingShortcut()) return;
    if (handleEditingShortcut(keyboard, (action, custom) => {
      if (!custom) return false;
      if (busy && action !== 'copy' && action !== 'selectAll') return true;
      if (action === 'paste') {
        void pasteMonacoClipboard(editor).catch((error) => console.warn('[paste]', error));
      } else {
        editor.trigger('shortcut', monacoEditingCommands[action], null);
      }
      return true;
    })) {
      event.stopPropagation();
      return;
    }
    const action = matchesHotkey(keyboard, ...sourceHotkeys);
    if (!action && !replacedHotkey(keyboard, ...sourceHotkeys)) return;
    event.preventDefault();
    event.stopPropagation();
    if (action) void editor.getAction(MONACO_ACTION_IDS[action])?.run();
  };

  return (
    <>
      <div className="history-diff__surface editor-scroll-frame" hidden={noChanges}>
        <div
          className="history-diff__editor"
          ref={containerRef}
          data-ready={ready}
          aria-busy={!ready}
          inert={!ready ? '' : undefined}
          data-comparison-zoom="edit"
          hidden={noChanges}
          onKeyDownCapture={handleSourceKeyDown}
        />
        {ready && !noChanges && <ScrollEdgeShadows editor={diffRef.current?.getModifiedEditor()} />}
      </div>
      <MilkdownTooltips
        rootRef={containerRef}
        targetSelector=".fold-unchanged"
        labelKey="history.foldUnchangedRegion"
      />
      <MonacoContextMenu
        visible={active && !noChanges && Boolean(contextMenu)}
        x={contextMenu?.x}
        y={contextMenu?.y}
        position={contextMenu?.position}
        onClose={closeContextMenu}
        editorRef={contextEditorRef}
        documentInfo={{ name: fileName, path: documentPath }}
        readOnly={busy}
      />
      {colorPick && (
        <MonacoColorPopover info={colorPick} onClose={() => setColorPick(null)} />
      )}
    </>
  );
}

/**
 * 主编辑区的历史对比视图（VS Code 式：diff 覆盖编辑区，关闭后回到正文）。
 *
 * 左侧 = 历史版本，右侧 = 当前内容；顶部横栏提供「关闭对比」与「恢复此版本」。
 */
export default function HistoryDiffView({ active = true, comparison, onResolveRecovery }) {
  const { t } = useTranslation();
  const revertLabel = t('history.revertChange');
  const removeLabel = t('history.revertAddition');
  const arrowLabels = useMemo(
    () => ({ revert: revertLabel, remove: removeLabel }),
    [revertLabel, removeLabel],
  );
  const diff = useHistoryStore((s) => comparison ?? s.diff);
  const mode = useHistoryStore((s) =>
    s.comparisonModes[comparison?.tabId ?? s.diff?.tabId] ?? s.viewMode);
  const clearDiff = useHistoryStore((s) => s.clearDiff);
  const closeComparison = useHistoryStore((s) => s.closeComparison);
  const tabs = useEditorStore((s) => s.tabs);
  const theme = useThemeStore((s) => s.theme);
  const fontFamily = useConfigStore((s) => s.fontFamily);
  const tabSize = useConfigStore((s) => s.tabSize);
  const { openFileFromPath, saveTab } = useFileManager();

  const [pendingDiff, setPendingDiff] = useState(null);
  const busy = diff != null && pendingDiff === diff;
  const [draftState, setDraftState] = useState(() => comparisonDrafts.get(diff) ?? null);
  const [liveModified, setLiveModified] = useState(null);
  const externalWrite = useRef(0);
  const saveHunkRef = useRef(null);
  const saveInFlight = useRef(false);
  const draftRef = useRef(draftState);
  const [selectionReady, setSelectionReady] = useState(false);
  const [historyHash, setHistoryHash] = useState(null);
  const [splitOffset, setSplitOffset] = useState(null);
  const [actionError, setActionError] = useState('');
  const [computedDiff, setComputedDiff] = useState(null);
  const [monacoReady, setMonacoReady] = useState(null);
  const [monacoError, setMonacoError] = useState(null);
  const [markdownAligned, setMarkdownAligned] = useState(null);
  const [renderAttempt, setRenderAttempt] = useState(0);
  const [openTimeout, setOpenTimeout] = useState(null);
  const [markdownFolds, setMarkdownFolds] = useState(defaultFoldState);
  const [markdownFoldSummary, setMarkdownFoldSummary] = useState({
    collapsedCount: 0,
    expandedCount: 0,
  });
  const editorRef = useRef(null);
  const comparisonBoundsRef = useRef(null);

  const tab = tabs.find((item) => item.id === (diff?.sourceTabId ?? diff?.tabId)) || null;
  const external = diff?.external;
  const files = useMemo(() => comparisonFiles(diff, tab), [diff, tab]);
  // 部分插件历史只提供旧文件名，沿用所属目录才能继续查找项目和相对依赖。
  const originalSourcePath = diff?.originalName
    ? diff.originalPath || tab?.path?.replace(/[^\\/]+$/, () => diff.originalName)
    : files.original.path;
  const recoveryId = external?.recoveryId;
  const rendered = mode === 'preview' && isMarkdownComparison(tab, diff);
  const comparisonKey = tab || external ? `${diff.tabId}:${diff.timestamp}` : null;
  const typography = useComparisonTypography(comparisonBoundsRef, comparisonKey, rendered);
  const bufferContent = useEditorBufferContent(tab?.id, tab?.content || '');
  const gitEdit = external?.gitEdit;
  const editable = !recoveryId && (!external || Boolean(gitEdit) || !external.repository);
  // 恢复页可以校订候选，但只有“恢复草稿”能移交给文档，不能借回退操作写原文件。
  const canEditDraft = editable || Boolean(recoveryId && onResolveRecovery);
  const comparisonId = external ? `external:${diff.timestamp}` : tab?.id;
  const pluginActions = diff?.pluginId && diff.actions?.length ? diff.actions : null;
  useEffect(() => {
    draftRef.current = comparisonDrafts.get(diff) ?? null;
    setDraftState(draftRef.current);
    setSelectionReady(false);
    setActionError('');
    setMarkdownFolds(defaultFoldState());
    setMarkdownFoldSummary({ collapsedCount: 0, expandedCount: 0 });
  }, [diff]);
  useEffect(() => () => clearMarkdownUndo(diff), [diff]);
  // 手动对比和 Git 工作区的两端跟随磁盘。固定提交、历史、恢复草稿与浏览器选取的文件保留快照。
  const [liveOriginal, setLiveOriginal] = useState(null);
  useEffect(() => {
    if (!active || !external?.originalPath || external.recoveryId || external.pickedFiles) return;
    const base = external.gitBase;
    if (external.repository && !base) return;
    let request = 0;
    /** 异步读取对比基准内容。 */
    const read = async () => {
      const id = ++request;
      const result = await (base
        ? readGitReference(external, base)
        : readFileContent(external.originalPath)).catch(() => null);
      if (request !== id || (!result?.success && result?.blockedReason !== 'missing')) return;
      const content = result.content ?? '';
      setLiveOriginal((previous) => previous?.external === external && previous.content === content
        ? previous : { external, content });
    };
    const stop = base ? watchGitReference(external.repository, base.reference, read)
      : watchResource(external.originalPath, read);
    if (window.__TAURI_INTERNALS__) void read();
    return () => { request++; stop(); };
  }, [active, external]);
  const historyContent = liveOriginal && liveOriginal.external === external ? liveOriginal.content : diff?.content;
  useEffect(() => {
    if (historyContent == null || external) return undefined;
    let cancelled = false;
    Promise.resolve()
      .then(() => crypto.subtle.digest('SHA-256', new TextEncoder().encode(historyContent)))
      .then((digest) => {
        if (cancelled) return;
        const hash = Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join('');
        setHistoryHash({ content: historyContent, hash });
      })
      .catch((error) => console.warn('[history] hash failed:', error));
    return () => {
      cancelled = true;
    };
  }, [historyContent, external]);
  const externalModifiedPath =
    active && external && !recoveryId && !external.pickedFiles &&
    (!external.repository || external.gitBase || gitEdit?.layer === 'worktree')
      ? external.modifiedPath
      : null;
  useEffect(() => {
    if (!externalModifiedPath) return undefined;
    let active = true;
    let issued = 0;
    let applied = 0;
    /** 加载最新工作版本。 */
    const readCurrent = async () => {
      if (external.gitEdit?.layer === 'index') {
        return readGitReference(external, { path: external.gitEdit.path, reference: null });
      }
      if (external.gitEdit?.layer === 'worktree') {
        const content = await invoke('git_workspace_read_worktree', {
          directory: external.repository,
          path: external.gitEdit.path,
        });
        if (typeof content === 'string') return { content, missing: false };
        return content === null ? { content: '', missing: true } : null;
      }
      const result = await readFileContent(externalModifiedPath);
      if (result?.success && typeof result.content === 'string') {
        return { content: result.content, missing: false };
      }
      return result?.blockedReason === 'missing' ? { content: '', missing: true } : null;
    };
    /** 按请求序号读取外部文件。 */
    const read = () => {
      const request = ++issued;
      const write = externalWrite.current;
      readCurrent()
        .then((result) => {
          if (!active || request < applied || write !== externalWrite.current) return;
          applied = request;
          if (!result) return;
          const { content, missing } = result;
          setLiveModified((previous) =>
            previous?.external === external &&
            previous.content === content &&
            previous.missing === missing
              ? previous
              : { external, content, missing },
          );
        })
        .catch(() => {});
    };
    read();
    const stop = external.gitEdit?.layer === 'index'
      ? watchGitReference(external.repository, null, read)
      : watchResource(externalModifiedPath, read);
    return () => {
      active = false;
      stop();
    };
  }, [external, externalModifiedPath]);
  const disk = liveModified?.external === external ? liveModified : null;
  const current = external ? (disk?.content ?? external.modified) : bufferContent;
  const currentMissing = disk?.missing ?? gitEdit?.expectedMissing ?? false;
  const draft = draftState?.comparison === diff ? draftState?.content : null;
  const modified = draft ?? current;
  /** 将编辑结果写入对比草稿。 */
  const writeDraft = useCallback(
    (content) => {
      const previous = draftRef.current;
      const base =
        previous?.comparison === diff
          ? previous.base
          : { content: current, missing: currentMissing };
      draftRef.current = content === current ? null : { comparison: diff, content, base };
      if (draftRef.current) comparisonDrafts.set(diff, draftRef.current);
      else comparisonDrafts.delete(diff);
      if (recoveryId) updateRecoveryDraft(recoveryId, content);
      setDraftState(draftRef.current);
    },
    [current, currentMissing, diff, recoveryId],
  );
  /** 同步未保存的草稿状态。 */
  const updateDraft = useCallback(
    (content) => {
      if (!diff || comparisonForTab(useHistoryStore.getState(), diff.tabId) !== diff) return;
      const previous = draftRef.current?.comparison === diff ? draftRef.current.content : current;
      if (previous === content) return;
      recordMarkdownEdit(diff, null, previous, content);
      writeDraft(content);
    },
    [current, diff, writeDraft],
  );
  useEffect(() => {
    if (!active || !diff || !canEditDraft || busy) return undefined;
    /** 处理对比页面快捷键。 */
    const onKeyDown = (event) => {
      const direction = markdownUndoDirection(event);
      if (!direction || useHistoryStore.getState().diff !== diff) return;
      const target = event.target;
      if (
        target !== document.body &&
        !comparisonBoundsRef.current?.contains(target) &&
        !target.closest?.('.footer__mode-toggle')
      )
        return;
      if (target.closest?.('input, textarea, select') && !target.closest('.history-diff__editor'))
        return;
      const content = draftRef.current?.comparison === diff ? draftRef.current.content : current;
      const step = markdownUndoStep(diff, direction, content);
      event.preventDefault();
      event.stopPropagation();
      if (!step) return;
      if (step.persisted) {
        if (content !== step.expected || currentMissing !== step.expectedMissing ||
            draftRef.current?.comparison === diff || (step.remove && !gitEdit)) {
          setActionError(t('history.applyConflict'));
          return;
        }
        void saveHunkRef.current(step.text, step.remove ? 'missing' : 'content').then((result) => {
          if (result) step.commit();
        });
        return;
      }
      step.commit();
      writeDraft(step.text);
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [active, busy, canEditDraft, current, currentMissing, diff, gitEdit, t, writeDraft]);
  /** 在源码编辑器就绪后连接控制器。 */
  const handleMonacoReady = useCallback(
    (value) => setMonacoReady(value ? { diff, renderAttempt } : null),
    [diff, renderAttempt],
  );
  /** 向用户报告源码编辑器异常。 */
  const handleMonacoError = useCallback(
    (value) => setMonacoError(value ? { diff, renderAttempt, message: value } : null),
    [diff, renderAttempt],
  );
  /** 渲染行对齐后恢复定位。 */
  const handleMarkdownAligned = useCallback(
    (value) =>
      setMarkdownAligned((current) => {
        if (!value) return null;
        if (current?.diff === diff && current.renderAttempt === renderAttempt) return current;
        return { diff, renderAttempt };
      }),
    [diff, renderAttempt],
  );
  // Monaco 按行比较，不把 CRLF/LF 的差别当成代码修改。
  const originalText = normalizeLines(historyContent ?? '');
  const modifiedText = normalizeLines(modified);
  const identical = originalText === modifiedText;
  const renderedDiff = identical
    ? { modified: modifiedText, changes: NO_CHANGES, folds: NO_CHANGES }
    : computedDiff?.original === originalText
      ? computedDiff
      : null;
  const preview = useMarkdownHistoryComparison(
    originalText,
    modifiedText,
    rendered,
    draft != null || Boolean(gitEdit || recoveryId || files.modified.relation),
    renderAttempt,
  );
  const currentDiff = (rendered ? preview : renderedDiff)?.modified === modifiedText;
  const noChanges = identical || (rendered && currentDiff && Boolean(preview?.identical));
  const showEmpty = !gitEdit && !recoveryId && !files.modified.relation && noChanges && draft == null;
  /** 忽略过期加载尝试。 */
  const isCurrentAttempt = (state) =>
    state?.diff === diff && state?.renderAttempt === renderAttempt;
  const renderError = rendered
    ? preview?.error
    : isCurrentAttempt(monacoError) && monacoError.message;
  const diffReady =
    showEmpty ||
    (rendered
      ? Boolean(preview?.layout) && isCurrentAttempt(markdownAligned)
      : isCurrentAttempt(monacoReady));
  const canRender = Boolean(diff && (tab || external));
  useEffect(() => {
    if (!active || !canRender || diffReady || renderError) return undefined;
    const timer = setTimeout(
      () => setOpenTimeout({ diff, renderAttempt, rendered }),
      COMPARISON_OPEN_TIMEOUT_MS,
    );
    return () => clearTimeout(timer);
  }, [active, canRender, diff, diffReady, renderAttempt, renderError, rendered]);
  const openFailure =
    renderError ||
    (isCurrentAttempt(openTimeout) && openTimeout.rendered === rendered
      ? 'Timed out waiting for the comparison editor'
      : '');
  useEffect(() => {
    if (active && !diffReady && openFailure) {
      reportRuntimeLog({
        message: openFailure,
        detail: rendered ? 'Milkdown comparison' : 'Monaco comparison',
        announce: false,
      });
    }
  }, [active, diffReady, openFailure, rendered]);
  if (!diff) return null;
  /** 关闭当前对比提示。 */
  const dismiss = async () => {
    const closed = await closeComparison(diff, openFileFromPath);
    if (closed !== false && diff.pluginId) {
      sendToPlugin(diff.pluginId, {
        type: 'event',
        name: 'diffClosed',
        payload: { path: external?.modifiedPath ?? tab?.path },
      });
    }
  };
  if (!canRender) {
    return (
      <div className="history-diff">
        <div className="history-diff__load-status" role="alert">
          <span>{t('history.openFailed')}</span>
          <Button onClick={dismiss}>{t('history.closeDiff')}</Button>
        </div>
      </div>
    );
  }

  const hash = historyHash?.content === historyContent ? historyHash.hash : '';
  const hasDraft = draft != null && modifiedText !== normalizeLines(current);
  const applySelection = !hasDraft && !rendered && !noChanges && selectionReady;
  const applyLabel = t(applySelection ? 'history.applySelectedChanges' : 'history.applyChanges');
  const discardRecovery = recoveryId && onResolveRecovery;
  const closeLabel = t(discardRecovery ? 'unsaved.discardDraft' : 'history.closeDiff');
  const applyExternalLabel = t(discardRecovery ? 'unsaved.restoreDraft' : 'history.applyChanges');
  const canExpand =
    !showEmpty &&
    currentDiff &&
    (rendered ? markdownFoldSummary.collapsedCount > 0 : Boolean(renderedDiff?.folds?.length));
  const canCollapse =
    !showEmpty &&
    currentDiff &&
    (rendered ? markdownFoldSummary.expandedCount > 0 : Boolean(renderedDiff?.foldableCount));
  /** 统一两侧对比折叠状态。 */
  const setAllFolds = (expanded) => {
    setMarkdownFolds({ ...defaultFoldState(), defaultExpanded: expanded });
    editorRef.current?.setAllFolds(expanded);
  };

  /** 从渲染预览撤销指定修改。 */
  const revertPreviewChange = (change) => {
    if (!currentDiff || busy) return;
    const fromHistory = !change.modifiedEndLineNumber;
    const startLineNumber = fromHistory
      ? change.originalStartLineNumber
      : change.modifiedStartLineNumber;
    const endLineNumber = fromHistory ? change.originalEndLineNumber : change.modifiedEndLineNumber;
    applyRevert(
      restoreSelectedHistoryChanges(
        historyContent,
        modified,
        [change],
        {
          startLineNumber,
          endLineNumber,
          endColumn: Infinity,
        },
        fromHistory ? 'original' : 'modified',
      ),
    );
  };

  /** 持久化对比中的修改。 */
  const saveChanges = async (content, rollback = false, stayOpen = false) => {
    if (busy || saveInFlight.current || useHistoryStore.getState().diff !== diff) return;
    saveInFlight.current = true;
    setPendingDiff(diff);
    setActionError('');
    try {
      const result = await saveTab(tab.id, { replacement: content });
      if (!result?.ok) {
        if (!result?.cancelled && useHistoryStore.getState().diff === diff) {
          setActionError(
            result?.message ||
              t(result?.conflict ? 'history.applyConflict' : 'history.applyFailed'),
          );
        }
        return;
      }
      const path = result.path ?? tab.path;
      const saved = result.savedContent ?? content;
      if (!stayOpen) clearDiff(diff);
      void captureAppliedHistory(
        path,
        result.previousContent ?? current,
        saved,
        rollback ? diff.timestamp : undefined,
        (messageKey) => {
          useNotificationStore.getState().notify('warning', t('history.title'), t(messageKey));
        },
      );
      // 广播差异应用结果，由打开对比的插件决定如何处理已保存的内容。
      broadcastToPlugins({ type: 'event', name: 'diffApplied', payload: { path, content: saved } });
      return { previous: result.previousContent ?? current, content: saved };
    } catch (error) {
      console.warn('[history] restore failed:', error);
      if (useHistoryStore.getState().diff === diff) setActionError(t('history.applyFailed'));
    } finally {
      saveInFlight.current = false;
      setPendingDiff((pending) => (pending === diff ? null : pending));
    }
  };

  /** 保存外部对比文件。 */
  const saveExternal = async (content, stayOpen = false, savedHunkTarget) => {
    if (busy || saveInFlight.current || !editable || !external?.modifiedPath ||
        useHistoryStore.getState().diff !== diff)
      return;
    saveInFlight.current = true;
    externalWrite.current++;
    setPendingDiff(diff);
    setActionError('');
    try {
      const path = external.modifiedPath;
      const pending = draftRef.current;
      const base =
        pending?.comparison === diff && pending.content === content
          ? pending.base
          : { content: current, missing: currentMissing };
      let written = content;
      if (gitEdit) {
        const worktree = gitEdit.layer === 'worktree';
        /** 定位差异要应用的目标。 */
        const findTarget = () =>
          useEditorStore
            .getState()
            .tabs.find(
              (item) => !item.builtin && comparablePath(item.path) === comparablePath(path),
            );
        /** 提交选定的变更。 */
        const apply = async () => {
          if (worktree) {
            const tab = findTarget();
            if (tab) {
              flushEditorBuffer(tab.id);
              const latest = findTarget();
              if (
                latest?.modified ||
                (latest && getBuffer(latest.id, latest.content) !== latest.content)
              )
                throw new Error('saveBeforeGitApply');
            }
          }
          return invoke('git_workspace_apply', {
            ...gitEdit,
            directory: external.repository,
            revision: external.gitReference,
            expected: base.content,
            expectedMissing: base.missing,
            content,
            savedHunkTarget,
          });
        };
        const saved = worktree
          ? await withFileOperation(findTarget()?.path || path, apply)
          : await apply();
        if (typeof saved === 'string') written = saved;
        external.onGitApplied?.();
        if (worktree) {
          void reconcileFileChange(findTarget()?.path || path).catch(() => {});
          void captureAppliedHistory(path, current, written, undefined, (messageKey) => {
            useNotificationStore.getState().notify('warning', t('history.title'), t(messageKey));
          });
        }
      } else {
        if (base.content !== current || base.missing !== currentMissing) {
          setActionError(t('history.applyConflict'));
          return;
        }
        await writeFileContent(path, content);
      }
      if (stayOpen) {
        externalWrite.current++;
        setLiveModified({ external, content: written, missing: savedHunkTarget === 'missing' });
      } else {
        clearDiff(diff);
      }
      return { previous: base.content, previousMissing: base.missing, content: written };
    } catch (error) {
      if (useHistoryStore.getState().diff === diff) {
        const detail = String(error?.message || error);
        setActionError(
          gitEdit ? t(`workspaceDiff.errors.${detail}`, { defaultValue: detail }) : detail,
        );
      }
    } finally {
      saveInFlight.current = false;
      setPendingDiff((pending) => (pending === diff ? null : pending));
    }
  };

  /** 为当前对比注册区块保存入口。 */
  saveHunkRef.current = (content, savedHunkTarget) => external
    ? saveExternal(content, true, savedHunkTarget)
    : saveChanges(content, false, true);

  /** 将回退结果写回目标。 */
  const applyRevert = async (content) => {
    if (busy || content === modified) return;
    // showDiff 的改动留给插件或用户确认。版本列表沿用历史回退，已有编辑稿时仍先更新草稿。
    if (recoveryId || draftRef.current?.comparison === diff || (diff.pluginId && !diff.fromVersionList)) {
      updateDraft(content);
    } else {
      const saved = await saveHunkRef.current(content);
      if (saved && (saved.content !== saved.previous || saved.previousMissing) &&
          useHistoryStore.getState().diff === diff) {
        recordMarkdownEdit(diff, null, saved.previous, saved.content, {
          persisted: true,
          beforeMissing: saved.previousMissing,
        });
      }
    }
  };

  /** 分派插件提供的差异操作。 */
  const runPluginAction = async (action) => {
    if (busy || useHistoryStore.getState().diff !== diff) return;
    setPendingDiff(diff);
    setActionError('');
    try {
      flushEditorBuffer(tab.id);
      const content = getBuffer(tab.id, tab.content || '');
      const currentTab = useEditorStore.getState().tabs.find((item) => item.id === tab.id);
      if (currentTab?.modified || content !== currentTab?.content) {
        const result = await saveTab(tab.id);
        if (!result?.ok) throw new Error('Document could not be saved');
      }
      await executePluginCommand(diff.pluginId, action.command, {
        ...action.args,
        document: { id: tab.id, path: tab.path, content, checksum: await sha256(content) },
        draftContent: draft ?? content,
        referenceContent: historyContent,
      });
      clearDiff(diff);
    } catch (error) {
      if (useHistoryStore.getState().diff === diff) setActionError(String(error?.message || error));
    } finally {
      setPendingDiff((pending) => (pending === diff ? null : pending));
    }
  };

  return (
    <div className="history-diff" ref={comparisonBoundsRef} data-ready={diffReady}>
      {!diffReady && openFailure && (
        <div className="history-diff__load-status" role="alert">
          <span>{t('history.openFailed')}</span>
          {renderError && <span>{renderError}</span>}
          <Button onClick={() => setRenderAttempt((attempt) => attempt + 1)}>
            {t('runtimeLogs.retry')}
          </Button>
        </div>
      )}
      <header className="history-diff__bar">
        <span className="history-diff__kind" aria-hidden="true">
          {recoveryId ? <HistoryOutlined /> : <SwapOutlined />}
        </span>
        <span className="history-diff__title">{diff.label || t('history.title')}</span>
        {files.modified.relation && identical && (
          <span className="history-diff__unchanged">{t('history.sameText')}</span>
        )}
        {hasDraft && <span className="history-diff__pending">{t('history.draftChanged')}</span>}
        <div className="history-diff__actions">
          {[true, false].map((expanded) => {
            const label = t(
              expanded ? 'history.expandAllUnchanged' : 'history.collapseAllUnchanged',
            );
            return (
              <Tooltip key={String(expanded)} title={label} placement="top" mouseEnterDelay={0.3}>
                <span className="history-diff__action">
                  <Button
                    size="small"
                    className="history-diff__fold-button"
                    aria-label={label}
                    icon={
                      <span
                        className={`codicon codicon-${expanded ? 'unfold' : 'fold'}`}
                        aria-hidden="true"
                      />
                    }
                    disabled={busy || !(expanded ? canExpand : canCollapse)}
                    onClick={() => setAllFolds(expanded)}
                  />
                </span>
              </Tooltip>
            );
          })}
          <Tooltip title={closeLabel} placement="top" mouseEnterDelay={0.3}>
            <span className="history-diff__action">
              <Button
                size="small"
                aria-label={closeLabel}
                icon={<CloseOutlined aria-hidden="true" />}
                disabled={busy}
                onClick={discardRecovery ? () => onResolveRecovery(recoveryId, false) : dismiss}
              />
            </span>
          </Tooltip>
          {external && (editable || discardRecovery) && (
            <Tooltip title={applyExternalLabel} placement="top" mouseEnterDelay={0.3}>
              <span className="history-diff__action">
                <Button
                  type="primary"
                  size="small"
                  aria-label={applyExternalLabel}
                  icon={<CheckOutlined aria-hidden="true" />}
                  loading={busy}
                  disabled={busy || (!discardRecovery && !hasDraft)}
                  onClick={() => {
                    if (discardRecovery && draft != null) void onResolveRecovery(recoveryId, true, draft);
                    else if (discardRecovery) void onResolveRecovery(recoveryId, true);
                    else if (draft != null && draft !== current) void saveExternal(draft);
                  }}
                />
              </span>
            </Tooltip>
          )}
          {external && editable && (
            <Tooltip
              title={t('workspaceDiff.revertChanges')}
              placement="top"
              mouseEnterDelay={0.3}
            >
              <span className="history-diff__action">
                <Button
                  size="small"
                  aria-label={t('workspaceDiff.revertChanges')}
                  icon={<HistoryOutlined aria-hidden="true" />}
                  disabled={busy}
                  onClick={() =>
                    gitEdit ? updateDraft(historyContent) : void saveExternal(historyContent)
                  }
                />
              </span>
            </Tooltip>
          )}
          {!external &&
            (pluginActions ? (
              pluginActions.map((action) => (
                <Button
                  key={action.id}
                  size="small"
                  disabled={busy || action.disabled}
                  type={action === pluginActions.at(-1) ? 'primary' : 'default'}
                  onClick={() => runPluginAction(action)}
                >
                  {action.title}
                </Button>
              ))
            ) : (
              <>
                <Tooltip title={applyLabel} placement="top" mouseEnterDelay={0.3}>
                  <span className="history-diff__action">
                    <Button
                      type="primary"
                      size="small"
                      aria-label={applyLabel}
                      icon={<CheckOutlined aria-hidden="true" />}
                      loading={busy}
                      disabled={busy || (!hasDraft && !applySelection)}
                      onClick={() => {
                        const content = applySelection
                          ? editorRef.current?.getSelectedContent()
                          : draft;
                        if (content != null && content !== current) void saveChanges(content);
                      }}
                    />
                  </span>
                </Tooltip>
                <Tooltip
                  title={diff.actionLabel || t('history.restore')}
                  placement="top"
                  mouseEnterDelay={0.3}
                >
                  <span className="history-diff__action">
                    <Button
                      size="small"
                      aria-label={diff.actionLabel || t('history.restore')}
                      icon={<HistoryOutlined aria-hidden="true" />}
                      disabled={busy}
                      onClick={() => saveChanges(historyContent, !diff.label)}
                    />
                  </span>
                </Tooltip>
              </>
            ))}
        </div>
      </header>
      {actionError && (
        <div className="history-diff__error" role="alert">
          {actionError}
        </div>
      )}
      <div
        className={
          rendered ? 'history-diff__files history-diff__files--preview' : 'history-diff__files'
        }
        {...layout.variable('--history-split', rendered || splitOffset == null ? '50%' : splitOffset + 'px')}
      >
        <div className="history-diff__file" data-side="original" role="group" aria-label={t('history.title')}>
          <ComparisonFileLabel file={files.original} className="history-diff__filename" />
          {hash && (
            <Tooltip title={`SHA-256: ${hash}`} placement="top" mouseEnterDelay={0.3}>
              <code className="history-diff__hash">{hash.slice(0, 8)}</code>
            </Tooltip>
          )}
          {external ? (
            <span className="history-diff__version">{external.originalLabel}</span>
          ) : (
            <time dateTime={new Date(diff.timestamp).toISOString()}>
              {formatTime(diff.timestamp)}
            </time>
          )}
          <span className="history-diff__access"><EyeOutlined />{t('reader.readOnly')}</span>
        </div>
        <div className="history-diff__file" data-side="modified" role="group" aria-label={t('history.current')}>
          <ComparisonFileLabel file={files.modified} className="history-diff__filename" />
          <span className="history-diff__version">
            {external?.modifiedLabel ?? t('history.current')}
          </span>
          <span className="history-diff__access" data-editable={canEditDraft}>
            {canEditDraft ? <EditOutlined /> : <EyeOutlined />}
            {canEditDraft ? t('history.editable') : t('reader.readOnly')}
          </span>
        </div>
      </div>
      {showEmpty && (
        /*
         * 所选版本与当前内容一致时，不必只丢一行冷冰冰的「没有更改」——
         * 用与文件树 / 提纲同一套空状态：角色立绘 + 一句 ACG 口吻的主句 + 淡色说明。
         */
        <div className="history-diff__empty" role="status">
          <MokiStatusEmpty
            art="history"
            title={t(external ? 'workspaceDiff.identical' : 'empty.historyDiff.title')}
            hint={t('empty.historyDiff.hint')}
          />
        </div>
      )}
      {rendered && (preview?.layout || (!showEmpty && !preview?.error)) && (
        <div className="history-diff__surface editor-scroll-frame" hidden={showEmpty}>
          <MarkdownHistoryDiff
            key={`${comparisonId}:${diff.timestamp}:${renderAttempt}`}
            tabId={comparisonId}
            originalPath={diff.originalName ? tab?.path : files.original.path}
            modifiedPath={files.modified.path}
            original={historyContent}
            draftContent={modified}
            comparison={preview?.layout}
            typography={typography}
            previewBoundsRef={comparisonBoundsRef}
            hidden={showEmpty}
            foldState={markdownFolds}
            ready={currentDiff}
            busy={busy}
            onRevert={canEditDraft ? revertPreviewChange : undefined}
            onDraftChange={canEditDraft ? updateDraft : undefined}
            onFoldSummary={setMarkdownFoldSummary}
            onAlignedChange={handleMarkdownAligned}
            onToggleFold={({ key }, expanded) => {
              setMarkdownFolds((state) => ({
                ...state,
                overrides: new Map(state.overrides).set(key, expanded),
              }));
            }}
          />
          {!showEmpty && <ScrollEdgeShadows selector=".history-markdown-diff" />}
        </div>
      )}
      {!rendered && (!showEmpty || draft != null) && (
        <MonacoHistoryDiff
          key={`${comparisonId}:${diff.timestamp}:${renderAttempt}`}
          original={historyContent}
          modified={modified}
          originalName={files.original.name}
          originalPath={originalSourcePath}
          openFile={openFileFromPath}
          editable={canEditDraft}
          fileName={files.modified.name}
          documentPath={files.modified.path}
          active={active}
          theme={theme}
          fontSize={typography.fontSize}
          fontFamily={fontFamily}
          lineHeight={typography.lineHeight}
          tabSize={tabSize}
          arrowLabels={arrowLabels}
          busy={busy || !canEditDraft}
          noChanges={showEmpty}
          initiallyExpanded={markdownFolds.defaultExpanded}
          onDraftChange={updateDraft}
          onRevert={applyRevert}
          onSelectionReady={setSelectionReady}
          onSplitChange={setSplitOffset}
          onDiffComputed={setComputedDiff}
          onReadyChange={handleMonacoReady}
          onErrorChange={handleMonacoError}
          apiRef={editorRef}
        />
      )}
    </div>
  );
}
