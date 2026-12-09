/**
 * 国土地理院 標高タイル（PNG形式）の画素 → 標高[m]
 * 仕様: https://maps.gsi.go.jp/development/demtile.html
 *   x = 2^16 R + 2^8 G + B
 *   x <  2^23 : h = x * u
 *   x == 2^23 : 無効値（(R,G,B) = (128,0,0)）
 *   x >  2^23 : h = (x - 2^24) * u
 *   u = 0.01 m
 */
const TWO_23 = 2 ** 23;
const TWO_24 = 2 ** 24;
const UNIT = 0.01;

/** 1画素を標高[m]に変換する。無効値は NaN を返す */
export function decodePixel(r: number, g: number, b: number): number {
  const x = r * 65536 + g * 256 + b;
  if (x === TWO_23) return Number.NaN;
  const h = x < TWO_23 ? x * UNIT : (x - TWO_24) * UNIT;
  // 0.01m 単位に丸めて浮動小数の誤差を消す
  return Math.round(h * 100) / 100;
}

/** RGBA 配列（ImageData.data）全体を標高配列に変換する。無効値は NaN */
export function decodeTile(rgba: Uint8ClampedArray | Uint8Array, size = 256): Float32Array {
  const out = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    out[i] = decodePixel(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
  }
  return out;
}
