import { layout } from '@components/ui/layout';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as monaco from 'monaco-editor';
import '@/monaco-worker';
import { getFileLanguage } from '@utils/fileLanguage';
import { getMonacoThemeName } from '@utils/monacoShiki';
import { prepareMonacoRuntime } from '@utils/monacoRuntimeBoot';
import { buildMonacoFontFamily, watchMonacoFonts } from '@utils/monacoFonts';
import { installIndentRainbow } from '@utils/monacoIndentRainbow';
import { attachMonacoColorDecorations } from '@components/editor/monacoColorDecorations';
import { bindMonacoDiffFolds } from '@components/editor/monacoDiffFolds';
import { bindMonacoDiffLsp } from '@components/editor/monacoDiffLsp';
import { getFileName } from '@utils/pathUtils';
import useComparisonTypography from '@hooks/useComparisonTypography';
import '@components/editor/monaco-editor.scss';

/** 计算冲突文本的行数。 */
function countLines(content = '') {
  if (!content) return 1;
  return content.split('\n').length;
}

/**
 * 冲突对比视图。
 *
 * 使用 Monaco Diff Editor 并排展示本地与远端版本，方便用户在解决同步冲突
 * 时快速判断差异并选择保留哪一侧内容。
 *
 * @param {object} props 组件属性。
 * @param {string} props.original 本地版本内容。
 * @param {string} props.modified 远端版本内容。
 * @param {string} props.fileName 当前文件名，用于推断语言。
 * @param {string} props.localLabel 左侧标签文案。
 * @param {string} props.remoteLabel 右侧标签文案。
 * @param {string} props.theme 当前主题标识。
 * @param {string} props.fontFamily 编辑器字体族。
 * @param {number} props.tabSize 制表符宽度。
 */
export default function MonacoConflictDiff({
  original,
  modified,
  fileName,
  localLabel,
  remoteLabel,
  theme,
  fontFamily,
  tabSize,
  onReady,
}) {
  const wrapperRef = useRef(null);
  const containerRef = useRef(null);
  const { fontSize, lineHeight } = useComparisonTypography(containerRef, fileName);
  const diffEditorRef = useRef(null);
  const rainbowDisposersRef = useRef([]);
  const originalModelRef = useRef(null);
  const modifiedModelRef = useRef(null);
  const [editorReady, setEditorReady] = useState(false);
  const [paneWidths, setPaneWidths] = useState({ left: 0, right: 0 });

  const language = useMemo(() => getFileLanguage(fileName || ''), [fileName]);
  const lineNumbersMinChars = useMemo(
    () => Math.max(2, String(Math.max(countLines(original), countLines(modified))).length),
    [original, modified],
  );
  const monacoFontFamily = useMemo(() => buildMonacoFontFamily(fontFamily), [fontFamily]);
  const latestRef = useRef(null);
  latestRef.current = {
    original,
    modified,
    language,
    theme,
    lineNumbersMinChars,
    fontSize,
    monacoFontFamily,
    lineHeight,
  };

  useEffect(() => {
    if (!containerRef.current) return undefined;
    let disposed = false;
    let revealFrame = 0;
    // StrictMode 会重新执行挂载副作用。跳过已经销毁的实例，
    // 避免 Worker 计算差异时对应的文档模型已被释放。
    /** 准备左右冲突模型。 */
    const prepare = async () => {
      await prepareMonacoRuntime(latestRef.current.language);
      if (disposed || !containerRef.current) return;
      const {
        original,
        modified,
        language,
        theme,
        lineNumbersMinChars,
        fontSize,
        monacoFontFamily,
        lineHeight,
      } = latestRef.current;
      const themeName = getMonacoThemeName(theme === 'dark');
      monaco.editor.setTheme(themeName);
      const diffEditor = monaco.editor.createDiffEditor(containerRef.current, {
        theme: themeName,
        automaticLayout: true,
        readOnly: true,
        originalEditable: false,
        renderSideBySide: true,
        useInlineViewWhenSpaceIsLimited: false,
        enableSplitViewResizing: true,
        renderOverviewRuler: false,
        overviewRulerBorder: false,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        renderLineHighlight: 'none',
        roundedSelection: false,
        glyphMargin: false,
        folding: false,
        lineDecorationsWidth: 10,
        lineNumbers: 'on',
        lineNumbersMinChars,
        lineNumbersPadding: 0,
        wordWrap: 'on',
        diffWordWrap: 'on',
        wrappingStrategy: 'advanced',
        wrappingIndent: 'same',
        renderWhitespace: 'boundary',
        fontSize,
        fontFamily: monacoFontFamily,
        lineHeight,
        stickyScroll: { enabled: false },
        diffAlgorithm: 'advanced',
        hideUnchangedRegions: {
          enabled: true,
          contextLineCount: 2,
          minimumLineCount: 3,
          revealLineCount: 2,
        },
        scrollbar: {
          verticalScrollbarSize: 6,
          horizontal: 'hidden',
          horizontalScrollbarSize: 0,
          useShadows: false,
        },
      });

      const originalModel = monaco.editor.createModel(original, language);
      const modifiedModel = monaco.editor.createModel(modified, language);
      diffEditor.setModel({
        original: originalModel,
        modified: modifiedModel,
      });

      diffEditorRef.current = diffEditor;
      const originalColorDecorations = attachMonacoColorDecorations(
        monaco,
        diffEditor.getOriginalEditor(),
        null,
        { interactive: false },
      );
      const modifiedColorDecorations = attachMonacoColorDecorations(
        monaco,
        diffEditor.getModifiedEditor(),
        null,
        { interactive: false },
      );
      rainbowDisposersRef.current = [
        bindMonacoDiffFolds(containerRef.current),
        installIndentRainbow(diffEditor.getOriginalEditor(), monaco),
        installIndentRainbow(diffEditor.getModifiedEditor(), monaco),
        watchMonacoFonts(monaco),
        () => originalColorDecorations.dispose(),
        () => modifiedColorDecorations.dispose(),
      ];
      originalModelRef.current = originalModel;
      modifiedModelRef.current = modifiedModel;
      await diffEditor.waitForDiff();
      if (disposed) return;
      revealFrame = requestAnimationFrame(() => {
        diffEditor.getOriginalEditor().render(true);
        diffEditor.getModifiedEditor().render(true);
        setEditorReady(true);
      });
    };
    void prepare().catch((error) => {
      if (!disposed) console.error('[Monaco] Could not open conflict comparison:', error);
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(revealFrame);
      for (const dispose of rainbowDisposersRef.current) dispose();
      rainbowDisposersRef.current = [];
      diffEditorRef.current?.dispose();
      originalModelRef.current?.dispose();
      modifiedModelRef.current?.dispose();
      diffEditorRef.current = null;
      originalModelRef.current = null;
      modifiedModelRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (editorReady) onReady?.();
  }, [editorReady, onReady]);

  useEffect(() => {
    if (!wrapperRef.current || !editorReady) return undefined;
    let frameId = null;

    /**
     * 同步左右编辑窗格的实际宽度，用于让顶部标签栏与 Monaco 分栏保持对齐。
     */
    const syncPaneWidths = () => {
      frameId = null;
      const root = wrapperRef.current;
      if (!root) return;
      const leftPane = root.querySelector('.editor.original');
      const rightPane = root.querySelector('.editor.modified');
      // 用布局像素计算两栏宽度，计入 Monaco 的中间分隔区。
      // 弹窗展开时视口坐标受缩放影响，直接使用会导致标题错位。
      const nextLeft = rightPane?.offsetLeft || 0;
      const nextRight = root.clientWidth - nextLeft;
      if (!leftPane?.offsetWidth || !rightPane?.offsetWidth || !nextLeft || !nextRight) return;
      setPaneWidths((prev) =>
        prev.left === nextLeft && prev.right === nextRight
          ? prev
          : { left: nextLeft, right: nextRight },
      );
    };

    /** 延后安排差异布局。 */
    const schedule = () => {
      if (frameId == null) frameId = requestAnimationFrame(syncPaneWidths);
    };
    schedule();
    const observer = new ResizeObserver(schedule);
    observer.observe(wrapperRef.current);

    const leftPane = wrapperRef.current.querySelector('.editor.original');
    const rightPane = wrapperRef.current.querySelector('.editor.modified');
    if (leftPane) observer.observe(leftPane);
    if (rightPane) observer.observe(rightPane);

    window.addEventListener('resize', schedule);
    return () => {
      if (frameId != null) cancelAnimationFrame(frameId);
      observer.disconnect();
      window.removeEventListener('resize', schedule);
    };
  }, [original, modified, editorReady]);

  useEffect(() => {
    if (originalModelRef.current && originalModelRef.current.getValue() !== original) {
      originalModelRef.current.setValue(original);
    }
    if (modifiedModelRef.current && modifiedModelRef.current.getValue() !== modified) {
      modifiedModelRef.current.setValue(modified);
    }
  }, [original, modified]);

  useEffect(() => {
    if (originalModelRef.current)
      monaco.editor.setModelLanguage(originalModelRef.current, language);
    if (modifiedModelRef.current)
      monaco.editor.setModelLanguage(modifiedModelRef.current, language);
  }, [language]);

  useEffect(() => {
    if (!editorReady) return;
    originalModelRef.current?.updateOptions({ tabSize });
    modifiedModelRef.current?.updateOptions({ tabSize });
  }, [editorReady, language, tabSize]);

  useEffect(() => {
    if (!editorReady || !diffEditorRef.current) return;
    const file = { name: getFileName(fileName), path: fileName, readOnly: true };
    return bindMonacoDiffLsp(monaco, diffEditorRef.current, file, file);
  }, [editorReady, fileName]);

  useEffect(() => {
    diffEditorRef.current?.updateOptions({
      lineNumbersMinChars,
      lineDecorationsWidth: 10,
      fontSize,
      fontFamily: monacoFontFamily,
      lineHeight,
    });
  }, [lineNumbersMinChars, fontSize, monacoFontFamily, lineHeight]);

  useEffect(() => {
    if (editorReady) monaco.editor.setTheme(getMonacoThemeName(theme === 'dark'));
  }, [editorReady, theme]);


  return (
    <div ref={wrapperRef} className="conflict-dialog__diff-shell">
      <div className="conflict-dialog__pane-labels" {...layout.columns(paneWidths)} aria-hidden="true">
        <div className="conflict-dialog__pane-label conflict-dialog__pane-label--local">
          {localLabel}
        </div>
        <div className="conflict-dialog__pane-label conflict-dialog__pane-label--remote">
          {remoteLabel}
        </div>
      </div>
      <div
        ref={containerRef}
        className="conflict-dialog__monaco"
        data-comparison-zoom="edit"
        data-pending={!editorReady || undefined}
        aria-busy={!editorReady}
      />
    </div>
  );
}
