import { describe, expect, it } from 'vitest';
import { lonLatToTilePixel, lonLatToWorldPixel, metersPerPixel, worldPixelToLonLat } from '../../src/core/geo';

describe('タイル座標', () => {
  it('地理院の仕様ページの例: z14 タイル 14547/6463 は東京付近', () => {
    // タイル 14547/6463 の中心を求め、もう一度タイル番号に戻すと一致する
    const c = worldPixelToLonLat((14547 + 0.5) * 256, (6463 + 0.5) * 256, 14);
    expect(c.lat).toBeGreaterThan(35);
    expect(c.lat).toBeLessThan(36);
    expect(c.lon).toBeGreaterThan(139);
    expect(c.lon).toBeLessThan(140);
    const t = lonLatToTilePixel(c.lat, c.lon, 14);
    expect([t.tx, t.ty]).toEqual([14547, 6463]);
    expect(t.px).toBeCloseTo(128, 6);
    expect(t.py).toBeCloseTo(128, 6);
  });

  it('緯度経度 → 世界ピクセル → 緯度経度 が往復で一致する', () => {
    const lat = 36.155;
    const lon = 139.061111;
    for (const z of [8, 10, 12, 14, 15]) {
      const p = lonLatToWorldPixel(lat, lon, z);
      const back = worldPixelToLonLat(p.x, p.y, z);
      expect(back.lat).toBeCloseTo(lat, 9);
      expect(back.lon).toBeCloseTo(lon, 9);
    }
  });

  it('z0 で経度0・緯度0 はタイル中央', () => {
    const p = lonLatToWorldPixel(0, 0, 0);
    expect(p.x).toBeCloseTo(128, 9);
    expect(p.y).toBeCloseTo(128, 9);
  });

  it('1画素の大きさ: 鬼石付近 z15 で約3.9m、z14 で約7.7m', () => {
    expect(metersPerPixel(36.155, 15)).toBeCloseTo(3.86, 1);
    expect(metersPerPixel(36.155, 14)).toBeCloseTo(7.72, 1);
  });
});
