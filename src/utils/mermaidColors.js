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

export function colorChannels(hex) {
  return hex?.match(/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i)?.slice(1).map((part) => parseInt(part, 16));
}

export function tint(base, hex, amount) {
  const source = colorChannels(hex);
  if (!source) return base;
  return `#${colorChannels(base).map((channel, index) =>
    Math.round(channel + (source[index] - channel) * amount).toString(16).padStart(2, '0'),
  ).join('')}`;
}

export function isDarkPaper(color) {
  const [red, green, blue] = colorChannels(color) ?? [255, 255, 255];
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue < 128;
}

function adaptStyleTone(colors, isDark) {
  if (isDarkPaper(colors.bg) === isDark) return null;

  // Keep the palette's tint while adjusting paper, ink and lines together.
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

export function resolveDrawing(getStyle, { drawingStyle, palette }, isDark) {
  const mokiStyle = drawingStyle === 'moki';
  // Crisp inherits the engine's default paper and ink instead of declaring them.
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
  // A palette may supply only paper and text. Adapt the preset's remaining
  // colors first so a light palette never inherits dark node fills with dark ink.
  const adaptedDrawing = paletteColors && adaptStyleTone(drawingColors, isDarkPaper(paletteColors.bg));
  const mergedColors = { ...(adaptedDrawing || drawingColors), ...paletteColors };
  const colors = adaptStyleTone(mergedColors, isDark) ?? (adaptedDrawing ? mergedColors : null);
  if (colors) style.push({ colors });
  return { style, colors: colors ?? mergedColors };
}
