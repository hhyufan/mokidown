// Milkdown 观察持续存在的代码块，避免重复测量会被替换的 CodeMirror 或 SVG。分栏预览直接观察图表容器。
const blockSelector = '.milkdown-code-block[data-fold-language="mermaid" i]';
const selector = `${blockSelector}, .md-preview__mermaid`;
const panes = new WeakMap();

/**
 * 记录大纲跳转目标，等待上方图表异步改变高度时仍能将目标居中。
 * @param {Element} target 当前预览窗格中的目标元素。
 * @returns {Function|undefined} 释放本次定位的函数。窗格未注册或没有图表时无需释放。
 */
export function anchorMarkdownJump(target) {
  return panes.get(target?.closest('.md-preview'))?.jump(target);
}

/**
 * 在应用缩放前记录指针在 SVG 中的相对位置。下一次尺寸改变时分别校正窗格纵向与图表横向滚动。
 * @param {MouseEvent} event 由目标图表触发，携带视口坐标的指针或滚轮事件。
 */
export function anchorMermaidZoom(event) {
  const diagram = event.target.closest?.('.md-preview__mermaid');
  const svg = diagram?.querySelector(':scope > svg');
  if (svg) panes.get(diagram.closest('.md-preview'))?.zoom(diagram, svg, event);
}

/**
 * 跟踪一个 Markdown 预览窗格内图表的增删与高度变化。缩放定位优先于跳转定位，普通滚动只补偿原先在视口上方的高度差。
 * @param {HTMLElement} pane 可滚动的预览容器，同一容器只应注册一次。
 * @param {Function} cancelRestore 手动跳转或缩放时停止旧的滚动位置恢复。
 * @returns {Function|undefined} 卸载时断开尺寸与 DOM 观察并移除输入监听。环境缺少 ResizeObserver 时不注册。
 */
export function observeMermaidLayout(pane, cancelRestore) {
  if (typeof ResizeObserver === 'undefined') return;
  const heights = new WeakMap();
  let destination;
  let zoom;
  /** 释放拖动捕获并清理临时监听。 */
  const release = () => {
    destination = null;
    zoom = null;
  };
  const sizes = new ResizeObserver((entries) => {
    const changes = [];
    for (const { target, borderBoxSize } of entries) {
      const height = borderBoxSize?.[0]?.blockSize ?? target.getBoundingClientRect().height;
      const previous = heights.get(target);
      heights.set(target, height);
      if (!previous || !height || previous === height || !pane.contains(target)) continue;
      const { top, bottom } = target.getBoundingClientRect();
      changes.push({ top, bottom, delta: height - previous });
    }
    if (!changes.length || !pane.clientHeight) return;
    if (zoom?.svg.isConnected) {
      const { diagram, svg, x, y, clientX, clientY } = zoom;
      zoom = null;
      const rect = svg.getBoundingClientRect();
      pane.scrollTop += rect.top + rect.height * y - clientY;
      diagram.scrollLeft += rect.left + rect.width * x - clientX;
      return;
    }
    if (destination?.isConnected && pane.contains(destination)) {
      destination.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
      return;
    }
    // 按从上到下的次序还原变化前的边界，最后只在最新滚动位置上补偿一次，保留这期间用户滚轮产生的位移。
    const edge = pane.getBoundingClientRect().top + pane.clientTop;
    let shift = 0;
    for (const { bottom, delta } of changes.sort((a, b) => a.top - b.top)) {
      if (bottom - shift - delta > edge + 1) break;
      shift += delta;
    }
    if (shift) pane.scrollTop += shift;
  });
  /** 观察图表尺寸变化以刷新滚动状态。 */
  const observe = (node) => {
    if (node.matches('.md-preview__mermaid') && node.closest(blockSelector)) return;
    sizes.observe(node, { box: 'border-box' });
  };
  pane.querySelectorAll(selector).forEach(observe);
  const mutations = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.target.matches(blockSelector)) observe(record.target);
        else sizes.unobserve(record.target);
        continue;
      }
      for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.matches(selector)) observe(node);
        else node.querySelectorAll(selector).forEach(observe);
      }
    }
  });
  mutations.observe(pane, {
    subtree: true, childList: true, attributes: true, attributeFilter: ['data-fold-language'],
  });
  panes.set(pane, {
    /** 将图表视口移至目标位置。 */
    jump(target) {
      cancelRestore();
      if (!pane.querySelector(selector)) return;
      destination = target;
      return () => { if (destination === target) destination = null; };
    },
    /** 按缩放比例调整图表和当前可视区域。 */
    zoom(diagram, svg, { clientX, clientY }) {
      cancelRestore();
      release();
      const box = svg.getBoundingClientRect();
      if (!box.width || !box.height) return;
      zoom = { diagram, svg, clientX, clientY,
        x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height };
      // 达到缩放上下限后可能没有尺寸通知，跨两帧仍未消费的定位请求应失效。
      const request = zoom;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (zoom === request) zoom = null;
      }));
    },
  });
  const inputs = ['wheel', 'pointerdown', 'keydown', 'touchmove', 'beforeinput'];
  for (const name of inputs) pane.addEventListener(name, release, { capture: true, passive: true });
  return () => {
    sizes.disconnect();
    mutations.disconnect();
    panes.delete(pane);
    for (const name of inputs) pane.removeEventListener(name, release, true);
  };
}
