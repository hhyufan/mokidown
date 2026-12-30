import { describe, expect, it } from 'vitest';
import { centeredBox, comparePixels } from './difference';

describe('image pixel comparison', () => {
  it('centers both images at native resolution without subpixel interpolation', () => {
    const frame = { width: 1254, height: 1254 };
    const crop = { width: 481, height: 333 };
    expect(centeredBox(frame, frame)).toEqual({ ...frame, x: 0, y: 0 });
    expect(centeredBox(frame, crop)).toEqual({ ...crop, x: 386, y: 460 });
  });

  it('centers a portrait and a landscape along different axes', () => {
    const frame = { width: 120, height: 80 };
    expect(centeredBox(frame, { width: 120, height: 20 })).toMatchObject({ x: 0, y: 30 });
    expect(centeredBox(frame, { width: 80, height: 80 })).toMatchObject({ x: 20, y: 0 });
  });

  it('ignores hidden colors but counts opacity-only changes', () => {
    const pixels = new Uint8ClampedArray([123, 2, 8, 0, 0, 0, 0, 255, 55, 6, 7, 255]);
    const other = new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 77, 55, 6, 7, 255]);
    expect(comparePixels(pixels, other).changed).toBe(1);
  });

  it('compares each visible channel symmetrically, including non-overlapping areas', () => {
    const a = [12, 52, 64, 255, 9, 52, 68, 255];
    const b = [70, 38, 64, 255, 0, 0, 0, 0];
    expect(comparePixels(a, b).changed).toBe(2);
    expect(comparePixels(b, a).changed).toBe(2);
  });

  it('separates retained pixels from changes outside a crop across strip boundaries', () => {
    const a = [20, 40, 60, 255, 1, 2, 3, 255, 40, 30, 20, 255, 4, 5, 6, 255];
    const b = [0, 0, 0, 0, 1, 2, 3, 255, 0, 0, 0, 0, 4, 0, 6, 255];
    expect(comparePixels(a, b, 2, 200, { x: 1, y: 200, width: 1, height: 2 })).toEqual({
      changed: 3,
      compared: 2,
      matched: 1,
    });
  });
});
