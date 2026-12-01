import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COLOR,
  alphaPosition,
  formatTextColorHtml,
  hsvToRgb,
  huePosition,
  normalizeTextColor,
  panelPosition,
  parseColor,
  rgbToHsv,
  toCssColor,
  toHex,
} from './color';

describe('color utils', () => {
  it('parses 3/4/6/8-digit hex with or without #', () => {
    expect(toHex(parseColor('#f00', true), true)).toBe('#ff0000');
    expect(toHex(parseColor('0f08', true), true)).toBe('#00ff0088');
    expect(toHex(parseColor('#4091ff', true), true)).toBe('#4091ff');
    expect(toHex(parseColor('4091ff80', true), true)).toBe('#4091ff80');
    expect(toHex(parseColor('#4091ff80', false), false)).toBe('#4091ff');
  });

  it('parses rgb/rgba, hsl/hsla and named css colors', () => {
    expect(toHex(parseColor('rgb(64, 145, 255)', true), true)).toBe('#4091ff');
    expect(toHex(parseColor('rgba(255 0 0 / 50%)', true), true)).toBe('#ff000080');
    expect(toHex(parseColor('hsl(120deg, 100%, 50%)', true), true)).toBe('#00ff00');
    expect(toHex(parseColor('hsla(240 100% 50% / 0.5)', true), true)).toBe('#0000ff80');
    expect(toHex(parseColor('red', true), true)).toBe('#ef4444');
    expect(parseColor('not-a-color', true)).toBeNull();
    expect(parseColor('', true)).toBeNull();
  });

  it('converts rgb <-> hsv and slider positions consistently', () => {
    const hsv = rgbToHsv(64, 145, 255, 0.5);
    expect(hsvToRgb(hsv)).toEqual({ r: 64, g: 145, b: 255 });
    expect(toCssColor(hsv, true)).toBe('rgb(64 145 255 / 0.5)');
    expect(toCssColor(hsv, false)).toBe('rgb(64 145 255)');
    expect(panelPosition(DEFAULT_COLOR).x).toBeCloseTo(0.75, 4);
    expect(panelPosition(DEFAULT_COLOR).y).toBeCloseTo(0, 4);
    expect(huePosition({ ...DEFAULT_COLOR, h: 180 })).toBeCloseTo(0.5, 4);
    expect(alphaPosition({ ...DEFAULT_COLOR, a: 0.25 })).toBeCloseTo(0.25, 4);
  });

  it('formats brush-dyed span html safely', () => {
    expect(normalizeTextColor('rgb(239, 68, 68)')).toBe('#ef4444');
    const html = formatTextColorHtml('#ef4444', '重点内容');
    expect(html).toContain('class="moki-text-color"');
    expect(html).toContain('data-moki-color="#ef4444"');
    expect(html).toContain('background-image:linear-gradient(');
    expect(html).toContain('rgba(239, 68, 68, 0.28)');
    expect(html).toContain('重点内容');
    expect(html.endsWith('</span>')).toBe(true);
    expect(formatTextColorHtml('#ef4444', 'x', { noteMarkIndex: 2 })).toContain(
      'data-moki-mark-index="2"',
    );
    expect(formatTextColorHtml('invalid', 'text')).toBe('text');
  });
});
