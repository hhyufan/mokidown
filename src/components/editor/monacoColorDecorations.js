import i18n from '@/i18n';
import { hsvToRgb, parseColor } from '@utils/color';

const HEX_COLOR = /#(?:[0-9a-fA-F]{6})\b/g;
const RGB_COLOR = /\brgba?\([^)\r\n]*\)/gi;
const DECORATION_STYLE_ID = 'moki-monaco-color-decoration-styles';
// 主编辑器和比较两栏共享规则，每个编辑器对同一种颜色只持有一个引用。
const swatchUsers = new Map();

/** 限制颜色通道在有效区间。 */
function clampChannel(value) {
  return Math.min(1, Math.max(0, value));
}

/** 提取颜色值与匹配位置。 */
function colorInfo(raw, offset, length) {
  const parsed = parseColor(raw, true);
  if (!parsed) return null;
  const rgb = hsvToRgb(parsed);
  return {
    offset,
    length,
    raw,
    color: {
      red: clampChannel(rgb.r / 255),
      green: clampChannel(rgb.g / 255),
      blue: clampChannel(rgb.b / 255),
      alpha: clampChannel(parsed.a),
    },
  };
}

/**
 * 查找六位十六进制色值和 CSS 的 rgb()、rgba() 表达式。
 *
 * @param {string} text 全文或可视行文本。
 * @returns {Array<{offset: number, length: number, raw: string, color: object}>} 按文本偏移排列的颜色。
 */
export function collectCssColors(text) {
  if (typeof text !== 'string' || !text) return [];
  const matches = [];
  for (const regex of [HEX_COLOR, RGB_COLOR]) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(text))) {
      const info = colorInfo(match[0], match.index, match[0].length);
      if (info) matches.push(info);
    }
  }
  matches.sort((a, b) => a.offset - b.offset);
  return matches;
}

/** 将单个分量编码为两位十六进制。 */
function hexChannel(value) {
  return Math.round(clampChannel(value) * 255)
    .toString(16)
    .padStart(2, '0');
}

/**
 * 沿用原色值的表示方式生成替换文本。
 *
 * @param {string} raw 选中位置的原始色值。
 * @param {{red:number, green:number, blue:number, alpha:number}} color 各通道取值范围为 0 至 1。
 * @returns {string} 可直接写回文档的色值。
 */
export function colorPresentationText(raw, color) {
  const red = Math.round(clampChannel(color.red) * 255);
  const green = Math.round(clampChannel(color.green) * 255);
  const blue = Math.round(clampChannel(color.blue) * 255);
  const alpha = Math.round(clampChannel(color.alpha) * 100) / 100;

  if (/^rgba?\(/i.test(raw)) {
    if (alpha < 1) return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
    return `rgb(${red}, ${green}, ${blue})`;
  }
  return `#${hexChannel(color.red)}${hexChannel(color.green)}${hexChannel(color.blue)}`;
}

/** 生成井号开头的颜色值。 */
function hashColor(color) {
  // 精度高于百分比时保留完整透明度，避免不同色值共用上一次生成的样式。
  const percent = Math.round(color.alpha * 100);
  const alpha = percent / 100 === color.alpha ? percent : String(color.alpha).replace('.', '_');
  return `${Math.round(color.red * 255)}-${Math.round(color.green * 255)}-${Math.round(
    color.blue * 255,
  )}-${alpha}`;
}

/**
 * 为本次刷新使用的颜色登记共享样式。相同颜色在同一视口内只计一次，
 * 规则由所有使用它的编辑器共用，最后一个引用释放后再从样式表移除。
 */
function ensureSwatchClass(color, palette) {
  const key = hashColor(color);
  const className = `monaco-color-swatch--${key}`;
  if (typeof document === 'undefined' || palette.has(className)) return className;
  palette.add(className);
  const users = swatchUsers.get(className) ?? 0;
  swatchUsers.set(className, users + 1);
  if (users) return className;

  let style = document.getElementById(DECORATION_STYLE_ID);
  if (!style) {
    style = document.createElement('style');
    style.id = DECORATION_STYLE_ID;
    document.head.append(style);
  }
  const rgba = `rgba(${Math.round(color.red * 255)}, ${Math.round(
    color.green * 255,
  )}, ${Math.round(color.blue * 255)}, ${color.alpha})`;
  // 只解析新增的规则。逐条向 style 追加文本会让浏览器反复重建整张表。
  const sheet = style.sheet;
  sheet?.insertRule(`.${className}{--moki-swatch-color:${rgba}}`, sheet.cssRules.length);
  return className;
}

/** 先登记新视口，再释放旧视口。仍然可见的颜色不会被删除或重新插入。 */
function releasePalette(palette) {
  let stale = false;
  for (const className of palette) {
    const users = swatchUsers.get(className);
    if (users > 1) swatchUsers.set(className, users - 1);
    else {
      swatchUsers.delete(className);
      stale = true;
    }
  }
  palette.clear();
  if (!stale) return;
  const style = document.getElementById(DECORATION_STYLE_ID);
  if (!style) return;
  if (!swatchUsers.size) {
    style.remove();
    return;
  }
  const sheet = style.sheet;
  if (!sheet) return;
  // cssRules 是实时列表，倒序删除可避免后续规则下标变化。
  for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
    if (!swatchUsers.has(sheet.cssRules[i].selectorText.slice(1))) sheet.deleteRule(i);
  }
}

/** 把命中偏移转为模型范围。 */
function modelRange(monaco, model, offset, length) {
  const start = model.getPositionAt(offset);
  const end = model.getPositionAt(offset + length);
  return new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column);
}

/**
 * 在色值前插入可点击的色块。大文档只维护可视行装饰，滚动、折叠和布局变化时
 * 按帧更新。编辑内容的刷新短暂延后，切换模型时取消延后任务并立即重建。
 * 视口缓存按模型版本和可见逻辑行范围判断是否有效，销毁时释放本编辑器持有的颜色规则。
 *
 * @param {object} monaco Monaco 命名空间。
 * @param {object} editor 编辑器实例。
 * @param {Function|null} onPick 点击色块后接收文档范围和弹层位置。
 * @param {object} [options] 交互选项。
 * @param {boolean|Function} [options.interactive=true] 可禁用点击，或传入函数按当前状态判断。
 * @returns {{dispose: Function}} 销毁时取消更新任务、解绑事件并移除装饰。
 */
export function attachMonacoColorDecorations(
  monaco,
  editor,
  onPick,
  { interactive = true } = {},
) {
  if (
    !['getModel', 'deltaDecorations', 'onDidChangeModelContent', 'onDidChangeModel', 'onMouseDown'].every(
      (method) => typeof editor?.[method] === 'function',
    )
  ) {
    return {
      /** 释放当前色块装饰。 */
      dispose() {},
    };
  }
  /** 判断是否允许直接操作色块。 */
  const canInteract = () =>
    typeof interactive === 'function' ? interactive() : interactive;
  let decorationIds = [];
  let matches = [];
  let palette = new Set();
  let disposed = false;
  let timer = 0;
  let frame = 0;
  let viewport = '';
  let windowed = false;

  /** 刷新可见代码的色块。 */
  const refresh = () => {
    if (disposed) return;
    const model = editor.getModel();
    windowed = Boolean(editor.getVisibleRanges && model &&
      (model.getValueLength() > 200_000 || model.getLineCount() > 1_000));
    if (!model) {
      releasePalette(palette);
      decorationIds = editor.deltaDecorations(decorationIds, []);
      matches = [];
      return;
    }
    if (windowed) {
      // 色块表达式不会跨行。只扫描可见的完整逻辑行，避免创建视口外的装饰。
      const visible = editor.getVisibleRanges();
      const key = model.getVersionId() + ':' + visible.map(r => r.startLineNumber + '-' + r.endLineNumber).join(',');
      if (viewport === key) return;
      viewport = key;
      matches = visible.flatMap(({ startLineNumber, endLineNumber }) => {
        const range = new monaco.Range(startLineNumber, 1, endLineNumber, model.getLineMaxColumn(endLineNumber));
        const offset = model.getOffsetAt(range.getStartPosition());
        return collectCssColors(model.getValueInRange(range)).map(match => ({ ...match, offset: offset + match.offset }));
      });
    } else {
      viewport = '';
      matches = collectCssColors(model.getValue());
    }
    const nextPalette = new Set();
    const decorations = matches.map((match, index) => {
      const range = modelRange(monaco, model, match.offset, match.length);
      match.range = range;
      match.className = `moki-inline-color-swatch--${index}`;
      return {
        range,
        options: {
          beforeContentClassName: `moki-inline-color-swatch ${match.className} ${ensureSwatchClass(
            match.color,
            nextPalette,
          )}${
            interactive === false ? ' moki-inline-color-swatch--readonly' : ''
          }`,
          hoverMessage: canInteract()
            ? { value: i18n.t('colorPicker.openPalette') }
            : undefined,
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      };
    });
    releasePalette(palette);
    palette = nextPalette;
    decorationIds = editor.deltaDecorations(decorationIds, decorations);
  };

  /** 合并多次颜色刷新请求。 */
  const scheduleRefresh = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(refresh, 120);
  };

  refresh();
  /** 滚动后更新可见区域。 */
  const onViewportChange = () => {
    if (!windowed || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      refresh();
    });
  };
  const scroll = editor.onDidScrollChange?.(onViewportChange);
  const layout = editor.onDidLayoutChange?.(onViewportChange);
  const folding = editor.onDidChangeHiddenAreas?.(onViewportChange);
  const contentSubscription = editor.onDidChangeModelContent(scheduleRefresh);
  const modelSubscription = editor.onDidChangeModel(() => {
    window.clearTimeout(timer);
    viewport = '';
    decorationIds = [];
    refresh();
  });
  const mouseSubscription = editor.onMouseDown((event) => {
    if (!canInteract()) return;
    const browserEvent = event.event.browserEvent;
    const swatch = browserEvent.target?.closest?.('.moki-inline-color-swatch');
    if (!swatch) return;
    const match = matches.find((item) => swatch.classList.contains(item.className));
    if (!match) return;
    browserEvent.preventDefault();
    browserEvent.stopPropagation();
    onPick?.({
      ...match,
      editor,
      element: swatch,
      refresh,
      x: browserEvent.clientX,
      y: browserEvent.clientY,
    });
  });

  return {
    /** 移除颜色监听与剩余装饰。 */
    dispose() {
      if (disposed) return;
      disposed = true;
      window.clearTimeout(timer);
      if (frame) cancelAnimationFrame(frame);
      scroll?.dispose();
      layout?.dispose();
      folding?.dispose();
      contentSubscription.dispose();
      modelSubscription.dispose();
      mouseSubscription.dispose();
      releasePalette(palette);
      matches = [];
      editor.deltaDecorations(decorationIds, []);
      decorationIds = [];
    },
  };
}
