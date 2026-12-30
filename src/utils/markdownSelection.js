export const renderedMarkdownHtml =
  '.md-preview__html-block-preview, span[data-type="html"].md-preview__html';

/** 取得两端都在指定容器内的首个非折叠选区，无选区或跨出容器时返回 null。 */
export function selectedRange(root) {
  const selection = root?.ownerDocument.getSelection();
  if (
    !selection?.rangeCount ||
    selection.isCollapsed ||
    !root.contains(selection.anchorNode) ||
    !root.contains(selection.focusNode)
  )
    return null;
  return selection.getRangeAt(0);
}

/** 将文本节点等选区端点转为所属元素，元素节点本身直接返回。 */
export function selectionElement(node) {
  return node?.nodeType === 1 ? node : node?.parentElement;
}

/** 选区完全位于渲染后的 HTML 内时返回对应预览元素，跨越 HTML 时返回外层容器，未涉及 HTML 则返回 null。 */
export function selectedMarkdownHtml(root, range = selectedRange(root)) {
  if (!range) return null;
  const scope = selectionElement(range.commonAncestorContainer);
  const html = scope.closest(renderedMarkdownHtml);
  if (html && root.contains(html)) return { root: html, range };
  return [...scope.querySelectorAll(renderedMarkdownHtml)].some((element) =>
    range.intersectsNode(element),
  )
    ? { root, range }
    : null;
}

/**
 * 接管涉及渲染 HTML 的非触摸拖选，保留浏览器选区在 HTML 内的精确端点，
 * 避免 ProseMirror 按整个原子节点调整选区。返回清理函数，用于解绑事件并取消延迟恢复。
 */
export function enableRenderedHtmlDragSelection(root) {
  const document = root.ownerDocument;
  const window = document.defaultView;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let gesture = null;
  let suppressClick = false;
  let releaseFrame;

  /** 把屏幕坐标转换为可选中的文档位置。 */
  const pointAt = (event, container) => {
    const hit = document.caretRangeFromPoint?.(event.clientX, event.clientY);
    if (hit && container.contains(hit.startContainer)) {
      return { node: hit.startContainer, offset: hit.startOffset };
    }
    const element = document.elementFromPoint(event.clientX, event.clientY);
    if (!element || !container.contains(element)) return null;
    const rect = element.getBoundingClientRect();
    const after = event.clientX > (rect.left + rect.right) / 2;
    if (element.matches('img, svg, hr') && container.contains(element.parentNode)) {
      return {
        node: element.parentNode,
        offset:
          Array.prototype.indexOf.call(element.parentNode.childNodes, element) + Number(after),
      };
    }
    return { node: element, offset: after ? element.childNodes.length : 0 };
  };

  /** 随拖动更新当前文本选区。 */
  const update = (event) => {
    if (!gesture || event.pointerId !== gesture.id) return;
    if (!gesture.dragging && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 3)
      return;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const hoveredHtml = target?.closest(renderedMarkdownHtml);
    if (!gesture.preview) {
      const selection = document.getSelection();
      const range = selectedRange(root);
      const crossed = range && selectedMarkdownHtml(root, range);
      const preview =
        hoveredHtml ||
        (crossed &&
          Array.from(root.querySelectorAll(renderedMarkdownHtml)).find((element) =>
            range.intersectsNode(element),
          ));
      if (!preview || !root.contains(preview)) return;
      if (range) gesture.start = { node: selection.anchorNode, offset: selection.anchorOffset };
      // 从正文正向或反向拖入 HTML 时，先转移焦点，避免外层编辑器重写选区端点。
      gesture.preview = preview;
      preview.focus({ preventScroll: true });
    }
    const end = (hoveredHtml && pointAt(event, hoveredHtml)) || pointAt(event, root);
    if (!end || !root.contains(end.node) || !root.contains(gesture.start.node)) return;
    gesture.dragging = true;
    gesture.end = end;
    document
      .getSelection()
      .setBaseAndExtent(gesture.start.node, gesture.start.offset, end.node, end.offset);
  };

  /** 从指针按下的位置开始选取文本。 */
  const begin = (event) => {
    window.cancelAnimationFrame(releaseFrame);
    gesture = null;
    suppressClick = false;
    if (event.button !== 0 || event.pointerType === 'touch') return;
    const target = selectionElement(event.target);
    if (!target || target.closest('input, textarea, select, button, video, audio, .cm-editor'))
      return;
    const preview = target?.closest(renderedMarkdownHtml);
    const start = pointAt(event, preview || root);
    if (!start) return;
    const selection = document.getSelection();
    const anchor =
      event.shiftKey && root.contains(selection.anchorNode)
        ? { node: selection.anchorNode, offset: selection.anchorOffset }
        : start;
    gesture = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      start: anchor,
      preview,
      dragging: false,
    };
    if (!preview) return;
    preview.focus({ preventScroll: true });
    // 取消后续兼容鼠标事件，防止外层编辑器在松开时替换 HTML 选区。
    event.preventDefault();
    if (event.shiftKey) {
      gesture.dragging = true;
      update(event);
    } else {
      selection.collapse(start.node, start.offset);
    }
  };

  root.addEventListener('pointerdown', begin, { capture: true, signal });
  window.addEventListener('pointermove', update, { capture: true, signal });
  window.addEventListener(
    'pointerup',
    (event) => {
      if (event.pointerId !== gesture?.id) return;
      update(event);
      const { dragging, start, end, preview } = gesture;
      suppressClick = dragging;
      gesture = null;
      if (!dragging || !end) return;
      releaseFrame = window.requestAnimationFrame(() => {
        const selection = document.getSelection();
        if (
          !root.contains(start.node) ||
          !root.contains(end.node) ||
          !root.contains(document.activeElement)
        )
          return;
        if (
          selection.anchorNode === start.node &&
          selection.anchorOffset === start.offset &&
          selection.focusNode === end.node &&
          selection.focusOffset === end.offset
        )
          return;
        preview.focus({ preventScroll: true });
        selection.setBaseAndExtent(start.node, start.offset, end.node, end.offset);
      });
    },
    { capture: true, signal },
  );
  window.addEventListener(
    'pointercancel',
    () => {
      gesture = null;
    },
    { signal },
  );
  root.addEventListener(
    'click',
    (event) => {
      if (!suppressClick || event.detail === 0) return;
      suppressClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    { capture: true, signal },
  );
  return () => {
    lifetime.abort();
    window.cancelAnimationFrame(releaseFrame);
  };
}

/** 阻止点击选区内的链接时误跳转。记住按下时的命中结果，兼容点击前选区被折叠的情况，返回解绑函数。 */
export function guardSelectedMarkdownLinks(root) {
  let selectedAtPointerDown;
  /** 查找事件目标所属的链接节点。 */
  const findLink = (event) => selectionElement(event.target)?.closest('a[href]');
  /** 判断当前选区是否包含目标链接。 */
  const selectionIncludes = (link) => Boolean(link && selectedRange(root)?.intersectsNode(link));
  /** 记录按下时的链接以区分单击与拖选。 */
  const rememberLink = (event) => {
    const link = findLink(event);
    selectedAtPointerDown = selectionIncludes(link) ? link : null;
  };
  /** 拖选经过链接后阻止误触导航。 */
  const guardClick = (event) => {
    const link = findLink(event);
    if (!link) return;
    if (selectionIncludes(link) || (event.detail > 0 && link === selectedAtPointerDown)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    selectedAtPointerDown = null;
  };
  root.addEventListener('pointerdown', rememberLink, true);
  root.addEventListener('click', guardClick, true);
  root.addEventListener('auxclick', guardClick, true);
  return () => {
    root.removeEventListener('pointerdown', rememberLink, true);
    root.removeEventListener('click', guardClick, true);
    root.removeEventListener('auxclick', guardClick, true);
  };
}
