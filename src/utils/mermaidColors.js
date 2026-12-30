import { drawingPreset } from './mermaidPresets';

const mokiColors = {
  light: {
    bg: '#ffffff', fg: '#3964cc', line: '#868b92', accent: '#3964cc',
    surface: '#e2eaf8', border: '#ced6e3', muted: '#3964cc',
  },
  dark: {
    bg: '#181e2a', fg: '#a3beff', line: '#9ba8bd', accent: '#a3beff',
    surface: '#293853', border: '#43536f', muted: '#a3beff',
  },
};

/** 将六位十六进制颜色 #RRGGBB 拆为三个 0–255 的通道。缺省值、缩写或带透明度的格式返回 undefined。 */
export function colorChannels(hex) {
  return hex?.match(/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i)?.slice(1).map((part) => parseInt(part, 16));
}

/**
 * 在 RGB 通道上做线性插值并取整。
 * @param {string} base 有效的六位十六进制底色。
 * @param {string} hex 目标色，格式无法识别时保留底色。
 * @param {number} amount 目标色占比，调用方应传 0 到 1。
 * @returns {string} 混合后的十六进制颜色。
 */
export function tint(base, hex, amount) {
  const source = colorChannels(hex);
  if (!source) return base;
  return `#${colorChannels(base).map((channel, index) =>
    Math.round(channel + (source[index] - channel) * amount).toString(16).padStart(2, '0'),
  ).join('')}`;
}

/** 按加权 RGB 亮度判断图纸明暗，未知颜色按白色处理。用于选择配色分支，不计算对比度比值。 */
export function isDarkPaper(color) {
  const [red, green, blue] = colorChannels(color) ?? [255, 255, 255];
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue < 128;
}

/** 调整图形样式中的前景色以适应当前明暗背景。 */
function adaptStyleTone(colors, isDark) {
  if (isDarkPaper(colors.bg) === isDark) return null;

  // 同步调整纸色、文字和线条，混入原调色板的少量颜色以保留整体色调。
  const base = mokiColors[isDark ? 'dark' : 'light'];
  const bg = tint(base.bg, colors.bg, 0.12);
  const ink = isDark ? '#edf0fb' : '#222938';
  return {
    bg,
    fg: tint(ink, colors.fg, 0.12),
    line: tint(base.line, colors.line, 0.25),
    accent: tint(base.fg, colors.accent, 0.4),
    muted: tint(ink, colors.muted, 0.34),
    surface: tint(base.surface, colors.surface ?? colors.bg, 0.12),
    border: tint(base.border, colors.border, 0.23),
  };
}

/**
 * 按绘图风格、可选调色板和界面明暗依次确定样式。未指定调色板时优先使用对应风格的完整配色。
 * @param {Function} getStyle Agentic 的样式查询函数，按标识返回样式定义。
 * @param {{drawingStyle:string,palette:string}} preferences 规范化后的绘图选项。
 * @param {boolean} isDark 界面要求的明暗模式。
 * @returns {{style:Array,colors:Object}} 可为本次渲染追加角色样式的数组，以及 SVG 后处理共用的最终颜色。
 */
export function resolveDrawing(getStyle, { drawingStyle, palette }, isDark) {
  const mokiStyle = drawingStyle === 'moki';
  // Crisp 沿用引擎默认纸色和文字色，样式定义可能没有 colors。
  const drawingColors = mokiStyle ? mokiColors[isDark ? 'dark' : 'light']
    : getStyle(drawingStyle)?.colors ?? { bg: '#ffffff', fg: '#27272a' };
  const style = mokiStyle ? [{ colors: drawingColors }] : [drawingStyle];
  const paletteColors = getStyle(palette)?.colors;
  const preset = drawingPreset(drawingStyle, isDark);
  if (preset && !paletteColors) {
    const { bg, fg, series: [accent], fill } = preset;
    const contrast = drawingStyle === 'accessible-high-contrast';
    const colors = {
      bg, fg, accent, surface: tint(bg, accent, fill),
      line: contrast ? fg : tint(bg, fg, .67),
      muted: contrast ? fg : tint(bg, fg, .79),
      border: contrast ? fg : tint(bg, accent, .52),
    };
    style.push({ colors });
    return { style, colors };
  }
  if (paletteColors) style.push(palette);
  // 调色板可能只指定纸色与文字色。先将其余预设颜色调到同一明暗模式，避免深色文字落在遗留的深色节点上。
  const adaptedDrawing = paletteColors && adaptStyleTone(drawingColors, isDarkPaper(paletteColors.bg));
  const mergedColors = { ...(adaptedDrawing || drawingColors), ...paletteColors };
  const colors = adaptStyleTone(mergedColors, isDark) ?? (adaptedDrawing ? mergedColors : null);
  if (colors) style.push({ colors });
  return { style, colors: colors ?? mergedColors };
}
