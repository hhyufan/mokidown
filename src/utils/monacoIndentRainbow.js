/**
 * 用整行装饰给可见行的前导空白分层着色。制表符按 tabSize 补至下一制表位，
 * 行类名记录实际占用的列数，CSS 渐变按 indentSize 重复，两种宽度可以不同。
 * 每个可见区多看一行，为末尾空行补齐缩进。滚动、编辑和主题变化按帧合并重绘。
 * 返回清理函数，卸载时取消待绘任务、移除监听和已有装饰。
 */
export function installIndentRainbow(editor, monaco) {
  if (!editor?.onDidChangeModelContent || !editor?.getModel || !monaco?.Range) {
    return () => {};
  }

  const collection = editor.createDecorationsCollection?.([]) ?? null;
  let legacyIds = [];
  let frame = 0;

  /** 向模型应用缩进层级装饰。 */
  const apply = (decorations) => {
    if (collection) {
      collection.set(decorations);
    } else {
      legacyIds = editor.deltaDecorations?.(legacyIds, decorations) ?? [];
    }
  };

  /** 按可见代码行计算缩进色带。 */
  const paint = () => {
    frame = 0;
    const model = editor.getModel();
    if (!model) return;
    const indentSize = Math.max(
      1,
      editor.getOption?.(monaco.editor?.EditorOption?.indentSize) ||
        model.getOptions?.().tabSize ||
        4,
    );
    const tabSize = Math.max(1, model.getOptions?.().tabSize || indentSize);
    editor.getContainerDomNode?.()?.style.setProperty('--moki-indent-width', `${indentSize}ch`);
    const decorations = [];
    const lineCount = model.getLineCount();
    for (const range of editor.getVisibleRanges?.() ?? []) {
      const endLine = Math.min(range.endLineNumber + 1, lineCount);
      const lines = [];
      for (let line = range.startLineNumber; line <= endLine; line++) {
        const text = model.getLineContent(line);
        let width = 0;
        let cursor = 0;
        while (cursor < text.length && (text[cursor] === ' ' || text[cursor] === '\t')) {
          width += text[cursor] === '\t' ? tabSize - (width % tabSize) : 1;
          cursor++;
        }
        lines.push({ line, width, trimmed: Boolean(text.trim()) });
      }
      // 空行优先跟随「下一非空行」的缩进：空行之后的代码缩进更深时，色块也延伸过去。
      const nextWidths = new Array(lines.length).fill(null);
      let nextWidth = null;
      for (let i = lines.length - 1; i >= 0; i--) {
        if (lines[i].trimmed) nextWidth = lines[i].width;
        nextWidths[i] = nextWidth;
      }
      let previousWidth = null;
      for (let i = 0; i < lines.length; i++) {
        const item = lines[i];
        if (item.trimmed) {
          previousWidth = item.width;
          if (!item.width) continue;
        }
        // 纯空格行也按自身空格数算层级；只有完全空行才跟随相邻非空行。
        const width =
          item.trimmed || item.width ? item.width : (nextWidths[i] ?? previousWidth ?? 0);
        if (!width) continue;
        decorations.push({
          range: new monaco.Range(item.line, 1, item.line, 1),
          options: {
            isWholeLine: true,
            className: `moki-indent-rainbow-line-${Math.min(1024, width)}`,
          },
        });
      }
    }
    apply(decorations);
  };

  /** 合并滚动和编辑引起的缩进重绘。 */
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(paint);
  };

  const listeners = [
    editor.onDidChangeModelContent?.(schedule),
    editor.onDidScrollChange?.(schedule),
    editor.onDidChangeModel?.(schedule),
    editor.onDidChangeConfiguration?.(schedule),
    editor.onDidLayoutChange?.(schedule),
  ].filter(Boolean);

  const themeObserver =
    typeof MutationObserver === 'function' ? new MutationObserver(schedule) : null;
  themeObserver?.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });

  schedule();
  const firstPaint = setTimeout(schedule, 80);

  return () => {
    clearTimeout(firstPaint);
    if (frame) cancelAnimationFrame(frame);
    for (const listener of listeners) listener.dispose?.();
    themeObserver?.disconnect();
    apply([]);
  };
}
