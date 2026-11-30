import { describe, expect, it } from 'vitest';
import { collectCssColors, colorPresentationText } from './monacoColorDecorations';

const color = (red, green, blue, alpha = 1) => ({ red, green, blue, alpha });

describe('monacoColorDecorations', () => {
  it('finds six-digit hex and rgb/rgba colours with exact ranges', () => {
    const text =
      'a { color: #282c34; background: rgb(64, 145, 255); border-color: rgba(255, 0, 0, .5); }';
    const matches = collectCssColors(text);
    expect(matches.map((match) => match.raw)).toEqual([
      '#282c34',
      'rgb(64, 145, 255)',
      'rgba(255, 0, 0, .5)',
    ]);
    expect(matches[0]).toMatchObject({ offset: 11, length: 7 });
    expect(matches[2].color.alpha).toBeCloseTo(0.5);
  });

  it('ignores invalid and short hex colours', () => {
    expect(collectCssColors('#fff #12345 #gggggg rgb(nope)')).toEqual([]);
  });

  it('preserves hex notation and normalizes channels', () => {
    expect(colorPresentationText('#282c34', color(1, 0.5, 0))).toBe('#ff8000');
  });

  it('preserves rgb and rgba notation', () => {
    expect(colorPresentationText('rgb(1, 2, 3)', color(1, 0.5, 0))).toBe('rgb(255, 128, 0)');
    expect(colorPresentationText('rgba(1, 2, 3, 0.2)', color(1, 0.5, 0, 0.5))).toBe(
      'rgba(255, 128, 0, 0.5)',
    );
  });
});
