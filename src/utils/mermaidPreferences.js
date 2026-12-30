/** 按设置页分组列出绘图风格。每项依次为持久化标识与显示名称。 */
export const MERMAID_DRAWING_STYLES = {
  professional: [
    ['moki', 'MokiDown'], ['crisp', 'Crisp'], ['look:tufte', 'Tufte'],
    ['publication-figure', 'Report Figure'], ['accessible-high-contrast', 'Accessible Contrast'],
  ],
  sketch: [
    ['excalidraw', 'Excalidraw'], ['hand-drawn', 'Hand-drawn'], ['pen-and-ink', 'Pen & ink'],
    ['freehand', 'Freehand'], ['watercolor', 'Watercolor'], ['chalkboard', 'Chalkboard'],
  ],
  drafting: [
    ['risograph', 'Riso Print'], ['patent-drawing', 'Patent Hatching'],
    ['architectural-plan', 'Plan Drafting'], ['ops-schematic', 'Compact Trace Map'],
  ],
  operations: [['status-dashboard', 'Dark Ops Dashboard']],
};

/** 按原始明暗属性分组的调色板。特殊值 style 表示沿用绘图风格自带的颜色。 */
export const MERMAID_PALETTES = {
  light: [
    ['paper', 'Paper'], ['zinc-light', 'Zinc Light'], ['tokyo-night-light', 'Tokyo Night Light'],
    ['catppuccin-latte', 'Catppuccin Latte'], ['nord-light', 'Nord Light'],
    ['github-light', 'GitHub Light'], ['solarized-light', 'Solarized Light'], ['salmon', 'Salmon'],
  ],
  dark: [
    ['dusk', 'Dusk'], ['zinc-dark', 'Zinc Dark'], ['tokyo-night', 'Tokyo Night'],
    ['tokyo-night-storm', 'Tokyo Night Storm'], ['catppuccin-mocha', 'Catppuccin Mocha'],
    ['nord', 'Nord'], ['dracula', 'Dracula'], ['github-dark', 'GitHub Dark'],
    ['solarized-dark', 'Solarized Dark'], ['one-dark', 'One Dark'], ['salmon-dark', 'Salmon Dark'],
    ['tufte-dark', 'Tufte Dark'],
  ],
};

/** 官方引擎可选主题。深色分组也用于判断官方 SVG 的实际明暗模式。 */
export const MERMAID_FALLBACK_THEMES = {
  light: [
    ['default', 'Default · Indigo'], ['neo', 'Neo · Flat'], ['redux-color', 'Redux Color'],
    ['redux', 'Redux · Mono'], ['classic', 'Classic · v12'], ['forest', 'Forest'],
    ['neutral', 'Neutral'], ['base', 'Base'],
  ],
  dark: [
    ['dark', 'Dark'], ['neo-dark', 'Neo Dark'], ['redux-dark-color', 'Redux Color Dark'],
    ['redux-dark', 'Redux Dark · Mono'], ['classic-dark', 'Classic Dark · v12'],
  ],
};

/** 无有效用户设置时跟随应用配色和明暗模式，代码块默认不绘制底纹。 */
export const DEFAULT_MERMAID_PREFERENCES = Object.freeze({
  drawingStyle: 'moki',
  palette: 'style',
  fallbackTheme: 'auto',
  backdrop: 'none',
});

/** 代码块底纹独立于图表引擎，因此源码、诊断和预览可以共用同一背景。 */
export const MERMAID_BACKDROPS = ['none', 'dots', 'blueprint'];

const settingsOptions = {
  drawingStyle: new Set(Object.values(MERMAID_DRAWING_STYLES).flat().map(([id]) => id)),
  palette: new Set(['style', ...Object.values(MERMAID_PALETTES).flat().map(([id]) => id)]),
  fallbackTheme: new Set(['auto', ...Object.values(MERMAID_FALLBACK_THEMES).flat().map(([id]) => id)]),
  backdrop: new Set(MERMAID_BACKDROPS),
};

/**
 * 只保留支持的绘图选项，逐项恢复缺失值。旧版 blueprint 风格拆为 crisp 与蓝图底纹，尊重已保存的有效底纹。
 * @param {unknown} value 持久化配置或部分预览设置。
 * @returns {{drawingStyle:string,palette:string,fallbackTheme:string,backdrop:string}} 不修改输入的新配置。
 */
export function normalizeMermaidPreferences(value) {
  const preferences = Object.fromEntries(Object.entries(settingsOptions).map(([key, options]) => [
    key,
    options.has(value?.[key]) ? value[key] : DEFAULT_MERMAID_PREFERENCES[key],
  ]));
  if (value?.drawingStyle === 'blueprint') {
    preferences.drawingStyle = 'crisp';
    if (!settingsOptions.backdrop.has(value.backdrop)) preferences.backdrop = 'blueprint';
  }
  return preferences;
}
