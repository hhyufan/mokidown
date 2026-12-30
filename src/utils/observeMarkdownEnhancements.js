/**
 * 首次挂载及相关节点、指定属性发生变化时，按帧合并执行增强逻辑。
 * 普通段落编辑无需全量重扫图片、HTML 或公式。返回清理函数以停止观察并取消待执行的帧。
 */
export function observeMarkdownEnhancements(root, selector, enhance, attributes = []) {
  let frame = null;
  /** 合并多次文档节点变动触发的增强任务。 */
  const schedule = () => {
    if (frame !== null) return;
    frame = requestAnimationFrame(() => { frame = null; enhance(); });
  };
  /** 判断新增节点或其后代是否包含需要增强的内容。 */
  const touches = (node) => node instanceof Element
    && (node.matches(selector) || Boolean(node.querySelector(selector)));
  const observer = new MutationObserver((records) => {
    if (records.some((record) => record.target instanceof Element
      && (record.target.closest(selector)
        || [...record.addedNodes, ...record.removedNodes].some(touches)))) schedule();
  });
  observer.observe(root, { childList: true, subtree: true,
    ...(attributes.length ? { attributes: true, attributeFilter: attributes } : {}) });
  schedule();
  return () => {
    observer.disconnect();
    if (frame !== null) cancelAnimationFrame(frame);
  };
}
