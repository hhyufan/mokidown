/** 跟踪活动标签与视口的布局变化，标签切换或列表更新时解除原有监听。 */
export function observeActiveTab(container, tab, isDragging) {
  let width = container.clientWidth;
  let left = tab.offsetLeft;
  let right = left + tab.offsetWidth;
  const resize = new ResizeObserver(() => {
    if (!tab.isConnected) return;
    const nextWidth = container.clientWidth;
    const nextLeft = tab.offsetLeft;
    const nextRight = nextLeft + tab.offsetWidth;
    // 首次通知和手动滚动不改变布局，避免打断已有的平滑滚动。
    if (!nextWidth || (nextWidth === width && nextLeft === left && nextRight === right)) return;
    width = nextWidth;
    left = nextLeft;
    right = nextRight;
    if (isDragging()) return;
    if (right - left >= width || left < container.scrollLeft) container.scrollLeft = left;
    else if (right > container.scrollLeft + width) container.scrollLeft = right - width;
  });
  resize.observe(container);
  // 字体加载后，前面标签的宽度变化也会推移活动标签，容器本身可能完全不变。
  for (let item = tab; item; item = item.previousElementSibling) resize.observe(item);
  return () => resize.disconnect();
}
