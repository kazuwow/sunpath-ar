import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodePng } from '../../src/core/pngDecode';
import { decodeTile } from '../../src/core/demDecode';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  out.set([...type].map((ch) => ch.charCodeAt(0)), 4);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
/** テスト用 PNG を作る。各行のフィルタ種別を指定してエンコードする */
function makePng(width: number, height: number, colorType: 2 | 3, px: number[], filters: number[], plte?: number[]): Uint8Array {
  const bpp = colorType === 2 ? 3 : 1;
  const stride = width * bpp;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const f = filters[y % filters.length];
    raw[y * (stride + 1)] = f;
    for (let x = 0; x < stride; x++) {
      const cur = px[y * stride + x];
      const a = x >= bpp ? px[y * stride + x - bpp] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? px[(y - 1) * stride + x - bpp] : 0;
      let pred = 0;
      if (f === 1) pred = a;
      else if (f === 2) pred = b;
      else if (f === 3) pred = (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      raw[y * (stride + 1) + 1 + x] = (cur - pred) & 255;
    }
  }
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr.set([8, colorType, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    ...(plte ? [chunk('PLTE', new Uint8Array(plte))] : []),
    chunk('IDAT', new Uint8Array(deflateSync(raw))),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

describe('decodePng', () => {
  it('RGB・全フィルタ種別で元の画素に戻る', async () => {
    const w = 7, h = 10;
    const px = Array.from({ length: w * h * 3 }, (_, i) => (i * 37 + (i >> 3) * 11) & 255);
    const png = makePng(w, h, 2, px, [0, 1, 2, 3, 4]);
    const d = await decodePng(png);
    expect([d.width, d.height]).toEqual([w, h]);
    for (let i = 0; i < w * h; i++) {
      expect([d.rgba[i * 4], d.rgba[i * 4 + 1], d.rgba[i * 4 + 2], d.rgba[i * 4 + 3]]).toEqual([px[i * 3], px[i * 3 + 1], px[i * 3 + 2], 255]);
    }
  });

  it('パレット形式も読める', async () => {
    const plte = [0, 0, 0, 128, 0, 0, 0, 1, 0];
    const idx = [0, 1, 2, 2, 1, 0];
    const d = await decodePng(makePng(3, 2, 3, idx, [0, 1], plte));
    expect(Array.from(d.rgba.subarray(0, 12))).toEqual([0, 0, 0, 255, 128, 0, 0, 255, 0, 1, 0, 255]);
  });

  it('標高タイルとして読むと標高に変換できる', async () => {
    // 125.07m = 12507 = 0x0030DB → (0, 48, 219)、無効値 (128,0,0)
    const png = makePng(2, 1, 2, [0, 48, 219, 128, 0, 0], [1]);
    const d = await decodePng(png);
    const h = decodeTile(d.rgba, 2);
    expect(h[0]).toBeCloseTo(125.07, 2);
    expect(h[1]).toBeNaN();
  });
});
