const EDGE = 8;
const GAP = 6;
const SCROLL_SPACE = '--editor-popup-space';

/** 查找承载编辑器弹层的滚动区。历史对比中优先使用草稿栏，避免滚动外层预览。 */
export function markdownPopupScroller(element) {
  return element.closest('.history-markdown-draft') ?? element.closest('.md-preview');
}

/** 求浏览器可视视口与可选编辑区域的交集，返回用于定位浮层的四条边界。 */
export function editorPopupBounds(window, area) {
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const right = left + (viewport?.width ?? window.innerWidth);
  const bottom = top + (viewport?.height ?? window.innerHeight);
  return {
    left: Math.max(left, area?.left ?? left),
    top: Math.max(top, area?.top ?? top),
    right: Math.min(right, area?.right ?? right),
    bottom: Math.min(bottom, area?.bottom ?? bottom),
  };
}

/** 计算锚点下方扣除间距和边距后的可用高度，负值表示空间不足。 */
export function editorPopupRoomBelow(bounds, anchor) {
  return bounds.bottom - anchor.bottom - GAP - EDGE;
}

/** 优先在指定方向放置浮层，放不下时选空间较大的一侧，返回坐标与宽高上限。 */
export function placeEditorPopup(bounds, anchor, width, height, preferred = 'below') {
  const below = Math.max(0, editorPopupRoomBelow(bounds, anchor));
  const above = Math.max(0, anchor.top - bounds.top - GAP - EDGE);
  const room = preferred === 'below' ? below : above;
  const other = preferred === 'below' ? above : below;
  const placement = room >= height || room >= other
    ? preferred
    : preferred === 'below' ? 'above' : 'below';
  const maxHeight = placement === 'below' ? below : above;
  const maxWidth = Math.max(0, bounds.right - bounds.left - 2 * EDGE);
  return {
    placement,
    maxHeight,
    maxWidth,
    left: Math.max(bounds.left + EDGE, Math.min(anchor.left, bounds.right - EDGE - Math.min(width, maxWidth))),
    top: placement === 'below' ? anchor.bottom + GAP : anchor.top - GAP - Math.min(height, maxHeight),
  };
}

/** 向下滚动指定的像素距离以露出浮层，仅在剩余滚动距离不足时临时增加底部留白。 */
export function makeEditorPopupRoom(scroller, distance) {
  if (distance <= 1) return;
  const available = Math.max(0, scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop);
  if (distance > available) {
    const reserved = parseFloat(scroller.style.getPropertyValue(SCROLL_SPACE)) || 0;
    scroller.style.setProperty(SCROLL_SPACE, `${reserved + Math.ceil(distance - available)}px`);
  }
  scroller.scrollTop += distance;
}

/** 撤销为浮层预留的底部空间，保留容器原有的样式规则。 */
export function clearEditorPopupRoom(scroller) {
  scroller.style.removeProperty(SCROLL_SPACE);
}
