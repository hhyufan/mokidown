import { useEffect, useRef } from 'react';
import { EditorView, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { keymap } from '@codemirror/view';
import { jsonLanguage } from '@codemirror/lang-json';
import { javascript } from '@codemirror/lang-javascript';
import { syntaxHighlighting, defaultHighlightStyle } from '@codemirror/language';
import { Modal } from '../../src/components/ui/Popups';
import { Button } from '../../src/components/ui/Controls';

// 组件参考只需要演示消息回传，无需启动桌面 Monaco 服务或原图写入流程。
export function CodeInput({ value, onChange, tsx = false, onRun }) {
  const root = useRef(null);
  const callback = useRef();
  callback.current = { onChange, onRun };
  useEffect(() => {
    const view = new EditorView({
      parent: root.current,
      doc: value,
      extensions: [
        lineNumbers(),
        tsx ? javascript({ jsx: true, typescript: true }) : jsonLanguage,
        syntaxHighlighting(defaultHighlightStyle),
        history(),
        EditorView.lineWrapping,
        keymap.of([
          {
            key: 'Mod-Enter',
            run() {
              if (!callback.current.onRun) return false;
              callback.current.onRun();
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.contentAttributes.of({ 'aria-label': tsx ? 'src/index.tsx' : 'JSON' }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) callback.current.onChange(update.state.doc.toString());
        }),
      ],
    });
    return () => view.destroy();
  }, []);
  return <div className={tsx ? 'tsx-sample' : 'json-sample'} ref={root} />;
}
export const JsonCodeEditor = CodeInput;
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
