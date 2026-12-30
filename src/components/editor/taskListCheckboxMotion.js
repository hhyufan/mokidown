const selector = '.md-preview__task-checkbox';

/** 跟踪复选框的 aria-checked。旧符号收回后再读取最新状态，避免快速切换时勾号与横线重叠。 */
export function observeTaskListCheckboxes(root) {
  const retracting = new WeakSet();
  let active = true;

  /** 同步任务复选框动画。 */
  const sync = (button) => {
    if (!active || !root.contains(button) || retracting.has(button)) return;
    const next = button.getAttribute('aria-checked');
    const current = button.dataset.taskSymbol;
    if (current === next) {
      button.toggleAttribute('data-task-filled', next !== 'false');
      return;
    }

    if (current && current !== 'false') {
      const pseudo = current === 'true' ? '::before' : '::after';
      const win = button.ownerDocument.defaultView;
      // 先读取当前符号的裁剪样式，让浏览器能从当前位置反向播放过渡。
      void win.getComputedStyle(button, pseudo).clipPath;
      button.dataset.taskSymbol = 'false';
      const motion = button.getAnimations({ subtree: true }).find((animation) =>
        animation.transitionProperty === 'clip-path' && animation.effect?.pseudoElement === pseudo);
      if (motion) {
        retracting.add(button);
        /** 切换到最新的勾选结果。 */
        const showLatest = () => {
          retracting.delete(button);
          sync(button);
        };
        motion.finished.then(showLatest, showLatest);
        return;
      }
    }

    button.dataset.taskSymbol = next;
    button.toggleAttribute('data-task-filled', next !== 'false');
  };

  /** 安装任务状态动效。 */
  const mount = (element) => {
    if (element.nodeType !== 1) return;
    if (element.matches(selector)) sync(element);
    element.querySelectorAll(selector).forEach(sync);
  };
  mount(root);
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.target.matches(selector)) sync(record.target);
      } else record.addedNodes.forEach(mount);
    }
  });
  observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-checked'] });
  return () => { active = false; observer.disconnect(); };
}
