import { hsvToRgb, parseColor } from './color';

export const SNAPSHOT_BACKDROPS = [
  {
    id: 'vitality',
    labelKey: 'snapshot.backdrop.vitality',
    angle: 135,
    light: [
      [0, '#dbeafe'],
      [0.52, '#93c5fd'],
      [1, '#4091ff'],
    ],
    dark: [
      [0, '#0c1b3a'],
      [0.52, '#1a3a7a'],
      [1, '#2563eb'],
    ],
  },
  {
    id: 'daybreak',
    labelKey: 'snapshot.backdrop.daybreak',
    angle: 135,
    light: [
      [0, '#fef3c7'],
      [0.5, '#fdba74'],
      [1, '#f472b6'],
    ],
    dark: [
      [0, '#431407'],
      [0.5, '#9a3412'],
      [1, '#be185d'],
    ],
  },
  {
    id: 'starlight',
    labelKey: 'snapshot.backdrop.starlight',
    angle: 135,
    light: [
      [0, '#c7d2fe'],
      [0.52, '#818cf8'],
      [1, '#4338ca'],
    ],
    dark: [
      [0, '#0f172a'],
      [0.55, '#312e81'],
      [1, '#1d4ed8'],
    ],
  },
  {
    id: 'mint',
    labelKey: 'snapshot.backdrop.mint',
    angle: 135,
    light: [
      [0, '#ccfbf1'],
      [0.5, '#5eead4'],
      [1, '#38bdf8'],
    ],
    dark: [
      [0, '#042f2e'],
      [0.52, '#0f766e'],
      [1, '#0369a1'],
    ],
  },
  {
    id: 'sakura',
    labelKey: 'snapshot.backdrop.sakura',
    angle: 135,
    light: [
      [0, '#fce7f3'],
      [0.52, '#e9d5ff'],
      [1, '#bfdbfe'],
    ],
    dark: [
      [0, '#4a044e'],
      [0.52, '#581c87'],
      [1, '#1e3a8a'],
    ],
  },
  {
    id: 'minimal',
    labelKey: 'snapshot.backdrop.minimal',
    angle: 135,
    light: [
      [0, '#eef0f4'],
      [1, '#dfe4ec'],
    ],
    dark: [
      [0, '#16181d'],
      [1, '#252831'],
    ],
  },
  {
    id: 'transparent',
    labelKey: 'snapshot.backdrop.transparent',
    angle: 135,
    light: null,
    dark: null,
  },
  {
    id: 'none',
    labelKey: 'snapshot.backdrop.none',
    light: null,
    dark: null,
  },
];

/** 将卡片调色板映射为 Markdown 预览和导出共用的 CSS 变量。 */
export function snapshotMarkdownVariables(palette) {
  return {
    '--snap-surface': palette.surface,
    '--snap-header-bg': palette.headerBg,
    '--snap-header-border': palette.headerBorder,
    '--snap-border': palette.border,
    '--snap-text': palette.text,
    '--snap-heading': palette.heading,
    '--snap-muted': palette.muted,
    '--snap-accent': palette.accent,
    '--snap-accent-bg': palette.accentBg,
    '--snap-code-bg': palette.codeBg,
    '--snap-inline-code-bg': palette.inlineCodeBg,
    '--snap-quote-bg': palette.quoteBg,
    '--snap-rule': palette.rule,
    '--snap-table-head': palette.tableHeadBg,
    '--snap-table-alt': palette.tableRowAlt,
    '--snap-watermark-text': palette.watermarkText,
  };
}

/** 按标识查找背景预设，旧配置中的未知标识退回第一项。 */
export function getBackdropPreset(id) {
  return SNAPSHOT_BACKDROPS.find((item) => item.id === id) || SNAPSHOT_BACKDROPS[0];
}

/** 计算自定义卡片背景使用的渐变色标。 */
export function customBackdropStops(customColor, dark) {
  const parsed = parseColor(customColor || '#4091ff', true) || parseColor('#4091ff', true);
  const alpha = parsed.a;
  const startHsv = dark
    ? { ...parsed, s: Math.min(1, parsed.s * 1.05), v: Math.max(0.12, parsed.v * 0.65) }
    : { ...parsed, s: parsed.s * 0.52, v: Math.min(1, parsed.v * 0.35 + 0.65) };
  const startRgb = hsvToRgb(startHsv);
  const endRgb = hsvToRgb(parsed);
  /** 按透明度将通道值格式化为画布颜色。 */
  const format = ({ r, g, b }) =>
    alpha >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${Number(alpha.toFixed(3))})`;
  return [
    [0, format(startRgb)],
    [1, format(endRgb)],
  ];
}

/** 根据明暗主题和预设色标生成 CSS 渐变。自定义颜色单独计算，无色标则返回 none。 */
export function backdropCssGradient(id, dark, customColor) {
  if (id === 'custom') {
    const stops = customBackdropStops(customColor, dark);
    return `linear-gradient(135deg, ${stops
      .map(([offset, color]) => `${color} ${Math.round(offset * 100)}%`)
      .join(', ')})`;
  }
  const preset = getBackdropPreset(id);
  const stops = dark ? preset.dark : preset.light;
  if (!stops) return 'none';
  return `linear-gradient(${preset.angle}deg, ${stops
    .map(([offset, color]) => `${color} ${Math.round(offset * 100)}%`)
    .join(', ')})`;
}

/** 根据明暗主题和是否显示应用壁纸选取卡片背景、文字与边线颜色。 */
export function getCardPalette(dark, hasAppBackground = false) {
  if (dark) {
    return {
      dark: true,
      surface: hasAppBackground ? '#181818' : '#1e2026',
      headerBg: hasAppBackground ? 'rgba(24, 24, 24, 0.48)' : '#181a20',
      headerBorder: 'rgba(255, 255, 255, 0.08)',
      border: hasAppBackground ? 'rgba(90, 159, 255, 0.32)' : 'rgba(255, 255, 255, 0.11)',
      highlight: 'rgba(255, 255, 255, 0.08)',
      text: '#abb2bf',
      heading: '#f5f5f7',
      muted: '#636b78',
      accent: '#5a9fff',
      accentBg: 'rgba(90, 159, 255, 0.15)',
      codeBg: 'rgba(255, 255, 255, 0.06)',
      inlineCodeBg: 'rgba(90, 159, 255, 0.16)',
      quoteBg: 'rgba(90, 159, 255, 0.12)',
      rule: 'rgba(245, 245, 247, 0.14)',
      tableHeadBg: 'rgba(90, 159, 255, 0.16)',
      tableRowAlt: 'rgba(90, 159, 255, 0.06)',
      watermarkBg: 'rgba(255, 255, 255, 0.06)',
      watermarkText: 'rgba(245, 245, 247, 0.56)',
    };
  }
  return {
    dark: false,
    surface: '#ffffff',
    headerBg: hasAppBackground ? 'rgba(255, 255, 255, 0.52)' : '#f8fafd',
    headerBorder: 'rgba(15, 23, 42, 0.07)',
    border: hasAppBackground ? 'rgba(64, 145, 255, 0.24)' : 'rgba(15, 23, 42, 0.09)',
    highlight: 'rgba(255, 255, 255, 0.9)',
    text: '#383a42',
    heading: '#1f2329',
    muted: '#9ca3af',
    accent: '#4091ff',
    accentBg: 'rgba(64, 145, 255, 0.10)',
    codeBg: 'rgba(64, 145, 255, 0.055)',
    inlineCodeBg: 'rgba(168, 201, 255, 0.24)',
    quoteBg: 'rgba(168, 201, 255, 0.18)',
    rule: 'rgba(44, 44, 46, 0.12)',
    tableHeadBg: 'rgba(168, 201, 255, 0.22)',
    tableRowAlt: 'rgba(168, 201, 255, 0.09)',
    watermarkBg: 'rgba(15, 23, 42, 0.045)',
    watermarkText: 'rgba(44, 44, 46, 0.48)',
  };
}
