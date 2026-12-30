// 在预览文档内测量宽度，使用本地回环地址的跨源 iframe 也能向父窗口报告尺寸。
export const htmlPreviewSizingScript = `(() => {
  let frame = 0;
  let previous = 0;
  const measure = () => {
    frame = 0;
    const width = Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth || 0);
    if (width !== previous) {
      previous = width;
      parent.postMessage({ type: 'mokidown:html-preview-size', width }, '*');
    }
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
  const observer = new ResizeObserver(schedule);
  observer.observe(document.documentElement);
  if (document.body) observer.observe(document.body);
  addEventListener('load', schedule, true);
  document.fonts?.addEventListener('loadingdone', schedule);
  schedule();
})();`;
