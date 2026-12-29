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

export const DEFAULT_MERMAID_PREFERENCES = Object.freeze({
  drawingStyle: 'moki',
  palette: 'style',
  fallbackTheme: 'auto',
  backdrop: 'none',
});

export const MERMAID_BACKDROPS = ['none', 'dots', 'blueprint'];

const settingsOptions = {
  drawingStyle: new Set(Object.values(MERMAID_DRAWING_STYLES).flat().map(([id]) => id)),
  palette: new Set(['style', ...Object.values(MERMAID_PALETTES).flat().map(([id]) => id)]),
  fallbackTheme: new Set(['auto', ...Object.values(MERMAID_FALLBACK_THEMES).flat().map(([id]) => id)]),
  backdrop: new Set(MERMAID_BACKDROPS),
};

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
