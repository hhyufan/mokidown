import { layout } from '@components/ui/layout';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Schema } from '@milkdown/kit/prose/model';
import { EditorState, TextSelection } from '@milkdown/kit/prose/state';
import { EditorView } from '@milkdown/kit/prose/view';
import { baseKeymap } from '@milkdown/kit/prose/commands';
import { markRule } from '@milkdown/kit/prose';
import { keymap } from '@milkdown/kit/prose/keymap';
import { history, undo, redo } from '@milkdown/kit/prose/history';
import { inputRules } from '@milkdown/kit/prose/inputrules';
import { isImeComposing } from '@utils/keyboard';
import { matchesHotkey } from '@hooks/useHotkeys';
import { handleEditingShortcut } from '@utils/basicEditingShortcuts';
import { readMenuClipboardText } from '@utils/menuClipboard';

const schema = new Schema({
  nodes: { doc: { content: 'inline*' }, text: { group: 'inline' } },
  marks: {
    code: {
      code: true,
      parseDOM: [{ tag: 'code' }],
      /** 输出标题中的行内元素。 */
      toDOM: () => ['code', 0],
    },
  },
});

// 与 Milkdown 的行内代码命令一致，只切换非空选区。
/** 切换选区行内代码。 */
const toggleInlineCode = (state, dispatch) => {
  if (state.selection.empty) return false;
  const { from, to } = state.selection;
  const mark = schema.marks.code;
  dispatch?.(state.doc.rangeHasMark(from, to, mark)
    ? state.tr.removeMark(from, to, mark)
    : state.tr.addMark(from, to, mark.create()));
  return true;
};

/** 将标题转换为编辑文档。 */
function titleDocument(source) {
  const content = source.split(/(`[^`]+`)/g).filter(Boolean).map((part) => part.startsWith('`') && part.endsWith('`')
    ? schema.text(part.slice(1, -1), [schema.marks.code.create()]) : schema.text(part));
  return schema.node('doc', null, content);
}

/** 将标题序列化为源码。 */
function titleSource(doc) {
  let source = '';
  doc.forEach((node) => {
    const text = (node.text || '').replace(/[\r\n]+/g, ' ');
    source += node.marks.some((mark) => mark.type === schema.marks.code) ? `\x60${text}\x60` : text;
  });
  return source;
}

/** 以独立的单行编辑器修改节点标题，保留行内代码和局部撤销。组词中失焦时，等待输入法提交后再保存。 */
export default function TreeNodeEditor({ source, size, onSave, onCancel }) {
  const { t } = useTranslation();
  const host = useRef(null);
  const callbacks = useRef({ onSave, onCancel });
  callbacks.current = { onSave, onCancel };
  const label = t('tree.editNode');
  const hint = t('tree.inputHint');

  useEffect(() => {
    let finished = false;
    let pendingBlur = false;
    let suppressEnter = false;
    let compositionTimer;
    const inlineCode = markRule(/(?:`)([^`]+)(?:`)$/, schema.marks.code);
    /** 结束标题编辑。 */
    const finish = (cancel = false) => {
      if (finished) return;
      finished = true;
      if (cancel) callbacks.current.onCancel();
      else callbacks.current.onSave(titleSource(view.state.doc));
    };
    const view = new EditorView(host.current, {
      state: EditorState.create({
        doc: titleDocument(source),
        plugins: [inputRules({ rules: [inlineCode] }), history(), keymap(baseKeymap)],
      }),
      attributes: { class: 'moki-tree__title moki-tree__rich-input', role: 'textbox', 'aria-label': label, 'aria-multiline': 'false', 'data-placeholder': hint },
      /** 处理节点编辑快捷键。 */
      handleKeyDown: (editor, event) => {
        event.stopPropagation();
        if (isImeComposing(event) || editor.composing) return false;
        if (matchesHotkey(event, 'treeSave')) { if (!suppressEnter) finish(); return true; }
        if (matchesHotkey(event, 'treeCancel')) { finish(true); return true; }
        if (matchesHotkey(event, 'markdownInlineCode')) return toggleInlineCode(editor.state, editor.dispatch);
        if (handleEditingShortcut(event, (action, custom) => {
          if (action === 'undo' || action === 'redo') {
            (action === 'undo' ? undo : redo)(editor.state, editor.dispatch);
          } else {
            if (!custom) return false;
            if (action === 'paste') {
              const { doc, selection } = editor.state;
              void readMenuClipboardText().then((text) => {
                if (text && !editor.isDestroyed && editor.state.doc === doc &&
                  editor.state.selection.eq(selection)) {
                  editor.dispatch(editor.state.tr.insertText(text.replace(/[\r\n]+/g, ' ')));
                }
              }).catch(() => {});
            } else {
              editor.dom.ownerDocument.execCommand(action);
            }
          }
          return true;
        })) return true;
        return false;
      },
      /** 规范化粘贴到标题的内容。 */
      handlePaste: (editor, event) => {
        const text = event.clipboardData?.getData('text/plain');
        if (text == null) return false;
        editor.dispatch(editor.state.tr.insertText(text.replace(/[\r\n]+/g, ' ')));
        return true;
      },
      handleDOMEvents: {
        /** 转交标题输入按键。 */
        keydown: (editor, event) => {
          // Safari 在自定义快捷键执行前可能忽略组词结束后的首个按键，提前处理 Escape 以允许取消编辑。
          if (!matchesHotkey(event, 'treeCancel') || editor.composing || isImeComposing(event)) return false;
          event.preventDefault(); event.stopPropagation(); finish(true); return true;
        },
        /** 失焦时收尾编辑。 */
        blur: (editor) => {
          if (editor.composing) pendingBlur = true;
          else finish();
          return false;
        },
        /** 在输入法上屏后同步内容。 */
        compositionend: () => {
          suppressEnter = true;
          compositionTimer = setTimeout(() => {
            suppressEnter = false;
            if (pendingBlur) finish();
          }, 0);
          return false;
        },
        /** 处理标题区域指针按下。 */
        pointerdown: (_, event) => { event.stopPropagation(); return false; },
        /** 管理鼠标按下时的焦点。 */
        mousedown: (_, event) => { event.stopPropagation(); return false; },
      },
    });
    // 保留行内代码的显示样式，仅将光标放到标题末尾，避免选中整段或显示源码标记及跳转表达式。
    view.focus();
    const selection = TextSelection.atEnd(view.state.doc);
    view.dispatch(view.state.tr.setSelection(selection));
    return () => { finished = true; clearTimeout(compositionTimer); view.destroy(); };
  }, [source, label, hint]);

  return <span ref={host} className="moki-tree__edit-field"
    {...layout.editing(size)} />;
}
