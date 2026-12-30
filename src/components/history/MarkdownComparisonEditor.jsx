import { Suspense, useRef, useState } from 'react';
import FloatingToolbar from '@components/editor/FloatingToolbar';
import { applyMarkdownToolbarAction } from '@components/editor/applyMarkdownToolbarAction';
import { MilkdownEditor } from '@utils/editorRendererBoot';

/** 在对比的一侧挂载富文本编辑器，区分初始快照与最新内容。仅可编辑侧显示浮动工具栏并回传草稿改动。 */
export default function MarkdownComparisonEditor({
  tabId,
  content,
  typography,
  filePath,
  onDraftChange,
  busy,
  layout,
  boundsRef,
  previewBoundsRef,
  readOnly = false,
  side = readOnly ? 'original' : 'modified',
  onReady,
}) {
  const [initialContent] = useState(content);
  const [activeTextColor, setActiveTextColor] = useState(null);
  const editorRef = useRef(null);

  return (
    <>
      <section
        className="history-markdown-draft__pane"
        data-side={side}
        aria-busy={busy}
        inert={!readOnly && busy ? '' : undefined}
      >
        <Suspense fallback={null}>
          <MilkdownEditor
            ref={editorRef}
            className="editor-content__preview editor-content__editor--milkdown history-markdown-draft__editor"
            readOnly={readOnly}
            onActiveTextColorChange={readOnly ? undefined : setActiveTextColor}
            comparison={{
              tabId,
              filePath,
              initialContent,
              content,
              typography,
              onChange: onDraftChange,
              layout,
              onReady,
              previewBoundsRef,
            }}
          />
        </Suspense>
      </section>
      {!readOnly && (
        <FloatingToolbar
          boundsRef={boundsRef}
          getActiveColor={() => editorRef.current?.getActiveTextColor?.() ?? null}
          activeColor={activeTextColor}
          onInsert={(action) => {
            if (!busy && editorRef.current?.getEditor()?.status === 'Created') {
              applyMarkdownToolbarAction(editorRef.current, action);
            }
          }}
        />
      )}
    </>
  );
}
