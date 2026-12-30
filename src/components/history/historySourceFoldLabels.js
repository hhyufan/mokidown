const hiddenLineLabels =
  '.diff-hidden-lines > .center > div:nth-child(2) > span:first-child, .diff-hidden-lines-compact > .text';
const marginHoverLabels = '[widgetid="editor.contrib.modesGlyphHoverWidget"] .hover-contents p';
// Monaco 沿用启动时的语言，可能与当前界面不同。只匹配它生成的原生标签，显示文案由应用翻译。
const nativeHiddenLines = /^(\d+) (?:hidden lines|个隐藏的行)$/;
const nativeFoldTooltip = /^(?:Fold Unchanged Region|折叠未更改的区域)$/;

/** 本地化源码对比中未修改区域的隐藏行数，缓存计数以支持切换语言。返回手动刷新和销毁接口。 */
export function mountHistorySourceFoldLabels(container, translate) {
  const overlays = [...container.querySelectorAll('.monaco-editor .overlayWidgets')];
  const counts = new WeakMap();

  /** 更新折叠区行数提示。 */
  const update = () => {
    for (const overlay of overlays) {
      for (const label of overlay.querySelectorAll(hiddenLineLabels)) {
        const text = label.firstChild;
        if (text?.nodeType !== Node.TEXT_NODE || text.nextSibling) continue;
        const match = nativeHiddenLines.exec(text.data);
        if (match) counts.set(text, Number(match[1]));
        const count = counts.get(text);
        if (count === undefined) continue;
        const localized = translate('history.hiddenLines', { count });
        if (text.data !== localized) text.data = localized;
      }
      for (const label of overlay.querySelectorAll(marginHoverLabels)) {
        if (nativeFoldTooltip.test(label.textContent)) {
          label.closest('.hover-row')?.setAttribute('data-history-native-fold-tooltip', '');
        }
      }
    }
  };

  // 折叠范围变化时 Monaco 会替换标签节点。只观察浮层，避免正文输入或滚动触发扫描。
  const observer = new MutationObserver(update);
  for (const overlay of overlays) observer.observe(overlay, { childList: true, subtree: true });
  update();

  return {
    update,
    /** 移除折叠标签和观察器。 */
    dispose: () => observer.disconnect(),
  };
}
