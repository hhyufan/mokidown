// Observe the persistent Milkdown node, not its disposable CodeMirror/SVG children.
// Split preview has no node view, so its diagram container is the stable element.
const blockSelector = '.milkdown-code-block[data-fold-language="mermaid" i]';
const selector = `${blockSelector}, .md-preview__mermaid`;
const panes = new WeakMap();

export function anchorMarkdownJump(target) {
  return panes.get(target?.closest('.md-preview'))?.jump(target);
}

export function anchorMermaidZoom(event) {
  const diagram = event.target.closest?.('.md-preview__mermaid');
  const svg = diagram?.querySelector(':scope > svg');
  if (svg) panes.get(diagram.closest('.md-preview'))?.zoom(diagram, svg, event);
}

export function observeMermaidLayout(pane, cancelRestore) {
  if (typeof ResizeObserver === 'undefined') return;
  const heights = new WeakMap();
  let destination;
  let zoom;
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
    // Work in the previous layout's coordinates, applying a single relative
    // correction to the latest scroll position, including any wheel movement.
    const edge = pane.getBoundingClientRect().top + pane.clientTop;
    let shift = 0;
    for (const { bottom, delta } of changes.sort((a, b) => a.top - b.top)) {
      if (bottom - shift - delta > edge + 1) break;
      shift += delta;
    }
    if (shift) pane.scrollTop += shift;
  });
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
    jump(target) {
      cancelRestore();
      if (!pane.querySelector(selector)) return;
      destination = target;
      return () => { if (destination === target) destination = null; };
    },
    zoom(diagram, svg, { clientX, clientY }) {
      cancelRestore();
      release();
      const box = svg.getBoundingClientRect();
      if (!box.width || !box.height) return;
      zoom = { diagram, svg, clientX, clientY,
        x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height };
      // At the zoom limits there may be no resize notification.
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
