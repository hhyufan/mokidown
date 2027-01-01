import { getDocumentViewState, setDocumentViewState } from '@utils/documentViewState';
import { relocateMarkdownFolds, rememberMarkdownFolds } from './markdownFoldState';
import { sourceModelValue } from './monacoBase64Projection';

const foldingId = 'editor.contrib.folding';
const replacing = new WeakMap();
const foldKeys = new WeakMap();

/** 仅为存在折叠的 Markdown 快照记录正文锚点，保留其他语言的原生视图状态。 */
export function saveMonacoViewState(editor) {
  const state = editor.saveViewState();
  const folds = state?.contributionsState?.[foldingId];
  const model = editor.getModel();
  const pending = replacing.get(model);
  if (pending && pending.version === model.getVersionId() && state?.contributionsState) {
    state.contributionsState[foldingId] = pending.folds;
  } else if (folds?.collapsedRegions?.length && model?.getLanguageId?.() === 'markdown') {
    // 滚动和选区也会触发会话采集。同一版本、相同折叠起点直接复用摘要，不扫描长正文。
    const cached = foldKeys.get(model);
    const version = model.getVersionId();
    const starts = folds.collapsedRegions.map((region) => region.startLineNumber).join(',');
    if (cached?.version === version && cached.starts === starts) {
      state.contributionsState[foldingId] = { ...folds, markdown: cached.markdown };
    } else {
      const updated = rememberMarkdownFolds(folds, sourceModelValue(model));
      foldKeys.set(model, { version, starts, markdown: updated.markdown });
      state.contributionsState[foldingId] = updated;
    }
  }
  return state;
}

/** 将落在折叠正文中的旧光标移至首行，否则 Monaco 的光标可见性检查会自动展开该节。 */
function visiblePosition(position, regions) {
  const hidden = regions?.find(({ startLineNumber, endLineNumber, isCollapsed }) =>
    isCollapsed !== false && position?.lineNumber > startLineNumber && position.lineNumber <= endLineNumber);
  return hidden ? { lineNumber: hidden.startLineNumber, column: 1 } : position;
}

/** 外部修改整篇替换时，恢复仍可定位的折叠并保持旧光标可见。 */
export function replaceMonacoContent(editor, text) {
  const position = editor.getPosition();
  const model = editor.getModel();
  const previous = model.getLanguageId() === 'markdown' && saveMonacoViewState(editor)?.contributionsState?.[foldingId];
  editor.setValue(text);
  let regions;
  if (previous?.collapsedRegions?.length) {
    const folds = relocateMarkdownFolds(previous, sourceModelValue(model));
    regions = folds.collapsedRegions;
    // setValue 会清空装饰，但旧折叠模型在异步分析结束前仍占据旧行号。
    // 这段间隔内切走标签也应采集新行号，过期的异步回调不能影响后续编辑。
    const controller = editor.getContribution(foldingId);
    const scanning = controller?.getFoldingModel();
    if (!scanning) {
      if (position) editor.setPosition(position);
      return;
    }
    const pending = { version: model.getVersionId(), folds };
    replacing.set(model, pending);
    void scanning.then((current) => {
      if (replacing.get(model) !== pending) return;
      replacing.delete(model);
      if (current && editor.getModel() === model && model.getVersionId() === pending.version) {
        controller.restoreViewState(folds);
      }
    });
  }
  if (position) editor.setPosition(visiblePosition(position, regions));
}

/** 复用模型时只从最新快照更新折叠行号，保留源码视图自己的光标、滚动及其他状态。 */
export function restoreMonacoViewState(editor, state, documentId) {
  const latest = documentId && getDocumentViewState(documentId, 'monaco');
  state ??= latest;
  if (!state) return;
  const folds = state.contributionsState?.[foldingId];
  const model = editor.getModel?.();
  const saved = latest?.contributionsState?.[foldingId] ?? folds;
  const markdown = model?.getLanguageId?.() === 'markdown';
  const regions = (markdown && saved?.markdown
    ? relocateMarkdownFolds(saved, sourceModelValue(model)) : saved)?.collapsedRegions;
  const updated = saved && regions !== folds?.collapsedRegions;
  const folding = updated ? { ...folds, collapsedRegions: regions } : folds;
  if (state.cursorState && state.viewState) {
    const cursors = markdown && regions?.length ? state.cursorState.map((cursor) => ({
      ...cursor,
      position: visiblePosition(cursor.position, regions),
      selectionStart: visiblePosition(cursor.selectionStart, regions),
    })) : state.cursorState;
    editor.restoreViewState({
      ...state, cursorState: cursors, contributionsState: { ...state.contributionsState, [foldingId]: folding },
    });
  } else editor.getContribution(foldingId)?.restoreViewState(folding);
}

/** 并行准备折叠模型与语言分词器，渲染前完成首屏着色。等待期间切换了文档就放弃本次刷新。 */
export async function prepareMonacoViewport(editor) {
  const model = editor?.getModel();
  if (!model) return;
  const folding = editor.getContribution(foldingId);
  const scheduler = folding?.updateScheduler;
  // 提前执行已排队的首次折叠扫描，无需等待键入防抖间隔。
  if (scheduler?.task && scheduler.isTriggered()) scheduler.trigger(scheduler.task, 0);
  // 非首选语言的语法可能仍在按需加载。任一辅助功能失败，仍等待另一项完成并交接首帧。
  const [ranges, tokens] = await Promise.allSettled([
    folding?.getFoldingModel(),
    import('monaco-editor/esm/vs/editor/common/languages.js')
      .then(({ TokenizationRegistry }) => TokenizationRegistry.getOrCreate(model.getLanguageId())),
  ]);
  if (editor.getModel() !== model || model.isDisposed()) return;
  if (ranges.status === 'rejected') console.warn('[startup] Monaco folding unavailable:', ranges.reason);
  if (tokens.status === 'rejected') console.warn('[startup] Monaco tokenizer unavailable:', tokens.reason);
  const visible = editor.getVisibleRanges();
  const lastLine = visible.at(-1)?.endLineNumber;
  if (lastLine && tokens.status === 'fulfilled' && tokens.value) {
    // forceTokenization 会从首个未分词的行算起。只同步补齐两屏以内的缺口，折叠行不计入预算。
    // 恢复到更远的位置时，Monaco 已对可见行做了局部分词，后台会继续补齐跨行上下文。
    const lines = visible.reduce((sum, range) => sum + range.endLineNumber - range.startLineNumber + 1, 0);
    const first = lastLine - 2 * lines + 1;
    if (first <= 1 || model.tokenization.isCheapToTokenize(first)) model.tokenization.forceTokenization(lastLine);
  }
  editor.render(true);
}

/** 同步折叠按钮的悬停、动画和文档视图状态。切换模型时重新绑定，返回函数可解除监听。 */
export function bindMonacoFoldControls(editor, getDocumentId) {
  const animated = editor.createDecorationsCollection();
  const hovered = editor.createDecorationsCollection();
  let foldingListener;
  let model;
  let timer;
  let active = true;
  let hoverLine;
  /** 标记对应的源码行。 */
  const markLine = (line, className) => ({
    range: { startLineNumber: line, endLineNumber: line, startColumn: 1, endColumn: 1 },
    options: { firstLineDecorationClassName: className },
  });

  /** 安装分屏联动监听。 */
  const bind = () => {
    foldingListener?.dispose();
    model = null;
    hoverLine = undefined;
    clearTimeout(timer);
    const textModel = editor.getModel();
    void editor.getContribution(foldingId)?.getFoldingModel()?.then((folding) => {
      if (!active || !folding || editor.getModel() !== textModel || model === folding) return;
      model = folding;
      foldingListener = folding.onDidChange(({ collapseStateChanged }) => {
        if (!collapseStateChanged?.length) return;
        // 模式切换前就保存折叠结果，Milkdown 初始化不再依赖 Monaco 卸载时序。
        const id = getDocumentId?.();
        const state = saveMonacoViewState(editor);
        if (id && state) setDocumentViewState(id, 'monaco', state);
        animated.set(collapseStateChanged.map(({ startLineNumber }) => markLine(startLineNumber, 'moki-fold-rotating')));
        clearTimeout(timer);
        timer = setTimeout(() => animated.clear(), 240);
      });
    });
  };
  /** 提示当前指针对应的内容。 */
  const showHover = (line) => {
    const region = line ? model?.getRegionAtLine(line) : null;
    const next = region?.startLineNumber === line ? line : undefined;
    if (next === hoverLine) return;
    hoverLine = next;
    if (next) hovered.set([markLine(next, 'moki-fold-hovered')]);
    else hovered.clear();
  };
  const subscriptions = [editor.onDidChangeModel(bind),
    editor.onMouseMove(({ target }) => showHover(target.position?.lineNumber)),
    editor.onMouseLeave(() => showHover()),
  ];
  bind();
  return () => {
    active = false;
    clearTimeout(timer);
    foldingListener?.dispose();
    for (const subscription of subscriptions) subscription.dispose();
    hovered.clear();
    animated.clear();
  };
}

/** 将源码中已折叠的行范围按起始行同步给预览，范围未变时复用上次结果。返回取消订阅的函数。 */
export function bindMarkdownFolding(editor, setRanges) {
  let disposed = false;
  /** 刷新两栏定位关系。 */
  const update = () => {
    if (disposed) return;
    const regions = editor.saveViewState()?.contributionsState?.[foldingId]?.collapsedRegions || [];
    const next = regions.filter((region) => region.isCollapsed !== false).map((region) => ({
      start: region.startLineNumber, end: region.endLineNumber,
    })).sort((a, b) => a.start - b.start || b.end - a.end);
    setRanges((previous) => previous.length === next.length && previous.every((range, index) =>
      range.start === next[index].start && range.end === next[index].end) ? previous : next);
  };
  const hidden = editor.onDidChangeHiddenAreas(update);
  const model = editor.onDidChangeModel(update);
  update();
  return () => {
    disposed = true;
    hidden.dispose();
    model.dispose();
  };
}

/** 请求切换指定起始行的折叠状态。返回 true 表示已发起请求，模型变更或未命中折叠起点时跳过。 */
export function toggleMonacoSection(editor, line) {
  const model = editor?.getModel();
  const controller = editor?.getContribution(foldingId);
  const pending = controller?.getFoldingModel();
  if (!model || !pending) return false;
  // 刚切换标签时恢复的折叠已经可见，但首轮语法扫描可能还未结束。立即展开，
  // 否则用户紧接着切换视图，等待扫描的回调会因模型更换而丢弃这一次点击。
  const restored = controller.foldingModel?.getRegionAtLine(line);
  if (restored?.startLineNumber === line && restored.isCollapsed && !replacing.has(model)) {
    controller.foldingModel.toggleCollapseState([restored]);
    return true;
  }
  void pending.then((folding) => {
    if (!folding || editor.getModel() !== model) return;
    const region = folding.getRegionAtLine(line);
    if (region?.startLineNumber === line) folding.toggleCollapseState([region]);
  });
  return true;
}

/** 按相邻锚点插值换算坐标。 */
function interpolate(anchors, value, from) {
  const to = 1 - from;
  let low = 0;
  let high = anchors.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (anchors[mid][from] <= value) low = mid;
    else high = mid;
  }
  const a = anchors[low], b = anchors[high];
  const fraction = (value - a[from]) / (b[from] - a[from] || 1);
  return a[to] + Math.max(0, Math.min(1, fraction)) * (b[to] - a[to]);
}

/**
 * 以预览块对应的源码行建立锚点，在相邻锚点间插值，实现分栏双向滚动。
 * 内容、折叠或布局变化时重新测量。返回函数可清除监听、计时器和待执行的同步帧。
 */
export function bindMarkdownScroll(editor, preview) {
  let frame = 0;
  let resizeTimer = null;
  let direction = 0;
  let anchors;
  let expectedPreview;
  let writingEditor = false;
  let geometryObserver;
  /** 读取分栏可用尺寸。 */
  const readPaneSize = () => {
    const { width, height } = editor.getLayoutInfo();
    return `${width}:${height}:${preview.clientWidth}:${preview.clientHeight}`;
  };
  let paneSize = readPaneSize();

  /** 测量正文与源码锚点。 */
  const measure = () => {
    const height = editor.getLayoutInfo().height;
    const editorEnd = Math.max(0, editor.getScrollHeight() - height);
    const previewEnd = Math.max(0, preview.scrollHeight - preview.clientHeight);
    const reference = preview.getBoundingClientRect().top - preview.scrollTop;
    const lineCount = editor.getModel()?.getLineCount() || 0;
    const result = [[0, 0]];
    for (const block of preview.querySelectorAll(':scope > [data-md-start]:not([hidden])')) {
      const line = Number(block.dataset.mdStart);
      if (line < 1 || line > lineCount) continue;
      const x = editor.getTopForLineNumber(line);
      const y = block.getBoundingClientRect().top - reference;
      const previous = result.at(-1);
      if (x > previous[0] && y > previous[1] && x < editorEnd && y < previewEnd) result.push([x, y]);
    }
    result.push([editorEnd, previewEnd]);
    return result;
  };

  /** 同步另一栏的滚动位置。 */
  const sync = () => {
    frame = 0;
    if (preview.querySelector('.markdown-jump-target')) return;
    anchors ||= measure();
    const ends = anchors.at(-1);
    if (!ends[0] || !ends[1]) return;
    if (direction === 0) {
      preview.scrollTop = interpolate(anchors, editor.getScrollTop(), 0);
      expectedPreview = preview.scrollTop;
    } else {
      writingEditor = true;
      editor.setScrollTop(interpolate(anchors, preview.scrollTop, 1));
      writingEditor = false;
    }
  };
  /** 合并连续滚动请求。 */
  const schedule = () => {
    if (!frame && resizeTimer === null) frame = requestAnimationFrame(sync);
  };
  /** 丢弃旧定位缓存。 */
  const invalidate = () => { anchors = undefined; schedule(); };
  /** 布局变化后使测量值失效。 */
  const invalidateGeometry = () => {
    const nextSize = readPaneSize();
    // 初次观察或正文块重排也会触发通知。两栏尺寸不变时只更新锚点，避免吞掉紧随其后的预览滚动。
    if (paneSize === nextSize) return invalidate();
    // 重新排版可能移动预览滚动锚点，分栏尺寸变化后仍以源码栏的位置为准。
    direction = 0;
    paneSize = nextSize;
    anchors = undefined;
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    clearTimeout(resizeTimer);
    // 拖动分隔条结束后再测量，避免每帧遍历全部 Markdown 块。
    resizeTimer = setTimeout(() => { resizeTimer = null; schedule(); }, 80);
  };
  /** 处理预览滚动事件。 */
  const handlePreview = () => {
    if (expectedPreview === preview.scrollTop) { expectedPreview = undefined; return; }
    if (resizeTimer !== null) return;
    direction = 1;
    schedule();
  };
  // 滚轮事件可能先于滚动和尺寸回调。先切换同步方向，避免排队的源码帧覆盖用户滚动。
  /** 使源码视口跟随预览。 */
  const followPreview = () => {
    expectedPreview = undefined;
    direction = 1;
  };
  const editorScroll = editor.onDidScrollChange((event) => {
    if (event.scrollHeightChanged) anchors = undefined;
    if (writingEditor || resizeTimer !== null) return;
    if (event.scrollTopChanged) direction = 0;
    schedule();
  });
  const layout = editor.onDidLayoutChange(invalidateGeometry);
  const hidden = editor.onDidChangeHiddenAreas(invalidate);
  const content = editor.onDidChangeModelContent(invalidate);
  /** 更新尺寸变化的观察对象。 */
  const reobserve = () => {
    geometryObserver?.disconnect();
    geometryObserver?.observe(preview);
    for (const block of preview.querySelectorAll(':scope > .md-preview__source-block')) geometryObserver?.observe(block);
  };
  if (typeof ResizeObserver === 'function') geometryObserver = new ResizeObserver(invalidateGeometry);
  const mutations = new MutationObserver((records) => {
    if (records.some((record) => record.type === 'childList' && record.target === preview)) reobserve();
    invalidate();
  });
  mutations.observe(preview, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  reobserve();
  preview.addEventListener('scroll', handlePreview, { passive: true });
  preview.addEventListener('wheel', followPreview, { passive: true });
  preview.addEventListener('touchmove', followPreview, { passive: true });
  sync();
  return () => {
    if (frame) cancelAnimationFrame(frame);
    clearTimeout(resizeTimer);
    preview.removeEventListener('scroll', handlePreview);
    preview.removeEventListener('wheel', followPreview);
    preview.removeEventListener('touchmove', followPreview);
    mutations.disconnect();
    geometryObserver?.disconnect();
    [editorScroll, layout, hidden, content].forEach((event) => event.dispose());
  };
}
