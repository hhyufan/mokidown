export function buildMonacoFontFamily(fontFamily = 'JetBrains Mono') {
  return `'${fontFamily}', 'Source-HanSan', 'Fira Code', Consolas, monospace`;
}

export function watchMonacoFonts(monaco, onRemeasure) {
  if (typeof document === 'undefined' || !document.fonts || !monaco?.editor?.remeasureFonts) {
    return () => {};
  }
  let disposed = false;
  let frame = 0;
  const schedule = () => {
    if (disposed || frame) return;
    let fired = false;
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
