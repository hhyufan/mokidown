import { guardSelectedMarkdownLinks, selectionElement } from '@utils/markdownSelection';

const markerSelector = 'h1, h2, ul > li, ol > li';
const inlineCodeSelector = ':not(pre) > code';
const ignoredText = [
  'button',
  '[hidden]',
  '[aria-hidden="true"]',
  '.moki-markdown-marker',
  '.moki-code-dye-bridge',
  '.lang-tag',
].join(',');

/** 找出标签内首个文本节点。 */
function firstLabelText(element) {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    /** 筛选可参与选区测量的节点。 */
    acceptNode(node) {
      const parent = node.parentElement;
      return node.data.trim() &&
        !parent.closest(ignoredText) &&
        parent.closest('h1, h2, li') === element
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT;
    },
  });
  return walker.nextNode();
}

/** 测量语法标记边界。 */
function markerBounds(range, element, viewport) {
  const text = firstLabelText(element);
  if (!text) return null;
  const start = text.data.search(/\S/);
  if (range.comparePoint(text, start) !== 0 || range.comparePoint(text, start + 1) !== 0) {
    return null;
  }
  const first = element.ownerDocument.createRange();
  first.setStart(text, start);
  first.setEnd(text, start + 1);
  const rect = first.getBoundingClientRect();
  if (!rect.height) return null;
  const window = element.ownerDocument.defaultView;
  const style = window.getComputedStyle(element);
  const fontSize = parseFloat(style.fontSize);
  let width;
  if (element.matches('h1, h2')) {
    const marker = window.getComputedStyle(element, '::before');
    width = parseFloat(marker.width) + (parseFloat(marker.marginInlineEnd) || 0);
    if (!(width > 0)) return null;
  } else {
    width =
      fontSize * (element.matches('ol > li, .task-list-item, [data-item-type="task"]') ? 2 : 1.25);
  }
  const rtl = style.direction === 'rtl';
  const edge = ((rtl ? rect.right : rect.left) - viewport.left) / viewport.scaleX;
  const left = Math.floor(rtl ? edge : edge - width);
  const right = Math.ceil(rtl ? edge + width : edge);
  const height = parseFloat(style.lineHeight) || rect.height / viewport.scaleY;
  return {
    x: left,
    y: (rect.top + rect.height / 2 - viewport.top) / viewport.scaleY - height / 2,
    width: right - left,
    height,
  };
}

/** 计算表格单元格的选中范围。 */
function cellHighlight(cell, viewport, document) {
  const rect = cell.getBoundingClientRect();
  const style = document.defaultView.getComputedStyle(cell);
  const scroller = cell.closest('.moki-table__scroll, .md-preview__table-wrap, .tableWrapper');
  const clip = scroller?.getBoundingClientRect();
  const cellRight = rect.right - parseFloat(style.borderRightWidth) * viewport.scaleX;
  const left = Math.max(rect.left, clip?.left ?? rect.left);
  const right = Math.min(cellRight, clip?.right ?? cellRight);
  const height = rect.height / viewport.scaleY - parseFloat(style.borderBottomWidth);
  if (right <= left || height <= 0) return null;
  const highlight = document.createElement('span');
  highlight.style.left = `${(left - viewport.left) / viewport.scaleX}px`;
  highlight.style.top = `${(rect.top - viewport.top) / viewport.scaleY}px`;
  highlight.style.width = `${(right - left) / viewport.scaleX}px`;
  highlight.style.height = `${height}px`;
  if (left === rect.left) {
    highlight.style.borderTopLeftRadius = style.borderTopLeftRadius;
    highlight.style.borderBottomLeftRadius = style.borderBottomLeftRadius;
  }
  if (right === cellRight) {
    highlight.style.borderTopRightRadius = style.borderTopRightRadius;
    highlight.style.borderBottomRightRadius = style.borderBottomRightRadius;
  }
  return highlight;
}

/** 收集选区穿过的块元素。 */
function collectBlocks(scope, root, selector) {
  const matches = [...scope.querySelectorAll(selector)];
  for (let parent = scope; parent && parent !== root; parent = parent.parentElement) {
    if (parent.matches(selector)) matches.push(parent);
  }
  return matches;
}

/** 判断选区是否完整覆盖块。 */
function rangeCoversBlock(range, element) {
  if (!range.intersectsNode(element)) return false;
  if (!element.contains(range.startContainer) && !element.contains(range.endContainer)) return true;
  const document = element.ownerDocument;
  const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let first, last;
  while (text.nextNode()) {
    if (!text.currentNode.data.trim()) continue;
    first ??= text.currentNode;
    last = text.currentNode;
  }
  return Boolean(
    first && range.comparePoint(first, 0) === 0 && range.comparePoint(last, last.length) === 0,
  );
}

/** 测量相邻行的文本矩形。 */
function adjacentLineTextRect(row, code, codeRect, preferBefore) {
  const document = code.ownerDocument;
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, {
    /** 过滤不参与正文排版的节点。 */
    acceptNode(node) {
      if (!node.data.length) return NodeFilter.FILTER_REJECT;
      const parent = node.parentElement;
      if (!parent || code.contains(node) || parent.closest(ignoredText) || parent.closest('code')) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let beforeNode = null;
  let afterNode = null;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const pos = code.compareDocumentPosition(node);
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) {
      beforeNode = node;
    } else if (pos & Node.DOCUMENT_POSITION_FOLLOWING) {
      afterNode = node;
      break;
    }
  }

  const probe = document.createRange();
  const candidates = preferBefore
    ? [
        beforeNode && [beforeNode, true],
        afterNode && [afterNode, false],
      ]
    : [
        afterNode && [afterNode, false],
        beforeNode && [beforeNode, true],
      ];

  for (const entry of candidates) {
    if (!entry) continue;
    const [node, fromEnd] = entry;
    probe.selectNodeContents(node);
    const rects = [...probe.getClientRects()].filter((r) => r.height > 0);
    const ordered = fromEnd ? [...rects].reverse() : rects;
    const hit = ordered.find((r) => r.bottom > codeRect.top && r.top < codeRect.bottom);
    if (hit) return hit;
  }
  return null;
}

/** 计算行内代码两端的选择区域。 */
function inlineCodeEdgeBand(code, rect, viewport, start) {
  const document = code.ownerDocument;
  const row =
    code.closest('p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th, figcaption, summary, div') ||
    code.parentElement;
  const rowStyle = document.defaultView.getComputedStyle(row);
  const parsedLineHeight = parseFloat(rowStyle.lineHeight) || 0;
  const rowRect = row.getBoundingClientRect();
  const padTop = (parseFloat(rowStyle.paddingTop) || 0) + (parseFloat(rowStyle.borderTopWidth) || 0);
  const padBottom =
    (parseFloat(rowStyle.paddingBottom) || 0) + (parseFloat(rowStyle.borderBottomWidth) || 0);
  const contentTop = (rowRect.top - viewport.top) / viewport.scaleY + padTop;
  const contentHeight = rowRect.height / viewport.scaleY - padTop - padBottom;
  const hasNestedBlock = Boolean(
    row.querySelector('p, ul, ol, pre, blockquote, table, h1, h2, h3, h4, h5, h6, div'),
  );
  const singleLineLimit = (parsedLineHeight || rect.height / viewport.scaleY) * 1.35;

  if (!hasNestedBlock && contentHeight > 0 && contentHeight <= singleLineLimit) {
    return { top: contentTop, height: contentHeight };
  }

  const adjRect = adjacentLineTextRect(row, code, rect, start);
  const anchor = adjRect || rect;
  const center = (anchor.top + anchor.height / 2 - viewport.top) / viewport.scaleY;
  let height = Math.max(parsedLineHeight, anchor.height / viewport.scaleY);
  if (!hasNestedBlock && parsedLineHeight > 0 && contentHeight > 0) {
    const lines = Math.max(1, Math.round(contentHeight / parsedLineHeight));
    height = Math.max(height, contentHeight / lines);
  }
  let top = center - height / 2;
  if (!hasNestedBlock && contentHeight > 0) {
    top = Math.max(contentTop, Math.min(top, contentTop + contentHeight - height));
  }
  return { top, height };
}

/** 判断选区是否覆盖语法标志。 */
function isMarkerCoveredByRange(range, marker) {
  return (
    range.comparePoint(marker, 0) === 0 &&
    range.comparePoint(marker, marker.childNodes.length) === 0
  );
}

/** 寻找相邻的代码标记。 */
function adjacentCodeMarkers(code, start, lineRect, range) {
  const result = [];
  /** 沿文档边界移动一步。 */
  const step = (node) => (start ? node?.previousSibling : node?.nextSibling);
  /** 选择边缘子节点。 */
  const edgeChild = (node) => (start ? node?.lastChild : node?.firstChild);

  let cursor = step(code);
  while (cursor) {
    if (cursor.nodeType === Node.ELEMENT_NODE) {
      if (cursor.classList.contains('moki-markdown-native-edge')) {
        cursor = step(cursor);
        continue;
      }
      if (cursor.classList.contains('moki-markdown-marker')) {
        if (!isMarkerCoveredByRange(range, cursor)) break;
        const rect = cursor.getBoundingClientRect();
        if (rect.width > 0 && rect.bottom > lineRect.top && rect.top < lineRect.bottom) {
          result.push({ element: cursor, rect });
        }
        cursor = step(cursor);
        continue;
      }
      const inner = edgeChild(cursor);
      if (inner) {
        cursor = inner;
        continue;
      }
    }
    break;
  }
  return result;
}

/** 补齐行内代码的选择效果。 */
function appendInlineCodeSelection(range, code, viewport, markers, coveredMarkers) {
  if (code.closest('pre, .cm-editor') || !range.intersectsNode(code)) return;
  const document = code.ownerDocument;
  const text = document.createRange();
  text.selectNodeContents(code);
  const rects = [...text.getClientRects()].filter((rect) => rect.width > 0);
  if (!rects.length) return;
  const style = document.defaultView.getComputedStyle(code);
  const rtl = style.direction === 'rtl';
  for (const start of [true, false]) {
    const offset = start ? 0 : code.childNodes.length;
    if (range.comparePoint(code, offset) !== 0) continue;
    const inlineStart = start === !rtl;
    const rect = start ? rects[0] : rects.at(-1);
    const baseWidth =
      (parseFloat(start ? style.marginInlineStart : style.marginInlineEnd) || 0) +
      (parseFloat(start ? style.paddingInlineStart : style.paddingInlineEnd) || 0);
    const adjacent = adjacentCodeMarkers(code, start, rect, range);
    for (const item of adjacent) coveredMarkers?.add(item.element);

    let leftPx = inlineStart ? rect.left - baseWidth * viewport.scaleX : rect.right;
    let rightPx = inlineStart ? rect.left : rect.right + baseWidth * viewport.scaleX;
    for (const { rect: markerRect } of adjacent) {
      leftPx = Math.min(leftPx, markerRect.left);
      rightPx = Math.max(rightPx, markerRect.right);
    }
    const width = (rightPx - leftPx) / viewport.scaleX;
    if (width <= 0) continue;
    const band = inlineCodeEdgeBand(code, rect, viewport, start);
    const highlight = document.createElement('span');
    highlight.className = 'md-preview__selection-code-edge';
    highlight.style.left = `${(leftPx - viewport.left) / viewport.scaleX}px`;
    highlight.style.top = `${band.top}px`;
    highlight.style.width = `${width}px`;
    highlight.style.height = `${band.height}px`;
    markers.append(highlight);
  }
}

/** 补齐语法符号的选择效果。 */
function appendSyntaxMarkerSelection(range, marker, viewport, markers, coveredMarkers) {
  if (coveredMarkers?.has(marker) || !isMarkerCoveredByRange(range, marker)) return;
  const rects = [...marker.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);
  if (!rects.length) return;
  for (const rect of rects) {
    const band = inlineCodeEdgeBand(marker, rect, viewport, true);
    const highlight = marker.ownerDocument.createElement('span');
    highlight.className = 'md-preview__selection-code-edge';
    highlight.style.left = `${(rect.left - viewport.left) / viewport.scaleX}px`;
    highlight.style.top = `${band.top}px`;
    highlight.style.width = `${rect.width / viewport.scaleX}px`;
    highlight.style.height = `${band.height}px`;
    markers.append(highlight);
  }
}

/**
 * 跟随浏览器选区绘制块、表格单元格和行内标记的补充高亮，滚动或重排后重算位置。
 * 返回函数会移除高亮层与监听，并恢复选中文本时的链接点击行为。
 */
export function observePreviewBlockSelection(root, { highlightBlocks = true } = {}) {
  const document = root.ownerDocument,
    window = document.defaultView;
  let active = new Set(),
    frame;
  const markerLayer = document.createElement('div');
  markerLayer.className = 'md-preview__selection-markers';
  markerLayer.setAttribute('aria-hidden', 'true');
  const cellLayer = document.createElement('div');
  cellLayer.className = 'md-preview__selection-cells';
  cellLayer.setAttribute('aria-hidden', 'true');
  root.append(cellLayer, markerLayer);
  const restoreLinkClicks = guardSelectedMarkdownLinks(root);
  /** 同步可见选区的高亮。 */
  function update() {
    frame = null;
    const selection = document.getSelection(),
      next = new Set();
    const markers = document.createDocumentFragment();
    const cells = document.createDocumentFragment();
    if (selection?.rangeCount && !selection.isCollapsed) {
      const range = selection.getRangeAt(0);
      if (range.intersectsNode(root)) {
        const common = range.commonAncestorContainer;
        const element = selectionElement(common);
        const scope = root.contains(element) ? element : root;
        const box = root.getBoundingClientRect();
        const scaleX = box.width / root.offsetWidth || 1;
        const scaleY = box.height / root.offsetHeight || 1;
        const viewport = {
          left: box.left + (root.clientLeft - root.scrollLeft) * scaleX,
          top: box.top + (root.clientTop - root.scrollTop) * scaleY,
          scaleX,
          scaleY,
        };
        const startCell = selectionElement(range.startContainer)?.closest('th, td');
        const endCell = selectionElement(range.endContainer)?.closest('th, td');
        if (startCell !== endCell || !startCell) {
          for (const cell of collectBlocks(scope, root, 'table :is(th, td)')) {
            if (cell.classList.contains('selectedCell') || !range.intersectsNode(cell)) continue;
            const highlight = cellHighlight(cell, viewport, document);
            if (highlight) cells.append(highlight);
          }
        }
        for (const marker of collectBlocks(scope, root, markerSelector)) {
          if (!range.intersectsNode(marker)) continue;
          const bounds = markerBounds(range, marker, viewport);
          if (!bounds) continue;
          const highlight = document.createElement('span');
          highlight.style.left = `${bounds.x}px`;
          highlight.style.top = `${bounds.y}px`;
          highlight.style.width = `${bounds.width}px`;
          highlight.style.height = `${bounds.height}px`;
          markers.append(highlight);
        }
        const coveredMarkers = new Set();
        for (const code of collectBlocks(scope, root, inlineCodeSelector)) {
          appendInlineCodeSelection(range, code, viewport, markers, coveredMarkers);
        }
        for (const syntaxMarker of collectBlocks(scope, root, '.moki-markdown-marker')) {
          appendSyntaxMarkerSelection(range, syntaxMarker, viewport, markers, coveredMarkers);
        }
        if (highlightBlocks) {
          for (const block of collectBlocks(scope, root, 'blockquote, pre')) {
            const content = block.matches('pre')
              ? block.querySelector(':scope > code') || block
              : block;
            if (rangeCoversBlock(range, content))
              next.add(block.closest('.md-runnable-code') || block);
          }
        }
      }
    }
    markerLayer.replaceChildren(markers);
    cellLayer.replaceChildren(cells);
    for (const block of active) if (!next.has(block)) block.classList.remove('moki-block-selected');
    for (const block of next) if (!active.has(block)) block.classList.add('moki-block-selected');
    active = next;
  }
  /** 合并连续选择变化。 */
  const schedule = () => {
    if (frame == null) frame = window.requestAnimationFrame(update);
  };
  /** 嵌套区域滚动后重测选区。 */
  const scheduleNestedScroll = (event) => {
    if (event.target !== root) schedule();
  };
  document.addEventListener('selectionchange', schedule);
  root.addEventListener('scroll', scheduleNestedScroll, true);
  const resize = new ResizeObserver(schedule);
  resize.observe(root);
  const mutations = new MutationObserver((records) => {
    if (
      !records.some(
        (record) => !markerLayer.contains(record.target) && !cellLayer.contains(record.target),
      )
    ) {
      return;
    }
    const selection = document.getSelection();
    if (
      (selection?.rangeCount && !selection.isCollapsed) ||
      markerLayer.childElementCount > 0 ||
      cellLayer.childElementCount > 0
    ) {
      schedule();
    }
  });
  mutations.observe(root, { childList: true, subtree: true, characterData: true });
  schedule();
  return () => {
    document.removeEventListener('selectionchange', schedule);
    root.removeEventListener('scroll', scheduleNestedScroll, true);
    restoreLinkClicks();
    resize.disconnect();
    mutations.disconnect();
    if (frame != null) window.cancelAnimationFrame(frame);
    for (const block of active) block.classList.remove('moki-block-selected');
    markerLayer.remove();
    cellLayer.remove();
  };
}
