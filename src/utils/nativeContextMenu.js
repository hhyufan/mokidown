/** 禁止 WebView 的默认右键菜单，保留事件传播以便 Monaco 和应用控件接管。返回解绑函数。 */
export function disableNativeContextMenu(target = document) {
  /** 在应用接管右键菜单时阻止浏览器原生菜单。 */
  const preventDefaultMenu = (event) => event.preventDefault();
  target.addEventListener('contextmenu', preventDefaultMenu);
  return () => target.removeEventListener('contextmenu', preventDefaultMenu);
}
