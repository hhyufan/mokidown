// 由本地预览服务或 srcdoc 加载，在隔离的文档内部测量，不需要父窗口读取跨域 DOM。
(() => {
  if (document.__mokiSizingInjected) return;
  document.__mokiSizingInjected = true;
  const compact = document.currentScript?.hasAttribute('data-moki-snippet')
    || new URLSearchParams(location.search).has('__moki_snippet');
  let frame = 0;
  let previousWidth;
  let previousHeight;

  /** 测量片段中的实际排版范围。空列表只有外边距，文档 scrollHeight 又至少等于视口高，
   * 两者都不能用来判断内容是否为空或能否缩短。 */
  const snippetHeight = () => {
    const body = document.body;
    if (!body) return 0;
    const range = document.createRange();
    range.selectNodeContents(body);
    const bounds = range.getBoundingClientRect();
    if (!bounds.height) return 0;
    const style = getComputedStyle(body);
    const bottom = bounds.bottom + scrollY + parseFloat(style.paddingBottom) + parseFloat(style.marginBottom);
    return Math.max(0, Math.ceil(bottom));
  };

  /** 仅当片段内容或页面宽度发生变化时通知宿主。 */
  const measure = () => {
    frame = 0;
    const width = Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth || 0);
    const height = compact ? snippetHeight() : undefined;
    if (width !== previousWidth || height !== previousHeight) {
      previousWidth = width;
      previousHeight = height;
      parent.postMessage({ type: 'mokidown:html-preview-size', width, height }, '*');
    }
  };
  /** 收起后不可见的 iframe 可能暂停动画帧，脚本插入首个可见元素时仍需立即展开。 */
  const schedule = () => {
    if (compact && !previousHeight) measure();
    else if (!frame) frame = requestAnimationFrame(measure);
  };
  const observer = new ResizeObserver(schedule);
  observer.observe(document.documentElement);
  if (document.body) observer.observe(document.body);
  if (compact && document.body) {
    new MutationObserver(schedule).observe(document.body, {
      childList: true, subtree: true, characterData: true, attributes: true,
    });
  }
  addEventListener('load', schedule, true);
  document.fonts?.addEventListener('loadingdone', schedule);
  schedule();
})();
