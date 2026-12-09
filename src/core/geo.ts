/** 地理院タイル（Web メルカトル, 256px）の座標計算 */
export const TILE_SIZE = 256;

export interface TilePixel {
  z: number;
  /** タイル番号 */
  tx: number;
  ty: number;
  /** タイル内の画素位置（0〜255、小数あり） */
  px: number;
  py: number;
}

/** 緯度経度 → ズーム z での世界ピクセル座標 */
export function lonLatToWorldPixel(lat: number, lon: number, z: number): { x: number; y: number } {
  const n = TILE_SIZE * 2 ** z;
  const phi = (lat * Math.PI) / 180;
  const x = ((lon + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * n;
  return { x, y };
}

/** 世界ピクセル座標 → 緯度経度 */
export function worldPixelToLonLat(x: number, y: number, z: number): { lat: number; lon: number } {
  const n = TILE_SIZE * 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return { lat, lon };
}

/** 緯度経度 → タイル番号とタイル内画素位置 */
export function lonLatToTilePixel(lat: number, lon: number, z: number): TilePixel {
  const { x, y } = lonLatToWorldPixel(lat, lon, z);
  const tx = Math.floor(x / TILE_SIZE);
  const ty = Math.floor(y / TILE_SIZE);
  return { z, tx, ty, px: x - tx * TILE_SIZE, py: y - ty * TILE_SIZE };
}

/** ズーム z・緯度 lat での1画素の大きさ[m]（赤道半径 6378137m） */
export function metersPerPixel(lat: number, z: number): number {
  return (2 * Math.PI * 6378137 * Math.cos((lat * Math.PI) / 180)) / (TILE_SIZE * 2 ** z);
}
