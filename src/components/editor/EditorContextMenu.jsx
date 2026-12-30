import { Positioned } from '@components/ui/Primitives';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import FloatingSurface from '../ui/FloatingSurface';
import { useTranslation } from 'react-i18next';
import useNotificationStore from '@store/useNotificationStore';
import { matchesMenuShortcut } from '@utils/contextMenuShortcuts';
import { matchesKeybinding } from '@utils/keybinding';
import './monaco-context-menu.scss';

/** 在视口内定位编辑器右键菜单，协调菜单快捷键和键盘导航。按 Escape 关闭时恢复原焦点。 */
export default function EditorContextMenu({ menu, onClose }) {
  const ref = useRef(null);
  const { t } = useTranslation();
  /** 执行当前选中的菜单项。 */
  const activate = useCallback(async (item) => {
    onClose();
    try { await item.run(); }
    catch { useNotificationStore.getState().notify('error', t('editor.menu.actionFailed'), '', 2500); }
  }, [onClose, t]);
  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const element = ref.current;
    const box = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - box.width - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - box.height - 8))}px`;
  }, [menu]);
  useEffect(() => {
    if (!menu) return undefined;
    const previousFocus = document.activeElement;
    /** 点到菜单外时关闭。 */
    const outside = (event) => { if (!ref.current?.contains(event.target)) onClose(); };
    /** 用键盘导航和触发菜单项。 */
    const keydown = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); previousFocus?.focus?.(); return; }
      const item = menu.items.find((entry) => entry.keybinding === undefined
        ? matchesMenuShortcut(event, entry.shortcut)
        : !event.isComposing && event.keyCode !== 229 && matchesKeybinding(event, entry.keybinding));
      if (item) {
        event.preventDefault(); event.stopPropagation();
        if (!item.disabled) activate(item);
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const buttons = [...ref.current.querySelectorAll('button:not(:disabled)')];
      const index = buttons.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : index < 0 ? (event.key === 'ArrowUp' ? buttons.length - 1 : 0)
        : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', keydown, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', keydown, true);
      window.removeEventListener('resize', onClose);
    };
  }, [menu, onClose, activate]);
  if (!menu) return null;
  return <Positioned as={FloatingSurface} portal ref={ref} className="monaco-context-menu editor-context-menu" role="menu"
    aria-label={t(`editor.menu.${menu.variant}`)} data-menu-variant={menu.variant}
    x={menu.x} y={menu.y} onContextMenu={(event) => event.preventDefault()}>
    {menu.items.map((item) => item.separator
      ? <div key={item.key} className="monaco-context-menu__sep" role="separator" />
      : <button key={item.key} role="menuitem" type="button" disabled={item.disabled}
        aria-label={item.label} aria-keyshortcuts={item.shortcut?.replace('⌘', 'Meta').replace('Ctrl', 'Control')}
        className={`monaco-context-menu__item editor-context-menu__item${item.danger ? ' is-danger' : ''}`}
        onPointerDown={(event) => {
          if (!item.runOnPress || item.disabled || event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          void activate(item);
        }}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          if (!item.runOnPress || event.detail === 0) void activate(item);
        }}>
        <span className="monaco-context-menu__label">{item.label}</span>
        {item.shortcut && <span className="monaco-context-menu__shortcut">{item.shortcut}</span>}
      </button>)}
  </Positioned>;
}
