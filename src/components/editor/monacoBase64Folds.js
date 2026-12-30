import i18n from '@/i18n';
import { getPluginLanguageFeatures } from '@store/usePluginContributions';
import { markdownBase64Ranges } from './markdownSections';
import { bindBase64Find } from './monacoBase64Find';
import {
  compactModelValue,
  hasBase64Projection,
  projectedBase64Ranges,
  restoreBase64ModelText,
  toggleBase64Projection,
} from './monacoBase64Projection';

const toggleClass = 'moki-base64-toggle';
const toggleIdPrefix = 'moki-base64-toggle-at-';
const collapsedClass = 'moki-base64-collapsed';

/**
 * 为单个编辑器绑定内嵌图片与普通超长行的折叠控件。区间使用模型行列号，
 * 切换模型时重建，普通编辑只重算受影响的行。清理函数会解绑监听并清除装饰。
 * 清理函数上的 reveal(position, insideToken) 供插件定位时展开单个区间。
 * 若端点在短令牌内部，展开会把原始图片写回模型，后续位置须按新模型版本计算。
 */
export function bindMonacoBase64Folds(editor, monaco) {
  const stopFind = bindBase64Find(editor, monaco);
  const decorations = editor.createDecorationsCollection();
  const option = monaco.editor.EditorOption.stopRenderingLineAfter;
  const defaultRenderLimit = editor.getOption(option);
  const expanded = new Set();
  const container = editor.getContainerDomNode();
  /** 生成折叠范围标识。 */
  const key = ({ line, start }) => `${line}:${start}`;
  let model;
  let ranges = [];
  let lineCount = 0;
  let version;
  let renderLimit = defaultRenderLimit;
  let pending;
  let animationTimer;
  let animating;
  let pointer;
  let snapping = false;

  // 根据光标移动方向跳过隐藏区，避免复制或删除时只选中半个令牌。
  /** 将全部选区吸附到可见边缘。 */
  const snapSelections = (previous = []) => {
    if (snapping) return;
    const selections = editor.getSelections();
    if (!selections?.length) return;
    /** 调整落在折叠内部的位置。 */
    const snap = (line, column, oldColumn) => {
      const range = ranges.find((item) =>
        item.line === line && item.start < column && column < item.end && !expanded.has(key(item)),
      );
      if (!range) return column;
      if (oldColumn <= range.start) return range.end;
      if (oldColumn >= range.end) return range.start;
      return column - range.start < range.end - column ? range.start : range.end;
    };
    const next = selections.map((selection, index) => {
      const { selectionStartLineNumber, selectionStartColumn, positionLineNumber, positionColumn } = selection;
      const old = previous[index];
      const position = snap(positionLineNumber, positionColumn,
        old?.positionLineNumber === positionLineNumber ? old.positionColumn : undefined);
      const anchor = selection.isEmpty() ? position : snap(selectionStartLineNumber, selectionStartColumn,
        old?.selectionStartLineNumber === selectionStartLineNumber ? old.selectionStartColumn : undefined);
      return new monaco.Selection(selectionStartLineNumber, anchor, positionLineNumber, position);
    });
    if (next.every((selection, index) => selection.equalsSelection(selections[index]))) return;
    snapping = true;
    editor.setSelections(next);
    snapping = false;
  };

  /** 绘制图片占位标记。 */
  const render = () => {
    let limit = defaultRenderLimit;
    const next = ranges.flatMap((range) => {
      const id = key(range);
      // 整篇替换或原生撤销可能在相同位置恢复令牌，不能沿用此前的展开状态。
      if (range.token) expanded.delete(id);
      const open = expanded.has(id);
      const label = range.longLine ? 'editor.longLine' : 'editor.base64';
      if (!open && !range.longLine && limit >= 0) limit = Math.max(limit, model.getLineLength(range.line) + 128);
      const classes = [toggleClass, `${toggleIdPrefix}${id}`, !open && collapsedClass, id === animating && 'moki-base64-rotating']
        .filter(Boolean).join(' ');
      const fold = {
        range: new monaco.Range(range.line, range.start, range.line, range.end),
        options: {
          description: 'markdown-base64-fold',
          inlineClassName: open ? undefined : 'moki-base64-payload',
          inlineClassNameAffectsLetterSpacing: !open,
          before: {
            content: open ? '\u2003' : range.longLine ? '\u2003…' : '\u2003… Base64 …',
            inlineClassName: classes,
          },
          hoverMessage: { value: i18n.t(`${label}.${open ? 'collapse' : 'expand'}`) },
        },
      };
      if (!open) return [fold];
      const line = model.getLineContent(range.line);
      const suffix = range.longLine ? '' :
        line.slice(range.end - 1).match(/^>?\s*(?:["'][^"']*["']\s*)?\)/)?.[0] ?? '';
      const column = range.end + suffix.length;
      if (limit >= 0) limit = Math.max(limit, column + 128);
      return [fold, {
        range: new monaco.Range(range.line, column, range.line, column),
        options: {
          description: 'markdown-base64-fold-from-end',
          showIfCollapsed: true,
          after: { content: '\u2003', inlineClassName: `${classes} moki-base64-end-toggle` },
          hoverMessage: { value: i18n.t(`${label}.collapse`) },
        },
      }];
    });
    decorations.set(next);
    // 保留模型行里的右括号，隐藏图片后光标和选区仍可越过闭合符号。
    if (renderLimit !== limit) {
      renderLimit = limit;
      editor.updateOptions({ stopRenderingLineAfter: limit });
    }
  };

  /** 检查编辑器是否可安装长串折叠。 */
  const supportsBase64Fold = (langId) =>
    langId === 'markdown' || Boolean(getPluginLanguageFeatures(langId).base64Fold);

  /** 识别包含长图片编码的行。 */
  const longLine = (line, length) => ({
    line,
    // 保留 56 个 UTF-16 单元，避免切开代理对。
    start: 57 - Number(/[\uD800-\uDBFF]/.test(model.getLineContent(line)[55])),
    end: length + 1,
    longLine: true,
  });
  /** 同步当前图片折叠状态。 */
  const refresh = () => {
    lineCount = model?.getLineCount() ?? 0;
    version = model?.getVersionId();
    ranges = [];
    if (model) {
      const projected = hasBase64Projection(model);
      const images = projected || supportsBase64Fold(model.getLanguageId());
      const checkLength = defaultRenderLimit > 56 && model.getValueLength() > defaultRenderLimit;
      const text = images || checkLength ? compactModelValue(model) : '';
      if (images) ranges = projected ? projectedBase64Ranges(model, text) : markdownBase64Ranges(text);
      if (checkLength) {
        // 重建索引时直接查找行尾，避免逐行访问 Monaco 的文本树。
        const imageLines = new Set(ranges.map(({ line }) => line));
        const eol = model.getEOL();
        let start = 0;
        for (let line = 1; line <= lineCount; line++) {
          const end = line === lineCount ? text.length : text.indexOf(eol, start);
          if (end - start > defaultRenderLimit && !imageLines.has(line)) {
            ranges.push(longLine(line, end - start));
          }
          start = end + eol.length;
        }
      }
    }
    render();
  };

  /** 重新计算隐藏范围。 */
  const updateRanges = event => {
    if (!model) return;
    // 批量撤销可能合并多个版本的事件，首尾行不再属于同一份旧文本。
    if (event.isFlush || event.isEolChange || event.versionId !== version + 1) return refresh();
    version = event.versionId;
    if (!event.changes.length) return;
    const projected = hasBase64Projection(model);
    // 未投影的历史比较还要检查 Markdown 上下文，例如跨行 HTML 和代码围栏。
    if (!projected && supportsBase64Fold(model.getLanguageId())) {
      clearTimeout(pending);
      pending = setTimeout(refresh, 120);
      return;
    }
    // Monaco 按位置倒序报告变更；最末受影响行的新位置等于旧位置加总行数差。
    const delta = model.getLineCount() - lineCount;
    lineCount = model.getLineCount();
    const first = event.changes.at(-1).range.startLineNumber;
    const last = event.changes[0].range.endLineNumber;
    const changed = [];
    for (let line = first; line <= last + delta; line++) {
      const length = model.getLineLength(line);
      const images = projected ? projectedBase64Ranges(model, model.getLineContent(line), line) : [];
      if (images.length) changed.push(...images);
      else if (defaultRenderLimit > 56 && length > defaultRenderLimit) changed.push(longLine(line, length));
    }
    if (!changed.length && !ranges.some(item => item.line >= first && (delta || item.line <= last))) return;
    // 变更区间之后的折叠沿用原来的展开状态，只平移行号。
    const open = new Set(changed.map(key).filter(id => expanded.has(id)));
    for (const item of ranges) {
      if (item.line >= first && item.line <= last) continue;
      const next = item.line > last && delta ? { ...item, line: item.line + delta } : item;
      if (expanded.has(key(item))) open.add(key(next));
      changed.push(next);
    }
    expanded.clear();
    for (const id of open) expanded.add(id);
    ranges = changed;
    render();
  };
  /** 为当前模型安装长串折叠。 */
  const attach = () => {
    clearTimeout(pending);
    clearTimeout(animationTimer);
    animating = undefined;
    pointer = undefined;
    model = editor.getModel();
    expanded.clear();
    // Monaco 先计算软换行再绘制行内装饰。折叠行单独走无换行路径，
    // 避免隐藏内容占据空白可视行。复制时则从视图模型还原完整数据。
    const view = editor._getViewModel();
    if (view?.getPlainTextToCopy) {
      const copy = view.getPlainTextToCopy.bind(view);
      /** 复制时取回被隐藏的完整原文。 */
      view.getPlainTextToCopy = (...args) => {
        const result = copy(...args);
        if (Array.isArray(result)) return result.map((text) => restoreBase64ModelText(view.model, text));
        return restoreBase64ModelText(view.model, result);
      };
    }
    const lines = view?._lines;
    if (lines) {
      const create = lines.createLineBreaksComputer.bind(lines);
      /** 创建跳过图片长串的换行计算器。 */
      lines.createLineBreaksComputer = () => {
        const wrapped = create();
        const unwrapped = lines._monospaceLineBreaksComputerFactory.createLineBreaksComputer(
          lines.fontInfo, lines.tabSize, -1, lines.wrappingIndent, lines.wordBreak,
        );
        const modes = [];
        return {
          /** 收集待计算换行的行。 */
          addRequest(text, injected, previous) {
            const collapsed = injected?.some(({ options }) =>
              options.inlineClassName?.includes(collapsedClass),
            );
            modes.push(collapsed);
            if (collapsed) unwrapped.addRequest(text, injected, null);
            else wrapped.addRequest(text, injected, previous);
          },
          /** 把断行结果映射回原文。 */
          finalize() {
            const normal = wrapped.finalize();
            const compact = unwrapped.finalize();
            let nextNormal = 0;
            let nextCompact = 0;
            return modes.map((collapsed) => collapsed ? compact[nextCompact++] : normal[nextNormal++]);
          },
        };
      };
    }
    refresh();
  };
  /** 判断指针是否命中折叠开关。 */
  const hitToggle = (element) => [...(element?.closest?.(`.${toggleClass}`)?.classList ?? [])]
    .find((name) => name.startsWith(toggleIdPrefix))?.slice(toggleIdPrefix.length);
  /** 记录点击开始的目标。 */
  const beginClick = (event) => {
    const id = hitToggle(event.target);
    pointer = id && event.button === 0 && !event.shiftKey
      ? { id, x: event.clientX, y: event.clientY }
      : undefined;
  };
  /** 切换图片编码的展开状态。 */
  const toggle = (event) => {
    const click = pointer;
    pointer = undefined;
    const id = hitToggle(container.ownerDocument.elementFromPoint(event.clientX, event.clientY));
    if (!click || id !== click.id ||
      Math.hypot(event.clientX - click.x, event.clientY - click.y) > 4) return;
    event.preventDefault();
    event.stopPropagation();
    if (expanded.has(id)) expanded.delete(id);
    else expanded.add(id);
    const image = ranges.find((item) => key(item) === id && !item.longLine);
    if (image) toggleBase64Projection(model,
      new monaco.Range(image.line, image.start, image.line, image.end), expanded.has(id));
    animating = id;
    render();
    snapSelections();
    if (!expanded.has(id)) {
      const range = ranges.find((item) => key(item) === id);
      if (range) editor.revealPositionInCenterIfOutsideViewport({ lineNumber: range.line, column: range.end });
    }
    clearTimeout(animationTimer);
    animationTimer = setTimeout(() => {
      animating = undefined;
      render();
    }, 180);
  };
  container.addEventListener('pointerdown', beginClick, true);
  container.addEventListener('pointerup', toggle, true);
  const subscriptions = [
    editor.onDidChangeModel(attach),
    editor.onDidChangeModelLanguage(refresh),
    editor.onDidChangeCursorSelection(({ oldSelections }) => snapSelections(oldSelections ?? [])),
    editor.onDidChangeModelContent(updateRanges),
  ];
  attach();
  /** 恢复被包装的编辑器行为。 */
  const dispose = () => {
    stopFind();
    clearTimeout(pending);
    clearTimeout(animationTimer);
    container.removeEventListener('pointerdown', beginClick, true);
    container.removeEventListener('pointerup', toggle, true);
    subscriptions.forEach((subscription) => subscription.dispose());
    decorations.clear();
  };
  // 插件可以直接定位原文中的某个字符。只展开端点所在区间，避免光标被吸附到折叠边界。
  /** 临时展开目标范围。 */
  dispose.reveal = ({ lineNumber, column }, insideToken) => {
    const range = ranges.find(item => item.line === lineNumber && item.start < column && column < item.end);
    if (!range || (!insideToken && expanded.has(key(range)))) return false;
    expanded.add(key(range));
    if (insideToken) {
      toggleBase64Projection(model, new monaco.Range(range.line, range.start, range.line, range.end), true);
    }
    render();
    return true;
  };
  return dispose;
}
