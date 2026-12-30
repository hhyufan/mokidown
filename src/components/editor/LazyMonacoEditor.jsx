import { lazy, Suspense, forwardRef, useRef } from 'react';
import { getLoadedMonacoEditor, preloadMonacoEditor } from '@utils/monacoRuntimeBoot';

const PendingMonacoEditor = lazy(preloadMonacoEditor);

/** 复用启动时的 Monaco 预载请求，加载期间为编辑器保留占位并传递忙碌状态。 */
const LazyMonacoEditor = forwardRef(function LazyMonacoEditor(props, ref) {
  // 挂载后保持首次选定的组件类型，避免预载完成后重建编辑器导致焦点丢失。
  const editorType = useRef(getLoadedMonacoEditor() || PendingMonacoEditor);
  const Editor = editorType.current;
  return (
    <Suspense fallback={<div className={`monaco-editor-container ${props.className || ''}`} aria-busy="true" />}>
      <Editor ref={ref} {...props} />
    </Suspense>
  );
});

export default LazyMonacoEditor;
