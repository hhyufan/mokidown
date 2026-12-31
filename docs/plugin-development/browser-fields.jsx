import { useEffect, useRef } from 'react';
import {
  EditorView,
  lineNumbers,
  keymap,
  highlightActiveLine,
  highlightActiveLineGutter,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { jsonLanguage } from '@codemirror/lang-json';
import { javascript } from '@codemirror/lang-javascript';
import { syntaxHighlighting, bracketMatching, indentOnInput } from '@codemirror/language';
import { classHighlighter } from '@lezer/highlight';
import { Modal } from '../../src/components/ui/Popups';
import { Button } from '../../src/components/ui/Controls';

// 组件参考只需要演示消息回传，无需启动桌面 Monaco 服务或原图写入流程。
/** 在浏览器示例中编辑代码并回传内容。 */
export function CodeInput({ value, onChange, tsx = false, jsx = false, onRun }) {
  const root = useRef(null);
  const callback = useRef();
  callback.current = { onChange, onRun };
  useEffect(() => {
    const view = new EditorView({
      parent: root.current,
      doc: value,
      extensions: [
        lineNumbers(),
        tsx || jsx ? javascript({ jsx: true, typescript: tsx }) : jsonLanguage,
        syntaxHighlighting(classHighlighter),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        bracketMatching(),
        indentOnInput(),
        history(),
        EditorView.lineWrapping,
        keymap.of([
          {
            key: 'Mod-Enter',
            /** 触发示例代码的执行操作。 */
            run() {
              if (!callback.current.onRun) return false;
              callback.current.onRun();
              return true;
            },
          },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.contentAttributes.of({ 'aria-label': tsx ? 'src/index.tsx' : jsx ? 'src/index.jsx' : 'JSON' }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) callback.current.onChange(update.state.doc.toString());
        }),
      ],
    });
    return () => view.destroy();
  }, []);
  return (
    <div
      className={`example-syntax example-editor ${tsx || jsx ? 'tsx-sample' : 'json-sample'}`}
      ref={root}
    />
  );
}
export const JsonCodeEditor = CodeInput;
/** 展示当前图片并提供图集切换。 */
export function ImageViewer({ item, current = 0, count = 1, onClose, onChange }) {
  return (
    <Modal open centered onCancel={onClose} title={item.alt} footer={null}>
      <div className="demo-images">
        {count > 1 && (
          <Button onClick={() => onChange((current + count - 1) % count)}>上一张</Button>
        )}
        <img src={item.src} alt={item.alt} />
        {count > 1 && <Button onClick={() => onChange((current + 1) % count)}>下一张</Button>}
      </div>
    </Modal>
  );
}
