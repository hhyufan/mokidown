import { HOTKEY_ACTION_MAP, isCapturingShortcut } from '@/configs/hotkeys';
import { getResolvedHotkeys, matchesHotkey, replacedHotkey } from '@hooks/useHotkeys';
import { isImeComposing } from '@utils/keyboard';
import { formatKeybinding } from '@utils/keybinding';
import { readMenuClipboardText } from '@utils/menuClipboard';

const ids = ['editCut', 'editCopy', 'editPaste', 'editSelectAll', 'editUndo', 'editRedo'];

/** 按菜单动作名查找当前生效的编辑快捷键，同时返回键位和用于界面展示的文字。 */
export function editingShortcutOf(key) {
  const id = `edit${key[0].toUpperCase()}${key.slice(1)}`;
  const keybinding = getResolvedHotkeys()[id] ?? '';
  return { keybinding, shortcut: formatKeybinding(keybinding) };
}

/**
 * 分派剪切、复制等基本编辑命令，跳过录键和输入法组字。
 * 回调确认处理或命中已被替换的默认键位时拦截事件并返回 true，其他情况留给原控件。
 */
export function handleEditingShortcut(event, run) {
  if (event.defaultPrevented || isCapturingShortcut() || isImeComposing(event)) return false;
  const id = matchesHotkey(event, ...ids);
  if (id) {
    const key = id.slice(4);
    const custom = getResolvedHotkeys()[id] !== HOTKEY_ACTION_MAP.get(id).defaultKeybinding;
    if (run(key[0].toLowerCase() + key.slice(1), custom) !== true) return false;
  } else if (!replacedHotkey(event, ...ids)) {
    return false;
  }
  event.preventDefault();
  event.stopPropagation();
  return true;
}

/**
 * 仅接管普通文本框的自定义键位，默认键位沿用浏览器行为。
 * 粘贴异步读取剪贴板，只有焦点、内容和选区仍与发起时一致才插入。
 */
export function runTextFieldShortcut(target, action, custom) {
  if (!custom) return false;
  if (action === 'paste') {
    const document = target.ownerDocument;
    const value = target.value;
    const start = target.selectionStart;
    const end = target.selectionEnd;
    void readMenuClipboardText().then((text) => {
      if (text && document.activeElement === target && target.value === value &&
        target.selectionStart === start && target.selectionEnd === end) {
        document.execCommand('insertText', false, text);
      }
    }).catch(() => {});
  } else {
    target.ownerDocument.execCommand(action === 'selectAll' ? 'selectAll' : action);
  }
  return true;
}
