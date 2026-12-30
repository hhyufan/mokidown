import { useCallback, useEffect, useState } from 'react';

/** 为当前编辑视图记录菜单位置与操作项，切换 resetKey 时清理旧菜单。 */
export function useEditorContextMenu(resetKey) {
  const [menu, setMenu] = useState(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenu = useCallback((event, items, variant) => {
    event.preventDefault(); event.stopPropagation();
    setMenu({ x: event.clientX, y: event.clientY, items, variant });
  }, []);
  useEffect(closeMenu, [closeMenu, resetKey]);
  return { menu, openMenu, closeMenu };
}
