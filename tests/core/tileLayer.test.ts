import { describe, expect, it } from 'vitest';
import { TileLayer } from '../../src/data/demTileSet';
import { lonLatToWorldPixel, worldPixelToLonLat } from '../../src/core/geo';

describe('TileLayer.sample', () => {
  it('タイルの境目をまたいで補間できる', () => {
    const z = 12;
    const layer = new TileLayer(z);
    const p = lonLatToWorldPixel(36.155, 139.061111, z);
    const tx = Math.floor(p.x / 256), ty = Math.floor(p.y / 256);
    // 左のタイルは 100m、右のタイルは 200m
    layer.tiles.set(`${tx}/${ty}`, new Float32Array(65536).fill(100));
    layer.tiles.set(`${tx + 1}/${ty}`, new Float32Array(65536).fill(200));
    // 境目ちょうど（世界ピクセル x = (tx+1)*256）は左右の画素中心の中間 → 150m
    const edge = worldPixelToLonLat((tx + 1) * 256, ty * 256 + 100.5, z);
    expect(layer.sample(edge.lat, edge.lon)).toBeCloseTo(150, 3);
    const inside = worldPixelToLonLat(tx * 256 + 10.5, ty * 256 + 100.5, z);
    expect(layer.sample(inside.lat, inside.lon)).toBeCloseTo(100, 3);
  });
  it('読み込んでいない範囲は NaN', () => {
    const layer = new TileLayer(12);
    expect(layer.sample(36.155, 139.06)).toBeNaN();
  });
});
