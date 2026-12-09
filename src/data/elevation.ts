import { lonLatToTilePixel } from '../core/geo';
import { DEM_SOURCES, fetchDemTile, tileUrl, type DemSource } from './demTiles';

/** タイルの取得結果を覚えておく（同じタイルを何度も取りに行かない）。IndexedDB 化はタスク4 */
const memo = new Map<string, Promise<Float32Array | null>>();

function getTile(src: DemSource, z: number, x: number, y: number): Promise<Float32Array | null> {
  const key = `${src.id}/${z}/${x}/${y}`;
  let p = memo.get(key);
  if (!p) {
    p = fetchDemTile(tileUrl(src, z, x, y)).then((r) => {
      if (r.kind === 'ok') return r.heights;
      if (r.kind === 'not-found') return null;
      throw new Error(r.kind === 'cors-blocked' ? '標高タイルを読めません（CORS）' : '標高タイルを取得できません（通信エラー）');
    });
    p.catch(() => memo.delete(key));
    memo.set(key, p);
  }
  return p;
}

/** タイル内の位置で4画素から補間する。タイルの端は最寄りの画素で代用する */
function bilinear(h: Float32Array, px: number, py: number): number {
  const x0 = Math.min(255, Math.max(0, Math.floor(px - 0.5)));
  const y0 = Math.min(255, Math.max(0, Math.floor(py - 0.5)));
  const x1 = Math.min(255, x0 + 1);
  const y1 = Math.min(255, y0 + 1);
  const fx = Math.min(1, Math.max(0, px - 0.5 - x0));
  const fy = Math.min(1, Math.max(0, py - 0.5 - y0));
  const v00 = h[y0 * 256 + x0], v10 = h[y0 * 256 + x1], v01 = h[y1 * 256 + x0], v11 = h[y1 * 256 + x1];
  if ([v00, v10, v01, v11].some(Number.isNaN)) {
    return h[Math.min(255, Math.floor(py)) * 256 + Math.min(255, Math.floor(px))];
  }
  return v00 * (1 - fx) * (1 - fy) + v10 * fx * (1 - fy) + v01 * (1 - fx) * fy + v11 * fx * fy;
}

export interface ElevationResult {
  elevation: number;
  source: DemSource;
}

/** 1地点の標高を、精度の高い DEM から順に試して求める（DEM5A → 5B → 5C → 10B） */
export async function elevationAt(lat: number, lon: number): Promise<ElevationResult | null> {
  for (const src of DEM_SOURCES.filter((s) => s.id !== 'demgm')) {
    const t = lonLatToTilePixel(lat, lon, src.maxZoom);
    const h = await getTile(src, src.maxZoom, t.tx, t.ty);
    if (!h) continue;
    const v = bilinear(h, t.px, t.py);
    if (Number.isFinite(v)) return { elevation: v, source: src };
  }
  return null;
}
