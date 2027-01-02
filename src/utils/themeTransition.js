let current;

/** 从主题按钮中心展开明暗涟漪。新过渡接管时，旧过渡不能清掉正在使用的动画标记。 */
export function startThemeTransition(button, change) {
  if (
    !document.startViewTransition ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    change();
    return null;
  }
  const rect = button?.getBoundingClientRect();
  const root = document.documentElement;
  root.style.setProperty('--theme-x', `${rect ? rect.left + rect.width / 2 : innerWidth - 48}px`);
  root.style.setProperty('--theme-y', `${rect ? rect.top + rect.height / 2 : innerHeight - 48}px`);
  root.dataset.themeTransition = 'ripple';
  const transition = document.startViewTransition(change);
  current = transition;
  void transition.ready?.catch(() => {});
  transition.finished.finally(() => {
    if (current !== transition) return;
    current = null;
    delete root.dataset.themeTransition;
    root.style.removeProperty('--theme-x');
    root.style.removeProperty('--theme-y');
  });
  return transition;
}
