/**
 * 取色器和 Markdown 文字标注共用的颜色模型。
 * 内部以 HSV 表示颜色，让色板的饱和度、明度和色相条直接对应指针位置，避免往返换算造成漂移。
 */

export const DEFAULT_COLOR = Object.freeze({ h: 214, s: 0.75, v: 1, a: 1 });

export const LAST_TEXT_COLOR_KEY = 'mokidown:last-text-color';
export const DEFAULT_TEXT_COLOR = '#ef4444';

/** 读取上一次有效的文字标注颜色。存储不可用或值无法解析时返回默认色。 */
export function readLastTextColor() {
  try {
    return (
      normalizeTextColor(localStorage.getItem(LAST_TEXT_COLOR_KEY) || '', true) ||
      DEFAULT_TEXT_COLOR
    );
  } catch {
    return DEFAULT_TEXT_COLOR;
  }
}

/** 保存规范化的标注色。忽略无效输入，存储受限时允许继续操作取色面板。 */
export function rememberTextColor(color) {
  const normalized = normalizeTextColor(color, true);
  if (!normalized) return;
  try {
    localStorage.setItem(LAST_TEXT_COLOR_KEY, normalized);
  } catch {
    // 存储不可用时仍允许用户在内存中选色。
  }
}

export const TEXT_COLOR_PRESETS = Object.freeze([
  { id: 'coral', color: '#ef4444', labelKey: 'colorPicker.preset.coral' },
  { id: 'amber', color: '#f97316', labelKey: 'colorPicker.preset.amber' },
  { id: 'sun', color: '#eab308', labelKey: 'colorPicker.preset.sun' },
  { id: 'emerald', color: '#22c55e', labelKey: 'colorPicker.preset.emerald' },
  { id: 'cyan', color: '#06b6d4', labelKey: 'colorPicker.preset.cyan' },
  { id: 'blue', color: '#4091ff', labelKey: 'colorPicker.preset.blue' },
  { id: 'violet', color: '#8b5cf6', labelKey: 'colorPicker.preset.violet' },
  { id: 'sakura', color: '#ec4899', labelKey: 'colorPicker.preset.sakura' },
  { id: 'slate', color: '#64748b', labelKey: 'colorPicker.preset.slate' },
]);

export const NAMED_COLORS = Object.freeze({
  black: '#000000',
  white: '#ffffff',
  red: '#ef4444',
  crimson: '#dc143c',
  coral: '#ff7f50',
  tomato: '#ff6347',
  amber: '#f59e0b',
  orange: '#f97316',
  gold: '#eab308',
  yellow: '#facc15',
  lime: '#84cc16',
  green: '#22c55e',
  emerald: '#10b981',
  teal: '#14b8a6',
  cyan: '#06b6d4',
  aqua: '#00ffff',
  sky: '#0ea5e9',
  blue: '#3b82f6',
  royalblue: '#4169e1',
  navy: '#1e3a8a',
  indigo: '#6366f1',
  purple: '#9333ea',
  violet: '#8b5cf6',
  magenta: '#d946ef',
  fuchsia: '#d946ef',
  pink: '#ec4899',
  hotpink: '#ff69b4',
  rose: '#f43f5e',
  brown: '#92400e',
  gray: '#64748b',
  grey: '#64748b',
  silver: '#94a3b8',
});

/** 只接受宿主色表自身的颜色名，防止把未校验的字符串插入 CSS。 */
export function namedTextColor(name) {
  const key = typeof name === 'string' ? name.toLowerCase() : '';
  return Object.hasOwn(NAMED_COLORS, key) ? NAMED_COLORS[key] : undefined;
}

const HEX_PATTERN = /^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTION_PATTERN = /^(rgba?|hsla?)\(\s*([^)]*)\s*\)$/i;

/** 将颜色分量限制在有效区间。 */
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** 把一个颜色通道补齐为两位十六进制。 */
function byteToHex(value) {
  return Math.round(clamp(value, 0, 255))
    .toString(16)
    .padStart(2, '0');
}

/** 拆分 CSS 颜色函数的参数和透明度部分。 */
function splitTokens(body) {
  return body
    .replace(/\//g, ' ')
    .split(/[\s,]+/)
    .filter((token) => token.length > 0);
}

/** 将数值或百分比通道换算为字节。 */
function parseChannel(token) {
  const text = token.trim();
  const value = Number.parseFloat(text);
  if (!Number.isFinite(value)) return null;
  return text.endsWith('%') ? clamp(value / 100, 0, 1) * 255 : clamp(value, 0, 255);
}

/** 解析透明度并统一到零到一之间。 */
function parseAlpha(token) {
  if (token === undefined) return 1;
  const text = token.trim();
  const value = Number.parseFloat(text);
  if (!Number.isFinite(value)) return Number.NaN;
  if (text.endsWith('%')) return clamp(value / 100, 0, 1);
  return value > 1 ? clamp(value / 255, 0, 1) : clamp(value, 0, 1);
}

/** 把带百分号的饱和度或亮度转为比例。 */
function parsePercent(token) {
  const text = token.trim();
  const value = Number.parseFloat(text.replace(/%$/, ''));
  if (!Number.isFinite(value)) return null;
  return clamp(text.endsWith('%') || value > 1 ? value / 100 : value, 0, 1);
}

/** 按角度单位换算并归一化色相。 */
function parseHueValue(token) {
  const value = Number.parseFloat(token.trim().replace(/deg$/i, ''));
  if (!Number.isFinite(value)) return null;
  return ((value % 360) + 360) % 360;
}

/** 将 0 到 255 的 RGB 通道转换为色相角度及单位区间内的饱和度和明度，保留透明度。 */
export function rgbToHsv(r, g, b, a = 1) {
  const red = clamp(r, 0, 255) / 255;
  const green = clamp(g, 0, 255) / 255;
  const blue = clamp(b, 0, 255) / 255;

  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;

  let h = 0;
  if (delta !== 0) {
    if (max === red) h = 60 * (((green - blue) / delta) % 6);
    else if (max === green) h = 60 * ((blue - red) / delta + 2);
    else h = 60 * ((red - green) / delta + 4);
  }

  return {
    h: (h + 360) % 360,
    s: max === 0 ? 0 : delta / max,
    v: max,
    a: clamp(a, 0, 1),
  };
}

/** 按色相分区将 HSV 转为整数 RGB 通道，供序列化使用。 */
export function hsvToRgb(color) {
  const hue = ((color.h % 360) + 360) % 360;
  const saturation = clamp(color.s, 0, 1);
  const value = clamp(color.v, 0, 1);

  const chroma = value * saturation;
  const secondary = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const offset = value - chroma;

  let rgb;
  if (hue < 60) rgb = [chroma, secondary, 0];
  else if (hue < 120) rgb = [secondary, chroma, 0];
  else if (hue < 180) rgb = [0, chroma, secondary];
  else if (hue < 240) rgb = [0, secondary, chroma];
  else if (hue < 300) rgb = [secondary, 0, chroma];
  else rgb = [chroma, 0, secondary];

  return {
    r: Math.round((rgb[0] + offset) * 255),
    g: Math.round((rgb[1] + offset) * 255),
    b: Math.round((rgb[2] + offset) * 255),
  };
}

/** 将色相、饱和度和亮度换算为三原色通道。 */
function hslToRgb(hue, saturation, lightness) {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const secondary = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const offset = lightness - chroma / 2;

  let rgb;
  if (hue < 60) rgb = [chroma, secondary, 0];
  else if (hue < 120) rgb = [secondary, chroma, 0];
  else if (hue < 180) rgb = [0, chroma, secondary];
  else if (hue < 240) rgb = [0, secondary, chroma];
  else if (hue < 300) rgb = [secondary, 0, chroma];
  else rgb = [chroma, 0, secondary];

  return [
    Math.round((rgb[0] + offset) * 255),
    Math.round((rgb[1] + offset) * 255),
    Math.round((rgb[2] + offset) * 255),
  ];
}

/** 展开短十六进制颜色并解析可选透明度。 */
function parseHex(input) {
  const match = HEX_PATTERN.exec(input);
  if (match === null) return null;

  const digits = match[1];
  if (digits.length === 3 || digits.length === 4) {
    const [r, g, b, a] = digits.split('').map((digit) => Number.parseInt(digit + digit, 16));
    return rgbToHsv(r, g, b, a === undefined ? 1 : a / 255);
  }

  const r = Number.parseInt(digits.slice(0, 2), 16);
  const g = Number.parseInt(digits.slice(2, 4), 16);
  const b = Number.parseInt(digits.slice(4, 6), 16);
  const a = digits.length === 8 ? Number.parseInt(digits.slice(6, 8), 16) / 255 : 1;

  return rgbToHsv(r, g, b, a);
}

/** 解析 RGB 或 RGBA 函数中的颜色通道。 */
function parseRgbFunction(body) {
  const tokens = splitTokens(body);
  if (tokens.length !== 3 && tokens.length !== 4) return null;

  const [r, g, b] = tokens.slice(0, 3).map(parseChannel);
  if (r === null || g === null || b === null) return null;

  const a = parseAlpha(tokens[3]);
  if (!Number.isFinite(a)) return null;

  return rgbToHsv(r, g, b, a);
}

/** 解析 HSL 或 HSLA 函数并转换为统一色值。 */
function parseHslFunction(body) {
  const tokens = splitTokens(body);
  if (tokens.length !== 3 && tokens.length !== 4) return null;

  const hue = parseHueValue(tokens[0]);
  const saturation = parsePercent(tokens[1]);
  const lightness = parsePercent(tokens[2]);
  if (hue === null || saturation === null || lightness === null) return null;

  const a = parseAlpha(tokens[3]);
  if (!Number.isFinite(a)) return null;

  const [r, g, b] = hslToRgb(hue, saturation, lightness);
  return rgbToHsv(r, g, b, a);
}

/** 识别内置颜色名、十六进制与 RGB、HSL 函数，返回取色器使用的 HSV 颜色或 null。 */
export function parseColor(input, allowAlpha = true) {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (text.length === 0) return null;

  const named = namedTextColor(text);
  if (named) return parseHex(named);

  const hex = parseHex(text);
  if (hex !== null) return allowAlpha ? hex : { ...hex, a: 1 };

  const functional = FUNCTION_PATTERN.exec(text);
  if (functional === null) return null;

  const name = functional[1].toLowerCase();
  const body = functional[2];
  const parsed = name.startsWith('rgb') ? parseRgbFunction(body) : parseHslFunction(body);
  if (parsed === null) return null;

  return allowAlpha ? parsed : { ...parsed, a: 1 };
}

/** 将取色器颜色输出为六位十六进制值，允许透明度且颜色未完全不透明时追加两位透明通道。 */
export function toHex(color, allowAlpha = true) {
  const { r, g, b } = hsvToRgb(color);
  const alpha = allowAlpha ? clamp(color.a, 0, 1) : 1;
  const base = `#${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`;
  return alpha < 1 ? `${base}${byteToHex(alpha * 255)}` : base;
}

/** 输出 CSS rgb() 颜色，透明度最多保留三位小数，完全不透明时省略该通道。 */
export function toCssColor(color, allowAlpha = true) {
  const { r, g, b } = hsvToRgb(color);
  const alpha = allowAlpha ? clamp(color.a, 0, 1) : 1;
  if (alpha >= 1) return `rgb(${r} ${g} ${b})`;
  return `rgb(${r} ${g} ${b} / ${Number(alpha.toFixed(3))})`;
}

/** 把可解析的标注色转成统一十六进制表示。无效颜色返回 null。 */
export function normalizeTextColor(input, allowAlpha = true) {
  const parsed = parseColor(input, allowAlpha);
  return parsed ? toHex(parsed, allowAlpha) : null;
}

/** 返回二维色板的相对位置，横向为饱和度，纵向为从亮到暗的距离。 */
export function panelPosition(color) {
  return { x: clamp(color.s, 0, 1), y: 1 - clamp(color.v, 0, 1) };
}

/** 把任意正负色相角度环绕到一圈内，返回色相滑块的位置比例。 */
export function huePosition(color) {
  return (((color.h % 360) + 360) % 360) / 360;
}

/** 将透明通道限制到滑块允许的 0 到 1 区间。 */
export function alphaPosition(color) {
  return clamp(color.a, 0, 1);
}

/**
 * 生成标注笔刷的行内 CSS，复制到其他 HTML 渲染器后仍保留笔刷效果。
 * 宿主通过类名维护动效和主题，显式传入 dark 时优先采用指定的明暗配色。
 */
export function textColorInlineStyle(color, { dark } = {}) {
  const normalized = normalizeTextColor(color, true);
  if (!normalized) return '';
  const parsed = parseColor(normalized, true);
  if (!parsed) return '';
  const rgb = hsvToRgb(parsed);
  const isDark =
    dark ??
    (typeof document !== 'undefined' &&
      document.documentElement?.dataset?.theme === 'dark');
  const alpha = isDark ? 0.42 : 0.28;
  const rgba = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
  return [
    'display:inline',
    'border-radius:2px',
    '-webkit-box-decoration-break:clone',
    'box-decoration-break:clone',
    `--moki-color:${normalized}`,
    `background-image:linear-gradient(to bottom, transparent 0%, transparent 44%, ${rgba} 44%, ${rgba} 96%, transparent 96%, transparent 100%)`,
  ].join(';');
}

/**
 * 生成供 Markdown 序列化使用的标注起始标签，保留可选的笔记标记序号。
 */
export function formatTextColorOpenTag(color, options = {}) {
  const normalized = normalizeTextColor(color, true);
  const style = textColorInlineStyle(normalized, options);
  if (!normalized || !style) return '';
  const markIndex =
    options.noteMarkIndex == null ? '' : ` data-moki-mark-index="${options.noteMarkIndex}"`;
  return `<span class="moki-text-color" data-moki-color="${normalized}"${markIndex} style="${style}">`;
}

/** 给已处理的内部 HTML 包裹标注标签。颜色无效时原样返回内部内容，此函数不负责转义。 */
export function formatTextColorHtml(color, inner, options) {
  const open = formatTextColorOpenTag(color, options);
  if (!open) return inner;
  return `${open}${inner}</span>`;
}
