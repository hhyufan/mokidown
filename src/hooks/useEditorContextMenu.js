import { useCallback, useEffect, useState } from 'react';

/** 为当前编辑视图记录菜单位置与操作项，切换 resetKey 时清理旧菜单。 */
export function useEditorContextMenu(resetKey) {
  const [menu, setMenu] = useState(null);
  /** 隐藏编辑菜单。 */
  const closeMenu = useCallback(() => setMenu(null), []);
  /** 在目标位置显示编辑菜单。 */
  const openMenu = useCallback((event, items, variant) => {
    event.preventDefault(); event.stopPropagation();
    setMenu({ x: event.clientX, y: event.clientY, items, variant });
  }, []);
  useEffect(closeMenu, [closeMenu, resetKey]);
  return { menu, openMenu, closeMenu };
}
