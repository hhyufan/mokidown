/** 优先使用配置的编辑字体，缺失的中文字形和等宽字符依次交给后续字体。 */
export function buildMonacoFontFamily(fontFamily = 'JetBrains Mono') {
  return `'${fontFamily}', 'Source-HanSan', 'Fira Code', Consolas, monospace`;
}

/**
 * 字体就绪后让 Monaco 重新测量字宽，再通知调用方更新换行等依赖字宽的布局。
 * 首次加载和后续字体加载的通知按帧合并。返回的清理函数也会忽略迟到的 ready 回调。
 */
export function watchMonacoFonts(monaco, onRemeasure) {
  if (typeof document === 'undefined' || !document.fonts || !monaco?.editor?.remeasureFonts) {
    return () => {};
  }
  let disposed = false;
  let frame = 0;
  /** 合并字体变化触发的编辑器重测请求。 */
  const schedule = () => {
    if (disposed || frame) return;
    let fired = false;
    /** 在字体就绪后重新测量 Monaco 字符尺寸。 */
    const run = () => {
      fired = true;
      frame = 0;
      if (disposed) return;
      monaco.editor.remeasureFonts();
      onRemeasure?.();
    };
    const handle =
      typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : setTimeout(run, 0);
    if (!fired) frame = handle;
  };
  if (document.fonts.status !== 'loaded') {
    void document.fonts.ready?.then(() => schedule()).catch(() => {});
  }
  document.fonts.addEventListener?.('loadingdone', schedule);
  return () => {
    disposed = true;
    if (frame) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
      else clearTimeout(frame);
    }
    document.fonts.removeEventListener?.('loadingdone', schedule);
  };
}
