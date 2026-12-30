import { layout } from './layout';
import { useEffect, useRef } from 'react';
import * as monaco from 'monaco-editor';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';
import { getMonacoThemeName, initMonacoShiki } from '@utils/monacoShiki';
import { buildMonacoFontFamily, watchMonacoFonts } from '@utils/monacoFonts';
import { installIndentRainbow } from '@utils/monacoIndentRainbow';
import './json-code-editor.scss';

/**
 * 在设置或插件视图中编辑 JSON 文本。挂载时初始化 Monaco，启用共享 JSON 诊断并允许注释及尾随逗号。
 * 字体、缩进和主题跟随应用配置，卸载时释放编辑器和相关监听。Monaco 的主题及 JSON 默认诊断配置由所有实例共享。
 * @param {Object} props 编辑器选项。
 * @param {string} props.value 当前 JSON 源码，内容不同时替换模型文本。
 * @param {(value:string)=>void} [props.onChange] 模型变更时接收完整文本，外部 value 写回也可能触发。
 * @param {string} [props.className] 容器附加类名。
 * @param {number} [props.height=260] 编辑区域高度，单位为像素。
 * @param {number} [props.fontSize] 覆盖配置字号，单位为像素。
 * @param {number} [props.lineHeight] 覆盖配置行高，单位为像素。
 * @returns {JSX.Element} 用于挂载 JSON 编辑器的文本框容器。
 */
export default function JsonCodeEditor({
  value,
  onChange,
  className = '',
  height = 260,
  fontSize: fontSizeProp,
  lineHeight: lineHeightProp,
}) {
  const containerRef = useRef(null);
  const editorRef = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const configFontSize = useConfigStore((s) => s.fontSize);
  const configLineHeight = useConfigStore((s) => s.lineHeight);
  const fontSize = fontSizeProp ?? configFontSize;
  const lineHeight = lineHeightProp ?? configLineHeight;
  const fontFamilyBase = useConfigStore((s) => s.fontFamily);
  const fontFamily = buildMonacoFontFamily(fontFamilyBase);
  const tabSize = useConfigStore((s) => s.tabSize);
  const insertSpaces = useConfigStore((s) => s.insertSpaces);
  const dark = useThemeStore((s) => s.theme === 'dark');

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    void initMonacoShiki();
    monaco.languages.json?.jsonDefaults?.setDiagnosticsOptions?.({
      allowComments: true,
      trailingCommas: 'ignore',
      validate: true,
    });
    const editor = monaco.editor.create(container, {
      value: value ?? '',
      language: 'json',
      theme: getMonacoThemeName(dark),
      fontSize,
      lineHeight,
      suggestLineHeight: Math.max(30, lineHeight),
      fontFamily,
      tabSize,
      insertSpaces,
      automaticLayout: true,
      minimap: { enabled: false },
      lineNumbers: 'on',
      wordWrap: 'on',
      wrappingStrategy: 'advanced',
      folding: true,
      scrollBeyondLastLine: false,
      renderLineHighlight: 'none',
      accessibilitySupport: 'off',
      overviewRulerLanes: 0,
      hideCursorInOverviewRuler: true,
      contextmenu: false,
      padding: { top: 8, bottom: 8 },
      scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6, useShadows: false },
    });
    editorRef.current = editor;
    const stopIndentRainbow = installIndentRainbow(editor, monaco);
    const stopFontWatch = watchMonacoFonts(monaco);
    const subscription = editor.onDidChangeModelContent(() => {
      onChangeRef.current?.(editor.getValue());
    });
    return () => {
      stopFontWatch();
      subscription.dispose();
      stopIndentRainbow?.();
      editor.dispose();
      editorRef.current = null;
    };
    // 首次创建即可；后续的字体、主题、缩进通过下面的 effect 更新。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    if (editor.getValue() !== (value ?? '')) editor.setValue(value ?? '');
  }, [value]);

  useEffect(() => {
    editorRef.current?.updateOptions({
      fontSize,
      lineHeight,
      suggestLineHeight: Math.max(30, lineHeight),
      fontFamily,
      tabSize,
      insertSpaces,
    });
    editorRef.current?.getModel()?.updateOptions({ tabSize, insertSpaces });
  }, [fontSize, lineHeight, fontFamily, tabSize, insertSpaces]);

  useEffect(() => {
    monaco.editor.setTheme(getMonacoThemeName(dark));
  }, [dark]);

  return (
    <div
      ref={containerRef}
      className={`json-code-editor ${className}`}
      {...layout.height(height)}
      role="textbox"
      aria-multiline="true"
    />
  );
}
