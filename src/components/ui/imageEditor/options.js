export const presets = [
  '#fa5252',
  '#ff922b',
  '#ffd43b',
  '#20c997',
  '#4091ff',
  '#845ef7',
  '#ffffff',
  '#191d28',
];

export const defaults = {
  shape: { shape: 'rect', width: 4, fill: false, color: presets[0] },
  arrow: { width: 6, double: false, color: presets[0] },
  brush: { width: 4, color: presets[0] },
  text: { size: 42, bold: false, backdrop: null, color: presets[0] },
  mosaic: { width: 42, block: 12, area: false },
};
