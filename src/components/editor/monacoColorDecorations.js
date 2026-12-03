import i18n from '@/i18n';
import { hsvToRgb, parseColor } from '@utils/color';
import { projectedModelValue } from './monacoBase64Projection';

const HEX_COLOR = /#(?:[0-9a-fA-F]{6})\b/g;
const RGB_COLOR = /\brgba?\([^)\r\n]*\)/gi;
const DECORATION_STYLE_ID = 'moki-monaco-color-decoration-styles';
const swatchClasses = new Set();

function clampChannel(value) {
  return Math.min(1, Math.max(0, value));
}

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
 * Finds six-digit hex colours and CSS rgb()/rgba() functions in a text model.
 *
 * @param {string} text Model text.
 * @returns {Array<{offset: number, length: number, raw: string, color: object}>} Matches.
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

function hexChannel(value) {
  return Math.round(clampChannel(value) * 255)
    .toString(16)
    .padStart(2, '0');
}

/**
 * Produces replacement text in the same notation as the original colour.
 *
 * @param {string} raw Original `#rrggbb`, `rgb(...)`, or `rgba(...)`.
 * @param {{red:number, green:number, blue:number, alpha:number}} color Colour.
 * @returns {string} Replacement text.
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

function hashColor(color) {
  return `${Math.round(color.red * 255)}-${Math.round(color.green * 255)}-${Math.round(
    color.blue * 255,
  )}-${Math.round(color.alpha * 100)}`;
}

function ensureSwatchClass(color) {
  const key = hashColor(color);
  const className = `monaco-color-swatch--${key}`;
  if (swatchClasses.has(className)) return className;

  if (typeof document === 'undefined') return className;
  let style = document.getElementById(DECORATION_STYLE_ID);
  if (!style) {
    style = document.createElement('style');
    style.id = DECORATION_STYLE_ID;
    document.head.append(style);
  }
  const rgba = `rgba(${Math.round(color.red * 255)}, ${Math.round(
    color.green * 255,
  )}, ${Math.round(color.blue * 255)}, ${color.alpha})`;
  style.append(`.monaco-color-swatch--${key}{--moki-swatch-color:${rgba}}`);
  swatchClasses.add(className);
  return className;
}

function modelRange(monaco, model, offset, length) {
  const start = model.getPositionAt(offset);
  const end = model.getPositionAt(offset + length);
  return new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column);
}

/**
 * Attaches clickable colour swatches to Monaco's glyph margin.
 *
 * @param {object} monaco Monaco namespace.
 * @param {object} editor Monaco editor instance.
 * @param {(match: object) => void} onPick Called when a swatch is clicked.
 * @returns {{dispose: Function}} Disposable.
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
    return { dispose() {} };
  }
  const canInteract = () =>
    typeof interactive === 'function' ? interactive() : interactive;
  let decorationIds = [];
  let matches = [];
  let timer = 0;

  const refresh = () => {
    const model = editor.getModel();
    if (!model) {
      decorationIds = editor.deltaDecorations(decorationIds, []);
      matches = [];
      return;
    }
    matches = collectCssColors(projectedModelValue(model));
    const decorations = matches.map((match, index) => {
      const range = modelRange(monaco, model, match.offset, match.length);
      match.range = range;
      match.className = `moki-inline-color-swatch--${index}`;
      return {
        range,
        options: {
          beforeContentClassName: `moki-inline-color-swatch ${match.className} ${ensureSwatchClass(
            match.color,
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
    decorationIds = editor.deltaDecorations(decorationIds, decorations);
  };

  const scheduleRefresh = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(refresh, 120);
  };

  refresh();
  const contentSubscription = editor.onDidChangeModelContent(scheduleRefresh);
  const modelSubscription = editor.onDidChangeModel(() => {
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
      refresh: refresh,
      x: browserEvent.clientX,
      y: browserEvent.clientY,
    });
  });

  return {
    dispose() {
      window.clearTimeout(timer);
      contentSubscription.dispose();
      modelSubscription.dispose();
      mouseSubscription.dispose();
      editor.deltaDecorations(decorationIds, []);
      decorationIds = [];
    },
  };
}
