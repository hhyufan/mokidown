import { suggestionTokens } from './inlineCodeHighlight';

/** Monaco 会展开 Tab 并用不换行空格排版。只按可见字符对应源码，避免覆盖相邻正文的颜色。 */
function visiblePositions(root, text) {
  const positions = [];
  let offset = 0;
  // Monaco 的首行在正文层，多余行在独立的 view zone，DOM 顺序与源码顺序可能相反。
  for (const element of [
    ...root.querySelectorAll('.ghost-text-decoration'),
    ...root.querySelectorAll('.ghost-text'),
  ]) {
    const nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
      for (let i = 0; i < node.length; i++) {
        if (/\s/.test(node.data[i])) continue;
        while (offset < text.length && /\s/.test(text[offset])) offset++;
        if (text[offset] !== node.data[i]) return null;
        positions[offset++] = { node, i };
      }
    }
  }
  return positions;
}

/** 通过浏览器高亮区间为 Monaco 0.52 的原生幽灵文本上色，不拆分编辑器持有的文本节点。 */
export function highlightMonacoGhost(editor, text, context) {
  const root = editor.getDomNode();
  if (!root || !globalThis.CSS?.highlights || !globalThis.Highlight) return;
  const id = 'moki-ghost-' + crypto.randomUUID();
  const style = document.createElement('style');
  const groups = new Map();
  let closed = false;
  let frame;
  let tokens;

  /** 同一配色的区间共用一次注册，主题切换交给 CSS。 */
  function group({ className, light, dark }) {
    if (className) light = dark = 'var(--' + className + ')';
    const key = light + ':' + dark;
    if (!groups.has(key)) {
      const name = id + '-' + groups.size;
      const highlight = new Highlight();
      groups.set(key, { name, highlight });
      CSS.highlights.set(name, highlight);
      style.sheet.insertRule('.monaco-editor ::highlight(' + name + '){color:' + light + '}');
      style.sheet.insertRule(
        '[data-theme=dark] .monaco-editor ::highlight(' + name + '){color:' + dark + '}',
      );
    }
    return groups.get(key).highlight;
  }

  /** 只处理当前可见候选。折行、滚动或刷新后旧 DOM 对应的区间必须释放。 */
  function paint() {
    frame = undefined;
    for (const { highlight } of groups.values()) highlight.clear();
    const positions = visiblePositions(root, text);
    if (!positions) return;
    for (const token of tokens) {
      let from = token.from;
      let to = token.to - 1;
      while (from <= to && !positions[from]) from++;
      while (to >= from && !positions[to]) to--;
      if (to < from) continue;
      const range = document.createRange();
      range.setStart(positions[from].node, positions[from].i);
      range.setEnd(positions[to].node, positions[to].i + 1);
      group(token).add(range);
    }
  }
  const observer = new MutationObserver(() => {
    frame ??= requestAnimationFrame(paint);
  });
  suggestionTokens(text, context)
    .then((spans) => {
      if (closed || !spans.length) return;
      tokens = spans;
      document.head.append(style);
      observer.observe(root, { childList: true, subtree: true, characterData: true });
      paint();
    })
    .catch(() => {
      // 语言包加载失败时仍由 Monaco 负责显示和接受原始文本。
    });
  return () => {
    closed = true;
    observer.disconnect();
    cancelAnimationFrame(frame);
    for (const { name } of groups.values()) CSS.highlights.delete(name);
    style.remove();
  };
}
