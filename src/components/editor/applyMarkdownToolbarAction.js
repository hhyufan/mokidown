/** 优先交由当前编辑器处理工具栏命令，未接管的插入和包裹操作再使用通用文本接口。 */
export function applyMarkdownToolbarAction(editor, action) {
  if (!editor || editor.handleToolbarAction?.(action)) return;
  if (action.type === 'insert') editor.insertText(action.text);
  else if (action.type === 'wrap') editor.wrapSelection(action.before, action.after);
}
