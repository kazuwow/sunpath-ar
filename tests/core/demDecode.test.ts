import { describe, expect, it } from 'vitest';
import { decodePixel, decodeTile } from '../../src/core/demDecode';

describe('decodePixel', () => {
  it('0m', () => {
    expect(decodePixel(0, 0, 0)).toBe(0);
  });
  it('正の値: x = 2^16*1 + 2^8*2 + 3 = 66051 → 660.51m', () => {
    expect(decodePixel(1, 2, 3)).toBeCloseTo(660.51, 2);
  });
  it('正の上限付近: x = 2^23 - 1 → 83886.07m', () => {
    expect(decodePixel(127, 255, 255)).toBeCloseTo(83886.07, 2);
  });
  it('無効値 (128,0,0) は NaN', () => {
    expect(decodePixel(128, 0, 0)).toBeNaN();
  });
  it('負の値: (255,255,255) は -0.01m', () => {
    expect(decodePixel(255, 255, 255)).toBeCloseTo(-0.01, 2);
  });
  it('負の値: (255,255,156) は -1.00m', () => {
    expect(decodePixel(255, 255, 156)).toBeCloseTo(-1.0, 2);
  });
});

describe('decodeTile', () => {
  it('RGBA 配列を画素ごとに変換する', () => {
    const rgba = new Uint8ClampedArray([0, 0, 100, 255, 128, 0, 0, 255, 0, 1, 0, 255, 255, 255, 255, 255]);
    const h = decodeTile(rgba, 2);
    expect(h[0]).toBeCloseTo(1.0, 2);
    expect(h[1]).toBeNaN();
    expect(h[2]).toBeCloseTo(2.56, 2);
    expect(h[3]).toBeCloseTo(-0.01, 2);
  });
});
